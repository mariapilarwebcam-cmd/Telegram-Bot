-- Apply in a client-owned write transaction. Keep existing turns on their historical reader.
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
