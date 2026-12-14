-- Execute once in one client-owned libSQL write transaction, after preflight.
-- Legacy writers omit the nullable column. No existing history is reclassified.
ALTER TABLE conversation_history ADD COLUMN chat_opening_style TEXT
  CHECK(chat_opening_style IS NULL OR (role='assistant' AND chat_opening_style IN ('natural','immersive')));

CREATE TRIGGER chat_opening_style_immutable BEFORE UPDATE OF chat_opening_style, role ON conversation_history
WHEN NEW.chat_opening_style IS NOT OLD.chat_opening_style
  OR (OLD.chat_opening_style IS NOT NULL AND NEW.role IS NOT OLD.role)
BEGIN
  SELECT RAISE(ABORT,'chat_opening_style_immutable');
END;

CREATE INDEX chat_mode_published_turns
  ON chat_operations(user_id,character_id,conversation_style,assistant_message_id,user_message_id)
  WHERE status='published' AND conversation_style IS NOT NULL;

CREATE INDEX chat_mode_openings ON conversation_history(telegram_id,character_id,chat_opening_style,id)
  WHERE chat_opening_style IS NOT NULL;
