import asyncio
import json
import sys
import os
import hmac
import logging

from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import JSONResponse
from aiogram import Bot, Dispatcher
from aiogram.types import Update
from dotenv import load_dotenv

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
load_dotenv()

from telegrabot import router
from vip_inbox import receive_vip_payment
from stars_inbox import record_stars_payment, report_stars_payment

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN")
TELEGRAM_WEBHOOK_SECRET = os.getenv("TELEGRAM_WEBHOOK_SECRET")

if not TELEGRAM_BOT_TOKEN:
    raise RuntimeError("Falta TELEGRAM_BOT_TOKEN")
if not TELEGRAM_WEBHOOK_SECRET:
    raise RuntimeError("Falta TELEGRAM_WEBHOOK_SECRET: webhook deshabilitado por seguridad")

dp = Dispatcher()
dp.include_router(router)
app = FastAPI()



# Transport-only limit; no economic action is allowed before this parser succeeds.
async def read_bounded_webhook_json(request: Request):
    async def read():
        chunks = []
        size = 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > 256 * 1024:
                raise HTTPException(status_code=413, detail="request_body_too_large")
            chunks.append(chunk)
        try:
            return json.loads(b"".join(chunks).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise HTTPException(status_code=400, detail="invalid_json") from None
    try:
        return await asyncio.wait_for(read(), timeout=5.0)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=408, detail="request_body_timeout") from None

@app.api_route("/{path:path}", methods=["GET", "POST"])
async def catch_all(request: Request, path: str):
    if request.method == "GET":
        return {"status": "webhook alive", "path": path}

    received_secret = request.headers.get("x-telegram-bot-api-secret-token", "")
    if not hmac.compare_digest(received_secret, TELEGRAM_WEBHOOK_SECRET):
        logger.warning("Webhook rechazado: secret ausente o invalido")
        raise HTTPException(status_code=403, detail="Forbidden")

    body = await read_bounded_webhook_json(request)
    bot = Bot(token=TELEGRAM_BOT_TOKEN)
    bot.session.timeout = 8
    stars_receipt_id = None
    processing_error = True
    deadline = asyncio.get_running_loop().time() + 45
    try:
        async with asyncio.timeout_at(deadline):
            update = Update(**body)
            # Persist outside Dispatcher handlers. Failed storage reaches HTTP 500.
            if await asyncio.to_thread(lambda: asyncio.run(receive_vip_payment(update.message, bot.id))):
                return {"status": "ok"}
            stars_receipt_id = await asyncio.to_thread(record_stars_payment, update.message, bot.id)
            await dp.feed_update(bot, update)
            processing_error = False
            return {"status": "ok"}
    except Exception:
        logger.error("bot_update_processing_failed")
        return JSONResponse({"status": "error"}, status_code=500)
    finally:
        try:
            await asyncio.wait_for(asyncio.to_thread(lambda: asyncio.run(report_stars_payment(stars_receipt_id, processing_error))), timeout=max(0.1, deadline-asyncio.get_running_loop().time()))
        except Exception:
            logger.warning('receipt_observation_unconfirmed')
        await bot.session.close()
