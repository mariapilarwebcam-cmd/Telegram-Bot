-- Local preparation only. Stop on first error; ROLLBACK on same connection.
PRAGMA foreign_keys=ON;
BEGIN IMMEDIATE;
SELECT CASE WHEN (SELECT foreign_keys FROM pragma_foreign_keys)=1 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='narrative_learning_feedback') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='visual_context_states') AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE name IN('relationship_context_states','relationship_context_owner','relationship_context_revision')) THEN 1 ELSE abs(-9223372036854775808) END AS prerequisites_034;
CREATE TABLE relationship_context_states (
 user_id TEXT NOT NULL,
 character_id INTEGER NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision)='integer' AND revision BETWEEN 0 AND 9007199254740991),
 through_id INTEGER NOT NULL CHECK(typeof(through_id)='integer' AND through_id>=0),
 operation_id TEXT NOT NULL REFERENCES chat_operations(id),
 epoch TEXT NOT NULL CHECK(length(epoch)=32 AND epoch NOT GLOB '*[^a-f0-9]*'),
 state_json TEXT NOT NULL CHECK(json_valid(state_json) AND coalesce(json_extract(state_json,'$.v')=1,0) AND length(CAST(state_json AS BLOB))<=1536),
 PRIMARY KEY(user_id,character_id),
 FOREIGN KEY(user_id,character_id) REFERENCES narrative_memories(user_id,character_id) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE TRIGGER relationship_context_owner BEFORE INSERT ON relationship_context_states
WHEN NOT EXISTS(SELECT 1 FROM narrative_memories n JOIN user_characters c ON c.id=n.character_id AND c.telegram_id=n.user_id JOIN chat_operations o ON o.id=NEW.operation_id AND o.user_id=n.user_id AND o.character_id=n.character_id WHERE n.user_id=NEW.user_id AND n.character_id=NEW.character_id AND n.enabled=1 AND n.epoch=NEW.epoch AND o.status='published' AND o.assistant_message_id=NEW.through_id)
BEGIN SELECT RAISE(ABORT,'relationship_context_owner'); END;
CREATE TRIGGER relationship_context_revision BEFORE UPDATE ON relationship_context_states
WHEN NEW.user_id IS NOT OLD.user_id OR NEW.character_id IS NOT OLD.character_id OR NEW.revision<>OLD.revision+1 OR NEW.through_id<OLD.through_id
 OR NOT EXISTS(SELECT 1 FROM narrative_memories n JOIN chat_operations o ON o.id=NEW.operation_id AND o.user_id=n.user_id AND o.character_id=n.character_id WHERE n.user_id=NEW.user_id AND n.character_id=NEW.character_id AND n.enabled=1 AND n.epoch=NEW.epoch AND o.status='published' AND o.assistant_message_id=NEW.through_id)
BEGIN SELECT RAISE(ABORT,'relationship_context_revision'); END;
WITH expected(name,ddl) AS(VALUES ('relationship_context_states','CREATE TABLE relationship_context_states (
 user_id TEXT NOT NULL,
 character_id INTEGER NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision)=''integer'' AND revision BETWEEN 0 AND 9007199254740991),
 through_id INTEGER NOT NULL CHECK(typeof(through_id)=''integer'' AND through_id>=0),
 operation_id TEXT NOT NULL REFERENCES chat_operations(id),
 epoch TEXT NOT NULL CHECK(length(epoch)=32 AND epoch NOT GLOB ''*[^a-f0-9]*''),
 state_json TEXT NOT NULL CHECK(json_valid(state_json) AND coalesce(json_extract(state_json,''$.v'')=1,0) AND length(CAST(state_json AS BLOB))<=1536),
 PRIMARY KEY(user_id,character_id),
 FOREIGN KEY(user_id,character_id) REFERENCES narrative_memories(user_id,character_id) ON DELETE CASCADE
) WITHOUT ROWID'),('relationship_context_owner','CREATE TRIGGER relationship_context_owner BEFORE INSERT ON relationship_context_states
WHEN NOT EXISTS(SELECT 1 FROM narrative_memories n JOIN user_characters c ON c.id=n.character_id AND c.telegram_id=n.user_id JOIN chat_operations o ON o.id=NEW.operation_id AND o.user_id=n.user_id AND o.character_id=n.character_id WHERE n.user_id=NEW.user_id AND n.character_id=NEW.character_id AND n.enabled=1 AND n.epoch=NEW.epoch AND o.status=''published'' AND o.assistant_message_id=NEW.through_id)
BEGIN SELECT RAISE(ABORT,''relationship_context_owner''); END'),('relationship_context_revision','CREATE TRIGGER relationship_context_revision BEFORE UPDATE ON relationship_context_states
WHEN NEW.user_id IS NOT OLD.user_id OR NEW.character_id IS NOT OLD.character_id OR NEW.revision<>OLD.revision+1 OR NEW.through_id<OLD.through_id
 OR NOT EXISTS(SELECT 1 FROM narrative_memories n JOIN chat_operations o ON o.id=NEW.operation_id AND o.user_id=n.user_id AND o.character_id=n.character_id WHERE n.user_id=NEW.user_id AND n.character_id=NEW.character_id AND n.enabled=1 AND n.epoch=NEW.epoch AND o.status=''published'' AND o.assistant_message_id=NEW.through_id)
BEGIN SELECT RAISE(ABORT,''relationship_context_revision''); END')) SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM expected e LEFT JOIN sqlite_schema s ON s.name=e.name WHERE s.sql IS NOT e.ddl) AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check) AND NOT EXISTS(SELECT 1 FROM pragma_integrity_check WHERE integrity_check<>'ok') THEN 1 ELSE abs(-9223372036854775808) END AS verified_034;
COMMIT;
