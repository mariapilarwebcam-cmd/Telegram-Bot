"""Local integration: real receipt SQL + outer webhook, no credentials/network."""
import ast
import asyncio
import importlib.util
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import types
import unittest
from unittest.mock import AsyncMock, patch

ROOT = Path(__file__).resolve().parents[1]


def module(name, **attrs):
    value = types.ModuleType(name)
    value.__dict__.update(attrs)
    return value


class VipIntegration(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:', check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute('PRAGMA foreign_keys=ON')
        self.db.execute('CREATE TABLE subscriptions(id INTEGER PRIMARY KEY, telegram_id TEXT)')
        self.db.executescript((ROOT / 'migrations/001_vip_payment_records.sql').read_text())
        def query(sql, args):
            row = self.db.execute(sql, args).fetchone()
            self.db.commit()
            return dict(row) if row else None
        self.query = query
        self.fake_http = module('httpx', AsyncClient=None)
        self.modules = patch.dict(sys.modules, {
            'turso_client': module('turso_client', turso_query_one=query),
            'httpx': self.fake_http,
        })
        self.modules.start()
        spec = importlib.util.spec_from_file_location('vip_inbox', ROOT / 'api/bot/vip_inbox.py')
        self.inbox = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.inbox)
        self.message = types.SimpleNamespace(from_user=types.SimpleNamespace(id=123),
            successful_payment=types.SimpleNamespace(invoice_payload='vip_sub_weekly_123_one',
                telegram_payment_charge_id='charge-one', currency='XTR', total_amount=250))

    def matching_ledger(self, receipt_id):
        reference = self.message.successful_payment.invoice_payload
        self.db.execute("INSERT INTO subscriptions(id,telegram_id) VALUES(1,'123')")
        self.db.execute("""INSERT INTO vip_invoices
            (reference,telegram_id,payment_method,plan,days,expected_amount_units,currency)
            VALUES(?,'123','stars','weekly',7,250,'XTR')""", [reference])
        self.db.execute("""INSERT INTO vip_processed_payments
            (reference,payment_method,payment_scope,provider_payment_id,telegram_id,plan,
             days_credited,paid_amount_units,currency,subscription_id,resulting_expires_at)
            VALUES(?,'stars','999','charge-one','123','weekly',7,250,'XTR',1,'2030-01-01')""", [reference])
        self.db.execute("""UPDATE vip_payment_inbox SET status='applied',processed_reference=?,
            applied_at=CURRENT_TIMESTAMP WHERE id=?""", [reference,receipt_id])
        self.db.commit()

    def tearDown(self):
        self.modules.stop()
        self.db.close()

    async def test_receipt_defaults_duplicate_and_identity_conflict(self):
        first = self.inbox.record_vip_payment(self.message, 999)
        self.assertEqual(first, self.inbox.record_vip_payment(self.message, 999))
        row = self.query('SELECT * FROM vip_payment_inbox', [])
        self.assertEqual((row['status'], row['attempt_count'], row['processed_reference']), ('pending', 0, None))
        self.message.successful_payment.total_amount = 1
        with self.assertRaisesRegex(RuntimeError, 'identity_conflict'):
            self.inbox.record_vip_payment(self.message, 999)

    async def test_immediate_https_auth_no_redirects_and_http_failure(self):
        client = types.SimpleNamespace(post=AsyncMock(return_value=types.SimpleNamespace(status_code=503)))
        context = types.SimpleNamespace(__aenter__=None)
        class Context:
            async def __aenter__(self): return client
            async def __aexit__(self, *args): pass
        calls = []
        self.fake_http.AsyncClient = lambda **kw: (calls.append(kw) or Context())
        with patch.dict(os.environ, {'VIP_PROCESSOR_URL': 'https://processor.example/api/bot/vip-payments',
                                     'VIP_PROCESSOR_SECRET': 'test-only'}):
            self.assertFalse(await self.inbox.try_process_vip_payment(1))
            self.assertEqual(client.post.call_args.kwargs['headers'], {'Authorization': 'Bearer test-only'})
            self.assertFalse(calls[0]['follow_redirects'])
            client.post.return_value.status_code = 200
            self.assertFalse(await self.inbox.try_process_vip_payment(1))
            receipt_id = self.inbox.record_vip_payment(self.message, 999)
            self.matching_ledger(receipt_id)
            self.assertTrue(await self.inbox.try_process_vip_payment(receipt_id))
            for url in ['http://processor.example', 'https://user:pass@processor.example', 'https://processor.example?secret=x']:
                os.environ['VIP_PROCESSOR_URL'] = url
                self.assertFalse(await self.inbox.try_process_vip_payment(1))

    async def test_webhook_outer_handler_storage_failure_500_and_gems_dispatch(self):
        # Execute the actual outer handler AST with isolated transport adapters.
        tree = ast.parse((ROOT / 'api/bot/webhook.py').read_text(encoding='utf-8'))
        handler = next(n for n in tree.body if isinstance(n, ast.AsyncFunctionDef) and n.name == 'catch_all')
        handler.decorator_list = []
        session = types.SimpleNamespace(close=AsyncMock())
        dispatcher = types.SimpleNamespace(feed_update=AsyncMock())
        receive = self.inbox.receive_vip_payment
        class Response:
            def __init__(self, body, status_code): self.status_code = status_code
        scope = dict(asyncio=__import__('asyncio'), read_bounded_webhook_json=AsyncMock(return_value={}), Request=object, hmac=__import__('hmac'), TELEGRAM_WEBHOOK_SECRET='webhook-only',
                     TELEGRAM_BOT_TOKEN='999:test', Bot=lambda **kw: types.SimpleNamespace(id=999, session=session),
                     Update=lambda **kw: types.SimpleNamespace(message=self.message), dp=dispatcher,
                     receive_vip_payment=receive, record_stars_payment=lambda *a: None,
                     report_stars_payment=AsyncMock(), JSONResponse=Response,
                     logger=types.SimpleNamespace(error=lambda *a: None, exception=lambda *a: None, warning=lambda *a: None))
        exec(compile(ast.Module(body=[handler], type_ignores=[]), '<actual-webhook>', 'exec'), scope)
        request = types.SimpleNamespace(method='POST', headers={'x-telegram-bot-api-secret-token': 'webhook-only'},
                                        json=AsyncMock(return_value={}))
        with patch.object(self.inbox, 'turso_query_one', side_effect=RuntimeError('storage down')):
            result = await scope['catch_all'](request, '')
            self.assertEqual(result.status_code, 500)
            dispatcher.feed_update.assert_not_awaited()
        with patch.object(self.inbox, 'try_process_vip_payment', AsyncMock(return_value=False)):
            self.assertEqual(await scope['catch_all'](request, ''), {'status': 'ok'})
            self.assertEqual(self.query('SELECT status FROM vip_payment_inbox', [])['status'], 'pending')
        self.message.successful_payment.invoice_payload = 'gem_purchase_0'
        self.assertEqual(await scope['catch_all'](request, ''), {'status': 'ok'})
        dispatcher.feed_update.assert_awaited_once()

    def test_other_economic_branches_unchanged(self):
        before = subprocess.check_output(['git', 'show', 'HEAD:api/bot/telegrabot.py'], cwd=ROOT).decode('utf-8')
        after = (ROOT / 'api/bot/telegrabot.py').read_text(encoding='utf-8')
        # H3 intentionally replaces Stars issuance, checkout and confirmation.
        # Compare unrelated handlers structurally, not a removed Stars marker.
        def functions(source):
            return {node.name: node for node in ast.parse(source).body
                    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}

        previous = functions(before)
        current = functions(after)
        h3_handlers = {'process_purchase', 'process_pre_checkout', 'process_successful_payment'}
        router_handlers = {name for name, node in previous.items()
                           if any(isinstance(decorator, ast.Call)
                                  and isinstance(decorator.func, ast.Attribute)
                                  and isinstance(decorator.func.value, ast.Name)
                                  and decorator.func.value.id == 'router'
                                  for decorator in node.decorator_list)}
        unrelated_handlers = router_handlers - h3_handlers - {'cmd_shop'}
        class TechnicalChanges(ast.NodeTransformer):
            def visit_AsyncFunctionDef(self,node):
                node.decorator_list=[]
                return self.generic_visit(node)
            def visit_Call(self,node):
                if isinstance(node.func,ast.Attribute) and isinstance(node.func.value,ast.Name) and node.func.value.id=='logger':
                    node.args=[ast.Constant(value='technical_log')];node.keywords=[]
                return self.generic_visit(node)
            def visit_Await(self,node):
                c=node.value
                if isinstance(c,ast.Call) and isinstance(c.func,ast.Attribute) and isinstance(c.func.value,ast.Name) and c.func.value.id=='asyncio' and c.func.attr=='to_thread':
                    return ast.Call(func=c.args[0],args=c.args[1:],keywords=c.keywords)
                return self.generic_visit(node)
        for name in unrelated_handlers:
            previous[name]=TechnicalChanges().visit(previous[name]);current[name]=TechnicalChanges().visit(current[name])
        self.assertTrue(unrelated_handlers)
        for name in sorted(unrelated_handlers):
            with self.subTest(handler=name):
                self.assertIn(name, current)
                self.assertEqual(ast.dump(previous[name]), ast.dump(current[name]))

        # VIP delegation is inside the changed Stars handler: protect that
        # branch explicitly while allowing the non-VIP H3 implementation.
        def vip_branch(handler):
            return next(node for node in handler.body if isinstance(node, ast.If)
                        and isinstance(node.test, ast.Call)
                        and isinstance(node.test.func, ast.Attribute)
                        and node.test.func.attr == 'startswith'
                        and node.test.args
                        and isinstance(node.test.args[0], ast.Constant)
                        and node.test.args[0].value == 'vip_sub_')

        self.assertEqual(ast.dump(vip_branch(previous['process_successful_payment'])),
                         ast.dump(vip_branch(current['process_successful_payment'])))

        # BL05 intentionally changes TON checking and subscription orchestration.
        # Preserve exact comparison of the other backend routes; their economic
        # branch protection above remains independent of those authorized changes.
        def without_stars_boundary(source):
            return source.replace(
                b"import { TON_DIGITAL_PURCHASES_ENABLED } from '@/lib/digital-purchase-policy'\n", b'', 1,
            ).replace(
                b"    if (!TON_DIGITAL_PURCHASES_ENABLED) {\n"
                b"      return NextResponse.json({ error: 'stars_required' }, { status: 403 })\n"
                b"    }\n", b'', 1,
            )

        for file in ['app/api/create-crypto-invoice/route.ts',
                     'app/api/bot/vip-payments/route.ts']:
            with self.subTest(file=file):
                original = subprocess.check_output(['git', 'show', f'HEAD:{file}'], cwd=ROOT)
                # Normalize checkout line endings only (Windows vs Git blobs).
                original = original.replace(b'\r\n', b'\n')
                current = (ROOT / file).read_bytes().replace(b'\r\n', b'\n')
                if file == 'app/api/create-crypto-invoice/route.ts':
                    original, current = map(without_stars_boundary, (original, current))
                self.assertEqual(original, current)

    def test_http_turso_adapter_insert_returning_and_errors(self):
        # Exercise the real adapter's decoding and error propagation, not only
        # sqlite3's RETURNING support. Fake HTTP transport is intentionally local.
        spec = importlib.util.spec_from_file_location('adapter', ROOT / 'api/bot/turso_client.py')
        adapter = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ, {'TURSO_DATABASE_URL': 'libsql://local.invalid', 'TURSO_AUTH_TOKEN': 'test-only'}):
            spec.loader.exec_module(adapter)
        result = {'results': [{'type': 'ok', 'response': {'type': 'execute', 'result': {
            'cols': [{'name': 'id'}], 'rows': [[{'type': 'integer', 'value': '7'}]]}}}]}
        class Context:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def post(self, *args, **kw): return types.SimpleNamespace(status_code=200, json=lambda: result)
        self.fake_http.Client = lambda **kw: Context()
        self.assertEqual(adapter.turso_query_one('INSERT INTO example VALUES (1) RETURNING id'), {'id': 7})
        result['results'] = [{'type': 'error', 'error': {'message': 'synthetic-storage-failure'}}]
        with self.assertRaisesRegex(RuntimeError, 'db_statement_unconfirmed'):
            adapter.turso_query_one('INSERT INTO example VALUES (1) RETURNING id')


if __name__ == '__main__':
    unittest.main()
