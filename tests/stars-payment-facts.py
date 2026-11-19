"""Offline tests of real AST-extracted functions. No bot imports, .env or network."""
import ast
import builtins
import inspect
import socket
import types
import unittest
from pathlib import Path
from typing import Optional
from unittest.mock import AsyncMock, Mock, patch

ROOT = Path(__file__).resolve().parent.parent
NAMES = {'calc_final_gems', '_call_gem_processor', 'record_star_purchase',
         'process_successful_payment', 'StarPurchaseTransientError'}
CATALOGUES = {'STAR_PACKAGES', 'MESSAGE_PACKAGES', 'HYBRID_PACKAGES'}


def forbidden(*args, **kwargs):
    raise AssertionError('Offline boundary violated')


def harness():
    tree = ast.parse((ROOT / 'api/bot/telegrabot.py').read_text(encoding='utf-8'))
    nodes, found = [], set()
    scope = {
        'Optional': Optional, 'Bot': object, 'Message': object, 'logger': Mock(),
        'time':types.SimpleNamespace(monotonic=lambda:0),'GEM_PROCESSOR_TIMEOUT': 20.0, 'GEM_PROCESSOR_ATTEMPTS': 3,
        'MINI_APP_URL': 'https://offline.invalid',
        'os': types.SimpleNamespace(getenv=lambda *a: 'synthetic-secret'),
        'asyncio': types.SimpleNamespace(sleep=AsyncMock()),
        'httpx': types.SimpleNamespace(AsyncClient=forbidden),
        '_notify_verified_commission': AsyncMock(),
        'has_prior_purchase': AsyncMock(return_value=False),
        'get_user': AsyncMock(return_value={'language': 'es'}),
        'get_main_keyboard': lambda lang: None,
    }
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id in CATALOGUES:
                    scope[target.id] = ast.literal_eval(node.value)
                    found.add(target.id)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and node.name in NAMES:
            node.decorator_list = []
            nodes.append(node)
            found.add(node.name)
    assert found == NAMES | CATALOGUES, ('Missing definitions', found)
    for node in nodes:
        loads = {n.id for n in ast.walk(node) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load)}
        local = {n.id for n in ast.walk(node) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}
        local |= {n.arg for n in ast.walk(node) if isinstance(n, ast.arg)}
        local |= {n.name for n in ast.walk(node) if isinstance(n, ast.ExceptHandler) and n.name}
        local |= {a.asname or a.name for n in ast.walk(node) if isinstance(n, ast.ImportFrom) for a in n.names}
        missing = loads - local - set(scope) - found - set(vars(builtins))
        assert not missing, (node.name, 'Unmocked dependencies', missing)
    exec(compile(ast.Module(body=nodes, type_ignores=[]), '<actual-stars-functions>', 'exec'), scope)
    return scope


def package_cases(scope):
    for prefix, name, kind in [('gem_purchase_', 'STAR_PACKAGES', 'gems'),
                               ('message_purchase_', 'MESSAGE_PACKAGES', 'messages'),
                               ('hybrid_purchase_', 'HYBRID_PACKAGES', 'hybrid')]:
        for index, pkg in enumerate(scope[name]):
            yield prefix + str(index), pkg, kind


def message(payload, amount, currency='XTR'):
    return types.SimpleNamespace(from_user=types.SimpleNamespace(id=123),
        successful_payment=types.SimpleNamespace(invoice_payload=payload,
            telegram_payment_charge_id='synthetic-charge', total_amount=amount, currency=currency),
        bot=types.SimpleNamespace(id=999), answer=AsyncMock())


def response(status, body=None, error=None):
    def decode():
        if error is not None:
            raise error
        return body
    return types.SimpleNamespace(status_code=status, json=decode)


def transport(scope, outcomes):
    client = types.SimpleNamespace(post=AsyncMock(side_effect=outcomes))
    class Context:
        async def __aenter__(self):
            return client
        async def __aexit__(self, *args):
            return False
    factory = Mock(side_effect=lambda **kwargs: Context())
    scope['httpx'] = types.SimpleNamespace(AsyncClient=factory)
    return client, factory


class FactsTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        for name in ['socket.socket.connect', 'socket.socket.connect_ex', 'socket.create_connection']:
            blocker = patch(name, side_effect=forbidden)
            blocker.start()
            self.addCleanup(blocker.stop)

    def test_harness_dependencies_and_network_guard(self):
        scope = harness()
        self.assertTrue(all(callable(scope[name]) for name in NAMES))
        self.assertEqual(len(list(package_cases(scope))), 11)
        with self.assertRaisesRegex(AssertionError, 'Offline boundary'):
            socket.create_connection(('offline.invalid', 443))
        with self.assertRaisesRegex(AssertionError, 'Offline boundary'):
            scope['httpx'].AsyncClient()

    async def test_h1_original_amount_is_not_catalogue_price(self):
        for payload, pkg, _ in package_cases(harness()):
            for delta in [-1, 1]:
                with self.subTest(payload=payload, delta=delta):
                    scope = harness()
                    processor = AsyncMock(return_value={'status': 'rejected'})
                    scope['_call_gem_processor'] = processor
                    paid = pkg['stars'] + delta
                    await scope['process_successful_payment'](message(payload, paid))
                    self.assertEqual(processor.await_count, 1)
                    self.assertEqual(processor.await_args.args[0]['total_amount'], paid,
                                     'H1: original Telegram amount replaced')

    async def test_h2_original_currency_is_not_xtr_constant(self):
        for payload, pkg, _ in package_cases(harness()):
            with self.subTest(payload=payload):
                scope = harness()
                processor = AsyncMock(return_value={'status': 'rejected'})
                scope['_call_gem_processor'] = processor
                await scope['process_successful_payment'](message(payload, pkg['stars'], 'USD'))
                self.assertEqual(processor.await_count, 1)
                self.assertEqual(processor.await_args.args[0]['currency'], 'USD',
                                 'H2: original Telegram currency replaced')

    def test_currency_is_required_keyword_only(self):
        parameter = inspect.signature(harness()['record_star_purchase']).parameters.get('currency')
        self.assertIsNotNone(parameter, 'Required currency parameter is missing')
        self.assertEqual(parameter.kind, inspect.Parameter.KEYWORD_ONLY)
        self.assertIs(parameter.default, inspect.Parameter.empty)

    async def test_correct_payments_preserve_facts_benefits_and_notification(self):
        for payload, pkg, kind in package_cases(harness()):
            with self.subTest(payload=payload):
                scope = harness()
                processor = AsyncMock(return_value={'status': 'applied',
                    'gems_added': scope['calc_final_gems'](pkg) if kind == 'gems' else pkg.get('gems', 0),
                    'messages_added': pkg.get('messages', 0),
                    'is_hybrid': kind == 'hybrid', 'is_messages': kind == 'messages'})
                scope['_call_gem_processor'] = processor
                msg = message(payload, pkg['stars'])
                await scope['process_successful_payment'](msg)
                self.assertEqual(processor.await_args.args[0], {
                    'provider': 'stars', 'telegram_id': '123', 'telegram_charge_id': 'synthetic-charge',
                    'invoice_payload': payload, 'currency': 'XTR', 'total_amount': pkg['stars']})
                text = msg.answer.await_args.args[0]
                self.assertIn('Compra exitosa', text)
                gems = scope['calc_final_gems'](pkg) if kind == 'gems' else pkg.get('gems', 0)
                if gems:
                    self.assertIn(f'*{gems} gemas*', text)
                if pkg.get('messages', 0):
                    self.assertIn(f"*{pkg['messages']} mensajes", text)
                scope['_notify_verified_commission'].assert_awaited_once()

    async def test_non_applied_states_never_send_success(self):
        for status in ['duplicate', 'conflict', 'rejected', 'review_required', 'unknown']:
            with self.subTest(status=status):
                scope = harness()
                scope['_call_gem_processor'] = AsyncMock(return_value={'status': status})
                payload, pkg, _ = next(package_cases(scope))
                msg = message(payload, pkg['stars'])
                await scope['process_successful_payment'](msg)
                self.assertNotIn('Compra exitosa', msg.answer.await_args.args[0])
                scope['_notify_verified_commission'].assert_not_awaited()

    async def test_rejection_message_does_not_claim_durable_review(self):
        scope = harness()
        scope['_call_gem_processor'] = AsyncMock(return_value={'status': 'rejected'})
        payload, pkg, _ = next(package_cases(scope))
        msg = message(payload, pkg['stars'])
        await scope['process_successful_payment'](msg)
        self.assertNotIn('figura en revisión', msg.answer.await_args.args[0])
        self.assertIn('synthetic-charge', msg.answer.await_args.args[0])

    async def test_uncertain_message_avoids_claiming_credit_failed(self):
        scope = harness()
        scope['_call_gem_processor'] = AsyncMock(side_effect=scope['StarPurchaseTransientError']('timeout'))
        payload, pkg, _ = next(package_cases(scope))
        msg = message(payload, pkg['stars'])
        await scope['process_successful_payment'](msg)
        self.assertIn('confirmar', msg.answer.await_args.args[0])
        self.assertIn('synthetic-charge', msg.answer.await_args.args[0])

    async def test_uncertain_diagnostic_minimizes_payment_details(self):
        scope = harness()
        scope['_call_gem_processor'] = AsyncMock(side_effect=scope['StarPurchaseTransientError']('timeout'))
        payload, pkg, _ = next(package_cases(scope))
        await scope['process_successful_payment'](message(payload, pkg['stars'], 'USD'))
        diagnostic = str(scope['logger'].critical.call_args)
        for value in ['synthetic-charge', payload, str(pkg['stars']), 'USD']:
            self.assertNotIn(value, diagnostic)

    async def test_vip_delegation_is_unchanged(self):
        scope = harness()
        scope['_call_gem_processor'] = AsyncMock()
        receive = AsyncMock()
        with patch.dict('sys.modules', {'vip_inbox': types.SimpleNamespace(receive_vip_payment=receive)}):
            msg = message('vip_sub_weekly_123_synthetic', 1)
            await scope['process_successful_payment'](msg)
        receive.assert_awaited_once_with(msg, 999)
        scope['_call_gem_processor'].assert_not_awaited()

    async def test_http_terminal_status_contract(self):
        for code, expected in [(400, 'rejected'), (401, 'rejected'), (404, 'rejected'), (409, 'conflict')]:
            with self.subTest(code=code):
                scope = harness()
                client, factory = transport(scope, [response(code, {'reason': 'purchase_mismatch'})])
                result = await scope['_call_gem_processor']({'total_amount': 1, 'currency': 'USD'})
                self.assertEqual(result['status'], expected)
                self.assertEqual(result['http_status'], code)
                if code == 409:
                    self.assertEqual(result['reason'], 'purchase_mismatch')
                self.assertEqual(client.post.await_count, 1)
                scope['asyncio'].sleep.assert_not_awaited()
                factory.assert_called_once_with(timeout=8.0, follow_redirects=False)

    async def test_http_400_preserves_known_economic_reason(self):
        for reason in ['amount_mismatch', 'invalid_currency']:
            with self.subTest(reason=reason):
                scope = harness()
                transport(scope, [response(400, {'status': 'rejected', 'reason': reason})])
                result = await scope['_call_gem_processor']({})
                self.assertEqual(result.get('reason'), reason)

    async def test_http_400_does_not_echo_unknown_or_malformed_body(self):
        for item in [response(400, {'reason': 'untrusted-secret'}), response(400, []),
                     response(400, error=ValueError('invalid JSON'))]:
            scope = harness()
            transport(scope, [item])
            result = await scope['_call_gem_processor']({})
            self.assertEqual(result['status'], 'rejected')
            self.assertNotIn('untrusted-secret', str(result))

    async def test_http_retries_keep_facts_auth_and_waits(self):
        for label, first in [('503', response(503)), ('timeout', TimeoutError('offline timeout')),
                             ('invalid JSON', response(200, error=ValueError('invalid JSON')))]:
            with self.subTest(first=label):
                scope = harness()
                client, factory = transport(scope, [first, response(200, {'status': 'applied'})])
                facts = {'total_amount': 17, 'currency': 'USD', 'telegram_charge_id': 'same-charge'}
                self.assertEqual((await scope['_call_gem_processor'](facts))['status'], 'applied')
                self.assertEqual(client.post.await_count, 2)
                scope['asyncio'].sleep.assert_not_awaited()
                self.assertEqual(factory.call_count, 2)
                for call in factory.call_args_list:
                    self.assertEqual(call.kwargs, {'timeout': 8.0, 'follow_redirects': False})
                for call in client.post.await_args_list:
                    self.assertEqual(call.args[0], 'https://offline.invalid/api/bot/gem-payments')
                    self.assertEqual(call.kwargs['json'], facts)
                    self.assertEqual(call.kwargs['headers']['Authorization'], 'Bearer synthetic-secret')

    async def test_retry_exhaustion_and_missing_secret(self):
        scope = harness()
        client, factory = transport(scope, [response(503), response(503), response(503)])
        with self.assertRaises(scope['StarPurchaseTransientError']):
            await scope['_call_gem_processor']({})
        self.assertEqual(client.post.await_count, 3)
        scope['asyncio'].sleep.assert_not_awaited()
        scope['os'] = types.SimpleNamespace(getenv=lambda *args: '')
        factory.reset_mock()
        with self.assertRaises(scope['StarPurchaseTransientError']):
            await scope['_call_gem_processor']({})
        factory.assert_not_called()

    async def test_h3_unknown_and_legacy_references_forward_original_facts(self):
        for payload in ['unknown_reference', 'gem_purchase_999', 'stars_v1_' + 'a' * 32]:
            scope = harness()
            processor = AsyncMock(return_value={'status': 'review_required'})
            scope['_call_gem_processor'] = processor
            msg = message(payload, 777, 'USD')
            await scope['process_successful_payment'](msg)
            self.assertEqual(processor.await_args.args[0], {
                'provider': 'stars', 'telegram_id': '123',
                'telegram_charge_id': 'synthetic-charge', 'invoice_payload': payload,
                'total_amount': 777, 'currency': 'USD'})
            self.assertNotIn('Compra exitosa', msg.answer.await_args.args[0])

    async def test_h3_confirmation_uses_server_benefits(self):
        scope = harness()
        scope['STAR_PACKAGES'].clear()
        scope['_call_gem_processor'] = AsyncMock(return_value={'status': 'applied',
            'gems_added': 4321, 'messages_added': 765, 'is_hybrid': True})
        msg = message('stars_v1_' + 'a' * 32, 777)
        await scope['process_successful_payment'](msg)
        self.assertIn('4321', msg.answer.await_args.args[0])
        self.assertIn('765', msg.answer.await_args.args[0])

    async def test_h3_precheckout_fails_closed_and_vip_is_unchanged(self):
        tree = ast.parse((ROOT / 'api/bot/telegrabot.py').read_text(encoding='utf-8'))
        node = next(n for n in tree.body if isinstance(n, ast.AsyncFunctionDef)
                    and n.name == 'process_pre_checkout')
        node.decorator_list = []
        service = AsyncMock(side_effect=RuntimeError('offline'))
        scope = {'PreCheckoutQuery': object, '_call_stars_invoice_service': service}
        exec(compile(ast.Module(body=[node], type_ignores=[]), '<actual-checkout>', 'exec'), scope)
        query = types.SimpleNamespace(invoice_payload='stars_v1_' + 'a' * 32,
            bot=types.SimpleNamespace(id=999), from_user=types.SimpleNamespace(id=123),
            currency='XTR', total_amount=777, answer=AsyncMock())
        await scope['process_pre_checkout'](query)
        self.assertFalse(query.answer.await_args.kwargs['ok'])
        service.reset_mock()
        query.invoice_payload = 'vip_sub_weekly_123_synthetic'
        validator = AsyncMock()
        with patch.dict('sys.modules', {'vip_inbox':types.SimpleNamespace(validate_vip_precheckout=validator)}):
            await scope['process_pre_checkout'](query)
            self.assertTrue(query.answer.await_args.kwargs['ok'])
            validator.assert_awaited_once_with(query)
            validator.side_effect=RuntimeError('unverified')
            await scope['process_pre_checkout'](query)
            self.assertFalse(query.answer.await_args.kwargs['ok'])
        service.assert_not_awaited()


if __name__ == '__main__':
    unittest.main(verbosity=2)