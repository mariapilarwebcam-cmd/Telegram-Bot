"""Offline receipt + authenticated webhook tests; actual SQL, no network/.env."""
import ast
import importlib.util
import os
import sqlite3
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

ROOT = Path(__file__).resolve().parents[1]


class InboxTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:', check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        sql = (ROOT / 'migrations/009_stars_payment_inbox.sql').read_text()
        self.db.executescript(sql)
        self.db.executescript(sql)  # additive migration is replayable
        def query(sql, args):
            row = self.db.execute(sql, args).fetchone()
            self.db.commit()
            return dict(row) if row else None
        self.query = query
        self.client = types.SimpleNamespace(post=AsyncMock(return_value=types.SimpleNamespace(
            status_code=200, json=lambda: {'ok': True})))
        client = self.client
        class Context:
            async def __aenter__(self): return client
            async def __aexit__(self, *args): pass
        self.http = types.ModuleType('httpx')
        self.http.AsyncClient = lambda **kw: Context()
        self.admin = types.SimpleNamespace(send_message=AsyncMock(),
            session=types.SimpleNamespace(close=AsyncMock()))
        aiogram = types.ModuleType('aiogram')
        aiogram.Bot = lambda **kwargs: self.admin
        adapter = types.ModuleType('turso_client')
        adapter.turso_query_one = query
        self.modules = patch.dict(sys.modules, {'turso_client': adapter, 'httpx': self.http, 'aiogram': aiogram})
        self.modules.start()
        spec = importlib.util.spec_from_file_location('stars_inbox', ROOT / 'api/bot/stars_inbox.py')
        self.inbox = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.inbox)
        self.message = types.SimpleNamespace(from_user=types.SimpleNamespace(id=123),
            successful_payment=types.SimpleNamespace(invoice_payload='gem_purchase_0',
                telegram_payment_charge_id='charge', currency='XTR', total_amount=150))
        self.env = patch.dict(os.environ, {'SUPPORT_BOT_TOKEN': 'synthetic', 'ADMIN_CHAT_ID': '42'})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.modules.stop()
        self.db.close()

    async def test_identical_redelivery_conflict_original_facts_and_alert(self):
        first = self.inbox.record_stars_payment(self.message, 999)
        self.assertEqual(first, self.inbox.record_stars_payment(self.message, 999))
        self.message.successful_payment.total_amount = 1
        self.inbox.record_stars_payment(self.message, 999)
        row = self.query('SELECT * FROM stars_payment_inbox', [])
        self.assertEqual(row['total_amount'], 150)
        self.assertEqual(row['status'], 'review_required')
        await self.inbox.report_stars_payment(first)
        text = self.admin.send_message.call_args.kwargs['text']
        for fragment in ['user=123', 'charge=charge', '150 XTR', 'receipt_identity_conflict']:
            self.assertIn(fragment, text)
        self.assertNotIn('synthetic', text)

    async def test_review_alert_buttons_and_invalid_url(self):
        first = self.inbox.record_stars_payment(self.message, 999)
        settings = {'STARS_REVIEW_SECRET': 'synthetic', 'STARS_REVIEW_ADMIN_IDS': '42',
                    'STARS_REVIEW_URL': 'https://offline.invalid/api/bot/stars-review'}
        with patch.dict(os.environ, settings):
            await self.inbox.report_stars_payment(first)
            markup = self.admin.send_message.call_args.kwargs['reply_markup']
            self.assertEqual([b['callback_data'] for b in markup['inline_keyboard'][0]],
                             [f'sr:p:{first}', f'sr:r:{first}'])
            for url in ['http://x/api/bot/stars-review', 'https://u:p@x/api/bot/stars-review',
                        'https://x/api/bot/stars-review?q=1', 'https://x/api/bot/stars-review#x', 'https://x/other']:
                with patch.dict(os.environ, {'STARS_REVIEW_URL': url}):
                    await self.inbox.report_stars_payment(first)
                    self.assertNotIn('reply_markup', self.admin.send_message.call_args.kwargs)

    async def test_notification_timeout_keeps_uncertain_receipt(self):
        first = self.inbox.record_stars_payment(self.message, 999)
        self.admin.send_message.side_effect = TimeoutError('secret-must-not-be-logged')
        await self.inbox.report_stars_payment(first, True)
        row = self.query('SELECT * FROM stars_payment_inbox', [])
        self.assertEqual(row['status'], 'uncertain')
        self.assertEqual(row['last_error_code'], 'handler_unconfirmed')

    async def test_applied_never_alerted_or_downgraded(self):
        first = self.inbox.record_stars_payment(self.message, 999)
        self.query("UPDATE stars_payment_inbox SET plan_json='{}', status='applied', applied_at='now' RETURNING id", [])
        await self.inbox.report_stars_payment(first, True)
        self.admin.send_message.assert_not_awaited()
        self.assertEqual(self.query('SELECT status FROM stars_payment_inbox', [])['status'], 'applied')

    async def test_webhook_persists_before_dispatch_and_failed_storage_no_ack(self):
        tree = ast.parse((ROOT / 'api/bot/webhook.py').read_text())
        handler = next(n for n in tree.body if isinstance(n, ast.AsyncFunctionDef) and n.name == 'catch_all')
        handler.decorator_list = []
        async def dispatch(*args):
            self.assertEqual(self.query('SELECT count(*) AS n FROM stars_payment_inbox', [])['n'], 1)
        class Response:
            def __init__(self, body, status_code): self.status_code = status_code
        class HttpError(RuntimeError):
            def __init__(self, **kwargs): super().__init__('unauthenticated')
        scope = dict(asyncio=__import__('asyncio'), read_bounded_webhook_json=AsyncMock(return_value={}), Request=object, hmac=__import__('hmac'), TELEGRAM_WEBHOOK_SECRET='test',
            TELEGRAM_BOT_TOKEN='999:test', Bot=lambda **kw: types.SimpleNamespace(id=999,
                session=types.SimpleNamespace(close=AsyncMock())),
            Update=lambda **kw: types.SimpleNamespace(message=self.message),
            dp=types.SimpleNamespace(feed_update=AsyncMock(side_effect=dispatch)),
            receive_vip_payment=AsyncMock(return_value=False),
            record_stars_payment=self.inbox.record_stars_payment,
            report_stars_payment=self.inbox.report_stars_payment,
            JSONResponse=Response, HTTPException=HttpError,
            logger=types.SimpleNamespace(error=lambda *a: None, exception=lambda *a: None, warning=lambda *a: None))
        exec(compile(ast.Module(body=[handler], type_ignores=[]), '<webhook>', 'exec'), scope)
        request = types.SimpleNamespace(method='POST', headers={'x-telegram-bot-api-secret-token': 'test'},
            json=AsyncMock(return_value={}))
        self.assertEqual(await scope['catch_all'](request, ''), {'status': 'ok'})
        scope['dp'].feed_update.reset_mock()
        with patch.object(self.inbox, 'turso_query_one', side_effect=RuntimeError('storage unavailable')):
            self.assertEqual((await scope['catch_all'](request, '')).status_code, 500)
        scope['dp'].feed_update.assert_not_awaited()
        request.headers = {}
        with self.assertRaises(RuntimeError):
            await scope['catch_all'](request, '')

    def test_vip_not_captured_and_identity_is_immutable(self):
        self.inbox.record_stars_payment(self.message, 999)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE stars_payment_inbox SET currency='USD'")
        self.message.successful_payment.invoice_payload = 'vip_sub_weekly_123_one'
        self.assertIsNone(self.inbox.record_stars_payment(self.message, 999))

    async def test_missing_admin_configuration_preserves_receipt(self):
        first = self.inbox.record_stars_payment(self.message, 999)
        with patch.dict(os.environ, {'ADMIN_CHAT_ID': ''}):
            await self.inbox.report_stars_payment(first)
        self.admin.send_message.assert_not_awaited()
        self.assertEqual(self.query('SELECT status FROM stars_payment_inbox', [])['status'], 'uncertain')

    def test_real_http_adapter_decodes_update_returning_and_storage_errors(self):
        spec = importlib.util.spec_from_file_location('stars_adapter', ROOT / 'api/bot/turso_client.py')
        adapter = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ, {'TURSO_DATABASE_URL': 'libsql://offline.invalid', 'TURSO_AUTH_TOKEN': 'synthetic'}):
            spec.loader.exec_module(adapter)
        result = {'results': [{'type': 'ok', 'response': {'type': 'execute', 'result': {
            'cols': [{'name': 'id'}, {'name': 'status'}, {'name': 'total_amount'}],
            'rows': [[{'type': 'integer', 'value': '1'}, {'type': 'text', 'value': 'uncertain'},
                      {'type': 'integer', 'value': '150'}]]}}}]}
        class Context:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def post(self, *args, **kwargs):
                return types.SimpleNamespace(status_code=200, json=lambda: result)
        self.http.Client = lambda **kwargs: Context()
        self.assertEqual(adapter.turso_query_one('UPDATE synthetic SET status = ? RETURNING *', ['uncertain']),
                         {'id': 1, 'status': 'uncertain', 'total_amount': 150})
        result['results'] = [{'type': 'error', 'error': {'message': 'offline-storage-error'}}]
        with self.assertRaisesRegex(RuntimeError, 'db_statement_unconfirmed'):
            adapter.turso_query_one('INSERT INTO synthetic VALUES (?) RETURNING id', [1])


if __name__ == '__main__':
    unittest.main(verbosity=2)