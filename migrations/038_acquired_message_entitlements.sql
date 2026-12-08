-- Proven acquired units only. Legacy balances remain in users.bonus_gems,
-- with no inferred entitlement from historic debits that did not record origin.
PRAGMA foreign_keys=ON;
BEGIN IMMEDIATE;
CREATE TEMP TABLE acquired_install_guard(ok INTEGER);
CREATE TEMP TRIGGER acquired_install_assert BEFORE INSERT ON acquired_install_guard
WHEN NEW.ok IS NOT 1 BEGIN SELECT RAISE(ROLLBACK,'038 preflight or verification failed'); END;
INSERT INTO acquired_install_guard SELECT CASE WHEN
 EXISTS(SELECT 1 FROM pragma_table_info('users') WHERE name='bonus_gems')
 AND EXISTS(SELECT 1 FROM pragma_table_info('users') WHERE name='hook_messages_remaining')
 AND (
  EXISTS(SELECT 1 FROM pragma_table_info('users') WHERE name='telegram_id' AND pk>0
   AND (SELECT count(*) FROM pragma_table_info('users') WHERE pk>0)=1)
  OR EXISTS(SELECT 1 FROM pragma_index_list('users') AS ix WHERE ix."unique"=1 AND ix.partial=0
   AND (SELECT count(*) FROM pragma_index_info(ix.name))=1
   AND EXISTS(SELECT 1 FROM pragma_index_info(ix.name) WHERE name='telegram_id'))
 )
 AND (SELECT count(*) FROM pragma_table_info('chat_operations') WHERE name IN ('id','user_id','status','mode','units'))=5
 AND EXISTS(SELECT 1 FROM pragma_table_info('chat_operations') WHERE name='id' AND pk=1)
 AND (SELECT count(*) FROM pragma_table_info('chat_operations') WHERE pk>0)=1
 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='chat_state_transition' AND type='trigger' AND tbl_name='chat_operations')
 AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE name IN (
  'acquired_message_balances','acquired_message_debits','acquired_messages_consume_first','acquired_messages_restore_refund'
 ))
 THEN 1 ELSE 0 END;
CREATE TABLE acquired_message_balances (
 user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
 units INTEGER NOT NULL CHECK(typeof(units)='integer' AND units BETWEEN 0 AND 9007199254740991)
);
CREATE TABLE acquired_message_debits (
 operation_id TEXT PRIMARY KEY NOT NULL REFERENCES chat_operations(id),
 units INTEGER NOT NULL CHECK(typeof(units)='integer' AND units BETWEEN 1 AND 2),
 hook_units INTEGER NOT NULL DEFAULT 0 CHECK(typeof(hook_units)='integer' AND hook_units BETWEEN 0 AND 1 AND units+hook_units<=2)
);
-- Track every decrement, including legacy opening and rollback-compatible chat.
CREATE TRIGGER acquired_messages_consume_first AFTER UPDATE OF bonus_gems ON users
WHEN COALESCE(NEW.bonus_gems,0)<COALESCE(OLD.bonus_gems,0)
BEGIN
 UPDATE acquired_message_balances
 SET units=MAX(0,MIN(units,COALESCE(OLD.bonus_gems,0))-
   (COALESCE(OLD.bonus_gems,0)-COALESCE(NEW.bonus_gems,0)))
 WHERE user_id=NEW.telegram_id;
END;
-- Runs for current and legacy refund code, only on the guarded terminal transition.
CREATE TRIGGER acquired_messages_restore_refund AFTER UPDATE OF status ON chat_operations
WHEN OLD.status<>'refunded' AND NEW.status='refunded'
 AND NEW.mode IN ('bonus','vip_bonus')
 AND EXISTS(SELECT 1 FROM acquired_message_debits WHERE operation_id=NEW.id)
BEGIN
 INSERT INTO acquired_message_balances(user_id,units)
 SELECT NEW.user_id,units FROM acquired_message_debits WHERE operation_id=NEW.id
 ON CONFLICT(user_id) DO UPDATE SET units=units+excluded.units;
 UPDATE users
 SET hook_messages_remaining=COALESCE(hook_messages_remaining,0)+COALESCE(
  (SELECT hook_units FROM acquired_message_debits WHERE operation_id=NEW.id),0)
 WHERE telegram_id=NEW.user_id;
END;
INSERT INTO acquired_install_guard SELECT CASE WHEN
 (SELECT count(*) FROM sqlite_schema WHERE
  (type='table' AND name IN ('acquired_message_balances','acquired_message_debits'))
  OR (type='trigger' AND tbl_name='users' AND name='acquired_messages_consume_first')
  OR (type='trigger' AND tbl_name='chat_operations' AND name='acquired_messages_restore_refund'))=4
 AND NOT EXISTS(SELECT 1 FROM acquired_message_balances)
 AND NOT EXISTS(SELECT 1 FROM acquired_message_debits)
 THEN 1 ELSE 0 END;
DROP TABLE acquired_install_guard;
COMMIT;
