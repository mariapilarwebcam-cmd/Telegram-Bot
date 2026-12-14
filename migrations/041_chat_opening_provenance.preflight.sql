SELECT CASE WHEN
  EXISTS(SELECT 1 FROM pragma_table_info('chat_operations') WHERE name='conversation_style')
  AND EXISTS(SELECT 1 FROM pragma_table_info('conversation_history') WHERE name='display_bubbles_json')
  AND NOT EXISTS(SELECT 1 FROM pragma_table_info('conversation_history') WHERE name='chat_opening_style')
  AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE name IN
    ('chat_opening_style_immutable','chat_mode_published_turns','chat_mode_openings'))
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  THEN 1 ELSE 0 END AS ready_041;
