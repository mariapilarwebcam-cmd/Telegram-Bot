"""BL17 local SQLite and real helpers; no .env, HTTP or Telegram services."""
import asyncio
import json
import os
import sqlite3
import tempfile
import time
import unittest
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, patch

from api.support import delivery_operations as ops
from api.support.delivery_db import DeliveryUnavailable
ROOT = Path(__file__).resolve().parents[1]
ENV = {'SUPPORT_BOT_TOKEN': '777:synthetic', 'ADMIN_CHAT_ID': '-100', 'SUPPORT_AGENT_IDS': '42', 'SUPPORT_DELIVERY_OPERATIONS_ENABLED': 'true'}
BASE = """
PRAGMA foreign_keys=ON;
CREATE TABLE support_conversations(id INTEGER PRIMARY KEY AUTOINCREMENT,admin_message_id INTEGER UNIQUE NOT NULL,user_id INTEGER NOT NULL,user_message_id INTEGER NOT NULL,created_at TEXT DEFAULT(datetime('now')));
CREATE TABLE referral_commissions(id INTEGER PRIMARY KEY,referrer_id TEXT,referred_id TEXT,reference TEXT,source TEXT,commission_gems INTEGER);
CREATE TABLE users(telegram_id TEXT PRIMARY KEY,gems INTEGER);
CREATE TABLE gem_transactions(id INTEGER PRIMARY KEY,telegram_id TEXT,amount INTEGER);
INSERT INTO users VALUES('123',10);INSERT INTO gem_transactions VALUES(1,'123',10);
"""
M006 = (ROOT/'migrations/006_referral_commission_notifications.sql').read_text(encoding='utf8')
M027 = (ROOT/'migrations/027_telegram_support_delivery.sql').read_text(encoding='utf8')

class DB:
    def __init__(self, path=':memory:'):
        self.c = sqlite3.connect(path, isolation_level=None)
        self.c.row_factory = sqlite3.Row
        self.c.execute('PRAGMA foreign_keys=ON')
        self.lock = asyncio.Lock()
        self.fail = None
        self.lose_commit = False
    async def query(self, sql, args=()):
        if self.fail and self.fail in sql:
            self.fail = None
            raise RuntimeError('synthetic_db_failure')
        cur = self.c.execute(sql, args)
        return [dict(r) for r in cur.fetchall()] if cur.description else []
    @asynccontextmanager
    async def transaction(self):
        async with self.lock:
            self.c.execute('BEGIN IMMEDIATE')
            try:
                yield self
                self.c.execute('COMMIT')
                if self.lose_commit:
                    self.lose_commit = False
                    raise DeliveryUnavailable('db_result_unconfirmed')
            except BaseException:
                if self.c.in_transaction:
                    self.c.execute('ROLLBACK')
                raise

def message(mid=1, user=123, chat=123, kind='private', reply=None, sender=None, bot=False):
    return NS(from_user=NS(id=user,is_bot=bot),sender_chat=sender,bot=NS(id=777),chat=NS(id=chat,type=kind),message_id=mid,reply_to_message=NS(message_id=reply) if reply else None,content_type='document')

class DeliveryTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.env = patch.dict(os.environ,ENV,clear=True);self.env.start();self.addCleanup(self.env.stop)
        self.limit = patch.object(ops,'throttle',AsyncMock());self.limiter=self.limit.start();self.addCleanup(self.limit.stop)
        self.db = DB();self.addCleanup(self.db.c.close)
        self.db.c.executescript(BASE+M006)
        self.db.c.execute("INSERT INTO referral_commissions VALUES(1,'123','456','old','stars',5)")
        self.db.c.execute("INSERT INTO referral_commission_notifications(referral_commission_id,referrer_id,referred_id,reference,status,attempt_count) VALUES(1,'123','456','old','pending',1)")
        self.db.c.execute('UPDATE referral_notification_state SET min_commission_id=0')
        self.before = tuple(self.db.c.execute('SELECT * FROM referral_commission_notifications').fetchone())
        self.db.c.executescript(M027)
        self.bot = NS(id=777,send_message=AsyncMock(side_effect=lambda **k:NS(message_id=100,chat=NS(id=k['chat_id']))),forward_message=AsyncMock(return_value=NS(message_id=101,chat=NS(id=-100))),copy_message=AsyncMock(return_value=NS(message_id=200)))
    async def register(self, mid=1):
        return await ops.register_message(self.db,message(mid),mid)
    async def row(self,op,step='notice'):
        return await ops.first(self.db,'SELECT * FROM telegram_delivery_operations WHERE support_operation_id=? AND step=?',[op,step])
    async def test_migration_preserves_history_and_economy(self):
        self.assertEqual(self.before,tuple(self.db.c.execute('SELECT * FROM referral_commission_notifications').fetchone()))
        self.assertEqual(self.db.c.execute('SELECT gems FROM users').fetchone()[0],10)
        self.assertEqual(self.db.c.execute('SELECT COUNT(*) FROM gem_transactions').fetchone()[0],1)
        self.assertEqual(self.db.c.execute("SELECT COUNT(*) FROM sqlite_schema WHERE type='table' AND name IN('support_message_operations','telegram_delivery_operations','telegram_delivery_attempts','telegram_delivery_policy')").fetchone()[0],4)
        self.assertEqual(self.db.c.execute('PRAGMA foreign_key_check').fetchall(),[])
    async def test_duplicate_concurrent_registration_is_one_operation(self):
        result=await asyncio.gather(self.register(),self.register())
        self.assertEqual(result[0],result[1]);self.assertEqual(self.db.c.execute('SELECT COUNT(*) FROM telegram_delivery_operations').fetchone()[0],3)
    async def test_duplicate_durable_does_not_use_limiter(self):
        op=await self.register();self.limiter.reset_mock();self.assertEqual(await self.register(),op);self.limiter.assert_not_awaited()
    async def test_disabled_gate_recovers_existing_but_rejects_new(self):
        op=await self.register()
        with patch.dict(os.environ,{'SUPPORT_DELIVERY_OPERATIONS_ENABLED':'false'}):
            self.assertEqual(await self.register(),op)
            with self.assertRaises(DeliveryUnavailable):await self.register(2)
    async def test_intention_conflict(self):
        await self.register();m=message();m.content_type='photo'
        with self.assertRaises(DeliveryUnavailable):await ops.register_message(self.db,m,1)
    async def test_update_collision_rolls_back_all_steps(self):
        await self.register()
        with self.assertRaises(sqlite3.IntegrityError):await ops.register_message(self.db,message(2),1)
        self.assertEqual(self.db.c.execute('SELECT COUNT(*) FROM support_message_operations').fetchone()[0],1)
    async def test_claim_concurrency(self):
        op=await self.register();d=await self.row(op)
        results=await asyncio.gather(ops.claim(self.db,d['id']),ops.claim(self.db,d['id']))
        self.assertEqual(sum(r is not None for r in results),1)
    async def test_delivery_chain_association_and_ack_once(self):
        op=await self.register();await ops.process_support(self.db,op,self.bot);await ops.process_support(self.db,op,self.bot)
        self.assertEqual(self.bot.send_message.await_count,2);self.bot.forward_message.assert_awaited_once()
        root=await ops.first(self.db,'SELECT * FROM support_message_operations WHERE id=?',[op]);self.assertIsNotNone(root['legacy_conversation_id'])
        self.assertEqual((await self.row(op,'user_ack'))['state'],'sent')
    async def test_association_failure_never_confirms_user(self):
        op=await self.register();self.db.fail='INSERT INTO support_conversations'
        with self.assertRaises(RuntimeError):await ops.process_support(self.db,op,self.bot)
        self.assertEqual(self.bot.send_message.await_count,1)
        self.assertEqual((await self.row(op,'forward'))['state'],'claimed')
    async def test_timeout_after_acceptance_never_resends(self):
        op=await self.register();d=await ops.claim(self.db,(await self.row(op))['id'])
        self.bot.send_message.side_effect=TimeoutError()
        await ops.dispatch(self.db,d,self.bot,time.monotonic()+45)
        self.assertEqual((await self.row(op))['state'],'uncertain')
        await ops.process_support(self.db,op,self.bot);self.assertEqual(self.bot.send_message.await_count,1)
    async def test_invalid_ack_is_uncertain(self):
        op=await self.register();d=await ops.claim(self.db,(await self.row(op))['id'])
        self.bot.send_message.side_effect=None;self.bot.send_message.return_value=NS(message_id=1,chat=NS(id=999))
        await ops.dispatch(self.db,d,self.bot,time.monotonic()+45);self.assertEqual((await self.row(op))['state'],'uncertain')
    async def test_lease_expiry_before_start_can_recover(self):
        op=await self.register();d=await ops.claim(self.db,(await self.row(op))['id'])
        self.db.c.execute('UPDATE telegram_delivery_operations SET lease_until=unixepoch()-1 WHERE id=?',[d['id']])
        await ops.recover_expired(self.db);new=await ops.claim(self.db,d['id']);self.assertGreater(new['fence'],d['fence'])
        with self.assertRaises(DeliveryUnavailable):await ops.dispatch(self.db,d,self.bot,time.monotonic()+45)
        self.bot.send_message.assert_not_awaited()
    async def test_expired_started_is_uncertain(self):
        op=await self.register();d=await ops.claim(self.db,(await self.row(op))['id'])
        await self.db.query("UPDATE telegram_delivery_attempts SET outcome='started',started_at=unixepoch() WHERE delivery_id=?",[d['id']])
        self.db.c.execute('UPDATE telegram_delivery_operations SET lease_until=unixepoch()-1 WHERE id=?',[d['id']])
        await ops.recover_expired(self.db);self.assertEqual((await self.row(op))['state'],'uncertain')
    async def test_commit_uncertain_registration_replays(self):
        self.db.lose_commit=True
        with self.assertRaises(DeliveryUnavailable):await self.register()
        op=await self.register();self.assertIsNotNone(op);self.assertEqual(self.db.c.execute('SELECT COUNT(*) FROM support_message_operations').fetchone()[0],1)
    async def test_commit_uncertain_before_http_never_sends(self):
        op=await self.register();d=await ops.claim(self.db,(await self.row(op))['id']);self.db.lose_commit=True
        with self.assertRaises(DeliveryUnavailable):await ops.dispatch(self.db,d,self.bot,time.monotonic()+45)
        self.bot.send_message.assert_not_awaited()
        self.assertEqual(self.db.c.execute('SELECT outcome FROM telegram_delivery_attempts').fetchone()[0],'started')
    async def test_unregistered_support_user_and_no_private_text(self):
        await self.register(2);snapshot=self.db.c.execute('SELECT intent_json FROM support_message_operations').fetchone()[0]
        self.assertNotIn('text',snapshot);self.assertNotIn('file_id',snapshot)
    async def test_agent_reply_only_for_verified_target(self):
        op=await self.register();await ops.process_support(self.db,op,self.bot)
        reply=await ops.register_message(self.db,message(5,42,-100,'supergroup',101),5)
        await ops.process_support(self.db,reply,self.bot);self.bot.copy_message.assert_awaited_once()
        self.assertEqual(self.bot.copy_message.await_args.kwargs['chat_id'],123)
    async def test_agent_revoked_before_dispatch(self):
        op=await self.register();await ops.process_support(self.db,op,self.bot)
        reply=await ops.register_message(self.db,message(5,42,-100,'supergroup',101),5)
        with patch.dict(os.environ,{'SUPPORT_AGENT_IDS':'43'}):await ops.process_support(self.db,reply,self.bot)
        self.bot.copy_message.assert_not_awaited()
    async def test_unauthorized_anonymous_bot_and_cross_chat(self):
        for m in [message(5,43,-100,'supergroup',1),message(5,42,-100,'supergroup',1,sender=NS(id=-100)),message(5,42,-999,'supergroup',1),message(bot=True)]:
            with self.assertRaises(DeliveryUnavailable):await ops.register_message(self.db,m,5)
    async def test_legacy_ambiguous_reply_not_invented(self):
        self.db.c.execute('INSERT INTO support_conversations(admin_message_id,user_id,user_message_id) VALUES(7,123,8)')
        with self.assertRaises(DeliveryUnavailable):await ops.register_message(self.db,message(5,42,-100,'supergroup',8),5)
    async def test_429_persists_backoff(self):
        from aiogram.exceptions import TelegramRetryAfter
        from aiogram.methods import SendMessage
        op=await self.register();d=await ops.claim(self.db,(await self.row(op))['id'])
        self.bot.send_message.side_effect=TelegramRetryAfter(method=SendMessage(chat_id=123,text='synthetic'),message='synthetic',retry_after=120)
        await ops.dispatch(self.db,d,self.bot,time.monotonic()+45);r=await self.row(op)
        self.assertEqual(r['state'],'pending');self.assertGreater(r['next_attempt_at'],time.time()+115);self.assertIsNone(await ops.claim(self.db,d['id']))
    async def test_protected_message_rejection_is_final(self):
        from aiogram.exceptions import TelegramBadRequest
        from aiogram.methods import ForwardMessage
        op=await self.register();self.bot.forward_message.side_effect=TelegramBadRequest(method=ForwardMessage(chat_id=-100,from_chat_id=123,message_id=1),message='protected')
        await ops.process_support(self.db,op,self.bot);self.assertEqual((await self.row(op,'forward'))['state'],'failed');self.assertEqual(self.bot.send_message.await_count,1)
    async def test_identity_and_terminal_receipts_immutable(self):
        op=await self.register();await ops.process_support(self.db,op,self.bot)
        for sql,args in [('UPDATE support_message_operations SET target_user_id=? WHERE id=?',['999',op]),('UPDATE telegram_delivery_operations SET state=? WHERE support_operation_id=?',['pending',op]),('DELETE FROM support_message_operations WHERE id=?',[op])]:
            with self.assertRaises(sqlite3.IntegrityError):self.db.c.execute(sql,args)
    async def test_missing_schema_and_limiter_fail_closed(self):
        self.limiter.side_effect=DeliveryUnavailable('request_control_unavailable')
        with self.assertRaises(DeliveryUnavailable):await self.register()
        self.assertEqual(self.db.c.execute('SELECT COUNT(*) FROM support_message_operations').fetchone()[0],0)
        missing=DB();self.addCleanup(missing.c.close)
        with self.assertRaises(DeliveryUnavailable):await ops.register_message(missing,message(),1)
    async def test_historical_commission_is_not_requeued(self):
        self.assertIsNone(await ops.register_commission(self.db,1,777))
    async def test_new_commission_has_one_durable_delivery(self):
        self.db.c.execute("INSERT INTO referral_commissions VALUES(2,'123','456','new','stars',5)")
        self.db.c.execute("INSERT INTO referral_commission_notifications(referral_commission_id,referrer_id,referred_id,reference) VALUES(2,'123','456','new')")
        d=await ops.register_commission(self.db,2,777);self.assertEqual(d,await ops.register_commission(self.db,2,777))
        row=await ops.claim(self.db,d);await ops.dispatch(self.db,row,self.bot,time.monotonic()+45)
        self.assertEqual(self.db.c.execute('SELECT status FROM referral_commission_notifications WHERE id=2').fetchone()[0],'sent')
        self.assertEqual(self.db.c.execute('SELECT gems FROM users').fetchone()[0],10)

    async def test_schema_guard_removed_fails_closed(self):
        self.db.c.execute('DROP TRIGGER referral_notification_delivery_guard')
        with self.assertRaises(DeliveryUnavailable):await self.register()
        self.bot.send_message.assert_not_awaited()
    async def test_zero_row_start_cannot_call_telegram(self):
        op=await self.register();d=await ops.claim(self.db,(await self.row(op))['id'])
        original=self.db.query
        async def query(sql,args=()):
            if 'UPDATE telegram_delivery_attempts SET outcome=\'started\'' in sql:return []
            return await original(sql,args)
        self.db.query=query
        with self.assertRaises(DeliveryUnavailable):await ops.dispatch(self.db,d,self.bot,time.monotonic()+45)
        self.bot.send_message.assert_not_awaited()
    async def test_unsupported_historical_commission_stays_unmodified(self):
        self.db.c.execute("INSERT INTO referral_commission_notifications(referral_commission_id,referrer_id,referred_id,reference) VALUES(99,'123','456','historical-unlinked')")
        self.assertIsNone(await ops.register_commission(self.db,2,777))
    async def test_new_runtime_notification_replay_and_switch(self):
        from api.bot import notification_delivery as notifier
        self.db.c.execute("INSERT INTO referral_commissions VALUES(2,'123','456','new','stars',5)")
        with patch.object(notifier,'DeliveryDB',return_value=self.db):
            await notifier.notify_commission({'commission_applied':True},456,'new',self.bot)
            self.assertEqual(self.db.c.execute('SELECT COUNT(*) FROM telegram_delivery_operations').fetchone()[0],0)
            with patch.dict(os.environ,{'REFERRAL_DELIVERY_OPERATIONS_ENABLED':'true'}):
                await notifier.notify_commission({'commission_applied':True},456,'new',self.bot)
                await notifier.notify_commission({'commission_applied':True},456,'new',self.bot)
        self.assertEqual(self.bot.send_message.await_count,1)
        self.assertEqual(self.db.c.execute('SELECT gems FROM users').fetchone()[0],10)
    async def test_switch_off_prevents_recovery_send(self):
        self.db.c.execute("INSERT INTO referral_commissions VALUES(2,'123','456','new','stars',5)")
        self.db.c.execute("INSERT INTO referral_commission_notifications(referral_commission_id,referrer_id,referred_id,reference) VALUES(2,'123','456','new')")
        delivery=await ops.register_commission(self.db,2,777)
        self.db.c.execute('UPDATE referral_notification_state SET enabled=0')
        self.assertIsNone(await ops.claim(self.db,delivery));self.bot.send_message.assert_not_awaited()
    async def test_migration_rollback_does_not_modify_existing_records(self):
        db=DB();self.addCleanup(db.c.close);db.c.executescript(BASE+M006)
        before=db.c.execute('SELECT gems FROM users').fetchone()[0]
        db.c.executescript('BEGIN IMMEDIATE;\n'+M027+'\nROLLBACK;')
        self.assertEqual(db.c.execute('SELECT gems FROM users').fetchone()[0],before)
        self.assertIsNone(db.c.execute("SELECT name FROM sqlite_schema WHERE name='telegram_delivery_policy'").fetchone())

    async def test_invalid_ack_sql_and_fractional_attempt_rejected(self):
        op=await self.register();d=await ops.claim(self.db,(await self.row(op))['id'])
        await self.db.query("UPDATE telegram_delivery_attempts SET outcome='started',started_at=unixepoch() WHERE delivery_id=?",[d['id']])
        with self.assertRaises(sqlite3.IntegrityError):self.db.c.execute("UPDATE telegram_delivery_attempts SET outcome='accepted',finished_at=unixepoch(),result_message_id=123,http_code=500 WHERE delivery_id=?",[d['id']])
        with self.assertRaises(sqlite3.IntegrityError):self.db.c.execute('UPDATE telegram_delivery_operations SET attempt_count=1.5 WHERE id=?',[d['id']])
    async def test_review_age_is_read_only_and_no_uncertain_resend(self):
        op=await self.register();d=await ops.claim(self.db,(await self.row(op))['id'])
        self.bot.send_message.side_effect=TimeoutError()
        await ops.dispatch(self.db,d,self.bot,time.monotonic()+45)
        self.db.c.create_function('unixepoch',0,lambda:int(time.time())+31*86400)
        state=await ops.inspect_support(self.db,op,777)
        self.assertEqual(state[0]['state'],'uncertain');self.assertEqual(state[0]['review_due'],1)
        await ops.process_support(self.db,op,self.bot);self.assertEqual(self.bot.send_message.await_count,1)
        with self.assertRaises(DeliveryUnavailable):await ops.inspect_support(self.db,op,888)

    async def test_lost_ack_commit_recovers_chain_without_duplicate_notice(self):
        op=await self.register();calls=[0]
        def accept(**kw):
            calls[0]+=1
            if calls[0]==1:self.db.lose_commit=True
            return NS(message_id=100 if calls[0]==1 else 102,chat=NS(id=kw['chat_id']))
        self.bot.send_message.side_effect=accept
        with self.assertRaises(DeliveryUnavailable):await ops.process_support(self.db,op,self.bot)
        self.assertEqual((await self.row(op))['state'],'sent')
        await ops.process_support(self.db,op,self.bot)
        self.assertEqual(self.bot.send_message.await_count,2);self.bot.forward_message.assert_awaited_once()
    async def test_fifth_confirmed_429_stops_without_sixth_attempt(self):
        from aiogram.exceptions import TelegramRetryAfter
        from aiogram.methods import SendMessage
        now=[int(time.time())];self.db.c.create_function('unixepoch',0,lambda:now[0])
        op=await self.register();delivery=(await self.row(op))['id']
        self.bot.send_message.side_effect=TelegramRetryAfter(method=SendMessage(chat_id=123,text='synthetic'),message='synthetic',retry_after=1)
        for _ in range(5):
            d=await ops.claim(self.db,delivery);self.assertIsNotNone(d)
            await ops.dispatch(self.db,d,self.bot,time.monotonic()+45);now[0]+=3601
        self.assertEqual((await self.row(op))['state'],'failed');self.assertIsNone(await ops.claim(self.db,delivery));self.assertEqual(self.bot.send_message.await_count,5)

    async def test_configured_private_agent_chat_can_reply_to_verified_message(self):
        with patch.dict(os.environ,{'ADMIN_CHAT_ID':'42'}):
            self.bot.forward_message.side_effect=lambda **kw:NS(message_id=101,chat=NS(id=kw['chat_id']))
            op=await self.register();await ops.process_support(self.db,op,self.bot)
            reply=await ops.register_message(self.db,message(5,42,42,'private',101),5)
            root=await ops.first(self.db,'SELECT kind,target_user_id FROM support_message_operations WHERE id=?',[reply])
            self.assertEqual(root,{'kind':'agent','target_user_id':'123'})
            await ops.process_support(self.db,reply,self.bot)
            self.assertEqual(self.bot.copy_message.await_args.kwargs['chat_id'],123)

    async def test_replace_cannot_rewrite_historical_boundary(self):
        self.assertEqual(self.db.c.execute('PRAGMA recursive_triggers').fetchone()[0],0)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.c.execute('INSERT OR REPLACE INTO telegram_delivery_policy(id,version,legacy_notification_max_id,legacy_commission_max_id) VALUES(1,27,0,0)')
        op=await self.register();pending=await self.row(op)
        for table,key,value in [('support_message_operations','id',op),('telegram_delivery_operations','id',pending['id'])]:
            with self.assertRaises(sqlite3.IntegrityError):self.db.c.execute('INSERT OR REPLACE INTO '+table+' SELECT * FROM '+table+' WHERE '+key+'=?',[value])
        d=await ops.claim(self.db,pending['id'])
        with self.assertRaises(sqlite3.IntegrityError):self.db.c.execute('INSERT OR REPLACE INTO telegram_delivery_attempts SELECT * FROM telegram_delivery_attempts WHERE delivery_id=?',[d['id']])


if __name__=='__main__':unittest.main()
