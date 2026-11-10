"""Administrative UI only; all economic decisions belong to the server."""
import os
import re
from urllib.parse import urlsplit

import aiohttp
from aiogram import Router, F
from aiogram.types import CallbackQuery, Message, InlineKeyboardMarkup, InlineKeyboardButton

router = Router()


def valid_review_url(url):
    try:
        parsed = urlsplit(url)
        return bool(parsed.scheme == 'https' and parsed.hostname and not parsed.username
                    and not parsed.password and not parsed.query and not parsed.fragment
                    and parsed.path == '/api/bot/stars-review' and parsed.port != 0
                    and '?' not in url and '#' not in url and '@' not in parsed.netloc
                    and not any(c.isspace() for c in url) and '\\' not in url)
    except ValueError:
        return False


def review_configuration():
    admins = [s.strip() for s in os.getenv('STARS_REVIEW_ADMIN_IDS', '').split(',')]
    secret = os.getenv('STARS_REVIEW_SECRET', '')
    url = os.getenv('STARS_REVIEW_URL', '')
    if (not valid_review_url(url) or not secret.strip()
            or any(not re.fullmatch(r'[1-9]\d{0,19}', a) for a in admins)
            or not re.fullmatch(r'-?[1-9]\d{0,19}', os.getenv('ADMIN_CHAT_ID', ''))):
        return None
    return set(admins), secret, url


def controls(*buttons):
    return InlineKeyboardMarkup(inline_keyboard=[[
        InlineKeyboardButton(text=label, callback_data=data) for label, data in buttons]])


async def server_request(config, body):
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as session:
        async with session.post(config[2], json=body, allow_redirects=False,
                                headers={'Authorization': f'Bearer {config[1]}'}) as response:
            if response.status not in (200, 400, 401, 403, 404, 409, 503):
                raise RuntimeError('review_http_failure')
            result = await response.json()
            if not isinstance(result, dict) or not isinstance(result.get('status'), str):
                raise RuntimeError('review_invalid_response')
            return result


def describe(result):
    status = result['status']
    if status == 'applied':
        return 'Acreditación administrativa confirmada.'
    if status == 'duplicate':
        return ('Resolución administrativa demostrada; sin nueva acreditación. '
                f"Resultado original: {result.get('confirmation_result', 'duplicate')}.")
    if status == 'unavailable':
        return 'No se pudo consultar o preparar la revisión. No se confirma ningún resultado económico.'
    if status == 'uncertain':
        return 'Resultado de confirmación no confirmado. Consulte el estado; no se reintentará la acreditación.'
    lines = ['Vista previa del servidor.' if status == 'preview' else
             'Consulta del recibo; no atribuye acreditación administrativa.']
    payment = result.get('payment') or {}
    for key in ('id', 'telegram_id', 'telegram_charge_id', 'invoice_payload',
                'total_amount', 'currency', 'status', 'last_error_code'):
        if key in payment:
            lines.append(f'{key}: {payment[key]}')
    if result.get('benefits'):
        lines.append(f"Beneficios: {result['benefits']['gems']} gemas, {result['benefits']['messages']} mensajes.")
    lines.append(f"Diagnóstico: {result.get('reason') or result.get('diagnosis') or status}")
    if result.get('confirmation_state'):
        lines.append(f"Confirmación: {result['confirmation_state']}")
    if status == 'preview':
        lines.append('Confirme expresamente para revalidar y acreditar. Caduca en 5 minutos.')
    return '\n'.join(lines)[:3900]


def status_controls(result, token):
    if result['status'] in ('uncertain', 'unavailable') or (
            result['status'] == 'unconfirmed' and result.get('confirmation_state') in ('pending', 'uncertain')):
        return controls(('Consultar estado', f'sr:s:{token}'))
    return None


async def preflight_failure(message):
    # Separate notice: leave original confirmation/close controls untouched.
    try:
        await message.answer('No se pudo verificar el estado. No se intentó acreditar. Puede volver a intentar la comprobación.',
                             parse_mode=None)
    except Exception:
        pass


@router.callback_query(F.data.startswith('sr:'))
async def handle_stars_review(callback: CallbackQuery):
    try:
        await callback.answer()
    except Exception:
        return
    config = review_configuration()
    message = callback.message
    if (not config or not callback.from_user or str(callback.from_user.id) not in config[0]
            or callback.from_user.is_bot or callback.inline_message_id is not None
            or not isinstance(message, Message) or message.date.timestamp() == 0
            or str(message.chat.id) != os.getenv('ADMIN_CHAT_ID')
            or message.forward_origin is not None or message.sender_chat is not None
            or not message.from_user or not message.from_user.is_bot
            or message.from_user.id != callback.bot.id
            or str(callback.bot.id) != os.getenv('SUPPORT_BOT_TOKEN', '').split(':')[0]):
        return
    match = re.fullmatch(r'sr:(p|r):([1-9]\d{0,15})|sr:(c|s|x):([a-f0-9]{32})', callback.data or '')
    if not match:
        return
    action, selector = (match[1], match[2]) if match[1] else (match[3], match[4])
    if action in ('p', 'r') and int(selector) > 9007199254740991:
        return
    target = message
    if action == 'p':
        try:
            target = await message.answer('Preparando vista previa del servidor…', parse_mode=None)
        except Exception:
            return
    body = {'action': {'p': 'preview', 'r': 'status', 'c': 'confirm', 's': 'status', 'x': 'status'}[action],
            'admin_id': str(callback.from_user.id), 'chat_id': str(target.chat.id),
            'message_id': str(target.message_id), 'message_bot_id': str(callback.bot.id),
            ('receipt_id' if action in ('p', 'r') else 'token'):
                int(selector) if action in ('p', 'r') else selector}
    if action == 'c':
        try:
            preflight = await server_request(config, {**body, 'action': 'status'})
        except Exception:
            await preflight_failure(target)
            return
        if preflight.get('status') == 'unavailable':
            await preflight_failure(target)
            return
        if preflight.get('reason') == 'confirmation_missing' or preflight.get('status') == 'unauthorized':
            return
        if (preflight.get('status') != 'unconfirmed'
                or preflight.get('confirmation_state') != 'pending'
                or preflight.get('diagnosis') != 'eligible'):
            try:
                await target.edit_text(describe(preflight), reply_markup=status_controls(preflight, selector), parse_mode=None)
            except Exception:
                pass
            return
    execution_sent = False
    try:
        if action == 'c':
            await target.edit_text('Confirmación en curso. Consulte el estado si no se confirma el resultado.',
                                   reply_markup=controls(('Consultar estado', f'sr:s:{selector}')), parse_mode=None)
            execution_sent = True
        result = await server_request(config, body)
        if result['status'] == 'unauthorized' or result.get('reason') == 'confirmation_missing':
            return
        if action == 'x':
            if result['status'] == 'unavailable':
                return
            await target.edit_text('Revisión cerrada en este mensaje. Esto no invalida el token ni modifica el estado del pago.',
                                   reply_markup=None, parse_mode=None)
            return
        markup = None
        if result['status'] == 'preview':
            token = result.get('token', '')
            if not re.fullmatch(r'[a-f0-9]{32}', token):
                raise RuntimeError('review_invalid_token')
            markup = controls(('Confirmar acreditación', f'sr:c:{token}'), ('Cerrar revisión', f'sr:x:{token}'))
        elif action in ('c', 's'):
            markup = status_controls(result, selector)
        elif action in ('p', 'r'):
            markup = controls(('Consultar recibo', f'sr:r:{selector}'))
        await target.edit_text(describe(result), reply_markup=markup, parse_mode=None)
    except Exception:
        # Never retry confirm, including on HTTP timeout or Telegram edit failure.
        if action == 'x':
            return
        text = ('Resultado no confirmado. Consulte el estado; no se reintentará la acreditación.'
                if execution_sent else 'No se pudo consultar o preparar la revisión. No se intentó acreditar.')
        markup = controls(('Consultar estado', f'sr:s:{selector}')) if action in ('c', 's') else None
        try:
            await target.edit_text(text, reply_markup=markup, parse_mode=None)
        except Exception:
            pass