-- Execute once in a client-owned libSQL write transaction after 018 and 039.
-- Keep existing turns on their historical reader. Verify with 042.verify.sql.
SELECT CASE WHEN
  (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN
   ('chat_operations','conversation_history'))=2
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='chat_identity_immutable' AND tbl_name='chat_operations')
  AND (SELECT count(*) FROM pragma_table_info('chat_operations') WHERE name IN('id','status','user_id','character_id','user_message_id','assistant_message_id','presentation_json'))=7
  AND (SELECT count(*) FROM pragma_table_info('conversation_history') WHERE name IN('id','telegram_id','character_id','role','content'))=5
  AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE name IN
   ('chat_turn_presentations','chat_canonical_dialogue_immutable'))
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  AND NOT EXISTS(SELECT 1 FROM pragma_integrity_check WHERE integrity_check<>'ok')
  THEN 1 ELSE abs(-9223372036854775808) END AS prerequisites_042;

CREATE TABLE chat_turn_presentations (
  operation_id TEXT PRIMARY KEY REFERENCES chat_operations(id),
  user_message_id INTEGER NOT NULL UNIQUE REFERENCES conversation_history(id) ON DELETE CASCADE,
  assistant_message_id INTEGER NOT NULL UNIQUE REFERENCES conversation_history(id) ON DELETE CASCADE,
  commercial_json TEXT CHECK(commercial_json IS NULL OR (
    json_valid(commercial_json) AND json_type(commercial_json)='object'
  ))
);

CREATE TRIGGER chat_canonical_dialogue_immutable
BEFORE UPDATE OF id, telegram_id, character_id, role, content ON conversation_history
WHEN (NEW.id IS NOT OLD.id OR NEW.telegram_id IS NOT OLD.telegram_id
  OR NEW.character_id IS NOT OLD.character_id OR NEW.role IS NOT OLD.role
  OR NEW.content IS NOT OLD.content)
  AND EXISTS (
    SELECT 1 FROM chat_turn_presentations
    WHERE user_message_id=OLD.id OR assistant_message_id=OLD.id
  )
BEGIN
  SELECT RAISE(ABORT,'chat_canonical_dialogue_immutable');
END;

SELECT CASE WHEN
  (SELECT count(*) FROM pragma_table_info('chat_turn_presentations'))=4
  AND EXISTS(SELECT 1 FROM pragma_table_info('chat_turn_presentations') WHERE name='operation_id' AND type='TEXT' AND pk=1)
  AND EXISTS(SELECT 1 FROM pragma_table_info('chat_turn_presentations') WHERE name='user_message_id' AND type='INTEGER' AND "notnull"=1)
  AND EXISTS(SELECT 1 FROM pragma_table_info('chat_turn_presentations') WHERE name='assistant_message_id' AND type='INTEGER' AND "notnull"=1)
  AND EXISTS(SELECT 1 FROM pragma_table_info('chat_turn_presentations') WHERE name='commercial_json' AND type='TEXT')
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
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  AND NOT EXISTS(SELECT 1 FROM pragma_integrity_check WHERE integrity_check<>'ok')
  THEN 1 ELSE abs(-9223372036854775808) END AS installed_042;
