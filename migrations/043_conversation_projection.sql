-- Apply in a client-owned write transaction after 029 and 042.
-- The existing memory row retains consent, editing controls, and retrieval budgets.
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

CREATE TABLE conversation_projections (
  user_id TEXT NOT NULL,
  character_id INTEGER NOT NULL,
  epoch TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 0),
  admitted_order INTEGER NOT NULL CHECK(admitted_order > 0),
  source_id INTEGER NOT NULL CHECK(source_id > 0),
  document_json TEXT NOT NULL CHECK(json_valid(document_json)
    AND json_extract(document_json,'$.version')=1
    AND length(CAST(document_json AS BLOB))<=4096),
  PRIMARY KEY(user_id,character_id),
  FOREIGN KEY(user_id,character_id) REFERENCES narrative_memories(user_id,character_id) ON DELETE CASCADE
);

CREATE TRIGGER conversation_projection_forget AFTER UPDATE OF epoch,enabled,memory_json ON narrative_memories
WHEN NEW.epoch<>OLD.epoch OR NEW.enabled=0 OR json_extract(NEW.memory_json,'$.paused')=1
BEGIN
  DELETE FROM conversation_projections WHERE user_id=NEW.user_id AND character_id=NEW.character_id;
END;
