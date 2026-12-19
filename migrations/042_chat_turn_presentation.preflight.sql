-- Read-only. Require listo_para_042 = 1 before installation.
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
  THEN 1 ELSE 0 END AS listo_para_042;
