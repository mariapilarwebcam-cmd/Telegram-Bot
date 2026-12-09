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
        self.h=Fixture();self.addCleanup(self.h.close)
        source=ast.parse((ROOT/'api/bot/telegrabot.py').read_text(encoding='utf-8'))
        wanted={'route_onboarding_state','on_age_confirm','on_gender_select','on_interest_select','cmd_start',
                'send_mini_app_message','balance_lines','cmd_balance'}
        nodes=[n for n in source.body if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)) and n.name in wanted]
        for node in nodes:node.decorator_list=[]
        self.ns={'asyncio':asyncio,'Message':object,'CallbackQuery':object,'CommandObject':object,'Optional':__import__('typing').Optional,
          'onboarding_state':self.h.module.onboarding_state,'advance_onboarding':self.h.module.advance_onboarding,
          'logger':SimpleNamespace(warning=lambda *a:None,error=lambda *a:None),
          'get_user':AsyncMock(side_effect=lambda owner:self.h.read_one("SELECT * FROM users WHERE telegram_id=?",[str(owner)])),
          'create_user_immediately':AsyncMock(),
          'update_last_active':AsyncMock(),'detect_language':lambda x:'es',
          'apply_pending_referral':AsyncMock(return_value=True),
          'send_age_warning':AsyncMock(),'send_gender_question':AsyncMock(),'send_interest_question':AsyncMock(),
          'get_main_keyboard':lambda lang:lang,'REFERRAL_MESSAGES':15}
        exec(compile(ast.Module(body=nodes,type_ignores=[]),'bot_callbacks','exec'),self.ns)
        self.ns['send_mini_app_message']=AsyncMock(wraps=self.ns['send_mini_app_message'])
        self.message=SimpleNamespace(bot=object(),delete=AsyncMock(),answer=AsyncMock(),from_user=SimpleNamespace(id=999))
        self.callback=SimpleNamespace(from_user=SimpleNamespace(id=1,username='test',first_name='Test',language_code='es'),
          message=self.message,bot=self.message.bot,answer=AsyncMock(),data='interest_both')
    async def test_out_of_order_callback_never_writes_or_claims_success(self):
        await self.ns['on_interest_select'](self.callback)
        self.assertEqual(self.h.updates(),[])
        self.ns['update_last_active'].assert_not_awaited()
        self.ns['send_mini_app_message'].assert_not_awaited()
        self.assertTrue(self.callback.answer.await_args.kwargs['show_alert'])
    async def test_callback_write_failure_does_not_announce_completion(self):
        self.h.seed(age_verified=1,gender='male');self.h.fail_update=True
        await self.ns['on_interest_select'](self.callback)
        self.ns['send_mini_app_message'].assert_not_awaited()
        self.ns['update_last_active'].assert_not_awaited()
        self.assertEqual(self.h.row()['onboarding_complete'],0)
    async def test_success_uses_committed_snapshot_and_next_state(self):
        self.h.seed(age_verified=1,gender='male',gems=0,bonus_gems=10)
        await self.ns['on_interest_select'](self.callback)
        self.assertEqual(self.h.row()['onboarding_complete'],1)
        self.ns['send_mini_app_message'].assert_awaited_once_with(self.message,1,'es',is_new_user=True)
        self.ns['get_user'].assert_awaited_once_with(1)
        welcome=self.message.answer.await_args.args[0]
        self.assertIn('Gemas de Pago: *0*',welcome)
        self.assertIn('Mensajes de Chat: *10*',welcome)
        self.ns['send_age_warning'].assert_not_awaited()
    async def test_bot_start_creates_free_messages_once_and_resumes_at_the_pending_step(self):
        with closing(self.h.open()) as db:
            db.executescript("""
                DELETE FROM users;
                CREATE TABLE telegram_ids_seen(telegram_id TEXT PRIMARY KEY);
                ALTER TABLE users ADD COLUMN username TEXT;
                ALTER TABLE users ADD COLUMN first_name TEXT;
                ALTER TABLE users ADD COLUMN purchased_gems INTEGER;
                ALTER TABLE users ADD COLUMN referral_code TEXT;
                ALTER TABLE users ADD COLUMN referred_by TEXT;
                ALTER TABLE users ADD COLUMN total_referrals INTEGER;
                ALTER TABLE users ADD COLUMN paying_referrals_count INTEGER;
                ALTER TABLE users ADD COLUMN hook_messages_remaining INTEGER;
                ALTER TABLE users ADD COLUMN hook_used INTEGER;
                ALTER TABLE users ADD COLUMN last_active TEXT;
                ALTER TABLE users ADD COLUMN photo_tokens INTEGER;
                ALTER TABLE users ADD COLUMN photo_tokens_at TEXT;
            """)
        spec=importlib.util.spec_from_file_location('bl13_bot_registration',ROOT/'api/bot/registration_referrals.py')
        registration=importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules,{'turso_client':SimpleNamespace(turso_write_transaction=self.h.Tx)}):
            spec.loader.exec_module(registration)
        self.ns['create_user_immediately'].side_effect=lambda owner,username,name,lang,pending_referral_code: (
            registration.create_registered_user(owner,username,name,lang,'SYNTHETIC',pending_referral_code)
        )
        user_message=SimpleNamespace(from_user=self.callback.from_user,answer=AsyncMock())
        await self.ns['cmd_start'](user_message)
        self.ns['send_age_warning'].assert_awaited_once()
        await self.ns['on_age_confirm'](self.callback)
        await self.ns['cmd_start'](user_message)
        self.assertEqual(self.ns['send_gender_question'].await_count,2)
        self.callback.data='gender_male'
        await self.ns['on_gender_select'](self.callback)
        self.callback.data='interest_both'
        await self.ns['on_interest_select'](self.callback)
        await self.ns['cmd_start'](user_message)
        self.ns['create_user_immediately'].assert_awaited_once()
        user=self.h.row()
        self.assertEqual((user['onboarding_complete'],user['gems'],user['purchased_gems'],user['bonus_gems']), (1,0,0,10))
        self.assertEqual(self.h.read_one('SELECT COUNT(*) AS n FROM telegram_ids_seen',[])['n'],1)
        self.assertIn('Mensajes de Chat: *10*',user_message.answer.await_args.args[0])
    async def test_start_balance_and_completed_callback_read_the_same_mini_app_user(self):
        self.h.seed(age_verified=1,gender='male',interested_in='both',onboarding_complete=1,
                    language='en',gems=27,bonus_gems=43)
        user_message=SimpleNamespace(from_user=self.callback.from_user,answer=AsyncMock())
        await self.ns['cmd_start'](user_message)
        await self.ns['cmd_balance'](user_message)
        await self.ns['on_interest_select'](self.callback)
        for call in [*user_message.answer.await_args_list,self.message.answer.await_args]:
            self.assertIn('Paid Gems: *27*',call.args[0])
            self.assertIn('Chat Messages: *43*',call.args[0])
        self.assertTrue(all(call.args==(1,) for call in self.ns['get_user'].await_args_list))
        self.ns['create_user_immediately'].assert_not_awaited()
        self.assertEqual((self.h.row()['gems'],self.h.row()['bonus_gems']),(27,43))
    async def test_absent_balance_does_not_render_a_zero_balance(self):
        self.ns['get_user'].return_value=None
        self.ns['get_user'].side_effect=None
        await self.ns['send_mini_app_message'](self.message,1,'es')
        text=self.message.answer.await_args.args[0]
        self.assertIn('/start',text)
        self.assertNotIn('Gemas de Pago:',text)
        self.assertNotIn('Mensajes de Chat:',text)
    async def test_complete_profile_edits_do_not_repeat_new_account_welcome(self):
        self.h.seed(age_verified=1,gender='male',interested_in='female',onboarding_complete=1)
        await self.ns['on_interest_select'](self.callback)
        self.assertFalse(self.ns['send_mini_app_message'].await_args.kwargs['is_new_user'])
        self.assertEqual(self.h.row()['gems'],10)
    async def test_start_routes_actual_historical_fields_without_inventing_completion(self):
        self.message.from_user=self.callback.from_user
        for age,gender,interest,complete,next_step in [(0,'male','both',1,'age'),(1,'MALE','both',1,'gender'),(1,'male','invalid',1,'interest'),(1,'male','both',0,'interest')]:
            self.h.seed(age_verified=age,gender=gender,interested_in=interest,onboarding_complete=complete)
            for name in ('send_age_warning','send_gender_question','send_interest_question','send_mini_app_message'):self.ns[name].reset_mock()
            await self.ns['cmd_start'](self.message)
            self.ns[{'age':'send_age_warning','gender':'send_gender_question','interest':'send_interest_question'}[next_step]].assert_awaited_once()
            self.ns['send_mini_app_message'].assert_not_awaited()
            self.assertEqual(self.h.row()['onboarding_complete'],complete)
        self.assertEqual(self.h.updates(),[])
        self.ns['create_user_immediately'].assert_not_awaited()
    async def test_age_confirmation_preserves_pending_referral_recovery_and_snapshot(self):
        self.h.seed(pending_referral_code='existing-code')
        self.callback.data='age_confirm'
        await self.ns['on_age_confirm'](self.callback)
        self.assertEqual(self.h.row()['age_verified'],1)
        self.ns['apply_pending_referral'].assert_awaited_once_with(1,'existing-code',bot=self.message.bot)
        self.ns['send_gender_question'].assert_awaited_once()
        self.assertEqual(self.h.row()['gems'],10)
    async def test_new_user_reaches_mini_app_when_acknowledgements_are_lost(self):
        self.h.seed(pending_referral_code='existing-code')
        event_loop_thread = threading.get_ident()
        transitions = []
        def advance(owner, step, value):
            transitions.append((step, threading.get_ident()))
            return self.h.module.advance_onboarding(owner, step, value)
        self.ns['advance_onboarding'] = advance
        def attribute(*args, **kwargs):
            self.h.seed(pending_referral_code=None)
            return True
        self.ns['apply_pending_referral'].side_effect = attribute
        for step, value, prompt in [
            ('age_confirm', 'age_confirm', 'send_gender_question'),
            ('gender_select', 'gender_female', 'send_interest_question'),
            ('interest_select', 'interest_both', 'send_mini_app_message'),
        ]:
            self.h.lose_commit=True
            self.callback.data=value
            await self.ns['on_'+step](self.callback)
            self.callback.answer.assert_awaited_with('\u2705')
            self.ns[prompt].assert_awaited_once()
        self.assertEqual([step for step, _ in transitions], ['age', 'gender', 'interest'])
        self.assertTrue(all(thread != event_loop_thread for _, thread in transitions))
        self.ns['apply_pending_referral'].assert_awaited_once_with(1,'existing-code',bot=self.message.bot)
        self.assertTrue(self.ns['send_mini_app_message'].await_args.kwargs['is_new_user'])
        user = self.h.row()
        self.assertEqual((user['age_verified'],user['gender'],user['interested_in'],user['onboarding_complete']), (1,'female','both',1))
        self.assertEqual((user['gems'],user['bonus_gems']), (10,0))
        self.assertEqual(len(self.h.updates()),3)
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
