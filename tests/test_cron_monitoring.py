"""Focused Python Healthchecks tests. Transport is simulated; no real services."""
import ast
import asyncio
from contextlib import asynccontextmanager
import importlib
import io
import logging
import os
from pathlib import Path
import sys
import time
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from api import cron_monitor as monitor

KEY = 'synthetic_ping_key_123456789'
ENV = {'CRON_MONITORING_ENABLED': 'true', 'VERCEL_ENV': 'production',
       'HEALTHCHECKS_PING_KEY': KEY, 'CRON_SECRET': 'synthetic_cron'}


def request(slug='referral-notifications', **changes):
    r = SimpleNamespace(method='GET',
                        url=SimpleNamespace(path=monitor._PATHS[slug], query=''),
                        headers={'authorization': 'Bearer synthetic_cron',
                                 'user-agent': 'vercel-cron/1.0'})
    for name, value in changes.items():
        setattr(r, name, value)
    return r


class Content:
    def __init__(self, body=b'OK', hanging=False):
        self.body, self.hanging = body, hanging

    async def read(self, count):
        if self.hanging:
            await asyncio.Event().wait()
        part, self.body = self.body[:count], self.body[count:]
        return part


class Transport:
    """A simulated aiohttp session records only local calls; never opens sockets."""
    def __init__(self, status=200, body=b'OK', error=None, hanging=False):
        self.status, self.body, self.error, self.hanging = status, body, error, hanging
        self.calls = []
        self.events = []
        self.closed = 0
        self.timeouts = []

    def session(self, **kwargs):
        outer = self
        outer.timeouts.append(kwargs['timeout'].total)

        class Session:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                outer.closed += 1

            def post(self, url, **options):
                outer.calls.append((url, options))
                outer.events.append('network')

                class Response:
                    status = outer.status
                    content = Content(outer.body, outer.hanging)

                    async def __aenter__(self):
                        if outer.error:
                            raise outer.error
                        return self

                    async def __aexit__(self, *_args):
                        pass
                return Response()
        return Session()


class Response:
    def __init__(self, body, status_code=200):
        self.body, self.status_code = body, status_code


def isolated_handler(file, name, extra):
    tree = ast.parse((ROOT / file).read_text(encoding='utf-8'))
    node = next(n for n in tree.body if isinstance(n, ast.AsyncFunctionDef) and n.name == name)
    node.decorator_list = [d for d in node.decorator_list
                           if isinstance(d, ast.Call) and isinstance(d.func, ast.Name)
                           and d.func.id == 'monitor_cron']
    namespace = {'Request': object, 'os': os, 'asyncio': asyncio,
                 'hmac': importlib.import_module('hmac'),
                 'monitor_cron': monitor.monitor_cron, 'cron_result': monitor.cron_result,
                 'JSONResponse': Response, 'logger': MagicMock(), **extra}
    exec(compile(ast.fix_missing_locations(ast.Module(body=[node], type_ignores=[])),
                 file, 'exec'), namespace)
    return namespace[name]


class MonitorTransportTests(unittest.IsolatedAsyncioTestCase):
    async def test_one_terminal_success_after_business_and_no_payload(self):
        transport = Transport()
        result = object()
        calls = []

        @monitor.monitor_cron('referral-notifications')
        async def handler(_request):
            calls.append('business')
            self.assertEqual(transport.calls, [])
            monitor.cron_result(True)
            return result

        with patch.dict(os.environ, ENV, clear=True), patch.object(
                monitor.aiohttp, 'ClientSession', side_effect=transport.session):
            self.assertIs(await handler(request()), result)
        self.assertEqual(calls, ['business'])
        self.assertEqual(len(transport.calls), 1)
        url, options = transport.calls[0]
        self.assertEqual(url, 'https://hc-ping.com/' + KEY + '/referral-notifications')
        self.assertEqual(options, {'data': b'', 'allow_redirects': False})
        self.assertEqual(transport.timeouts, [1.0])
        self.assertEqual(transport.closed, 1)

    async def test_false_is_sticky_and_http200_does_not_override_logic(self):
        transport = Transport()

        @monitor.monitor_cron('support-recover')
        async def handler(_request):
            monitor.cron_result(False)
            monitor.cron_result(True)
            return Response({'processed': 1})

        with patch.dict(os.environ, ENV, clear=True), patch.object(
                monitor.aiohttp, 'ClientSession', side_effect=transport.session):
            response = await handler(request('support-recover'))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(transport.calls[0][0],
                         'https://hc-ping.com/' + KEY + '/support-recover/fail')

    async def test_no_report_is_failure_and_exception_is_preserved(self):
        transport = Transport()
        original = RuntimeError('business_failure')

        @monitor.monitor_cron('support-recover')
        async def handler(_request):
            raise original

        with patch.dict(os.environ, ENV, clear=True), patch.object(
                monitor.aiohttp, 'ClientSession', side_effect=transport.session):
            with self.assertRaises(RuntimeError) as raised:
                await handler(request('support-recover'))
        self.assertIs(raised.exception, original)
        self.assertEqual(len(transport.calls), 1)
        self.assertTrue(transport.calls[0][0].endswith('/fail'))

    async def test_preview_manual_invalid_config_and_auth_never_send(self):
        cases = [
            ({'CRON_MONITORING_ENABLED': 'false'}, None),
            ({'CRON_MONITORING_ENABLED': ''}, None),
            ({'VERCEL_ENV': 'preview'}, None),
            ({'VERCEL_ENV': 'development'}, None),
            ({'HEALTHCHECKS_PING_KEY': ''}, None),
            ({'HEALTHCHECKS_PING_KEY': 'https://evil.invalid/key'}, None),
            ({'HEALTHCHECKS_PING_KEY': 'x' * 129}, None),
            ({'CRON_SECRET': ''}, None),
            ({}, {'method': 'POST'}),
            ({}, {'url': SimpleNamespace(path='/recover', query='')}),
            ({}, {'url': SimpleNamespace(path=monitor._PATHS['support-recover'], query='manual=1')}),
            ({}, {'headers': {'authorization': 'Bearer synthetic_cron', 'user-agent': 'browser'}}),
            ({}, {'headers': {'authorization': 'Bearer wrong', 'user-agent': 'vercel-cron/1.0'}}),
        ]
        for changed_env, changed_request in cases:
            with self.subTest(env=changed_env, request=changed_request):
                count = 0

                @monitor.monitor_cron('support-recover')
                async def handler(_request):
                    nonlocal count
                    count += 1
                    monitor.cron_result(True)
                    return {'processed': 0}

                with patch.dict(os.environ, {**ENV, **changed_env}, clear=True), patch.object(
                        monitor.aiohttp, 'ClientSession') as session:
                    self.assertEqual(await handler(request('support-recover', **(changed_request or {}))),
                                     {'processed': 0})
                session.assert_not_called()
                self.assertEqual(count, 1)

    async def test_non200_and_http200_ignored_or_oversized_bodies_are_not_accepted(self):
        for status, body in [(500, b'error'), (302, b'OK'), (200, b'OK (not found)'),
                             (200, b'OK (rate limited)'), (200, b'OK\n'), (200, b'x' * 10000)]:
            with self.subTest(status=status, body=body[:30]):
                transport = Transport(status=status, body=body)
                with patch.object(monitor.aiohttp, 'ClientSession', side_effect=transport.session):
                    self.assertFalse(await monitor._send('https://hc-ping.com/' + KEY + '/support-recover', True))
                self.assertEqual(len(transport.calls), 1)
                self.assertEqual(transport.closed, 1)

    async def test_timeout_includes_response_body_and_does_not_retry(self):
        transport = Transport(hanging=True)
        started = time.monotonic()
        with patch.object(monitor.aiohttp, 'ClientSession', side_effect=transport.session):
            self.assertFalse(await asyncio.wait_for(
                monitor._send('https://hc-ping.com/' + KEY + '/support-recover', True), 1.4))
        self.assertGreaterEqual(time.monotonic() - started, .9)
        self.assertEqual(len(transport.calls), 1)
        self.assertEqual(transport.closed, 1)

    async def test_monitor_errors_never_change_business_or_log_private_url(self):
        for error in [OSError('https://hc-ping.com/' + KEY), asyncio.CancelledError()]:
            transport = Transport(error=error)
            stream = io.StringIO()
            handler_log = logging.StreamHandler(stream)
            logging.getLogger().addHandler(handler_log)
            business = []

            @monitor.monitor_cron('support-recover')
            async def handler(_request):
                business.append('committed_once')
                monitor.cron_result(True)
                return Response({'processed': 1})

            try:
                with patch.dict(os.environ, ENV, clear=True), patch.object(
                        monitor.aiohttp, 'ClientSession', side_effect=transport.session):
                    response = await handler(request('support-recover'))
            finally:
                logging.getLogger().removeHandler(handler_log)
            self.assertEqual(response.body, {'processed': 1})
            self.assertEqual(business, ['committed_once'])
            self.assertEqual(len(transport.calls), 1)
            self.assertNotIn(KEY, stream.getvalue())
            self.assertNotIn('hc-ping.com', stream.getvalue())

    async def test_contextvars_isolate_concurrent_invocations(self):
        transport = Transport()

        @monitor.monitor_cron('support-recover')
        async def handler(_request, ok):
            monitor.cron_result(ok)
            await asyncio.sleep(0)
            return {'processed': 0}

        with patch.dict(os.environ, ENV, clear=True), patch.object(
                monitor.aiohttp, 'ClientSession', side_effect=transport.session):
            await asyncio.gather(handler(request('support-recover'), True),
                                 handler(request('support-recover'), False))
        urls = [url for url, _ in transport.calls]
        self.assertEqual(len(urls), 2)
        self.assertEqual(sum(url.endswith('/fail') for url in urls), 1)


class PythonHandlerTests(unittest.IsolatedAsyncioTestCase):
    async def test_real_referral_handler_classifies_logic_after_bot_close(self):
        for summary, raises, expected_status, success in [
            ({'processed': 0, 'failed': 0, 'error': None, 'skipped_reason': None}, False, 200, True),
            ({'processed': 1, 'failed': 1, 'error': None}, False, 200, False),
            ({'processed': 1, 'failed': 0, 'skipped': 1, 'error': None}, False, 200, False),
            ({'processed': 1, 'failed': 0, 'truncated': True, 'error': None}, False, 200, False),
            ({'failed': 0, 'error': 'unconfirmed'}, False, 503, False),
            ({'failed': 0, 'error': None, 'skipped_reason': 'disabled'}, False, 200, False),
            ({}, True, 503, False),
        ]:
            with self.subTest(summary=summary, raises=raises):
                transport = Transport()
                bot = SimpleNamespace(session=SimpleNamespace(timeout=None, close=AsyncMock()))
                sweep = AsyncMock(return_value=summary, side_effect=RuntimeError('sweep') if raises else None)
                handler = isolated_handler('api/bot/cron_referral_notifications.py',
                                           'run_referral_notifications_cron',
                                           {'Bot': MagicMock(return_value=bot),
                                            'CRON_SECRET': 'synthetic_cron',
                                            'TELEGRAM_BOT_TOKEN': 'synthetic',
                                            'sweep_referral_notifications': sweep})
                send = monitor._send

                async def after_close(destination, ok):
                    bot.session.close.assert_awaited_once()
                    return await send(destination, ok)

                with patch.dict(os.environ, ENV, clear=True), patch.object(
                        monitor.aiohttp, 'ClientSession', side_effect=transport.session), patch.object(
                        monitor, '_send', side_effect=after_close):
                    response = await handler(request())
                self.assertEqual(response.status_code, expected_status)
                self.assertEqual(len(transport.calls), 1)
                self.assertEqual(transport.calls[0][0].endswith('/fail'), not success)
                sweep.assert_awaited_once_with(bot)

    async def test_real_support_handler_uses_committed_observation_not_processed(self):
        module = importlib.import_module('api.support.recovery')
        for ok in [True, False]:
            with self.subTest(ok=ok):
                transport = Transport()
                bot = SimpleNamespace(session=SimpleNamespace(timeout=None, close=AsyncMock()))

                async def sweep(passed_bot, on_outcome):
                    self.assertIs(passed_bot, bot)
                    on_outcome(ok)
                    return {'processed': 1}

                handler = isolated_handler('api/support/webhook.py', 'recover_support_batch',
                                           {'Bot': MagicMock(return_value=bot),
                                            'SUPPORT_BOT_TOKEN': 'synthetic',
                                            'HTTPException': RuntimeError})
                send = monitor._send

                async def after_close(destination, success):
                    bot.session.close.assert_awaited_once()
                    return await send(destination, success)

                with patch.dict(os.environ, ENV, clear=True), patch.object(
                        module, 'sweep_support', side_effect=sweep), patch.object(
                        monitor.aiohttp, 'ClientSession', side_effect=transport.session), patch.object(
                        monitor, '_send', side_effect=after_close):
                    response = await handler(request('support-recover'))
                self.assertEqual(response, {'processed': 1})
                self.assertEqual(len(transport.calls), 1)
                self.assertEqual(transport.calls[0][0].endswith('/fail'), not ok)


class Transactions:
    def __init__(self, candidates=()):
        self.active = 0
        self.queries = []
        self.candidates = list(candidates)
        self.cursor = None
        self.fail_receipt = False

    @asynccontextmanager
    async def transaction(self):
        self.active += 1
        try:
            yield self
        finally:
            self.active -= 1

    async def query(self, sql, args=()):
        self.queries.append((sql, args))
        if sql.startswith('SELECT cursor'):
            return []
        if 'SELECT d.id FROM telegram_delivery_operations' in sql:
            return self.candidates
        if 'INSERT INTO recovery_jobs' in sql:
            self.cursor = list(args)
            return []
        if 'UPDATE telegram_delivery_attempts SET outcome=' in sql and 'finished_at=unixepoch()' in sql and self.fail_receipt:
            raise RuntimeError('commit_unconfirmed')
        return [{'delivery_id': 'delivery'}] if 'RETURNING' in sql else []


class CommittedObserverTests(unittest.IsolatedAsyncioTestCase):
    async def test_real_dispatch_observes_only_after_ack_transaction_closed(self):
        ops = importlib.import_module('api.support.delivery_operations')
        for accepted in [True, False]:
            db, observed = Transactions(), []
            d = {'bot_id': '123', 'target_chat_id': '42', 'method': 'send_message',
                 'step': 'user_ack', 'support_operation_id': None, 'id': 'delivery', 'attempt_count': 1,
                 'lease_token': 'lease', 'fence': 1, 'notification_id': None}
            ack = SimpleNamespace(message_id=10 if accepted else None,
                                  chat=SimpleNamespace(id=42))
            bot = SimpleNamespace(id=123, send_message=AsyncMock(return_value=ack))

            def observe(ok):
                self.assertEqual(db.active, 0)
                self.assertTrue(any('UPDATE telegram_delivery_operations SET state=' in q[0]
                                    for q in db.queries))
                observed.append(ok)

            with patch.object(ops, 'owned', AsyncMock()), patch.object(
                    ops, 'permitted', AsyncMock(return_value=True)):
                self.assertIsNone(await ops.dispatch(db, d, bot, time.monotonic() + 60,
                                                     on_outcome=observe))
            self.assertEqual(observed, [accepted])
            bot.send_message.assert_awaited_once()

    async def test_throwing_observer_cannot_change_committed_dispatch_queries(self):
        ops = importlib.import_module('api.support.delivery_operations')
        d = {'bot_id': '123', 'target_chat_id': '42', 'method': 'send_message',
             'step': 'user_ack', 'support_operation_id': None, 'id': 'delivery', 'attempt_count': 1,
             'lease_token': 'lease', 'fence': 1, 'notification_id': None}
        queries = []

        def broken(_ok):
            raise RuntimeError('monitor_failure')

        for observer in [None, broken]:
            db = Transactions()
            bot = SimpleNamespace(id=123, send_message=AsyncMock(
                return_value=SimpleNamespace(message_id=10, chat=SimpleNamespace(id=42))))
            with patch.object(ops, 'owned', AsyncMock()), patch.object(
                    ops, 'permitted', AsyncMock(return_value=True)):
                self.assertIsNone(await ops.dispatch(db, d, bot, time.monotonic() + 60,
                                                     on_outcome=observer))
            bot.send_message.assert_awaited_once()
            queries.append(db.queries)
        self.assertEqual(queries[0], queries[1])

    async def test_failed_receipt_reports_failure_after_transaction_and_preserves_error(self):
        ops = importlib.import_module('api.support.delivery_operations')
        db, observed = Transactions(), []
        db.fail_receipt = True
        d = {'bot_id': '123', 'target_chat_id': '42', 'method': 'send_message',
             'step': 'user_ack', 'support_operation_id': None, 'id': 'delivery', 'attempt_count': 1,
             'lease_token': 'lease', 'fence': 1, 'notification_id': None}
        bot = SimpleNamespace(id=123, send_message=AsyncMock(
            return_value=SimpleNamespace(message_id=10, chat=SimpleNamespace(id=42))))

        def observe(ok):
            self.assertEqual(db.active, 0)
            observed.append(ok)

        with patch.object(ops, 'owned', AsyncMock()), patch.object(
                ops, 'permitted', AsyncMock(return_value=True)):
            with self.assertRaisesRegex(RuntimeError, 'commit_unconfirmed'):
                await ops.dispatch(db, d, bot, time.monotonic() + 60, on_outcome=observe)
        self.assertEqual(observed, [False])
        bot.send_message.assert_awaited_once()

    async def test_sweep_reports_after_cursor_commit_and_preserves_result(self):
        recovery = importlib.import_module('api.support.recovery')
        for accepted in [True, False]:
            db, observed = Transactions([{'id': 'delivery'}]), []

            async def dispatch(_db, _delivery, _bot, _deadline, on_outcome):
                self.assertEqual(db.active, 0)
                on_outcome(accepted)

            def observe(ok):
                self.assertEqual(db.active, 0)
                self.assertIsNotNone(db.cursor)
                observed.append(ok)

            with patch.object(recovery, 'schema', AsyncMock()), patch.object(
                    recovery, 'recover_expired', AsyncMock()), patch.object(
                    recovery, 'claim', AsyncMock(return_value={'id': 'delivery'})), patch.object(
                    recovery, 'dispatch', side_effect=dispatch):
                result = await recovery.sweep_support(SimpleNamespace(id=123), db,
                                                      on_outcome=observe)
            self.assertEqual(result, {'processed': 1})
            self.assertEqual(observed, [accepted])


if __name__ == '__main__':
    unittest.main()
