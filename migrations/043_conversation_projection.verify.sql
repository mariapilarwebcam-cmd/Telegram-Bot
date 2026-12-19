-- Read-only. Require verified_043 = 1 and compare the full DDL with the reviewed migration.
SELECT CASE WHEN
  EXISTS(SELECT 1 FROM pragma_table_info('narrative_memories') WHERE name='conversation_json' AND type='TEXT')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='chat_turn_presentations')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='chat_canonical_dialogue_immutable' AND tbl_name='conversation_history')
  AND (SELECT count(*) FROM pragma_table_info('conversation_projection_admissions'))=4
  AND EXISTS(SELECT 1 FROM pragma_table_info('conversation_projection_admissions') WHERE name='admitted_order' AND pk=1)
  AND EXISTS(SELECT 1 FROM pragma_table_info('conversation_projection_admissions') WHERE name='operation_id' AND type='TEXT')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='conversation_projection_refund' AND tbl_name='chat_operations')
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  AND NOT EXISTS(SELECT 1 FROM pragma_integrity_check WHERE integrity_check<>'ok')
  THEN 1 ELSE 0 END AS verified_043;
