SELECT CASE WHEN
  EXISTS(SELECT 1 FROM pragma_table_info('conversation_history') WHERE name='chat_opening_style' AND type='TEXT')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='chat_opening_style_immutable'
    AND type='trigger' AND tbl_name='conversation_history')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='chat_mode_published_turns'
    AND type='index' AND tbl_name='chat_operations')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='chat_mode_openings'
    AND type='index' AND tbl_name='conversation_history')
  AND NOT EXISTS(SELECT 1 FROM conversation_history
    WHERE chat_opening_style IS NOT NULL AND (role<>'assistant' OR chat_opening_style NOT IN ('natural','immersive')))
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  THEN 1 ELSE 0 END AS verified_041;
