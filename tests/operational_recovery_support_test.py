"""Only the directly changed support recovery component; no network/credentials."""
import asyncio
import importlib.util
from pathlib import Path
import sqlite3
import sys
import types
import unittest
from contextlib import asynccontextmanager

root = Path(__file__).resolve().parents[1]
delivery_db = types.ModuleType('api.support.delivery_db')
operations = types.ModuleType('api.support.delivery_operations')
delivery_db.DeliveryDB = lambda: None
async def schema(tx):
    return None
async def recover_expired(db):
    return None
async def claim(db, identifier):
    async with db.transaction() as tx:
        row = db.native.execute("UPDATE telegram_delivery_operations SET state='claimed' WHERE id=? AND state='pending' RETURNING *", [identifier]).fetchone()
        return dict(row) if row else None
async def dispatch(db, delivery, bot, deadline):
    db.sent.append(delivery['id'])
    db.native.execute("UPDATE telegram_delivery_operations SET state='sent' WHERE id=?", [delivery['id']])
operations.schema, operations.recover_expired, operations.claim, operations.dispatch = schema, recover_expired, claim, dispatch
sys.modules['api.support.delivery_db'] = delivery_db
sys.modules['api.support.delivery_operations'] = operations
spec = importlib.util.spec_from_file_location('support_recovery', root / 'api/support/recovery.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class DB:
    def __init__(self):
        self.native = sqlite3.connect(':memory:')
        self.native.row_factory = sqlite3.Row
        self.native.executescript("""CREATE TABLE recovery_jobs(name TEXT PRIMARY KEY,cursor TEXT,last_finished INTEGER);
        CREATE TABLE telegram_delivery_operations(id TEXT PRIMARY KEY,bot_id TEXT,support_operation_id TEXT,state TEXT);""")
        self.sent = []
    @asynccontextmanager
    async def transaction(self):
        yield self
    async def query(self, sql, args=()):
        return [dict(r) for r in self.native.execute(sql, args).fetchall()]

class RecoveryTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = DB()
        self.bot = types.SimpleNamespace(id=123)
    async def asyncTearDown(self):
        self.db.native.close()
    async def test_only_existing_pending_support_of_same_bot_is_dispatched(self):
        self.db.native.executemany("INSERT INTO telegram_delivery_operations VALUES(?,?,?,?)", [
            ('a','123','support','pending'),('b','123','support','uncertain'),
            ('c','999','support','pending'),('d','123',None,'pending')])
        result = await module.sweep_support(self.bot, self.db)
        self.assertEqual(result['processed'],1)
        self.assertEqual(self.db.sent,['a'])
        await module.sweep_support(self.bot,self.db)
        self.assertEqual(self.db.sent,['a'])
    async def test_concurrent_sweeps_do_not_repeat_sent_delivery(self):
        self.db.native.execute("INSERT INTO telegram_delivery_operations VALUES('a','123','support','pending')")
        await asyncio.gather(module.sweep_support(self.bot,self.db),module.sweep_support(self.bot,self.db))
        self.assertEqual(self.db.sent,['a'])
    async def test_cursor_wrap_does_not_omit_unrelated_later_work(self):
        self.db.native.executemany("INSERT INTO telegram_delivery_operations VALUES(?,'123','support','pending')", [('a',),('b',)])
        await module.sweep_support(self.bot,self.db,limit=1)
        await module.sweep_support(self.bot,self.db,limit=1)
        self.assertEqual(self.db.sent,['a','b'])
    async def test_invalid_limit_rejected_without_sending(self):
        with self.assertRaises(ValueError):
            await module.sweep_support(self.bot,self.db,limit=100)
        self.assertEqual(self.db.sent,[])

if __name__ == '__main__':
    unittest.main()
