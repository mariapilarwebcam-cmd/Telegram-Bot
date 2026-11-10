"""Capture authenticated non-VIP receipts. Storage errors must reach HTTP 500."""
from turso_client import turso_query_one
import logging
import os
import re
from urllib.parse import urlsplit
from aiogram import Bot

logger = logging.getLogger(__name__)


def stars_review_enabled():
    # Same fixed-URL contract as the administrative handler, without importing it.
    url = os.getenv('STARS_REVIEW_URL', '')
    try:
        parsed = urlsplit(url)
        valid = (parsed.scheme == 'https' and parsed.hostname and not parsed.username
                 and not parsed.password and not parsed.query and not parsed.fragment
                 and parsed.path == '/api/bot/stars-review' and parsed.port != 0
                 and '?' not in url and '#' not in url and '@' not in parsed.netloc
                 and not any(c.isspace() for c in url) and '\\' not in url)
    except ValueError:
        return False
    return bool(valid and os.getenv('STARS_REVIEW_SECRET', '').strip()
                and all(re.fullmatch(r'[1-9]\d{0,19}', a.strip())
                        for a in os.getenv('STARS_REVIEW_ADMIN_IDS', '').split(',')))


def record_stars_payment(message, bot_id):
    if not message or not message.successful_payment:
        return None
    payment = message.successful_payment
    if payment.invoice_payload.startswith('vip_sub_'):
        return None
    values = [str(bot_id), payment.telegram_payment_charge_id,
              str(message.from_user.id), payment.invoice_payload,
              payment.currency, payment.total_amount]
    row = turso_query_one(
        """INSERT INTO stars_payment_inbox
           (bot_id, telegram_charge_id, telegram_id, invoice_payload, currency, total_amount)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(bot_id, telegram_charge_id) DO NOTHING RETURNING id""", values)
    if row:
        return row['id']
    existing = turso_query_one(
        "SELECT * FROM stars_payment_inbox WHERE bot_id = ? AND telegram_charge_id = ?",
        values[:2])
    if not existing:
        raise RuntimeError('stars_receipt_not_confirmed')
    if [existing[key] for key in ('telegram_id', 'invoice_payload', 'currency', 'total_amount')] != values[2:]:
        # Keep original facts. Even an applied receipt retains its conflict flag.
        marked = turso_query_one(
            """UPDATE stars_payment_inbox SET identity_conflict = 1,
               last_error_code = 'receipt_identity_conflict', updated_at = datetime('now'),
               status = CASE WHEN status = 'applied' THEN status ELSE 'review_required' END
               WHERE id = ? RETURNING id""", [existing['id']])
        if not marked:
            raise RuntimeError('stars_conflict_not_stored')
    return existing['id']


async def report_stars_payment(inbox_id, processing_error=False):
    """Best effort alert only. Never raises or changes an applied payment."""
    if inbox_id is None:
        return
    try:
        row = turso_query_one('SELECT * FROM stars_payment_inbox WHERE id = ?', [inbox_id])
        if not row or (row['status'] == 'applied' and not row['identity_conflict']):
            return
        reason = row['last_error_code'] or (
            'handler_unconfirmed' if processing_error else 'credit_not_confirmed')
        updated = turso_query_one(
            """UPDATE stars_payment_inbox SET status = CASE WHEN identity_conflict = 1
               THEN 'review_required' ELSE 'uncertain' END,
               last_error_code = ?, updated_at = datetime('now')
               WHERE id = ? AND status IN ('pending', 'uncertain') RETURNING *""",
            [reason, inbox_id])
        if updated:
            row = updated
        else:
            row = turso_query_one('SELECT * FROM stars_payment_inbox WHERE id = ?', [inbox_id])
            if not row or (row['status'] == 'applied' and not row['identity_conflict']):
                return
        token = os.getenv('SUPPORT_BOT_TOKEN', '').strip()
        chat = os.getenv('ADMIN_CHAT_ID', '').strip()
        if not token or not chat:
            logger.error('[stars] admin alert unavailable: configure SUPPORT_BOT_TOKEN and ADMIN_CHAT_ID')
            return
        text = (f"Stars requiere revisión\nuser={row['telegram_id']}\n"
                f"charge={row['telegram_charge_id']}\n"
                f"amount={row['total_amount']} {row['currency']}\n"
                f"status={row['status']} reason={reason}\n"
                "Verificar evidencia antes de acreditar o reembolsar.")
        # Use the existing Telegram SDK: HTTP request logging must not expose
        # a bot token embedded in a hand-built request URL.
        admin_bot = Bot(token=token)
        try:
            options = {}
            if stars_review_enabled():
                options['reply_markup'] = {'inline_keyboard': [[
                    {'text': 'Revalidar y acreditar', 'callback_data': f"sr:p:{row['id']}"},
                    {'text': 'Consultar recibo', 'callback_data': f"sr:r:{row['id']}"}]]}
            await admin_bot.send_message(chat_id=chat, text=text, request_timeout=5, **options)
        finally:
            await admin_bot.session.close()
    except Exception:
        # Never log transport exceptions: their URL may contain the bot token.
        logger.error('[stars] admin alert/receipt status not confirmed; inspect inbox by SQL')