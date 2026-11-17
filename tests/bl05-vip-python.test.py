"""BL05 Python transport and actual-handler contracts; offline synthetic evidence."""
import ast
import importlib.util
import os
from pathlib import Path
import types
import unittest
from unittest.mock import AsyncMock, patch

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('bl05_existing_vip_fixture', ROOT / 'tests/vip-webhook-integration.py')
EXISTING = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(EXISTING)


class VipPythonContracts(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.fixture = EXISTING.VipIntegration(methodName='runTest')
        self.fixture.setUp()
        self.inbox = self.fixture.inbox
        self.client = types.SimpleNamespace(post=AsyncMock())
        owner = self
        class Context:
            async def __aenter__(self): return owner.client
            async def __aexit__(self, *args): pass
        self.context_options = []
        self.fixture.fake_http.AsyncClient = lambda **kw: (self.context_options.append(kw) or Context())
        self.env = patch.dict(os.environ, {'MINI_APP_URL':'https://app.example/ignored-path',
            'VIP_PROCESSOR_SECRET':'synthetic-only',
            'VIP_PROCESSOR_URL':'https://processor.example/api/bot/vip-payments'}, clear=True)
        self.env.start()
        self.query = types.SimpleNamespace(bot=types.SimpleNamespace(id=999),
            from_user=types.SimpleNamespace(id=123), invoice_payload='vip_sub_weekly_123_one',
            currency='XTR', total_amount=250, answer=AsyncMock())
        self.reply(200, {'ok': True})

    def tearDown(self):
        self.env.stop()
        self.fixture.tearDown()

    def reply(self, status, body):
        self.client.post.return_value = types.SimpleNamespace(status_code=status, json=lambda: body)

    def handler(self, name='process_pre_checkout'):
        tree = ast.parse((ROOT / 'api/bot/telegrabot.py').read_text(encoding='utf-8-sig'))
        node = next(n for n in tree.body if isinstance(n, ast.AsyncFunctionDef) and n.name == name)
        node.decorator_list = []
        scope = {'PreCheckoutQuery':object, 'Message':object,
                 '_call_stars_invoice_service':AsyncMock(side_effect=AssertionError('Non-VIP branch called'))}
        exec(compile(ast.Module(body=[node], type_ignores=[]), '<actual-bot-handler>', 'exec'), scope)
        return scope[name]

    async def call_checkout(self):
        with patch.dict('sys.modules', {'vip_inbox':self.inbox}):
            await self.handler()(self.query)
        return self.query.answer.call_args.kwargs

    async def test_valid_checkout_uses_fixed_server_endpoint_original_facts_and_no_redirects(self):
        self.assertTrue((await self.call_checkout())['ok'])
        args = self.client.post.call_args
        self.assertEqual(args.args, ('https://app.example/api/bot/vip-checkout',))
        self.assertEqual(args.kwargs['headers'], {'Authorization':'Bearer synthetic-only'})
        self.assertEqual(args.kwargs['json'], {'bot_id':'999', 'telegram_id':'123',
            'invoice_payload':'vip_sub_weekly_123_one', 'currency':'XTR', 'total_amount':250})
        self.assertEqual(self.context_options, [{'timeout':5.0, 'follow_redirects':False}])
        self.query.answer.assert_awaited_once_with(ok=True)

    async def test_forged_vip_prefix_is_delegated_to_authority_and_denied(self):
        self.query.invoice_payload = 'vip_sub_forged'
        self.reply(409, {'ok':False,'reason':'invoice_missing'})
        self.assertFalse((await self.call_checkout())['ok'])
        self.assertEqual(self.client.post.call_args.kwargs['json']['invoice_payload'],'vip_sub_forged')

    async def test_wrong_currency_is_not_approved_by_prefix(self):
        self.query.currency = 'USD'
        self.reply(409, {'ok':False,'reason':'currency_mismatch'})
        self.assertFalse((await self.call_checkout())['ok'])
        self.assertEqual(self.client.post.call_args.kwargs['json']['currency'],'USD')

    async def test_reference_for_another_owner_is_denied(self):
        self.query.from_user.id = 456
        self.reply(409, {'ok':False,'reason':'invoice_owner_mismatch'})
        self.assertFalse((await self.call_checkout())['ok'])
        self.assertEqual(self.client.post.call_args.kwargs['json']['telegram_id'],'456')

    async def test_already_consumed_or_refunded_invoice_is_denied(self):
        self.reply(409, {'ok':False,'reason':'invoice_already_consumed'})
        self.assertFalse((await self.call_checkout())['ok'])

    async def test_malformed_success_bodies_fail_closed_in_actual_handler(self):
        for body in ({}, {'ok':False}, {'ok':1}, {'ok':'true'}, [], None):
            with self.subTest(body=body):
                self.query.answer.reset_mock()
                self.reply(200,body)
                self.assertFalse((await self.call_checkout())['ok'])
                self.query.answer.assert_awaited_once()

    async def test_invalid_json_and_provider_failures_deny_checkout(self):
        for status in (302,401,403,500,503):
            with self.subTest(status=status):
                self.reply(status,{'ok':True})
                self.assertFalse((await self.call_checkout())['ok'])
        self.client.post.return_value = types.SimpleNamespace(status_code=200,
            json=lambda: (_ for _ in ()).throw(ValueError('synthetic malformed JSON')))
        self.assertFalse((await self.call_checkout())['ok'])
        self.client.post.side_effect = TimeoutError('synthetic timeout')
        self.assertFalse((await self.call_checkout())['ok'])

    async def test_missing_secret_or_unsafe_base_fails_before_http(self):
        for base,secret in [('https://app.example',''),('http://app.example','synthetic'),
            ('https://user:pass@app.example','synthetic'),('https://app.example?x=1','synthetic')]:
            with self.subTest(base=base):
                self.client.post.reset_mock()
                os.environ.update(MINI_APP_URL=base,VIP_PROCESSOR_SECRET=secret)
                self.assertFalse((await self.call_checkout())['ok'])
                self.client.post.assert_not_awaited()

    async def test_http200_without_ledger_is_false_and_matching_durable_join_is_true(self):
        receipt_id = self.inbox.record_vip_payment(self.fixture.message,999)
        self.reply(200,{'status':'applied'})
        self.assertFalse(await self.inbox.try_process_vip_payment(receipt_id))
        self.fixture.matching_ledger(receipt_id)
        self.assertTrue(await self.inbox.try_process_vip_payment(receipt_id))
        self.assertEqual(self.fixture.query('SELECT COUNT(*) n FROM vip_processed_payments',[])['n'],1)

    async def test_receipt_interception_is_not_activation_or_user_notification(self):
        self.fixture.message.bot = types.SimpleNamespace(id=999)
        self.fixture.message.answer = AsyncMock()
        with patch.object(self.inbox,'try_process_vip_payment',AsyncMock(return_value=False)):
            self.assertTrue(await self.inbox.receive_vip_payment(self.fixture.message,999))
            with patch.dict('sys.modules', {'vip_inbox':self.inbox}):
                await self.handler('process_successful_payment')(self.fixture.message)
        self.fixture.message.answer.assert_not_awaited()
        self.assertEqual(self.fixture.query('SELECT status FROM vip_payment_inbox',[])['status'],'pending')
        self.assertEqual(self.fixture.query('SELECT COUNT(*) n FROM vip_processed_payments',[])['n'],0)


if __name__ == '__main__':
    unittest.main()
