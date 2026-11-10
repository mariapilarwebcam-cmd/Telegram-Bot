"""Real aiogram models/router, isolated HTTP, Telegram, Turso and environment."""
import importlib.util
import os
from pathlib import Path
import sys
from types import SimpleNamespace, ModuleType
import unittest
from unittest.mock import AsyncMock, Mock, patch

from aiogram.types import Message, InaccessibleMessage

ROOT = Path(__file__).resolve().parents[1]
ENV = {'STARS_REVIEW_ADMIN_IDS': '42,43', 'STARS_REVIEW_SECRET': 'synthetic-secret',
       'STARS_REVIEW_URL': 'https://offline.invalid/api/bot/stars-review',
       'ADMIN_CHAT_ID': '-100', 'SUPPORT_BOT_TOKEN': '777:synthetic',
       'SUPPORT_WEBHOOK_SECRET': 'synthetic_webhook_secret'}
TOKEN = 'a' * 32


def load(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def message(mid=7, **changes):
    body = {'message_id': mid, 'date': 1700000000,
            'chat': {'id': -100, 'type': 'supergroup', 'title': 'admin'},
            'from_user': {'id': 777, 'is_bot': True, 'first_name': 'support'}}
    body.update(changes)
    return Message(**body)


class ReviewTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, ENV, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)
        self.review = load('review_under_test', 'api/support/stars_review.py')
        self.original = self.review.controls(('Confirmar acreditación', f'sr:c:{TOKEN}'),
                                             ('Cerrar revisión', f'sr:x:{TOKEN}'))
        self.msg = message(reply_markup=self.original)
        self.cb = SimpleNamespace(from_user=SimpleNamespace(id=42, is_bot=False),
                                  message=self.msg, inline_message_id=None,
                                  bot=SimpleNamespace(id=777), data=f'sr:c:{TOKEN}', answer=AsyncMock())
        self.answer = AsyncMock(return_value=message(8))
        self.edit = AsyncMock()
        for name, mock in [('answer', self.answer), ('edit_text', self.edit)]:
            p = patch.object(Message, name, mock)
            p.start()
            self.addCleanup(p.stop)
        self.server = AsyncMock()
        p = patch.object(self.review, 'server_request', self.server)
        p.start()
        self.addCleanup(p.stop)

    async def preflight_failure(self, failure):
        if isinstance(failure, Exception):
            self.server.side_effect = failure
        else:
            self.server.return_value = failure
        await self.review.handle_stars_review(self.cb)
        self.server.assert_awaited_once()
        self.assertEqual(self.server.call_args.args[1]['action'], 'status')
        self.edit.assert_not_awaited()
        self.assertEqual(self.msg.reply_markup, self.original)
        self.assertIn('No se intentó acreditar', self.answer.call_args.args[0])
        self.cb.answer.assert_awaited_once()

    async def test_preflight_unavailable_preserves_controls_without_confirm(self):
        await self.preflight_failure({'status': 'unavailable'})

    async def test_preflight_timeout_preserves_controls_without_confirm(self):
        await self.preflight_failure(TimeoutError('synthetic'))

    async def test_uncertain_and_timeout_confirm_never_retry(self):
        pending = {'status': 'unconfirmed', 'confirmation_state': 'pending', 'diagnosis': 'eligible'}
        for result in ({'status': 'uncertain'}, TimeoutError('synthetic')):
            with self.subTest(result=type(result).__name__):
                self.server.reset_mock()
                self.server.side_effect = [pending, result]
                await self.review.handle_stars_review(self.cb)
                self.assertEqual([c.args[1]['action'] for c in self.server.call_args_list], ['status', 'confirm'])
                markup = self.edit.call_args.kwargs['reply_markup']
                self.assertEqual([b.callback_data for row in markup.inline_keyboard for b in row], [f'sr:s:{TOKEN}'])

    async def test_definitive_results_remove_controls(self):
        for status in ('applied', 'duplicate'):
            self.server.side_effect = [
                {'status': 'unconfirmed', 'confirmation_state': 'pending', 'diagnosis': 'eligible'},
                {'status': status, 'confirmation_result': 'applied'}]
            await self.review.handle_stars_review(self.cb)
            self.assertIsNone(self.edit.call_args.kwargs['reply_markup'])

    async def test_close_is_visual_only(self):
        self.cb.data = f'sr:x:{TOKEN}'
        self.server.return_value = {'status': 'unconfirmed', 'confirmation_state': 'pending'}
        await self.review.handle_stars_review(self.cb)
        self.assertEqual(self.server.call_args.args[1]['action'], 'status')
        self.server.assert_awaited_once()
        self.assertIn('no invalida el token', self.edit.call_args.args[0])
        self.assertIsNone(self.edit.call_args.kwargs['reply_markup'])

    async def test_foreign_token_cannot_change_owner_controls(self):
        for action in ('c', 's', 'x'):
            self.cb.data = f'sr:{action}:{TOKEN}'
            self.server.return_value = {'status': 'blocked', 'reason': 'confirmation_missing'}
            await self.review.handle_stars_review(self.cb)
        self.edit.assert_not_awaited()

    async def test_context_rejections(self):
        cases = [dict(from_user=SimpleNamespace(id=99, is_bot=False)),
                 dict(inline_message_id='inline'),
                 dict(message=message(chat={'id': -200, 'type': 'supergroup', 'title': 'other'})),
                 dict(message=message(from_user={'id': 778, 'is_bot': True, 'first_name': 'other'})),
                 dict(message=message(from_user={'id': 777, 'is_bot': False, 'first_name': 'human'})),
                 dict(message=message(forward_origin={'type': 'hidden_user', 'date': 1700000000, 'sender_user_name': 'x'})),
                 dict(message=InaccessibleMessage(chat=self.msg.chat, message_id=7, date=0)),
                 dict(data='sr:c:bad')]
        for change in cases:
            cb = SimpleNamespace(**{**vars(self.cb), **change})
            await self.review.handle_stars_review(cb)
        self.server.assert_not_awaited()
        self.edit.assert_not_awaited()

    async def test_two_admins_get_separate_message_bound_previews(self):
        self.cb.data = 'sr:p:1'
        self.server.return_value = {'status': 'preview', 'token': TOKEN, 'payment': {},
                                    'benefits': {'gems': 10, 'messages': 0}}
        for admin, mid in [(42, 8), (43, 9)]:
            self.cb.from_user.id = admin
            self.answer.return_value = message(mid)
            await self.review.handle_stars_review(self.cb)
        bodies = [c.args[1] for c in self.server.call_args_list]
        self.assertEqual([(b['admin_id'], b['message_id']) for b in bodies], [('42', '8'), ('43', '9')])
        self.assertTrue(all(set(b) == {'action', 'admin_id', 'chat_id', 'message_id', 'message_bot_id', 'receipt_id'} for b in bodies))
        for row in self.edit.call_args.kwargs['reply_markup'].inline_keyboard:
            for button in row:
                self.assertLessEqual(len(button.callback_data.encode()), 64)

    async def test_blocked_preview_has_no_execution_control(self):
        self.cb.data = 'sr:p:1'
        self.server.return_value = {'status': 'blocked', 'reason': 'historical_evidence'}
        await self.review.handle_stars_review(self.cb)
        buttons = self.edit.call_args.kwargs['reply_markup'].inline_keyboard[0]
        self.assertEqual([b.callback_data for b in buttons], ['sr:r:1'])

    async def test_preview_failure_is_not_commit_uncertainty(self):
        self.cb.data = 'sr:p:1'
        self.server.side_effect = TimeoutError('synthetic')
        await self.review.handle_stars_review(self.cb)
        self.assertIn('No se intentó acreditar', self.edit.call_args.args[0])
        self.assertIsNone(self.edit.call_args.kwargs['reply_markup'])

    async def test_failed_telegram_edit_prevents_economic_request(self):
        self.server.return_value = {'status': 'unconfirmed', 'confirmation_state': 'pending', 'diagnosis': 'eligible'}
        self.edit.side_effect = RuntimeError('telegram unavailable')
        await self.review.handle_stars_review(self.cb)
        self.server.assert_awaited_once()
        self.assertEqual(self.server.call_args.args[1]['action'], 'status')

    async def test_http_adapter_does_not_follow_redirects_or_retry(self):
        # Exercise actual adapter separately from the callback's server stub.
        real = load('review_transport_under_test', 'api/support/stars_review.py')
        response = SimpleNamespace(status=200, json=AsyncMock(return_value={'status': 'unconfirmed'}))
        response_context = Mock()
        response_context.__aenter__ = AsyncMock(return_value=response)
        response_context.__aexit__ = AsyncMock(return_value=False)
        session = Mock()
        session.post.return_value = response_context
        session_context = Mock()
        session_context.__aenter__ = AsyncMock(return_value=session)
        session_context.__aexit__ = AsyncMock(return_value=False)
        with patch.object(real.aiohttp, 'ClientSession', return_value=session_context):
            self.assertEqual((await real.server_request(real.review_configuration(), {'action': 'status'}))['status'], 'unconfirmed')
            session.post.assert_called_once()
            self.assertFalse(session.post.call_args.kwargs['allow_redirects'])
            response.status = 302
            with self.assertRaisesRegex(RuntimeError, 'review_http_failure'):
                await real.server_request(real.review_configuration(), {'action': 'status'})

    def test_url_contract_and_disabled_configuration(self):
        for url in ['http://x/api/bot/stars-review', 'https://a:b@x/api/bot/stars-review',
                    'https://x/api/bot/stars-review?q=1', 'https://x/api/bot/stars-review#x',
                    'https://x/other', 'https://x:bad/api/bot/stars-review']:
            with self.subTest(url=url), patch.dict(os.environ, {'STARS_REVIEW_URL': url}):
                self.assertIsNone(self.review.review_configuration())
        self.assertIsNotNone(self.review.review_configuration())


class RealStartupTests(unittest.IsolatedAsyncioTestCase):
    async def test_real_webhook_import_registers_review_and_normal_support_works(self):
        adapter = ModuleType('turso_client')
        adapter.turso_execute = Mock()
        adapter.turso_query_one = Mock(return_value={'user_id': '123'})
        with (patch.dict(os.environ, ENV, clear=True), patch('dotenv.load_dotenv'),
              patch.object(sys, 'path', sys.path.copy()), patch.dict(sys.modules, {'turso_client': adapter})):
            sys.modules.pop('support_bot', None)
            sys.modules.pop('stars_review', None)
            try:
                webhook = load('real_support_webhook', 'api/support/webhook.py')
                support = sys.modules['support_bot']
                review = sys.modules['stars_review']
                self.assertIn(review.router, support.router.sub_routers)
                self.assertIn(support.router, webhook.dp.sub_routers)
                self.assertTrue(review.router.callback_query.handlers)
                msg = SimpleNamespace(from_user=SimpleNamespace(id=123, full_name='Test'),
                                      bot=SimpleNamespace(send_message=AsyncMock(return_value=SimpleNamespace(message_id=10))),
                                      forward=AsyncMock(return_value=SimpleNamespace(message_id=11)), answer=AsyncMock())
                await support.handle_user_message(msg)
                msg.forward.assert_awaited_once_with(chat_id='-100')
                adapter.turso_execute.assert_called_once()
                reply = SimpleNamespace(reply_to_message=SimpleNamespace(message_id=10),
                                        copy_to=AsyncMock(), reply=AsyncMock())
                await support.handle_admin_reply(reply)
                reply.copy_to.assert_awaited_once_with(chat_id=123)
            finally:
                sys.modules.pop('support_bot', None)
                sys.modules.pop('stars_review', None)


if __name__ == '__main__':
    unittest.main(verbosity=2)