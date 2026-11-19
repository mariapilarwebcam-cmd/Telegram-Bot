-- BL14: additive, one-time migration. Drain old reaction/report writers before applying.
-- No historical request identities, learning receipts, weights or content are backfilled.
ALTER TABLE reports ADD COLUMN request_id TEXT;
ALTER TABLE reports ADD COLUMN request_intent TEXT;
CREATE UNIQUE INDEX report_request_identity ON reports(reporter_id,request_id) WHERE request_id IS NOT NULL;
CREATE TRIGGER report_request_insert_guard BEFORE INSERT ON reports
WHEN (NEW.request_id IS NULL) != (NEW.request_intent IS NULL) OR
 (NEW.request_id IS NOT NULL AND (
  typeof(NEW.request_id)!='text' OR length(NEW.request_id)!=36 OR
  substr(NEW.request_id,9,1)!='-' OR substr(NEW.request_id,14,1)!='-' OR substr(NEW.request_id,19,1)!='-' OR substr(NEW.request_id,24,1)!='-' OR
  length(replace(NEW.request_id,'-',''))!=32 OR replace(NEW.request_id,'-','') GLOB '*[^0-9a-f]*' OR
  substr(NEW.request_id,15,1)!='4' OR substr(NEW.request_id,20,1) NOT IN ('8','9','a','b') OR
  typeof(NEW.request_intent)!='text' OR NOT json_valid(NEW.request_intent)
 ))
BEGIN SELECT RAISE(ABORT,'invalid_report_identity'); END;
CREATE TRIGGER report_request_snapshot_guard BEFORE INSERT ON reports
WHEN NEW.request_id IS NOT NULL
BEGIN
 SELECT CASE WHEN typeof(NEW.character_id)!='integer' OR NEW.character_id NOT BETWEEN 1 AND 9007199254740991 OR
  (NEW.message_id IS NOT NULL AND (typeof(NEW.message_id)!='integer' OR NEW.message_id NOT BETWEEN 1 AND 9007199254740991)) OR
  NEW.status IS NOT 'pending' OR
  (NEW.details IS NOT NULL AND (typeof(NEW.details)!='text' OR length(NEW.details)>1000)) OR
  json_type(NEW.request_intent)!='array' OR json_array_length(NEW.request_intent)!=4 OR
  json_type(NEW.request_intent,'$[0]')!='integer' OR json_extract(NEW.request_intent,'$[0]') IS NOT NEW.character_id OR
  json_extract(NEW.request_intent,'$[1]') IS NOT NEW.message_id OR
  json_extract(NEW.request_intent,'$[2]') IS NOT NEW.reason OR json_extract(NEW.request_intent,'$[3]') IS NOT NEW.details
 THEN RAISE(ABORT,'invalid_report_snapshot') END;
END;
CREATE TRIGGER report_request_immutable BEFORE UPDATE ON reports
WHEN NEW.request_id IS NOT OLD.request_id OR NEW.request_intent IS NOT OLD.request_intent OR
 (OLD.request_id IS NOT NULL AND (NEW.id IS NOT OLD.id OR NEW.reporter_id IS NOT OLD.reporter_id OR
 NEW.character_id IS NOT OLD.character_id OR NEW.message_id IS NOT OLD.message_id OR NEW.message_content IS NOT OLD.message_content OR
 NEW.reason IS NOT OLD.reason OR NEW.details IS NOT OLD.details OR NEW.created_at IS NOT OLD.created_at))
BEGIN SELECT RAISE(ABORT,'immutable_report_request'); END;
CREATE TRIGGER report_request_delete_guard BEFORE DELETE ON reports WHEN OLD.request_id IS NOT NULL
BEGIN SELECT RAISE(ABORT,'durable_report_request'); END;

CREATE TABLE reaction_learning_frontier(
 id INTEGER PRIMARY KEY CHECK(id=1),
 history_high_water INTEGER NOT NULL CHECK(typeof(history_high_water)='integer' AND history_high_water BETWEEN 0 AND 9007199254740991),
 created_at TEXT NOT NULL DEFAULT(datetime('now'))
);
INSERT INTO reaction_learning_frontier(id,history_high_water)
SELECT 1,MAX(COALESCE((SELECT MAX(id) FROM conversation_history),0),COALESCE((SELECT seq FROM sqlite_sequence WHERE name='conversation_history'),0));
CREATE TRIGGER reaction_frontier_immutable BEFORE UPDATE ON reaction_learning_frontier
BEGIN SELECT RAISE(ABORT,'immutable_reaction_frontier'); END;
CREATE TRIGGER reaction_frontier_delete_guard BEFORE DELETE ON reaction_learning_frontier
BEGIN SELECT RAISE(ABORT,'durable_reaction_frontier'); END;
CREATE TABLE message_reaction_receipts(
 message_id INTEGER PRIMARY KEY REFERENCES conversation_history(id) ON DELETE CASCADE,
 owner_id TEXT NOT NULL,
 eligible_epoch INTEGER REFERENCES reaction_learning_frontier(id),
 applied_at TEXT,
 reaction_value TEXT CHECK(reaction_value IS NULL OR reaction_value IN ('❤️','🔥','😈','💦','🍆','🍑','🥵','💋')),
 revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision)='integer' AND revision BETWEEN 0 AND 9007199254740991),
 published_revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(published_revision)='integer' AND published_revision BETWEEN 0 AND revision),
 CHECK(revision-published_revision IN (0,1)),
 CHECK(applied_at IS NULL OR (eligible_epoch IS 1 AND typeof(applied_at)='text'))
);
CREATE TRIGGER reaction_receipt_insert_guard BEFORE INSERT ON message_reaction_receipts
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM conversation_history WHERE id=NEW.message_id AND telegram_id=NEW.owner_id AND reaction IS NEW.reaction_value) OR
 NEW.revision!=0 OR NEW.published_revision!=0 OR NEW.applied_at IS NOT NULL OR
 (NEW.eligible_epoch IS NOT NULL AND (NEW.eligible_epoch!=1 OR NEW.reaction_value IS NOT NULL OR
 NOT EXISTS(SELECT 1 FROM reaction_learning_frontier WHERE id=1 AND NEW.message_id>history_high_water)))
 THEN RAISE(ABORT,'invalid_reaction_receipt') END;
END;
CREATE TRIGGER reaction_receipt_new_message AFTER INSERT ON conversation_history
WHEN NEW.id>(SELECT history_high_water FROM reaction_learning_frontier WHERE id=1)
BEGIN
 INSERT INTO message_reaction_receipts(message_id,owner_id,eligible_epoch,reaction_value)
 VALUES(NEW.id,NEW.telegram_id,CASE WHEN NEW.reaction IS NULL THEN 1 ELSE NULL END,NEW.reaction);
END;
CREATE TRIGGER reaction_receipt_update_guard BEFORE UPDATE ON message_reaction_receipts
BEGIN
 SELECT CASE WHEN NEW.message_id IS NOT OLD.message_id OR NEW.owner_id IS NOT OLD.owner_id OR NEW.eligible_epoch IS NOT OLD.eligible_epoch OR
 (OLD.applied_at IS NOT NULL AND NEW.applied_at IS NOT OLD.applied_at) OR
 NOT (
  (OLD.revision=OLD.published_revision AND NEW.revision=OLD.revision+1 AND NEW.published_revision=OLD.published_revision AND NEW.reaction_value IS NOT OLD.reaction_value AND
   EXISTS(SELECT 1 FROM conversation_history WHERE id=OLD.message_id AND telegram_id=OLD.owner_id AND reaction IS OLD.reaction_value) AND
   (NEW.applied_at IS OLD.applied_at OR (OLD.applied_at IS NULL AND NEW.eligible_epoch=1 AND NEW.reaction_value IN ('❤️','🔥','😈','💦','🍆','🍑','🥵','💋') AND NEW.applied_at=datetime('now')))) OR
  (OLD.revision=OLD.published_revision+1 AND NEW.revision=OLD.revision AND NEW.published_revision=OLD.revision AND NEW.reaction_value IS OLD.reaction_value AND NEW.applied_at IS OLD.applied_at AND
   EXISTS(SELECT 1 FROM conversation_history WHERE id=OLD.message_id AND telegram_id=OLD.owner_id AND reaction IS NEW.reaction_value))
 ) THEN RAISE(ABORT,'invalid_reaction_transition') END;
END;
CREATE TRIGGER reaction_receipt_delete_guard BEFORE DELETE ON message_reaction_receipts
WHEN EXISTS(SELECT 1 FROM conversation_history WHERE id=OLD.message_id)
BEGIN SELECT RAISE(ABORT,'durable_reaction_receipt'); END;
CREATE TRIGGER reaction_write_guard BEFORE UPDATE OF reaction ON conversation_history
WHEN NEW.reaction IS OLD.reaction OR NOT EXISTS(
 SELECT 1 FROM message_reaction_receipts WHERE message_id=OLD.id AND owner_id=OLD.telegram_id AND reaction_value IS NEW.reaction AND revision=published_revision+1
)
BEGIN SELECT RAISE(ABORT,'reaction_writer_requires_receipt'); END;
CREATE TRIGGER reaction_write_publish AFTER UPDATE OF reaction ON conversation_history
BEGIN
 UPDATE message_reaction_receipts SET published_revision=revision WHERE message_id=NEW.id AND owner_id=NEW.telegram_id;
END;
