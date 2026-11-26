"""Physical SQLite processes exercise the production operation and claim helpers."""
import asyncio
import multiprocessing
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock,patch
from tests.test_bl17_delivery import DB,BASE,M006,M027,ENV,message
from api.support import delivery_operations as ops

def worker(path,pipe):
    db=DB(path)
    try:
        with patch.dict(os.environ,ENV,clear=True),patch.object(ops,'throttle',AsyncMock()):
            # Parent releases neither worker until both independent DB connections are ready.
            pipe.send(('ready',os.getpid()))
            if pipe.recv()!='go':raise RuntimeError('invalid_worker_release')
            async def action():
                root=await ops.register_message(db,message(),1)
                row=await ops.first(db,"SELECT id FROM telegram_delivery_operations WHERE support_operation_id=? AND step='notice'",[root])
                claimed=await ops.claim(db,row['id'])
                return root,bool(claimed)
            pipe.send(asyncio.run(action()))
    except BaseException as e:
        pipe.send(('error',type(e).__name__))
    finally:db.c.close();pipe.close()

class PhysicalConcurrencyTests(unittest.TestCase):
    def test_two_instances_register_and_claim_once(self):
        with tempfile.TemporaryDirectory(prefix='bl17-race-') as tmp:
            path=str(Path(tmp)/'disposable.db');db=DB(path);db.c.executescript(BASE+M006+M027);db.c.close()
            ctx=multiprocessing.get_context('spawn');readers=[];children=[]
            for _ in range(2):
                read,write=ctx.Pipe(True);child=ctx.Process(target=worker,args=(path,write));child.start();write.close();readers.append(read);children.append(child)
            try:
                ready=[]
                for read in readers:
                    self.assertTrue(read.poll(20));ready.append(read.recv())
                self.assertTrue(all(r[0]=='ready' for r in ready))
                self.assertEqual(len({r[1] for r in ready}),2)
                for read in readers:read.send('go')
                result=[]
                for read in readers:
                    self.assertTrue(read.poll(40));result.append(read.recv())
                for child in children:child.join(15);self.assertEqual(child.exitcode,0)
                self.assertNotIn('error',[r[0] for r in result]);self.assertEqual(result[0][0],result[1][0]);self.assertEqual(sum(r[1] for r in result),1)
                db=DB(path)
                try:
                    self.assertEqual(db.c.execute('SELECT COUNT(*) FROM support_message_operations').fetchone()[0],1)
                    self.assertEqual(db.c.execute('SELECT COUNT(*) FROM telegram_delivery_attempts').fetchone()[0],1)
                    self.assertEqual(db.c.execute('PRAGMA integrity_check').fetchone()[0],'ok')
                finally:db.c.close()
            finally:
                for read in readers:read.close()
                for child in children:
                    if child.is_alive():child.terminate();child.join(5)

if __name__=='__main__':unittest.main()
