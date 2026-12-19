-- Read-only. Require listo_para_043 = 1 before installation.
SELECT CASE WHEN
  (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN
   ('narrative_memories','chat_operations','recovery_jobs'))=3
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='chat_turn_presentations')
  AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='chat_canonical_dialogue_immutable' AND tbl_name='conversation_history')
  AND (SELECT count(*) FROM pragma_table_info('narrative_memories') WHERE name='conversation_json')=0
  AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE type IN('table','trigger') AND name IN
   ('conversation_projections','conversation_projection_forget','conversation_projection_admissions','conversation_projection_refund'))
  AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
  AND NOT EXISTS(SELECT 1 FROM pragma_integrity_check WHERE integrity_check<>'ok')
  THEN 1 ELSE 0 END AS listo_para_043;
