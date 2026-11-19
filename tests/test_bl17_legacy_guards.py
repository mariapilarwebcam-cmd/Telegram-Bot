"""Candidate guards tested before inclusion in migration 027."""
import sqlite3
import time
from tests import test_bl17_delivery as fixture
from api.support import delivery_operations as ops
import unittest
GUARDS = """
-- BL17 legacy writer guards: delivery only; no economic tables are intercepted.
CREATE TRIGGER referral_notification_new_identity BEFORE INSERT ON referral_commission_notifications
 WHEN NEW.status!='pending' OR NEW.attempt_count!=0 OR NEW.claim_token IS NOT NULL OR NEW.lease_until IS NOT NULL
 BEGIN SELECT RAISE(ABORT,'legacy_notification_writer_disabled');END;
CREATE TRIGGER referral_notification_delivery_guard BEFORE UPDATE ON referral_commission_notifications
 WHEN NEW.referral_commission_id IS NOT OLD.referral_commission_id OR NEW.referrer_id IS NOT OLD.referrer_id OR NEW.referred_id IS NOT OLD.referred_id OR NEW.reference IS NOT OLD.reference OR NEW.created_at IS NOT OLD.created_at OR NEW.attempt_count IS NOT OLD.attempt_count OR NEW.status='sending' OR NEW.claim_token IS NOT NULL OR NEW.lease_until IS NOT NULL OR
 NOT EXISTS(SELECT 1 FROM telegram_delivery_operations d JOIN telegram_delivery_policy p ON p.id=1 WHERE d.notification_id=OLD.id AND OLD.id>p.legacy_notification_max_id AND d.target_chat_id=OLD.referrer_id AND d.state=NEW.status AND d.state IN('sent','failed'))
 BEGIN SELECT RAISE(ABORT,'legacy_notification_writer_disabled');END;
CREATE TRIGGER referral_notification_retain BEFORE DELETE ON referral_commission_notifications BEGIN SELECT RAISE(ABORT,'delivery_history_retained');END;
CREATE TRIGGER support_link_update_guard BEFORE UPDATE ON support_conversations
 WHEN EXISTS(SELECT 1 FROM support_message_operations p WHERE p.legacy_conversation_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'support_association_immutable');END;
CREATE TRIGGER support_link_delete_guard BEFORE DELETE ON support_conversations
 WHEN EXISTS(SELECT 1 FROM support_message_operations p WHERE p.legacy_conversation_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'support_association_immutable');END;
CREATE TRIGGER support_link_replace_guard BEFORE INSERT ON support_conversations
 WHEN EXISTS(SELECT 1 FROM support_conversations c JOIN support_message_operations p ON p.legacy_conversation_id=c.id WHERE c.admin_message_id=NEW.admin_message_id)
 BEGIN SELECT RAISE(ABORT,'support_association_immutable');END;
"""
class LegacyGuardTests(unittest.IsolatedAsyncioTestCase):
    register = fixture.DeliveryTests.register
    row = fixture.DeliveryTests.row
    async def asyncSetUp(self):
        await fixture.DeliveryTests.asyncSetUp(self)
        if not self.db.c.execute("SELECT 1 FROM sqlite_schema WHERE name='referral_notification_delivery_guard'").fetchone():
            self.db.c.executescript(GUARDS)
    async def test_old_claim_rejected_without_altering_credit(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.c.execute("UPDATE referral_commission_notifications SET status='sending',attempt_count=attempt_count+1,claim_token='old',lease_until='2099' WHERE id=1")
        self.assertEqual(self.db.c.execute('SELECT gems FROM users').fetchone()[0],10)
        self.assertEqual(self.db.c.execute('SELECT COUNT(*) FROM gem_transactions').fetchone()[0],1)
        self.assertEqual(self.before,tuple(self.db.c.execute('SELECT * FROM referral_commission_notifications').fetchone()))
    async def test_unrelated_economic_transaction_and_new_notification_allowed(self):
        async with self.db.transaction() as tx:
            await tx.query('UPDATE users SET gems=gems+5 WHERE telegram_id=?',['123'])
            await tx.query("INSERT INTO gem_transactions VALUES(2,'123',5)")
            await tx.query("INSERT INTO referral_commissions VALUES(2,'123','456','new','stars',5)")
            await tx.query("INSERT INTO referral_commission_notifications(referral_commission_id,referrer_id,referred_id,reference) VALUES(2,'123','456','new')")
        delivery=await ops.register_commission(self.db,2,777)
        await ops.dispatch(self.db,await ops.claim(self.db,delivery),self.bot,time.monotonic()+45)
        self.assertEqual(self.db.c.execute('SELECT gems FROM users').fetchone()[0],15)
        self.assertEqual(self.db.c.execute('SELECT COUNT(*) FROM gem_transactions').fetchone()[0],2)
        self.assertEqual(self.db.c.execute('SELECT status FROM referral_commission_notifications WHERE id=2').fetchone()[0],'sent')
    async def test_legacy_update_cannot_replace_bound_association(self):
        op=await self.register();await ops.process_support(self.db,op,self.bot)
        with self.assertRaises(sqlite3.IntegrityError):self.db.c.execute('INSERT OR REPLACE INTO support_conversations(admin_message_id,user_id,user_message_id) VALUES(100,999,999)')

if __name__=='__main__':
    import unittest
    unittest.main()
