
"""Direct handler + registration-order checks using stdlib only. Not an ASGI certification."""
import ast
import asyncio
import hmac
import os
from pathlib import Path
from types import ModuleType, SimpleNamespace
import sys
import unittest
from unittest.mock import AsyncMock, MagicMock, patch
from api.cron_monitor import cron_result

source = Path(__file__).resolve().parents[1] / 'api/support/webhook.py'
tree = ast.parse(source.read_text(encoding='utf-8'))
functions = {n.name:n for n in tree.body if isinstance(n,ast.AsyncFunctionDef)}
class HTTPError(Exception):
    def __init__(self, status_code, detail=None):
        self.status_code=status_code
class Response:
    def __init__(self, body, status_code=200):
        self.body=body
        self.status_code=status_code

class CronHandlerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        node=functions['recover_support_batch']
        isolated=ast.parse(ast.unparse(node))
        isolated.body[0].decorator_list=[]
        self.bot=SimpleNamespace(session=SimpleNamespace(timeout=None,close=AsyncMock()))
        self.factory=MagicMock(return_value=self.bot)
        self.globals={'Request':object,'os':os,'hmac':hmac,'HTTPException':HTTPError,'JSONResponse':Response,'Bot':self.factory,'SUPPORT_BOT_TOKEN':'synthetic','asyncio':asyncio,'cron_result':cron_result}
        exec(compile(isolated,str(source),'exec'),self.globals)
        self.handler=self.globals['recover_support_batch']
        self.recovery=ModuleType('api.support.recovery')
        self.recovery.sweep_support=AsyncMock(return_value={'processed':1})
        self.modules=patch.dict(sys.modules,{'api.support.recovery':self.recovery})
        self.modules.start()
        self.addCleanup(self.modules.stop)

    def test_actual_decorators_register_both_recovery_gets_before_wildcard(self):
        self.assertLess(functions['recover_support_batch'].lineno,functions['catch_all'].lineno)
        decorators=functions['recover_support_batch'].decorator_list
        route_decorators=[d for d in decorators if isinstance(d.func,ast.Attribute)]
        monitors=[d for d in decorators if isinstance(d.func,ast.Name) and d.func.id=='monitor_cron']
        self.assertEqual([d.args[0].value for d in monitors],['support-recover'])
        paths=[d.args[0].value for d in route_decorators]
        self.assertEqual(set(paths),{'/recover','/api/support/webhook/recover'})
        self.assertTrue(all(d.func.attr=='get' for d in route_decorators))

    async def test_no_auth_never_constructs_bot_or_dispatches(self):
        with patch.dict(os.environ,{'CRON_SECRET':'synthetic'},clear=True):
            for headers in ({},{'authorization':'Bearer wrong'}):
                with self.assertRaises(HTTPError) as e:
                    await self.handler(SimpleNamespace(headers=headers))
                self.assertEqual(e.exception.status_code,403)
        self.factory.assert_not_called()
        self.recovery.sweep_support.assert_not_awaited()

    async def test_valid_auth_dispatches_once_and_closes(self):
        with patch.dict(os.environ,{'CRON_SECRET':'synthetic'},clear=True):
            result=await self.handler(SimpleNamespace(headers={'authorization':'Bearer synthetic'}))
        self.assertEqual(result,{'processed':1})
        self.recovery.sweep_support.assert_awaited_once_with(self.bot,on_outcome=cron_result)
        self.bot.session.close.assert_awaited_once()

    async def test_error_is_503_and_closes_without_retry(self):
        self.recovery.sweep_support.side_effect=RuntimeError('synthetic')
        with patch.dict(os.environ,{'CRON_SECRET':'synthetic'},clear=True):
            result=await self.handler(SimpleNamespace(headers={'authorization':'Bearer synthetic'}))
        self.assertEqual(result.status_code,503)
        self.recovery.sweep_support.assert_awaited_once()
        self.bot.session.close.assert_awaited_once()

if __name__ == '__main__':
    unittest.main()
