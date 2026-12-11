"""BL13: real helper/callback AST with disposable SQLite; no network, dotenv or bot SDK."""
import ast
import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import importlib.util
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch
ROOT = Path(__file__).resolve().parents[1]
class Fixture:
    def __init__(self):
        self.directory = tempfile.TemporaryDirectory(prefix='bl13-python-',dir=ROOT / '.local-test-tmp')
        self.file = Path(self.directory.name) / 'fixture.sqlite'
        self.statements, self.fail_update, self.lose_commit, self.guard_hook = [], False, False, None
        with closing(self.open()) as db:
            db.executescript("""CREATE TABLE users(telegram_id TEXT PRIMARY KEY, age_verified,age_verified_at TEXT,
              gender TEXT,interested_in TEXT,onboarding_complete,updated_at TEXT,language TEXT,
              pending_referral_code TEXT,gems INTEGER DEFAULT10,bonus_gems INTEGER DEFAULT0);
              INSERT INTO users(telegram_id,age_verified,onboarding_complete,updated_at,language) VALUES('1',0,0,'original','es');""".replace('DEFAULT10','DEFAULT 10').replace('DEFAULT0','DEFAULT 0'))
        fixture = self
        class Tx:
            def __enter__(self):
                self.db=fixture.open();self.db.execute('BEGIN IMMEDIATE');return self
            def query_one(self,sql,args=None,required_columns=None):
                fixture.statements.append(sql)
                row=self.db.execute(sql,args or []).fetchone()
                result=dict(row) if row is not None else None
                if result is not None and not set(required_columns or ()).issubset(result):
                    raise RuntimeError('incomplete_result')
                return result
            def execute(self,sql,args=None):
                fixture.statements.append(sql)
                if fixture.fail_update:
                    raise RuntimeError('synthetic_update_failure')
                if fixture.guard_hook:
                    hook=fixture.guard_hook;fixture.guard_hook=None;hook(self.db)
                return {'affected_row_count':self.db.execute(sql,args or []).rowcount}
            def __exit__(self,kind,error,tb):
                try:
                    self.db.execute('ROLLBACK' if kind or fixture.lose_commit == 'rollback' else 'COMMIT')
                    if kind is None and fixture.lose_commit:
                        fixture.lose_commit=False
                        raise RuntimeError('registration_commit_uncertain')
                finally:
                    self.db.close()
                return False
        self.Tx=Tx
        spec=importlib.util.spec_from_file_location('bl13_python_onboarding',ROOT/'api/bot/onboarding_state.py')
        self.module=importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules,{'turso_client':SimpleNamespace(turso_write_transaction=Tx, turso_query_one=self.read_one)}):
            spec.loader.exec_module(self.module)
    def open(self):
        db=sqlite3.connect(self.file,isolation_level=None,timeout=10)
        db.row_factory=sqlite3.Row
        return db
    def row(self):
        with closing(self.open()) as db:
            return dict(db.execute("SELECT * FROM users WHERE telegram_id='1'").fetchone())
    def read_one(self, sql, args):
        with closing(self.open()) as db:
            row = db.execute(sql, args).fetchone()
            return dict(row) if row is not None else None
    def seed(self,**values):
        with closing(self.open()) as db:
            db.execute('UPDATE users SET '+','.join(k+'=?' for k in values)+" WHERE telegram_id='1'",list(values.values()))
    def updates(self):
        return [sql for sql in self.statements if sql.lstrip().upper().startswith('UPDATE')]
    def close(self):
        self.directory.cleanup()
class StateAndTransactions(unittest.TestCase):
    def setUp(self):
        self.h=Fixture();self.addCleanup(self.h.close);self.api=self.h.module
    def test_real_state_not_flag_alone_and_strict_values(self):
        for user,next_step in [({},'age'),({'age_verified':'0'},'age'),({'age_verified':1,'gender':'MALE'},'gender'),
            ({'age_verified':1,'gender':'male','interested_in':'women','onboarding_complete':1},'interest'),
            ({'age_verified':1,'gender':'male','interested_in':'both','onboarding_complete':0},'interest')]:
            with self.subTest(user=user):
                self.assertEqual(self.api.onboarding_state(user),{'complete':False,'next':next_step})
        for flag in (True,1,'1'):
            self.assertEqual(self.api.onboarding_state(dict(age_verified=flag,gender='female',interested_in='both',onboarding_complete=flag)),{'complete':True,'next':None})
    def test_out_of_order_and_invalid_actions_never_update(self):
        for step,value in [('age',False),('gender','female'),('interest','both'),('gender',' MALE'),('interest','female '),('interest',True),('other','male')]:
            with self.subTest(step=step,value=value):
                with self.assertRaises((RuntimeError,ValueError)):
                    self.api.advance_onboarding('1',step,value)
        self.assertEqual(self.h.updates(),[])
        self.assertEqual(self.h.row()['gems'],10)
    def test_order_and_interest_complete_share_one_conditional_update(self):
        self.assertEqual(self.api.advance_onboarding('1','age',True)['state']['next'],'gender')
        self.assertEqual(self.api.advance_onboarding('1','gender','male')['state']['next'],'interest')
        before=len(self.h.updates())
        result=self.api.advance_onboarding('1','interest','both')
        self.assertTrue(result['state']['complete'])
        self.assertEqual(len(self.h.updates()),before+1)
        sql=self.h.updates()[-1]
        self.assertIn('interested_in=?,onboarding_complete=1',sql)
        self.assertIn("age_verified IN (1,'1')",sql)
        self.assertIn("gender IN ('male','female')",sql)
        self.assertEqual((self.h.row()['gems'],self.h.row()['bonus_gems']),(10,0))
    def test_replays_preserve_age_marker_and_do_not_rewrite_complete(self):
        self.h.seed(age_verified='1',age_verified_at='historical-marker',gender='male',interested_in='both',onboarding_complete='1')
        for step,value in [('age',True),('gender','male'),('interest','both')]:
            self.assertFalse(self.api.advance_onboarding('1',step,value)['changed'])
        self.assertEqual(self.h.updates(),[])
        self.assertEqual(self.h.row()['age_verified_at'],'historical-marker')
    def test_valid_preferences_without_complete_require_explicit_interest(self):
        self.h.seed(age_verified=1,gender='male',interested_in='female',onboarding_complete=0)
        self.assertFalse(self.api.advance_onboarding('1','gender','male')['state']['complete'])
        self.assertEqual(self.h.row()['onboarding_complete'],0)
        self.assertTrue(self.api.advance_onboarding('1','interest','female')['state']['complete'])
    def test_gender_can_be_edited_after_age_including_partial_and_complete_profiles(self):
        for complete,interest in [(0,None),(1,'both')]:
            self.h.seed(age_verified=1,gender='male',interested_in=interest,onboarding_complete=complete)
            result=self.api.advance_onboarding('1','gender','female')
            self.assertEqual(result['user']['gender'],'female')
            self.assertEqual(result['user']['onboarding_complete'],complete)
            self.assertEqual(result['user']['interested_in'],interest)
            self.assertEqual(self.h.row()['gems'],10)
    def test_update_error_rolls_back_without_false_complete(self):
        self.h.seed(age_verified=1,gender='male');self.h.fail_update=True
        with self.assertRaisesRegex(RuntimeError,'synthetic_update_failure'):
            self.api.advance_onboarding('1','interest','both')
        self.assertEqual((self.h.row()['interested_in'],self.h.row()['onboarding_complete']),(None,0))
    def test_sql_preconditions_detect_changed_age_and_gender_and_rollback(self):
        for column,value in [('age_verified',0),('gender','invalid')]:
            self.h.seed(age_verified=1,gender='male',interested_in=None,onboarding_complete=0)
            self.h.guard_hook=lambda db,column=column,value=value:db.execute('UPDATE users SET '+column+'=?',[value])
            with self.assertRaisesRegex(RuntimeError,'transition_not_confirmed'):
                self.api.advance_onboarding('1','interest','both')
            self.assertEqual((self.h.row()['age_verified'],self.h.row()['gender']),(1,'male'))
            self.assertEqual(self.h.row()['onboarding_complete'],0)
    def test_lost_commit_acknowledgement_recovers_the_persisted_transition_without_rewriting(self):
        self.h.seed(age_verified=1,gender='male');self.h.lose_commit=True
        result=self.api.advance_onboarding('1','interest','both')
        self.assertTrue(result['state']['complete'])
        self.assertFalse(result['was_complete'])
        self.assertFalse(self.api.advance_onboarding('1','interest','both')['changed'])
        self.assertEqual(len(self.h.updates()),1)
    def test_uncertain_commit_without_matching_persisted_state_does_not_advance(self):
        self.h.seed(age_verified=1,gender='male');self.h.lose_commit='rollback'
        with self.assertRaisesRegex(RuntimeError,'registration_commit_uncertain'):
            self.api.advance_onboarding('1','interest','both')
        self.assertEqual(self.api.onboarding_state(self.h.row())['next'],'interest')
        self.assertEqual(len(self.h.updates()),1)
    def test_two_physical_connections_confirm_once_and_recover_identical_snapshot(self):
        self.h.seed(age_verified=1,gender='male');barrier=threading.Barrier(2)
        def run():
            barrier.wait(timeout=5)
            return self.api.advance_onboarding('1','interest','both')
        with ThreadPoolExecutor(max_workers=2) as workers:
            results=list(workers.map(lambda _:run(),range(2)))
        self.assertEqual(sum(x['changed'] for x in results),1)
        self.assertTrue(all(x['state']['complete'] for x in results))
        self.assertEqual(len(self.h.updates()),1)
        self.assertEqual(self.h.row()['gems'],10)
class BotCallbacks(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        import re
        from typing import Optional
        from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

        class Message:
            def __init__(self, kind='private'):
                self.chat = SimpleNamespace(type=kind)
                self.from_user = SimpleNamespace(id=1, language_code='es')
                self.answer = AsyncMock()

        class Keyboard:
            def button(self, **options):
                self.options = options

            def as_markup(self):
                return self.options

        source = ast.parse((ROOT/'api/bot/telegrabot.py').read_text(encoding='utf-8'))
        self.functions = {node.name for node in source.body if isinstance(node,(ast.FunctionDef,ast.AsyncFunctionDef))}
        wanted = {'cmd_start', 'onboarding_link', 'send_registration_link', 'redirect_legacy_onboarding',
                  'send_mini_app_message', 'balance_lines', 'cmd_balance'}
        nodes = [node for node in source.body if isinstance(node,(ast.FunctionDef,ast.AsyncFunctionDef)) and node.name in wanted]
        for node in nodes:
            node.decorator_list = []
        self.ns = dict(re=re, Optional=Optional, parse_qsl=parse_qsl, urlencode=urlencode, urlsplit=urlsplit, urlunsplit=urlunsplit,
                       Message=Message, CallbackQuery=object, CommandObject=object, InlineKeyboardMarkup=object,
                       InlineKeyboardBuilder=Keyboard, WebAppInfo=lambda **kw:kw, MINI_APP_URL='https://app.invalid/?entry=bot',
                       get_user=AsyncMock(return_value=None), update_last_active=AsyncMock(), detect_language=lambda lang:'es',
                       onboarding_state=lambda user:{'complete':user.get('onboarding_complete')==1},
                       REFERRAL_MESSAGES=15)
        exec(compile(ast.Module(body=nodes,type_ignores=[]),'bot_callbacks','exec'),self.ns)
        self.message = Message()

    async def test_old_start_link_opens_app_with_the_same_invitation_without_creating_an_account(self):
        await self.ns['cmd_start'](self.message,SimpleNamespace(args='Invite_123'))
        btn = self.message.answer.await_args.kwargs['reply_markup']
        self.assertEqual(btn['web_app']['url'],'https://app.invalid/?entry=bot&invite=Invite_123')
        self.ns['update_last_active'].assert_not_awaited()
        self.assertFalse({'on_age_confirm','on_age_decline','on_gender_select','on_interest_select','create_user_immediately'} & self.functions)

    async def test_invalid_argument_cannot_modify_the_app_url(self):
        await self.ns['cmd_start'](self.message,SimpleNamespace(args='bad&other=value'))
        btn = self.message.answer.await_args.kwargs['reply_markup']
        self.assertEqual(btn['web_app']['url'],'https://app.invalid/?entry=bot')

    async def test_partial_profile_is_sent_to_app_and_legacy_callbacks_no_longer_write(self):
        self.ns['get_user'].return_value = {'onboarding_complete':0,'language':'en','gender':'female'}
        await self.ns['cmd_start'](self.message)
        self.assertIn('resume registration',self.message.answer.await_args.args[0])
        cb = SimpleNamespace(answer=AsyncMock(),message=self.message,from_user=self.message.from_user)
        await self.ns['redirect_legacy_onboarding'](cb)
        cb.answer.assert_awaited_once()
        self.assertIn('registro',self.message.answer.await_args.args[0])
        self.ns['get_user'].assert_awaited_once()

    async def test_registered_start_uses_persisted_balance_and_keeps_immediate_access(self):
        self.ns['get_user'].return_value = {'onboarding_complete':1,'language':'en','gems':14,'bonus_gems':7}
        await self.ns['cmd_start'](self.message)
        message = self.message.answer.await_args
        self.assertIn('Paid Gems: *14*',message.args[0])
        self.assertIn('Chat Messages: *7*',message.args[0])
        self.assertEqual(message.kwargs['reply_markup']['text'],'Open Mini App')

    async def test_absent_balance_does_not_render_a_zero_balance(self):
        await self.ns['cmd_balance'](self.message)
        self.assertNotIn('*0*',self.message.answer.await_args.args[0])
class TursoTransactionCompatibility(unittest.TestCase):
    def test_real_bl04_stream_confirms_snapshot_and_replay_after_lost_commit(self):
        spec=importlib.util.spec_from_file_location('bl04_wire_reused',ROOT/'tests/registration-referrals-python.test.py')
        wire_module=importlib.util.module_from_spec(spec);spec.loader.exec_module(wire_module)
        wire=wire_module.Wire();self.addCleanup(wire.db.close)
        wire.db.executescript("""CREATE TABLE users(telegram_id TEXT PRIMARY KEY,age_verified INTEGER,
          age_verified_at TEXT,gender TEXT,interested_in TEXT,onboarding_complete INTEGER,updated_at TEXT,
          language TEXT,pending_referral_code TEXT,gems INTEGER);
          INSERT INTO users VALUES('1',1,'original-age','male',NULL,0,'original','es',NULL,10);""")
        class Client:
            def __init__(self, **kwargs):
                wire.baton=None
            def __enter__(self):
                return self
            def __exit__(self, *args):
                self.close()
            def post(self, *args, **kwargs):
                return wire.post(*args, **kwargs)
            def close(self):
                wire.close()
        with patch.dict(__import__('os').environ,{'TURSO_DATABASE_URL':'libsql://local.invalid','TURSO_AUTH_TOKEN':'synthetic'},clear=True),patch.dict(sys.modules,{'httpx':SimpleNamespace(Client=Client)}):
            spec=importlib.util.spec_from_file_location('real_bl04_turso',ROOT/'api/bot/turso_client.py')
            turso=importlib.util.module_from_spec(spec);spec.loader.exec_module(turso)
            spec=importlib.util.spec_from_file_location('onboarding_with_real_bl04',ROOT/'api/bot/onboarding_state.py')
            api=importlib.util.module_from_spec(spec)
            with patch.dict(sys.modules,{'turso_client':turso}):spec.loader.exec_module(api)
            wire.lost_commit=True
            result=api.advance_onboarding('1','interest','both')
            self.assertTrue(result['state']['complete'])
            self.assertTrue(result['changed'])
            self.assertFalse(api.advance_onboarding('1','interest','both')['changed'])
            self.assertEqual(result['user']['age_verified_at'],'original-age')
            self.assertEqual(wire.db.execute('SELECT gems FROM users').fetchone()[0],10)
            self.assertEqual(sum(sql.startswith('UPDATE users SET interested_in') for sql in wire.calls),1)
            self.assertIn('BEGIN IMMEDIATE',wire.calls)
            self.assertIn('COMMIT',wire.calls)
if __name__=='__main__':unittest.main()
