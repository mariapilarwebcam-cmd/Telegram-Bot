"""Terminal-only Healthchecks observation. Never controls business transactions."""
import asyncio
import contextvars
import functools
import hmac
import os
import re

import aiohttp

_PATHS = {
    'referral-notifications': '/api/bot/cron_referral_notifications',
    'support-recover': '/api/support/webhook/recover',
}
_state = contextvars.ContextVar('cron_monitor_state', default=None)


def cron_result(ok):
    """Record only a boolean observation; a reported failure cannot become success."""
    state = _state.get()
    if state is not None:
        if ok is not True:
            state['failed'] = True
        state['ok'] = ok is True and not state['failed']


def _destination(request, slug):
    try:
        if (os.getenv('CRON_MONITORING_ENABLED') != 'true'
                or os.getenv('VERCEL_ENV') != 'production'
                or request.method != 'GET'
                or request.url.path != _PATHS.get(slug)
                or request.url.query
                or request.headers.get('user-agent') != 'vercel-cron/1.0'):
            return None
        secret = os.getenv('CRON_SECRET', '')
        key = os.getenv('HEALTHCHECKS_PING_KEY', '')
        if not secret or not re.fullmatch(r'[a-zA-Z0-9_-]{16,128}', key):
            return None
        received = request.headers.get('authorization', '')
        if not hmac.compare_digest(received.encode(), ('Bearer ' + secret).encode()):
            return None
        return 'https://hc-ping.com/' + key + '/' + slug
    except Exception:
        return None


async def _send(destination, ok):
    if destination is None:
        return False
    try:
        # One request; timeout includes DNS/connect/response body and client cleanup.
        async with asyncio.timeout(1.0):
            async with aiohttp.ClientSession(
                    timeout=aiohttp.ClientTimeout(total=1.0)) as session:
                async with session.post(
                        destination if ok else destination + '/fail',
                        data=b'', allow_redirects=False) as response:
                    if response.status != 200:
                        return False
                    # Healthchecks can answer HTTP200 for ignored pings. Require OK.
                    body = b''
                    while len(body) < 3:
                        chunk = await response.content.read(3 - len(body))
                        if not chunk:
                            break
                        body += chunk
                    return body == b'OK'
    except (Exception, asyncio.CancelledError):
        # No exception details: transport errors often contain the secret URL.
        return False


def monitor_cron(slug):
    if slug not in _PATHS:
        raise ValueError('unknown_cron_monitor')

    def decorate(handler):
        @functools.wraps(handler)
        async def monitored(request, *args, **kwargs):
            destination = _destination(request, slug)
            state = {'ok': False, 'failed': False}
            token = _state.set(state)
            completed = False
            try:
                response = await handler(request, *args, **kwargs)
                completed = 200 <= getattr(response, 'status_code', 200) < 300
                return response
            finally:
                _state.reset(token)
                # The handler's finally (including closing bot sessions) ran first.
                await _send(destination, completed and state['ok'])
        return monitored
    return decorate
