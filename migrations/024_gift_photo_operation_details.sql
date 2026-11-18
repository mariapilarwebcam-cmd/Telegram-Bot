-- BL10: operational extension of 007. No balances, grants, backfill or activation.
-- Pause old workers before installation. Historical uncertain attempts are NOT restarted.
CREATE TABLE gift_photo_operation_details (
 event_id INTEGER PRIMARY KEY REFERENCES gift_events(id) ON DELETE RESTRICT,
 attempt_id TEXT NOT NULL UNIQUE CHECK(length(attempt_id)=36 AND substr(attempt_id,15,1)='4'
  AND substr(attempt_id,20,1) IN ('8','9','a','b') AND attempt_id=lower(attempt_id)
  AND substr(attempt_id,9,1)='-' AND substr(attempt_id,14,1)='-' AND substr(attempt_id,19,1)='-' AND substr(attempt_id,24,1)='-'
  AND length(replace(attempt_id,'-',''))=32 AND replace(attempt_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json) AND json_type(snapshot_json) IS 'object'
  AND json_type(snapshot_json,'$.context.userId') IS 'text' AND json_type(snapshot_json,'$.context.characterId') IS 'integer'
  AND json_type(snapshot_json,'$.context.eventId') IS 'integer' AND json_type(snapshot_json,'$.consumedInventoryId') IS 'integer'
  AND json_type(snapshot_json,'$.thankYouMessageId') IS 'integer'
  AND json_type(snapshot_json,'$.providerId') IS 'text' AND json_extract(snapshot_json,'$.providerId') IN ('runware','wiro')
  AND json_type(snapshot_json,'$.modelId') IS 'text' AND length(trim(json_extract(snapshot_json,'$.modelId'))) BETWEEN 1 AND 200
  AND json_type(snapshot_json,'$.prompt') IS 'text' AND length(trim(json_extract(snapshot_json,'$.prompt'))) BETWEEN 1 AND 30000
  AND json_type(snapshot_json,'$.namespace') IS 'text' AND length(trim(json_extract(snapshot_json,'$.namespace'))) BETWEEN 1 AND 500
  AND json_type(snapshot_json,'$.referenceImageUrl') IS 'text' AND json_extract(snapshot_json,'$.referenceImageUrl') LIKE 'https://%'
  AND json_type(snapshot_json,'$.previewId') IS 'text' AND length(json_extract(snapshot_json,'$.previewId'))=36
  AND substr(json_extract(snapshot_json,'$.previewId'),15,1)='4'
  AND substr(json_extract(snapshot_json,'$.previewId'),20,1) IN ('8','9','a','b')
  AND substr(json_extract(snapshot_json,'$.previewId'),9,1)='-' AND substr(json_extract(snapshot_json,'$.previewId'),14,1)='-'
  AND substr(json_extract(snapshot_json,'$.previewId'),19,1)='-' AND substr(json_extract(snapshot_json,'$.previewId'),24,1)='-'
  AND length(replace(json_extract(snapshot_json,'$.previewId'),'-',''))=32
  AND replace(json_extract(snapshot_json,'$.previewId'),'-','') NOT GLOB '*[^0-9a-f]*'),
 fence INTEGER NOT NULL DEFAULT 0 CHECK(typeof(fence)='integer' AND fence>=0),
 lease_token TEXT,
 lease_until INTEGER,
 write_scope TEXT CHECK(write_scope IS NULL OR write_scope='parent'),
 provider_started_at INTEGER CHECK(provider_started_at IS NULL OR (typeof(provider_started_at)='integer' AND provider_started_at>0)),
 provider_reference TEXT CHECK(provider_reference IS NULL OR length(trim(provider_reference)) BETWEEN 1 AND 128),
 provider_finished_at INTEGER CHECK(provider_finished_at IS NULL OR (typeof(provider_finished_at)='integer' AND provider_finished_at>=provider_started_at)),
 artifact_manifest_json TEXT CHECK(artifact_manifest_json IS NULL OR json_valid(artifact_manifest_json)),
 artifact_stored_at INTEGER CHECK(artifact_stored_at IS NULL OR (typeof(artifact_stored_at)='integer' AND artifact_stored_at>0)),
 result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
 review_reason TEXT CHECK(review_reason IS NULL OR length(trim(review_reason)) BETWEEN 1 AND 80),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 CHECK((lease_token IS NULL AND lease_until IS NULL AND fence=0) OR (length(lease_token)>0 AND typeof(lease_until)='integer' AND fence>0)),
 CHECK(provider_reference IS NULL OR provider_started_at IS NOT NULL),
 CHECK(provider_finished_at IS NULL OR provider_started_at IS NOT NULL),
 CHECK(artifact_manifest_json IS NULL OR provider_finished_at IS NOT NULL),
 CHECK(artifact_stored_at IS NULL OR artifact_manifest_json IS NOT NULL),
 CHECK(result_json IS NULL OR artifact_stored_at IS NOT NULL)
);
CREATE INDEX gift_photo_operation_recovery ON gift_photo_operation_details(lease_until,event_id);
CREATE TRIGGER gift_photo_detail_initial BEFORE INSERT ON gift_photo_operation_details BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM gift_events e WHERE e.id=NEW.event_id AND e.photo_status='pending' AND e.attempt_count=0
  AND e.user_id=json_extract(NEW.snapshot_json,'$.context.userId') AND e.character_id=json_extract(NEW.snapshot_json,'$.context.characterId')
  AND e.outfit_key=json_extract(NEW.snapshot_json,'$.context.outfitKey') AND e.id=json_extract(NEW.snapshot_json,'$.context.eventId')
  AND e.consumed_inventory_id=json_extract(NEW.snapshot_json,'$.consumedInventoryId') AND e.thank_you_message_id=json_extract(NEW.snapshot_json,'$.thankYouMessageId')
  AND NOT EXISTS(SELECT 1 FROM user_inventory WHERE id=e.consumed_inventory_id)
  AND EXISTS(SELECT 1 FROM conversation_history m WHERE m.id=e.thank_you_message_id AND m.telegram_id=e.user_id AND m.character_id=e.character_id AND m.role='assistant')
  AND EXISTS(SELECT 1 FROM user_characters c,json_each(c.owned_outfits) outfit WHERE c.id=e.character_id AND c.telegram_id=e.user_id AND outfit.value=e.outfit_key
    AND c.gender=json_extract(NEW.snapshot_json,'$.context.gender') AND c.archetype=json_extract(NEW.snapshot_json,'$.context.archetype')))
  THEN RAISE(ABORT,'gift photo requires demonstrated unstarted gift') END;
 SELECT CASE WHEN NEW.fence<>0 OR NEW.lease_token IS NOT NULL OR NEW.lease_until IS NOT NULL OR NEW.write_scope IS NOT NULL
  OR NEW.provider_started_at IS NOT NULL OR NEW.provider_reference IS NOT NULL OR NEW.provider_finished_at IS NOT NULL
  OR NEW.artifact_manifest_json IS NOT NULL OR NEW.artifact_stored_at IS NOT NULL OR NEW.result_json IS NOT NULL OR NEW.review_reason IS NOT NULL
  THEN RAISE(ABORT,'gift photo must start empty') END;
END;
CREATE TRIGGER gift_photo_detail_no_replace BEFORE INSERT ON gift_photo_operation_details
 WHEN EXISTS(SELECT 1 FROM gift_photo_operation_details WHERE event_id=NEW.event_id OR attempt_id=NEW.attempt_id)
 BEGIN SELECT RAISE(ABORT,'gift photo identity exists'); END;
CREATE TRIGGER gift_photo_detail_update BEFORE UPDATE ON gift_photo_operation_details BEGIN
 SELECT CASE WHEN NEW.event_id IS NOT OLD.event_id OR NEW.attempt_id IS NOT OLD.attempt_id OR NEW.snapshot_json IS NOT OLD.snapshot_json OR NEW.created_at IS NOT OLD.created_at
  THEN RAISE(ABORT,'gift photo immutable identity') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM gift_events WHERE id=OLD.event_id AND photo_status='ready') AND NOT(OLD.write_scope='parent' AND NEW.write_scope IS NULL AND NEW.event_id IS OLD.event_id AND NEW.attempt_id IS OLD.attempt_id AND NEW.snapshot_json IS OLD.snapshot_json AND NEW.fence IS OLD.fence AND NEW.lease_token IS OLD.lease_token AND NEW.lease_until IS OLD.lease_until AND NEW.provider_started_at IS OLD.provider_started_at AND NEW.provider_reference IS OLD.provider_reference AND NEW.provider_finished_at IS OLD.provider_finished_at AND NEW.artifact_manifest_json IS OLD.artifact_manifest_json AND NEW.artifact_stored_at IS OLD.artifact_stored_at AND NEW.result_json IS OLD.result_json AND NEW.review_reason IS OLD.review_reason AND NEW.created_at IS OLD.created_at) THEN RAISE(ABORT,'gift photo terminal') END;
 SELECT CASE WHEN NEW.lease_token IS NOT OLD.lease_token OR NEW.lease_until IS NOT OLD.lease_until OR NEW.fence IS NOT OLD.fence THEN
  CASE WHEN NOT ((OLD.lease_until IS NULL OR OLD.lease_until<=unixepoch()) AND NEW.fence=OLD.fence+1
   AND NEW.lease_token IS NOT NULL AND NEW.lease_token IS NOT OLD.lease_token AND NEW.lease_until>unixepoch() AND NEW.lease_until<=unixepoch()+300
   AND NEW.provider_started_at IS OLD.provider_started_at AND NEW.provider_reference IS OLD.provider_reference AND NEW.provider_finished_at IS OLD.provider_finished_at
   AND NEW.artifact_manifest_json IS OLD.artifact_manifest_json AND NEW.artifact_stored_at IS OLD.artifact_stored_at AND NEW.result_json IS OLD.result_json AND NEW.review_reason IS OLD.review_reason)
   THEN RAISE(ABORT,'gift photo invalid lease takeover') END
 ELSE CASE WHEN OLD.lease_until IS NULL OR OLD.lease_until<=unixepoch() THEN RAISE(ABORT,'gift photo lease lost') END END;
 SELECT CASE WHEN (NEW.provider_started_at IS NOT OLD.provider_started_at OR NEW.provider_reference IS NOT OLD.provider_reference OR NEW.provider_finished_at IS NOT OLD.provider_finished_at OR NEW.artifact_manifest_json IS NOT OLD.artifact_manifest_json OR NEW.artifact_stored_at IS NOT OLD.artifact_stored_at OR NEW.result_json IS NOT OLD.result_json OR NEW.review_reason IS NOT OLD.review_reason) AND NOT EXISTS(SELECT 1 FROM gift_events e
  WHERE e.id=OLD.event_id AND e.photo_status='generating' AND e.claim_token=OLD.lease_token AND e.lease_until=OLD.lease_until AND e.lease_until>unixepoch())
  THEN RAISE(ABORT,'gift photo evidence requires current claim') END;
 SELECT CASE WHEN (OLD.provider_started_at IS NOT NULL AND NEW.provider_started_at IS NOT OLD.provider_started_at)
  OR (OLD.provider_reference IS NOT NULL AND NEW.provider_reference IS NOT OLD.provider_reference)
  OR (OLD.provider_finished_at IS NOT NULL AND NEW.provider_finished_at IS NOT OLD.provider_finished_at)
  OR (OLD.artifact_manifest_json IS NOT NULL AND NEW.artifact_manifest_json IS NOT OLD.artifact_manifest_json)
  OR (OLD.artifact_stored_at IS NOT NULL AND NEW.artifact_stored_at IS NOT OLD.artifact_stored_at)
  OR (OLD.result_json IS NOT NULL AND NEW.result_json IS NOT OLD.result_json)
  OR (OLD.review_reason IS NOT NULL AND NEW.review_reason IS NOT OLD.review_reason)
  THEN RAISE(ABORT,'gift photo evidence is immutable') END;
END;
CREATE TRIGGER gift_photo_manifest_binding BEFORE UPDATE OF artifact_manifest_json ON gift_photo_operation_details
 WHEN OLD.artifact_manifest_json IS NULL AND NEW.artifact_manifest_json IS NOT NULL BEGIN
 SELECT CASE WHEN json_type(NEW.artifact_manifest_json,'$.bytes') IS NOT 'integer' OR json_extract(NEW.artifact_manifest_json,'$.bytes') NOT BETWEEN 12 AND 4194304
  OR json_type(NEW.artifact_manifest_json,'$.previewBytes') IS NOT 'integer' OR json_extract(NEW.artifact_manifest_json,'$.previewBytes') NOT BETWEEN 12 AND 4194304
  OR json_type(NEW.artifact_manifest_json,'$.sha256') IS NOT 'text' OR length(json_extract(NEW.artifact_manifest_json,'$.sha256'))<>64
  OR json_extract(NEW.artifact_manifest_json,'$.sha256') GLOB '*[^0-9a-f]*'
  OR json_type(NEW.artifact_manifest_json,'$.previewSha256') IS NOT 'text' OR length(json_extract(NEW.artifact_manifest_json,'$.previewSha256'))<>64
  OR json_extract(NEW.artifact_manifest_json,'$.previewSha256') GLOB '*[^0-9a-f]*'
  OR json_extract(NEW.artifact_manifest_json,'$.key') IS NOT 'private-photos/v1/original/'||NEW.attempt_id||'.webp'
  OR json_extract(NEW.artifact_manifest_json,'$.previewKey') IS NOT 'private-photos/v1/preview/'||json_extract(NEW.snapshot_json,'$.previewId')||'.webp'
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.id') IS NOT NEW.attempt_id
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.category') IS NOT 'exclusive'
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.originalKey') IS NOT json_extract(NEW.artifact_manifest_json,'$.key')
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.previewKey') IS NOT json_extract(NEW.artifact_manifest_json,'$.previewKey')
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.sha256') IS NOT json_extract(NEW.artifact_manifest_json,'$.sha256')
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.characterKey') IS NOT json_extract(NEW.snapshot_json,'$.context.gender')||'_'||json_extract(NEW.snapshot_json,'$.context.archetype')
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.reason') IS NOT 'server_generation_provenance'
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.metadata.provenance') IS NOT 'gift'
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.metadata.eventId') IS NOT NEW.event_id
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.metadata.recipientUserId') IS NOT json_extract(NEW.snapshot_json,'$.context.userId')
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.metadata.recipientCharacterId') IS NOT json_extract(NEW.snapshot_json,'$.context.characterId')
  OR json_extract(NEW.artifact_manifest_json,'$.catalog.metadata.outfit') IS NOT json_extract(NEW.snapshot_json,'$.context.outfitKey')
  THEN RAISE(ABORT,'gift photo invalid private manifest') END;
END;
CREATE TRIGGER gift_photo_parent_guard BEFORE UPDATE ON gift_events BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM gift_photo_operation_details d WHERE d.event_id=OLD.id AND d.write_scope='parent' AND d.lease_until>unixepoch()
  AND ((NEW.photo_status='generating' AND NEW.claim_token=d.lease_token AND NEW.lease_until=d.lease_until)
   OR (NEW.photo_status IN ('ready','failed') AND OLD.claim_token=d.lease_token AND OLD.lease_until=d.lease_until)))
 THEN RAISE(ABORT,'gift photo coordinator required') END;
 SELECT CASE WHEN NEW.photo_status='failed' AND EXISTS(SELECT 1 FROM gift_photo_operation_details WHERE event_id=OLD.id AND provider_started_at IS NOT NULL)
  THEN RAISE(ABORT,'gift photo uncertain provider cannot fail') END;
 SELECT CASE WHEN NEW.photo_status='ready' AND NOT EXISTS(SELECT 1 FROM gift_photo_operation_details d JOIN generated_images i ON i.id=NEW.image_id
  JOIN conversation_history m ON m.id=NEW.photo_message_id AND m.telegram_id=NEW.user_id AND m.character_id=NEW.character_id AND m.role='assistant'
  WHERE d.event_id=OLD.id AND d.result_json IS NOT NULL AND d.artifact_stored_at IS NOT NULL
   AND i.r2_key=json_extract(d.artifact_manifest_json,'$.key') AND i.blur_r2_key=json_extract(d.artifact_manifest_json,'$.previewKey')
   AND i.r2_url='/api/photos/content?photo_id='||d.attempt_id||'&variant=original'
   AND json_extract(d.result_json,'$.imageId')=NEW.image_id AND json_extract(d.result_json,'$.messageId')=NEW.photo_message_id
   AND json_extract(d.result_json,'$.imageUrl')=i.r2_url)
  THEN RAISE(ABORT,'gift photo publication evidence required') END;
END;
CREATE TRIGGER gift_photo_parent_permit AFTER UPDATE ON gift_events
 WHEN EXISTS(SELECT 1 FROM gift_photo_operation_details WHERE event_id=NEW.id)
 BEGIN UPDATE gift_photo_operation_details SET write_scope=NULL WHERE event_id=NEW.id; END;
CREATE TRIGGER gift_photo_detail_no_delete BEFORE DELETE ON gift_photo_operation_details
 BEGIN SELECT RAISE(ABORT,'gift photo detail is durable'); END;
