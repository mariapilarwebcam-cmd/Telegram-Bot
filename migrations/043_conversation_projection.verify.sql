-- Read-only. Require verified_043 = 1 and compare the full DDL with the reviewed migration.
SELECT CASE WHEN
  EXISTS(SELECT 1 FROM pragma_table_info('narrative_memories') WHERE name='conversation_json' AND type='TEXT')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='recovery_jobs'
    AND replace(sql,char(13),'')='CREATE TABLE recovery_jobs (
 name TEXT PRIMARY KEY NOT NULL CHECK(length(name) BETWEEN 1 AND 40),
 cursor TEXT NOT NULL DEFAULT '''',
 next_at INTEGER NOT NULL DEFAULT 0 CHECK(next_at>=0),
 lease_token TEXT, lease_until INTEGER NOT NULL DEFAULT 0,
 fence INTEGER NOT NULL DEFAULT 0 CHECK(fence>=0),
 failures INTEGER NOT NULL DEFAULT 0 CHECK(failures>=0),
 last_started INTEGER, last_finished INTEGER, last_code TEXT,
 metrics_json TEXT NOT NULL DEFAULT ''{}'' CHECK(json_valid(metrics_json))
)')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='chat_turn_presentations' AND replace(sql,char(13),'')='CREATE TABLE chat_turn_presentations (
  operation_id TEXT PRIMARY KEY REFERENCES chat_operations(id),
  user_message_id INTEGER NOT NULL UNIQUE REFERENCES conversation_history(id) ON DELETE CASCADE,
  assistant_message_id INTEGER NOT NULL UNIQUE REFERENCES conversation_history(id) ON DELETE CASCADE,
  commercial_json TEXT CHECK(commercial_json IS NULL OR (
    json_valid(commercial_json) AND json_type(commercial_json)=''object''
  ))
)')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='chat_canonical_dialogue_immutable' AND tbl_name='conversation_history' AND replace(sql,char(13),'')='CREATE TRIGGER chat_canonical_dialogue_immutable
BEFORE UPDATE OF id, telegram_id, character_id, role, content ON conversation_history
WHEN (NEW.id IS NOT OLD.id OR NEW.telegram_id IS NOT OLD.telegram_id
  OR NEW.character_id IS NOT OLD.character_id OR NEW.role IS NOT OLD.role
  OR NEW.content IS NOT OLD.content)
  AND EXISTS (
    SELECT 1 FROM chat_turn_presentations
    WHERE user_message_id=OLD.id OR assistant_message_id=OLD.id
  )
BEGIN
  SELECT RAISE(ABORT,''chat_canonical_dialogue_immutable'');
END')
  AND (SELECT count(*) FROM pragma_table_info('conversation_projection_admissions'))=4
  AND EXISTS(SELECT 1 FROM pragma_table_info('conversation_projection_admissions') WHERE name='admitted_order' AND pk=1)
  AND EXISTS(SELECT 1 FROM pragma_table_info('conversation_projection_admissions') WHERE name='operation_id' AND type='TEXT')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='conversation_projection_refund' AND tbl_name='chat_operations')
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  AND NOT EXISTS(SELECT 1 FROM pragma_integrity_check WHERE integrity_check<>'ok')
  THEN 1 ELSE 0 END AS verified_043;
