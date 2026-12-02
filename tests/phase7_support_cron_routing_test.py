
"""New route-graph integration cases; no .env, credentials or actual providers."""
import os
import sys
from pathlib import Path
from types import ModuleType
import unittest
from unittest.mock import AsyncMock, MagicMock, patch
import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_support_webhook import load_webhook

class SupportCronRoutingTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.module = load_webhook()
        self.bot = MagicMock()
        self.bot.session.close = AsyncMock()
        self.factory = patch.object(self.module, 'Bot', return_value=self.bot)
        self.factory_mock = self.factory.start()
        self.addCleanup(self.factory.stop)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.module.app), base_url='http://testserver')
        self.addAsyncCleanup(self.client.aclose)
        self.recovery = ModuleType('api.support.recovery')
        self.recovery.sweep_support = AsyncMock(return_value={'processed': 1})
        self.modules = patch.dict(sys.modules, {'api.support.recovery': self.recovery})
        self.modules.start()
        self.addCleanup(self.modules.stop)

    async def test_both_get_aliases_reach_authorization_before_bot_and_sweep(self):
        with patch.dict(os.environ, {'CRON_SECRET':'synthetic_test_cron'}):
            for route in ('/recover','/api/support/webhook/recover'):
                for headers in ({}, {'authorization':'Bearer wrong'}):
                    response = await self.client.get(route, headers=headers)
                    self.assertEqual(response.status_code, 403)
        self.factory_mock.assert_not_called()
        self.recovery.sweep_support.assert_not_awaited()

    async def test_valid_cron_reaches_sweep_once_and_closes_bot(self):
        with patch.dict(os.environ, {'CRON_SECRET':'synthetic_test_cron'}):
            response = await self.client.get('/api/support/webhook/recover', headers={'authorization':'Bearer synthetic_test_cron'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {'processed':1})
        self.recovery.sweep_support.assert_awaited_once_with(self.bot,on_outcome=self.module.cron_result)
        self.bot.session.close.assert_awaited_once()

    async def test_sweep_failure_is_unconfirmed_not_public_liveness(self):
        self.recovery.sweep_support.side_effect = RuntimeError('synthetic')
        with patch.dict(os.environ, {'CRON_SECRET':'synthetic_test_cron'}):
            response = await self.client.get('/recover', headers={'authorization':'Bearer synthetic_test_cron'})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()['error'], 'support_recovery_unavailable')
        self.bot.session.close.assert_awaited_once()

if __name__ == '__main__':
    unittest.main()
