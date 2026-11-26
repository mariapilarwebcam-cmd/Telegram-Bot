-- D independent migration. PREPARE ONLY. Never auto-apply.
CREATE TABLE narrative_memories (
 user_id TEXT NOT NULL, character_id INTEGER NOT NULL,
 epoch TEXT NOT NULL CHECK(length(epoch)=32),
 revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision)='integer' AND revision BETWEEN 0 AND 9007199254740991),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN(0,1)),
 cursor INTEGER NOT NULL DEFAULT 0 CHECK(typeof(cursor)='integer' AND cursor BETWEEN 0 AND 9007199254740991),
 next_check_count INTEGER NOT NULL DEFAULT 0 CHECK(typeof(next_check_count)='integer' AND next_check_count>=0),
 salt TEXT NOT NULL CHECK(length(salt)=64),
 memory_json TEXT NOT NULL CHECK(json_valid(memory_json)),
 work_json TEXT CHECK(work_json IS NULL OR json_valid(work_json)),
 updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(user_id,character_id),
 CHECK(length(CAST(memory_json AS BLOB))<=4096),
 CHECK(COALESCE(length(CAST(work_json AS BLOB)),0)<=2048),
 CHECK(length(CAST(memory_json AS BLOB))+COALESCE(length(CAST(work_json AS BLOB)),0)+length(CAST(user_id AS BLOB))+length(salt)+length(epoch)+512<=8192),
 CHECK(length(CAST(user_id AS BLOB)) BETWEEN 1 AND 32),
 CHECK(typeof(character_id)='integer' AND character_id BETWEEN 1 AND 9007199254740991)
) WITHOUT ROWID;
CREATE INDEX narrative_source_window ON chat_operations(user_id,character_id,assistant_message_id) WHERE status='published';
CREATE TRIGGER narrative_owner_insert BEFORE INSERT ON narrative_memories
WHEN NOT EXISTS(SELECT 1 FROM user_characters WHERE id=NEW.character_id AND telegram_id=NEW.user_id)
BEGIN SELECT RAISE(ABORT,'narrative_owner_invalid'); END;
CREATE TRIGGER narrative_identity_immutable BEFORE UPDATE OF user_id,character_id ON narrative_memories
BEGIN SELECT RAISE(ABORT,'narrative_identity_immutable'); END;
CREATE TRIGGER narrative_revision_fence BEFORE UPDATE ON narrative_memories
WHEN NEW.revision<>OLD.revision+1 OR NEW.cursor<OLD.cursor
BEGIN SELECT RAISE(ABORT,'narrative_revision_invalid'); END;
CREATE TRIGGER narrative_character_deleted AFTER DELETE ON user_characters
BEGIN DELETE FROM narrative_memories WHERE user_id=OLD.telegram_id AND character_id=OLD.id; END;
CREATE TRIGGER narrative_user_deleted AFTER DELETE ON users
BEGIN DELETE FROM narrative_memories WHERE user_id=OLD.telegram_id; END;
CREATE TRIGGER narrative_character_identity_changed AFTER UPDATE OF id,telegram_id ON user_characters
WHEN OLD.id IS NOT NEW.id OR OLD.telegram_id IS NOT NEW.telegram_id
BEGIN DELETE FROM narrative_memories WHERE user_id=OLD.telegram_id AND character_id=OLD.id; END;
