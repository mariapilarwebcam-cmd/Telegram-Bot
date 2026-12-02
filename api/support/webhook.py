import asyncio
import json
import sys
import os
import logging
import hmac
import re
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import JSONResponse
from aiogram import Bot, Dispatcher
from aiogram.types import Update
from dotenv import load_dotenv

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

SUPPORT_BOT_TOKEN = os.getenv('SUPPORT_BOT_TOKEN')
SUPPORT_WEBHOOK_SECRET = os.getenv('SUPPORT_WEBHOOK_SECRET')

if not SUPPORT_BOT_TOKEN:
    raise RuntimeError("❌ Falta SUPPORT_BOT_TOKEN")


def is_valid_webhook_secret(value: str | None) -> bool:
    return (
        isinstance(value, str)
        and re.fullmatch(r'[A-Za-z0-9_-]{1,256}', value) is not None
    )


if not is_valid_webhook_secret(SUPPORT_WEBHOOK_SECRET):
    raise RuntimeError("SUPPORT_WEBHOOK_SECRET ausente o con formato inválido")

# Validar la configuración antes de importar los handlers y su acceso a Turso.
from support_bot import router
from api.support.delivery_db import DeliveryUnavailable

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

@app.post('/api/support/webhook/recover')
@app.post('/recover')
async def recover_delivery(request: Request):
    # Manual/internal recovery only. No schedule and no admission of new operations.
    secret = os.getenv('CRON_SECRET', '')
    if not secret or not hmac.compare_digest(request.headers.get('authorization', ''), 'Bearer ' + secret):
        raise HTTPException(status_code=403, detail='Forbidden')
    body = await read_bounded_webhook_json(request)
    import uuid
    from api.support.delivery_operations import process_support, inspect_support
    from api.support.delivery_db import DeliveryDB
    try:
        value = body.get('operation_id') if isinstance(body, dict) else None
        if not isinstance(value, str) or str(uuid.UUID(value, version=4)) != value:
            raise ValueError()
    except (ValueError, TypeError, AttributeError):
        raise HTTPException(status_code=400, detail='invalid_operation') from None
    bot = Bot(token=SUPPORT_BOT_TOKEN)
    bot.session.timeout = 8
    try:
        async with asyncio.timeout(45):
            await process_support(DeliveryDB(), value, bot)
            states = await inspect_support(DeliveryDB(), value, bot.id)
        return {'status': 'checked', 'deliveries': states}
    except Exception:
        return JSONResponse({'status': 'unconfirmed'}, status_code=503)
    finally:
        await bot.session.close()

from api.cron_monitor import monitor_cron, cron_result

@app.get('/api/support/webhook/recover')
@app.get('/recover')
@monitor_cron('support-recover')
async def recover_support_batch(request: Request):
    secret = os.getenv('CRON_SECRET', '')
    if not secret or not hmac.compare_digest(request.headers.get('authorization', ''), 'Bearer ' + secret):
        raise HTTPException(status_code=403, detail='Forbidden')
    from api.support.recovery import sweep_support
    bot = Bot(token=SUPPORT_BOT_TOKEN)
    bot.session.timeout = 8
    try:
        async with asyncio.timeout(45):
            return await sweep_support(bot, on_outcome=cron_result)
    except Exception:
        return JSONResponse({'error': 'support_recovery_unavailable'}, status_code=503)
    finally:
        await bot.session.close()

@app.api_route("/{path:path}", methods=["GET", "POST"])
async def catch_all(request: Request, path: str):
    if request.method == "GET":
        return {"status": "support webhook alive", "path": path}

    header_secrets = request.headers.getlist("x-telegram-bot-api-secret-token")
    if (
        len(header_secrets) != 1
        or not is_valid_webhook_secret(header_secrets[0])
        or not hmac.compare_digest(header_secrets[0], SUPPORT_WEBHOOK_SECRET)
    ):
        logger.warning("Support webhook rechazado: autenticación inválida")
        raise HTTPException(status_code=403, detail="Forbidden")

    body = await read_bounded_webhook_json(request)
    bot = Bot(token=SUPPORT_BOT_TOKEN)
    bot.session.timeout = 8

    try:
        update = Update(**body)
        async with asyncio.timeout(45):
            await dp.feed_update(bot, update)
        return {"status": "ok"}
    except DeliveryUnavailable as error:
        limited = str(error) == 'request_rate_limited'
        return JSONResponse({'status': 'unavailable'}, status_code=429 if limited else 503, headers={'Retry-After': '60' if limited else '5'})
    except Exception:
        logger.error("Error procesando actualización del webhook de soporte")
        return JSONResponse({"status": "error"}, status_code=500)
    finally:
        try:
            await bot.session.close()
        except Exception:
            logger.warning("No se pudo cerrar la sesión del bot de soporte")
