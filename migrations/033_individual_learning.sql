-- 033 standalone. Local validation only; remote installation requires approval.
-- Stop at first error, ROLLBACK on the SAME connection. Do not nest transactions.
PRAGMA foreign_keys=ON;
BEGIN IMMEDIATE;
SELECT CASE WHEN (SELECT foreign_keys FROM pragma_foreign_keys)=1 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='narrative_memories') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='recovery_jobs') AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE name IN('narrative_learning_feedback','narrative_feedback_pending','narrative_feedback_owner','narrative_feedback_revision')) THEN 1 ELSE abs(-9223372036854775808) END AS prerequisites_033;
CREATE TABLE narrative_learning_feedback (
 user_id TEXT NOT NULL, character_id INTEGER NOT NULL,
 message_id INTEGER NOT NULL REFERENCES conversation_history(id) ON DELETE CASCADE,
 channel TEXT NOT NULL CHECK(channel IN('opinion','emoji')),
 revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision BETWEEN 1 AND 9007199254740991),
 processed_revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(processed_revision)='integer' AND processed_revision BETWEEN 0 AND revision),
 polarity INTEGER NOT NULL CHECK(polarity IN(-1,0,1)),
 epoch TEXT CHECK(epoch IS NULL OR(length(epoch)=32 AND epoch NOT GLOB '*[^a-f0-9]*')),
 tendency TEXT NOT NULL CHECK(tendency IN('shorter','longer','unknown')),
 message_at INTEGER NOT NULL CHECK(typeof(message_at)='integer' AND message_at>=0),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()), updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(user_id,character_id,message_id,channel),
 FOREIGN KEY(user_id,character_id) REFERENCES narrative_memories(user_id,character_id) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX narrative_feedback_pending ON narrative_learning_feedback(user_id,character_id,processed_revision,revision);
CREATE TRIGGER narrative_feedback_owner BEFORE INSERT ON narrative_learning_feedback
WHEN NOT EXISTS(SELECT 1 FROM conversation_history h WHERE h.id=NEW.message_id AND h.telegram_id=NEW.user_id AND h.character_id=NEW.character_id AND h.role='assistant')
 OR NEW.processed_revision<>0 OR (NOT EXISTS(SELECT 1 FROM narrative_learning_feedback WHERE user_id=NEW.user_id AND character_id=NEW.character_id AND message_id=NEW.message_id AND channel=NEW.channel) AND (SELECT count(*) FROM narrative_learning_feedback WHERE user_id=NEW.user_id AND character_id=NEW.character_id)>=32)
BEGIN SELECT RAISE(ABORT,'individual_feedback_owner_or_capacity'); END;
CREATE TRIGGER narrative_feedback_revision BEFORE UPDATE ON narrative_learning_feedback
WHEN NEW.user_id IS NOT OLD.user_id OR NEW.character_id IS NOT OLD.character_id OR NEW.message_id IS NOT OLD.message_id OR NEW.channel IS NOT OLD.channel OR NEW.created_at IS NOT OLD.created_at OR NEW.message_at IS NOT OLD.message_at
 OR NOT((NEW.revision>OLD.revision AND NEW.processed_revision=OLD.processed_revision)
 OR(NEW.revision=OLD.revision AND NEW.processed_revision=NEW.revision AND NEW.polarity=OLD.polarity AND NEW.epoch IS OLD.epoch AND NEW.tendency=OLD.tendency))
BEGIN SELECT RAISE(ABORT,'individual_feedback_revision'); END;
WITH expected(name,ddl)AS(VALUES ('narrative_learning_feedback','CREATE TABLE narrative_learning_feedback (
 user_id TEXT NOT NULL, character_id INTEGER NOT NULL,
 message_id INTEGER NOT NULL REFERENCES conversation_history(id) ON DELETE CASCADE,
 channel TEXT NOT NULL CHECK(channel IN(''opinion'',''emoji'')),
 revision INTEGER NOT NULL CHECK(typeof(revision)=''integer'' AND revision BETWEEN 1 AND 9007199254740991),
 processed_revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(processed_revision)=''integer'' AND processed_revision BETWEEN 0 AND revision),
 polarity INTEGER NOT NULL CHECK(polarity IN(-1,0,1)),
 epoch TEXT CHECK(epoch IS NULL OR(length(epoch)=32 AND epoch NOT GLOB ''*[^a-f0-9]*'')),
 tendency TEXT NOT NULL CHECK(tendency IN(''shorter'',''longer'',''unknown'')),
 message_at INTEGER NOT NULL CHECK(typeof(message_at)=''integer'' AND message_at>=0),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()), updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(user_id,character_id,message_id,channel),
 FOREIGN KEY(user_id,character_id) REFERENCES narrative_memories(user_id,character_id) ON DELETE CASCADE
) WITHOUT ROWID'),('narrative_feedback_pending','CREATE INDEX narrative_feedback_pending ON narrative_learning_feedback(user_id,character_id,processed_revision,revision)'),('narrative_feedback_owner','CREATE TRIGGER narrative_feedback_owner BEFORE INSERT ON narrative_learning_feedback
WHEN NOT EXISTS(SELECT 1 FROM conversation_history h WHERE h.id=NEW.message_id AND h.telegram_id=NEW.user_id AND h.character_id=NEW.character_id AND h.role=''assistant'')
 OR NEW.processed_revision<>0 OR (NOT EXISTS(SELECT 1 FROM narrative_learning_feedback WHERE user_id=NEW.user_id AND character_id=NEW.character_id AND message_id=NEW.message_id AND channel=NEW.channel) AND (SELECT count(*) FROM narrative_learning_feedback WHERE user_id=NEW.user_id AND character_id=NEW.character_id)>=32)
BEGIN SELECT RAISE(ABORT,''individual_feedback_owner_or_capacity''); END'),('narrative_feedback_revision','CREATE TRIGGER narrative_feedback_revision BEFORE UPDATE ON narrative_learning_feedback
WHEN NEW.user_id IS NOT OLD.user_id OR NEW.character_id IS NOT OLD.character_id OR NEW.message_id IS NOT OLD.message_id OR NEW.channel IS NOT OLD.channel OR NEW.created_at IS NOT OLD.created_at OR NEW.message_at IS NOT OLD.message_at
 OR NOT((NEW.revision>OLD.revision AND NEW.processed_revision=OLD.processed_revision)
 OR(NEW.revision=OLD.revision AND NEW.processed_revision=NEW.revision AND NEW.polarity=OLD.polarity AND NEW.epoch IS OLD.epoch AND NEW.tendency=OLD.tendency))
BEGIN SELECT RAISE(ABORT,''individual_feedback_revision''); END')) SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM expected e LEFT JOIN sqlite_schema s ON s.name=e.name WHERE s.sql IS NOT e.ddl) AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check) AND NOT EXISTS(SELECT 1 FROM pragma_integrity_check WHERE integrity_check<>'ok') THEN 1 ELSE abs(-9223372036854775808) END AS verified_033;
COMMIT;
