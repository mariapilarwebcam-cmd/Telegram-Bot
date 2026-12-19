-- Apply once in a client-owned libSQL write transaction after 029 and 042.
-- The narrative_memories row is the single active authority. conversation_json
-- stores the derived narrative/visual/relationship projection; the legacy
-- conversation_projections table is neither created nor read by active code.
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
  THEN 1 ELSE abs(-9223372036854775808) END AS prerequisites_043;

ALTER TABLE narrative_memories ADD COLUMN conversation_json TEXT
  CHECK(conversation_json IS NULL OR (json_valid(conversation_json)
    AND json_extract(conversation_json,'$.version')=1
    AND length(CAST(conversation_json AS BLOB))<=8192));

CREATE TABLE conversation_projection_admissions (
  admitted_order INTEGER PRIMARY KEY AUTOINCREMENT,
  operation_id TEXT NOT NULL UNIQUE REFERENCES chat_operations(id),
  epoch TEXT NOT NULL,
  disposition TEXT NOT NULL DEFAULT 'pending' CHECK(disposition IN('pending','applied','stale'))
);

CREATE TRIGGER conversation_projection_refund AFTER UPDATE OF status ON chat_operations
WHEN NEW.status='refunded'
BEGIN
  DELETE FROM conversation_projection_admissions WHERE operation_id=NEW.id;
END;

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
  THEN 1 ELSE abs(-9223372036854775808) END AS installed_043;
