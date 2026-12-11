-- Read-only. Require verified_039 = 1.
SELECT CASE WHEN
  EXISTS(SELECT 1 FROM pragma_table_info('users') WHERE name='conversation_style' AND type='TEXT' AND "notnull"=0)
  AND EXISTS(SELECT 1 FROM pragma_table_info('chat_operations') WHERE name='conversation_style' AND type='TEXT' AND "notnull"=0)
  AND EXISTS(SELECT 1 FROM pragma_table_info('conversation_history') WHERE name='display_bubbles_json' AND type='TEXT' AND "notnull"=0)
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='chat_style_immutable' AND tbl_name='chat_operations')
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  AND NOT EXISTS(SELECT 1 FROM pragma_integrity_check WHERE integrity_check<>'ok')
  THEN 1 ELSE 0 END AS verified_039;
