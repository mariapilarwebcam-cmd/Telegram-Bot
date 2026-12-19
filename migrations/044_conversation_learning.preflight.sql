-- Read-only. Both values must be 1 before installing 044.
SELECT CASE WHEN (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN('conversation_projection_admissions','narrative_memories'))=2
 AND EXISTS(SELECT 1 FROM pragma_table_info('narrative_memories') WHERE name='conversation_json')
 THEN 1 ELSE 0 END AS prerequisites_ok;
SELECT count(*)=0 AS fresh_install FROM sqlite_schema WHERE name IN('conversation_learning_jobs','conversation_learning_due');
