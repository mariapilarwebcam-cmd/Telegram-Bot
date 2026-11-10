"""Real command registration and handler, without app startup, .env, DB or network."""
import ast
from pathlib import Path
from typing import Optional
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock

from aiogram import Router
from aiogram.filters import Command
from aiogram.types import Message

ROOT = Path(__file__).resolve().parents[1]


class PaySupportTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        source = (ROOT / 'api/bot/telegrabot.py').read_text(encoding='utf-8')
        tree = ast.parse(source)
        compile(tree, str(ROOT / 'api/bot/telegrabot.py'), 'exec')
        nodes = [node for node in tree.body
                 if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
                 and node.name in ('detect_language', 'cmd_paysupport')]
        self.assertEqual(len(nodes), 2)
        self.router = Router()
        namespace = {'router': self.router, 'Command': Command,
                     'Message': Message, 'Optional': Optional}
        # No DB, payment helpers, environment or HTTP clients are available.
        exec(compile(ast.Module(body=nodes, type_ignores=[]), '<paysupport>', 'exec'), namespace)
        self.handler = namespace['cmd_paysupport']

    async def reply(self, language='es', sender=True):
        message = SimpleNamespace(
            from_user=SimpleNamespace(language_code=language) if sender else None,
            answer=AsyncMock())
        await self.handler(message)
        message.answer.assert_awaited_once()
        self.assertEqual(message.answer.call_args.kwargs, {'parse_mode': None})
        return message.answer.call_args.args[0]

    async def test_command_registration_and_filter(self):
        handlers = self.router.message.handlers
        self.assertEqual(len(handlers), 1)
        self.assertIs(handlers[0].callback, self.handler)
        command = handlers[0].filters[0].callback
        self.assertIsInstance(command, Command)
        self.assertEqual(command.commands, ('paysupport',))
        message = Message(message_id=1, date=1700000000,
                          chat={'id': 123, 'type': 'private'}, text='/paysupport')
        self.assertTrue(await command(message, bot=SimpleNamespace()))
        self.assertFalse(await command(message.model_copy(update={'text': '/other'}),
                                       bot=SimpleNamespace()))

    async def test_unregistered_spanish_user_gets_safe_instructions(self):
        text = await self.reply('es-ES')
        for fragment in ('@TabooRealmSupport', 'fecha aproximada', 'paquete',
                         'importe en Stars', 'identificador de la transacción',
                         'oculta', 'Nunca envíes', 'contraseñas', 'tokens',
                         'no repitas la compra', 'no realiza reembolsos'):
            self.assertIn(fragment, text)
        self.assertNotIn('/start', text)

    async def test_english_user_gets_safe_instructions(self):
        text = await self.reply('en')
        for fragment in ('@TabooRealmSupport', 'approximate date', 'amount in Stars',
                         'transaction identifier', 'Never send passwords',
                         'do not purchase again', 'does not issue refunds'):
            self.assertIn(fragment, text)

    async def test_missing_language_or_sender_still_answers(self):
        self.assertIn('@TabooRealmSupport', await self.reply(None))
        self.assertIn('@TabooRealmSupport', await self.reply(sender=False))

    async def test_destination_matches_existing_project_support(self):
        settings = (ROOT / 'app/settings/page.tsx').read_text(encoding='utf-8')
        self.assertIn("const SUPPORT_URL = 'https://t.me/TabooRealmSupport'", settings)
        self.assertIn('@TabooRealmSupport', await self.reply())


if __name__ == '__main__':
    unittest.main()