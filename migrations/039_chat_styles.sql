-- Execute this entire file in one libSQL write transaction owned by the client.
-- Any failed statement requires rollback. No existing rows are rewritten.
SELECT CASE WHEN
  (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN
   ('users','user_linguistic_preferences','chat_operations','conversation_history','acquired_message_balances','acquired_message_debits'))=6
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='chat_identity_immutable')
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  THEN 1 ELSE abs(-9223372036854775808) END AS prerequisites_039;

ALTER TABLE users ADD COLUMN conversation_style TEXT
  CHECK(conversation_style IN ('natural','immersive'));
ALTER TABLE chat_operations ADD COLUMN conversation_style TEXT
  CHECK(conversation_style IN ('natural','immersive'));
ALTER TABLE conversation_history ADD COLUMN display_bubbles_json TEXT
  CHECK(display_bubbles_json IS NULL OR (json_valid(display_bubbles_json) AND
    json_type(display_bubbles_json)='array' AND json_array_length(display_bubbles_json) BETWEEN 1 AND 3));

CREATE TRIGGER chat_style_immutable BEFORE UPDATE OF conversation_style ON chat_operations
WHEN NEW.conversation_style IS NOT OLD.conversation_style
BEGIN
  SELECT RAISE(ABORT,'chat_style_immutable');
END;

SELECT CASE WHEN
  EXISTS(SELECT 1 FROM pragma_table_info('users') WHERE name='conversation_style')
  AND EXISTS(SELECT 1 FROM pragma_table_info('chat_operations') WHERE name='conversation_style')
  AND EXISTS(SELECT 1 FROM pragma_table_info('conversation_history') WHERE name='display_bubbles_json')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='chat_style_immutable' AND tbl_name='chat_operations')
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  THEN 1 ELSE abs(-9223372036854775808) END AS installed_039;
