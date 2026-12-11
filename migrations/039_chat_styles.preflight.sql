-- Read-only. Require listo_para_039 = 1 before installation.
SELECT CASE WHEN
  (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN
   ('users','user_linguistic_preferences','chat_operations','conversation_history','acquired_message_balances','acquired_message_debits'))=6
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='chat_identity_immutable')
  AND NOT EXISTS(SELECT 1 FROM pragma_table_info('users') WHERE name='conversation_style')
  AND NOT EXISTS(SELECT 1 FROM pragma_table_info('chat_operations') WHERE name='conversation_style')
  AND NOT EXISTS(SELECT 1 FROM pragma_table_info('conversation_history') WHERE name='display_bubbles_json')
  AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='chat_style_immutable')
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  AND NOT EXISTS(SELECT 1 FROM pragma_integrity_check WHERE integrity_check<>'ok')
  THEN 1 ELSE 0 END AS listo_para_039;
