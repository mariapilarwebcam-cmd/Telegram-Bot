"""Real bot AST and HTTP-v2 boundary tests, with all external transports mocked."""
import ast
import asyncio
import json
import os
import time
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock, patch
from api.support.delivery_db import DeliveryDB, DeliveryTransaction, DeliveryUnavailable
from api.support import delivery_operations as ops
ROOT=Path(__file__).resolve().parents[1]

def bot_function(name, scope):
    tree=ast.parse((ROOT/'api/bot/telegrabot.py').read_text(encoding='utf8'))
    fn=next(n for n in tree.body if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)) and n.name==name)
    fn.decorator_list=[]
    exec(compile(ast.Module(body=[fn],type_ignores=[]),'<actual-bot>','exec'),scope)
    return scope[name]

class BotBoundaryTests(unittest.IsolatedAsyncioTestCase):
    async def test_first_purchase_query_valid_and_errors_fail_closed(self):
        import sqlite3
        def query(sql,args):
            c=sqlite3.connect(':memory:')
            try:
                c.executescript('CREATE TABLE star_purchases(telegram_id TEXT);CREATE TABLE subscriptions(telegram_id TEXT);INSERT INTO subscriptions VALUES(\'1\');')
                return {'purchased':c.execute(sql,args).fetchone()[0]}
            finally:c.close()
        scope={'Optional':__import__('typing').Optional,'asyncio':asyncio,'turso_query_one':query,'logger':Mock()}
        fn=bot_function('has_prior_purchase',scope)
        self.assertTrue(await fn(1));self.assertFalse(await fn(2))
        scope['turso_query_one']=Mock(side_effect=RuntimeError('synthetic_secret'))
        self.assertIsNone(await fn(1));self.assertNotIn('synthetic_secret',str(scope['logger'].mock_calls))
    async def test_private_callback_rejects_wrong_context(self):
        fn=bot_function('private_callback',{})
        msg=NS(chat=NS(type='private',id=123),sender_chat=None,from_user=NS(id=777,is_bot=True))
        cb=NS(message=msg,from_user=NS(id=123,is_bot=False),bot=NS(id=777))
        self.assertTrue(fn(cb))
        for field,value in [('sender_chat',NS(id=-1)),('chat',NS(type='group',id=-1)),('from_user',NS(id=888,is_bot=True))]:
            original=getattr(msg,field);setattr(msg,field,value);self.assertFalse(fn(cb));setattr(msg,field,original)
        cb.from_user.is_bot=True;self.assertFalse(fn(cb))
    async def test_all_personal_aliases_private_and_receipts_not_filtered(self):
        tree=ast.parse((ROOT/'api/bot/telegrabot.py').read_text(encoding='utf8'))
        for name in ['cmd_start','cmd_balance','cmd_invite','cmd_shop']:
            fn=next(n for n in tree.body if isinstance(n,ast.AsyncFunctionDef) and n.name==name)
            for d in fn.decorator_list:self.assertIn("'private'",ast.unparse(d))
        fn=next(n for n in tree.body if isinstance(n,ast.AsyncFunctionDef) and n.name=='process_successful_payment')
        self.assertNotIn("'private'",''.join(ast.unparse(d) for d in fn.decorator_list))
    async def test_live_consumers_use_new_notification_path(self):
        source=(ROOT/'api/bot/telegrabot.py').read_text(encoding='utf8')
        tree=ast.parse(source);fn=next(n for n in tree.body if isinstance(n,ast.AsyncFunctionDef) and n.name=='record_star_purchase')
        self.assertIn('_notify_verified_commission',ast.unparse(fn));self.assertNotIn('_notify_referral_commission(',ast.unparse(fn))
        cron=(ROOT/'api/bot/cron_referral_notifications.py').read_text(encoding='utf8')
        self.assertIn('notification_delivery import sweep_commissions',cron)
    async def test_no_admission_when_redis_missing_or_transport_fails(self):
        with patch.dict(os.environ,{},clear=True),patch.object(ops.httpx,'AsyncClient') as client:
            with self.assertRaisesRegex(DeliveryUnavailable,'request_control_unavailable'):await ops.throttle('123','synthetic')
            client.assert_not_called()
        with patch.dict(os.environ,{'UPSTASH_REDIS_REST_URL':'https://offline.invalid','UPSTASH_REDIS_REST_TOKEN':'synthetic'},clear=True):
            client=NS(post=AsyncMock(side_effect=TimeoutError()))
            cm=NS(__aenter__=AsyncMock(return_value=client),__aexit__=AsyncMock(return_value=None))
            with patch.object(ops.httpx,'AsyncClient',return_value=cm):
                with self.assertRaises(DeliveryUnavailable):await ops.throttle('123','synthetic')
    async def test_distributed_budget_one_atomic_call_and_separate_agent_keys(self):
        requests=[]
        async def post(url,**kw):
            requests.append(kw['json']);return NS(status_code=200,json=lambda:{'result':[1,0]})
        class Client:
            async def __aenter__(self):return NS(post=post)
            async def __aexit__(self,*args):pass
        with patch.dict(os.environ,{'UPSTASH_REDIS_REST_URL':'https://offline.invalid','UPSTASH_REDIS_REST_TOKEN':'synthetic'},clear=True),patch.object(ops.httpx,'AsyncClient',return_value=Client()):
            await ops.throttle('123','first');await ops.throttle('123','first',True)
        self.assertNotEqual(requests[0][3],requests[1][3]);self.assertIn('redis.call',requests[0][1]);self.assertIn('m>=5 or h>=20',requests[0][1])
    async def test_async_transaction_commit_uncertain_has_no_retry(self):
        calls=[]
        class Client:
            async def __aenter__(self):return self
            async def __aexit__(self,*args):pass
            async def post(self,url,**kw):
                request=kw['json']['requests'][0]
                if request['type']=='close':return NS()
                sql=request['stmt']['sql'];calls.append(sql)
                if sql=='COMMIT':raise TimeoutError()
                return NS(status_code=200,json=lambda:{'baton':'synthetic','results':[{'type':'ok','response':{'type':'execute','result':{'cols':[],'rows':[]}}}]})
        with patch.dict(os.environ,{'TURSO_DATABASE_URL':'https://offline.invalid','TURSO_AUTH_TOKEN':'synthetic'},clear=True),patch('api.support.delivery_db.httpx.AsyncClient',return_value=Client()):
            with self.assertRaises(DeliveryUnavailable):
                async with DeliveryDB().transaction() as tx:await tx.query('SELECT 1')
        self.assertEqual(calls.count('COMMIT'),1);self.assertEqual(calls.count('SELECT 1'),1)
    async def test_bad_baton_or_foreign_origin_rejected(self):
        response=NS(status_code=200,json=lambda:{'baton':'synthetic','base_url':'https://foreign.invalid','results':[]})
        tx=DeliveryTransaction(NS(post=AsyncMock(return_value=response)),'https://offline.invalid/v2/pipeline','synthetic')
        with self.assertRaises(DeliveryUnavailable):await tx.query('SELECT 1')
        self.assertEqual(tx.client.post.await_count,1)

    async def test_malformed_redis_boolean_success_is_not_admission(self):
        class Client:
            async def __aenter__(self):return self
            async def __aexit__(self,*args):pass
            async def post(self,*args,**kw):return NS(status_code=200,json=lambda:{'result':[True,False]})
        with patch.dict(os.environ,{'UPSTASH_REDIS_REST_URL':'https://offline.invalid','UPSTASH_REDIS_REST_TOKEN':'synthetic'},clear=True),patch.object(ops.httpx,'AsyncClient',return_value=Client()):
            with self.assertRaises(DeliveryUnavailable):await ops.throttle('123','synthetic')

    async def test_malformed_integer_never_becomes_eligible_zero(self):
        tree=ast.parse((ROOT/'api/bot/turso_client.py').read_text(encoding='utf8'))
        fn=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='_parse_cell')
        scope={'Any':__import__('typing').Any}
        exec(compile(ast.Module(body=[fn],type_ignores=[]),'<actual-turso-parser>','exec'),scope)
        parse=scope['_parse_cell']
        for value in ('invalid',None,'0.0',' 0','00',False):
            with self.subTest(value=value),self.assertRaises(RuntimeError):parse({'type':'integer','value':value})
        self.assertEqual(parse({'type':'integer','value':'0'}),0)
        self.assertEqual(parse({'type':'integer','value':'1'}),1)

if __name__=='__main__':unittest.main()
