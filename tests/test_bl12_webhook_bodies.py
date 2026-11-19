"""Pure stdlib execution of real transport AST: no credentials or services."""
import ast
import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock
ROOT = Path(__file__).resolve().parents[1]
SECRET = 'synthetic_webhook_secret'
class HTTPException(Exception):
    def __init__(self, status_code, detail):
        self.status_code = status_code
        self.detail = detail
        super().__init__(detail)
class Headers(dict):
    def getlist(self, key):
        return [self[key]] if key in self else []
class Request:
    method = 'POST'
    def __init__(self, chunks, secret=SECRET, advertised=None):
        self.chunks, self.reads = chunks, 0
        self.headers = Headers({'x-telegram-bot-api-secret-token': secret})
        if advertised is not None:
            self.headers['content-length'] = advertised
    async def stream(self):
        for chunk in self.chunks:
            self.reads += 1
            yield chunk
def load(path):
    source = ast.parse(path.read_text(encoding='utf-8'))
    nodes = [n for n in source.body if isinstance(n, ast.AsyncFunctionDef) and n.name in ('read_bounded_webhook_json', 'catch_all')]
    for node in nodes:
        node.decorator_list = []
    created = []
    def Bot(**kwargs):
        bot = SimpleNamespace(id=123, session=SimpleNamespace(close=AsyncMock()))
        created.append(bot)
        return bot
    namespace = dict(asyncio=asyncio, json=json, Request=Request, HTTPException=HTTPException,
                     TELEGRAM_WEBHOOK_SECRET=SECRET, SUPPORT_WEBHOOK_SECRET=SECRET,
                     TELEGRAM_BOT_TOKEN='synthetic', SUPPORT_BOT_TOKEN='synthetic',
                     hmac=__import__('hmac'), is_valid_webhook_secret=lambda x:isinstance(x,str) and bool(x),
                     logger=SimpleNamespace(warning=lambda *x:None, error=lambda *x:None, exception=lambda *x:None),
                     Bot=Bot, Update=lambda **kwargs:SimpleNamespace(message=None),
                     dp=SimpleNamespace(feed_update=AsyncMock()), receive_vip_payment=AsyncMock(return_value=False),
                     record_stars_payment=lambda *x:None, report_stars_payment=AsyncMock(),
                     JSONResponse=lambda data,status_code=200:SimpleNamespace(status_code=status_code,data=data))
    exec(compile(ast.Module(body=nodes,type_ignores=[]),str(path),'exec'), namespace)
    return namespace, created
class WebhookBodies(unittest.IsolatedAsyncioTestCase):
    async def test_both_webhooks_authenticate_before_parsing_and_bound_actual_bytes(self):
        for relative in ('api/bot/webhook.py','api/support/webhook.py'):
            with self.subTest(entry=relative):
                ns, created = load(ROOT / relative)
                bad = Request([b'x' * 300000], secret='wrong')
                with self.assertRaises(HTTPException) as error:
                    await ns['catch_all'](bad, '')
                self.assertEqual(error.exception.status_code,403)
                self.assertEqual(bad.reads,0)
                self.assertEqual(created,[])
                for advertised in (None,'1'):
                    large = Request([b'x' * 131072, b'x' * 131073], advertised=advertised)
                    with self.assertRaises(HTTPException) as error:
                        await ns['catch_all'](large,'')
                    self.assertEqual(error.exception.status_code,413)
                    self.assertEqual(created,[])
                result = await ns['catch_all'](Request([b'{"update_id":',b'1}']),'')
                self.assertEqual(result,{'status':'ok'})
                self.assertEqual(len(created),1)
                self.assertEqual(ns['dp'].feed_update.await_count,1)
                self.assertEqual(created[0].session.close.await_count,1)
    async def test_malformed_json_utf8_and_timeout_are_generic(self):
        for relative in ('api/bot/webhook.py','api/support/webhook.py'):
            for content in (b'{',b'\xff'):
                ns,created = load(ROOT / relative)
                with self.assertRaises(HTTPException) as error:
                    await ns['catch_all'](Request([content]),'')
                self.assertEqual(error.exception.status_code,400)
                self.assertEqual(created,[])
            ns,created = load(ROOT / relative)
            async def timeout(awaitable, timeout):
                awaitable.close()
                raise asyncio.TimeoutError()
            ns['asyncio'] = SimpleNamespace(wait_for=timeout,TimeoutError=asyncio.TimeoutError)
            with self.assertRaises(HTTPException) as error:
                await ns['catch_all'](Request([b'{}']),'')
            self.assertEqual(error.exception.status_code,408)
            self.assertEqual(created,[])
if __name__ == '__main__':
    unittest.main()
