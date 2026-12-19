-- Read-only. Require verified_042 = 1 and compare the full DDL with the reviewed migration.
SELECT CASE WHEN
  (SELECT count(*) FROM pragma_table_info('chat_turn_presentations'))=4
  AND EXISTS(SELECT 1 FROM pragma_table_info('chat_turn_presentations') WHERE name='operation_id' AND type='TEXT' AND pk=1)
  AND EXISTS(SELECT 1 FROM pragma_table_info('chat_turn_presentations') WHERE name='user_message_id' AND type='INTEGER' AND "notnull"=1)
  AND EXISTS(SELECT 1 FROM pragma_table_info('chat_turn_presentations') WHERE name='assistant_message_id' AND type='INTEGER' AND "notnull"=1)
  AND EXISTS(SELECT 1 FROM pragma_table_info('chat_turn_presentations') WHERE name='commercial_json' AND type='TEXT')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='chat_canonical_dialogue_immutable' AND tbl_name='conversation_history')
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  AND NOT EXISTS(SELECT 1 FROM pragma_integrity_check WHERE integrity_check<>'ok')
  THEN 1 ELSE 0 END AS verified_042;
