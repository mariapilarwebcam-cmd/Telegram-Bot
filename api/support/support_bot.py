"""Authenticated support handlers. Delivery state is owned by BL17 helpers."""
import asyncio
import os
import time
from aiogram import Router, F
from aiogram.filters import CommandStart
from aiogram.types import Message, Update
from api.support.delivery_db import DeliveryDB, DeliveryUnavailable
from api.support.delivery_operations import register_message, process_support, throttle
from stars_review import router as stars_review_router

SUPPORT_BOT_TOKEN = os.getenv('SUPPORT_BOT_TOKEN')
ADMIN_CHAT_ID = os.getenv('ADMIN_CHAT_ID')
if not SUPPORT_BOT_TOKEN or not ADMIN_CHAT_ID:
    raise RuntimeError('support_configuration_unavailable')
router = Router()
router.include_router(stars_review_router)
delivery_db = DeliveryDB()

@router.message(CommandStart(), F.chat.type == 'private')
async def cmd_start(message: Message):
    if not message.from_user or message.from_user.is_bot or message.sender_chat is not None:
        return
    await throttle(str(message.from_user.id), 'welcome:' + str(message.message_id))
    await message.answer('Soporte de Taboo Realm. Describe tu consulta. No envies claves, tokens ni datos bancarios.', request_timeout=8, parse_mode=None)

async def deliver(message, event_update=None):
    deadline = time.monotonic() + 45
    async with asyncio.timeout(45):
        operation = await register_message(delivery_db, message, getattr(event_update, 'update_id', None))
        await process_support(delivery_db, operation, message.bot, deadline)

@router.message(F.chat.type == 'private')
async def handle_user_message(message: Message, event_update: Update = None):
    await deliver(message, event_update)

@router.message(F.chat.id == int(ADMIN_CHAT_ID))
async def handle_admin_reply(message: Message, event_update: Update = None):
    if not message.reply_to_message:
        return
    try:
        await deliver(message, event_update)
    except DeliveryUnavailable as error:
        # Invalid actors/targets never initiate delivery. No untracked Telegram reply.
        if str(error) not in ('support_agent_unauthorized', 'support_identity_invalid', 'support_reference_unverified'):
            raise
