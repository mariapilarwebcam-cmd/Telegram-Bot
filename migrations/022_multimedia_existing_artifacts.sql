-- 022: existing_verified is a fixed selection of an already verified private pool
-- artifact. No pool creation/import/backfill, no economic ledger or activation.
-- Requires complete 013/014/016/020/021. Apply this whole file ATOMICALLY.
-- Default origin remains generated when the sidecar is absent. Its original
-- 020/021 validation branch is retained without relaxing provider requirements.
SELECT version FROM multimedia_contract_versions WHERE version=21;
SELECT photo_id,epoch_token FROM photo_pool_members LIMIT 0;
CREATE TABLE multimedia_existing_artifacts (
 operation_id INTEGER PRIMARY KEY REFERENCES multimedia_operation_details(operation_id) ON DELETE RESTRICT,
 origin TEXT NOT NULL DEFAULT 'existing_verified' CHECK(origin='existing_verified'),
 image_id INTEGER NOT NULL REFERENCES generated_images(id) ON DELETE RESTRICT,
 photo_id TEXT NOT NULL REFERENCES photo_assets(id) ON DELETE RESTRICT,
 epoch_token TEXT NOT NULL REFERENCES photo_pool_epochs(token) ON DELETE RESTRICT,
 storage_namespace TEXT NOT NULL,
 original_key TEXT NOT NULL,
 preview_key TEXT NOT NULL,
 content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64 AND content_sha256 NOT GLOB '*[^0-9a-f]*'),
 preview_sha256 TEXT NOT NULL CHECK(length(preview_sha256)=64 AND preview_sha256 NOT GLOB '*[^0-9a-f]*'),
 original_bytes INTEGER NOT NULL CHECK(typeof(original_bytes)='integer' AND original_bytes BETWEEN 12 AND 4194304),
 preview_bytes INTEGER NOT NULL CHECK(typeof(preview_bytes)='integer' AND preview_bytes BETWEEN 12 AND 4194304),
 selection_json TEXT NOT NULL CHECK(json_valid(selection_json) AND json_type(selection_json)='object'),
 verified_at INTEGER NOT NULL DEFAULT(unixepoch()) CHECK(typeof(verified_at)='integer' AND verified_at>0)
);
CREATE INDEX multimedia_existing_photo ON multimedia_existing_artifacts(photo_id,operation_id);
CREATE TRIGGER multimedia_existing_initial BEFORE INSERT ON multimedia_existing_artifacts BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM multimedia_existing_artifacts WHERE operation_id=NEW.operation_id) THEN RAISE(ABORT,'existing selection already fixed') END;
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM multimedia_operation_details d JOIN inventory_operation_results o ON o.id=d.operation_id
  JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id
  JOIN generated_images i ON i.id=NEW.image_id JOIN photo_asset_aliases a ON a.image_id=i.id AND a.photo_id=NEW.photo_id
  JOIN photo_assets p ON p.id=a.photo_id JOIN photo_pool_members m ON m.photo_id=p.id
  JOIN photo_pool_epochs e ON e.id=1 AND e.version=16 AND e.token=m.epoch_token
  JOIN commercial_epoch ce ON ce.id=1 AND ce.version=14
  WHERE d.operation_id=NEW.operation_id AND o.operation_kind='image' AND o.status='pending' AND o.refunded=0
   AND d.funding_kind IN('free','gems','vip_photo') AND d.compensated_at IS NULL AND d.artifact_manifest_json IS NULL AND d.result_json IS NULL
   AND o.provider_started_at IS NULL AND o.provider_attempt_id IS NULL AND o.provider_reference IS NULL AND o.provider_finished_at IS NULL AND o.generated_at IS NULL AND o.stored_at IS NULL AND o.published_at IS NULL AND o.image_id IS NULL
   AND p.category='reusable' AND p.storage_access='private' AND i.status='active'
   AND p.character_key=c.gender||'_'||c.archetype AND i.gender||'_'||i.archetype=p.character_key
   AND i.id>e.image_floor AND i.id>ce.image_floor AND p.rowid>e.asset_floor
   AND m.provenance='server_generation' AND e.token=NEW.epoch_token
   AND m.original_key=p.original_key AND m.preview_key=p.preview_key AND m.storage_namespace=p.storage_namespace AND m.content_sha256=p.content_sha256
   AND i.r2_key=p.original_key AND i.blur_r2_key=p.preview_key
   AND NEW.original_key=p.original_key AND NEW.preview_key=p.preview_key AND NEW.storage_namespace=p.storage_namespace AND NEW.content_sha256=p.content_sha256
   AND json_extract(d.snapshot_json,'$.terms.artifactOrigin') IS 'existing_verified'
   AND json_extract(d.snapshot_json,'$.terms.selection.imageId') IS NEW.image_id
   AND json_extract(d.snapshot_json,'$.terms.selection.photoId') IS NEW.photo_id
   AND json_extract(d.snapshot_json,'$.terms.selection.epochToken') IS NEW.epoch_token
   AND json_extract(d.snapshot_json,'$.terms.selection.namespace') IS NEW.storage_namespace
   AND json_extract(d.snapshot_json,'$.terms.selection.key') IS NEW.original_key
   AND json_extract(d.snapshot_json,'$.terms.selection.previewKey') IS NEW.preview_key
   AND json_extract(d.snapshot_json,'$.terms.selection.sha256') IS NEW.content_sha256
   AND json_extract(d.snapshot_json,'$.terms.selection.previewSha256') IS NEW.preview_sha256
   AND json_extract(d.snapshot_json,'$.terms.selection.bytes') IS NEW.original_bytes
   AND json_extract(d.snapshot_json,'$.terms.selection.previewBytes') IS NEW.preview_bytes
   AND NEW.verified_at BETWEEN unixepoch()-120 AND unixepoch()+5
   AND json_extract(d.snapshot_json,'$.terms.selection.verifiedAt') IS NEW.verified_at
   AND json_extract(d.snapshot_json,'$.terms.selection.context') IS json(NEW.selection_json)
 ) THEN RAISE(ABORT,'existing artifact provenance or snapshot invalid') END;
END;
CREATE TRIGGER multimedia_existing_no_update BEFORE UPDATE ON multimedia_existing_artifacts BEGIN SELECT RAISE(ABORT,'existing selection immutable'); END;
CREATE TRIGGER multimedia_existing_no_delete BEFORE DELETE ON multimedia_existing_artifacts BEGIN SELECT RAISE(ABORT,'existing selection cannot be deleted'); END;
DROP TRIGGER multimedia_manifest;
CREATE TRIGGER multimedia_manifest BEFORE UPDATE OF artifact_manifest_json ON multimedia_operation_details WHEN NOT EXISTS(SELECT 1 FROM multimedia_existing_artifacts WHERE operation_id=OLD.operation_id) AND OLD.artifact_manifest_json IS NULL AND NEW.artifact_manifest_json IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inventory_operation_results WHERE id=NEW.operation_id AND status='pending' AND generated_at IS NOT NULL AND provider_finished_at IS NOT NULL) OR NEW.compensated_at IS NOT NULL THEN RAISE(ABORT,'multimedia artifact phase invalid') END;
END;

CREATE TRIGGER multimedia_existing_manifest BEFORE UPDATE OF artifact_manifest_json ON multimedia_operation_details
WHEN EXISTS(SELECT 1 FROM multimedia_existing_artifacts WHERE operation_id=OLD.operation_id) AND NEW.artifact_manifest_json IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_existing_artifacts a JOIN inventory_operation_results o ON o.id=a.operation_id
  WHERE a.operation_id=OLD.operation_id AND o.status='pending' AND o.provider_started_at IS NULL AND o.provider_attempt_id IS NULL AND o.provider_reference IS NULL AND o.provider_finished_at IS NULL AND o.generated_at IS NULL AND NEW.compensated_at IS NULL
   AND json_extract(NEW.artifact_manifest_json,'$.key') IS a.original_key AND json_extract(NEW.artifact_manifest_json,'$.previewKey') IS a.preview_key
   AND json_extract(NEW.artifact_manifest_json,'$.sha256') IS a.content_sha256 AND json_extract(NEW.artifact_manifest_json,'$.bytes') IS a.original_bytes
   AND json_extract(NEW.artifact_manifest_json,'$.previewSha256') IS a.preview_sha256 AND json_extract(NEW.artifact_manifest_json,'$.previewBytes') IS a.preview_bytes)
 THEN RAISE(ABORT,'existing artifact manifest mismatch') END;
END;
DROP TRIGGER multimedia_parent_update;
CREATE TRIGGER multimedia_parent_update BEFORE UPDATE ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id) BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND write_scope='operation' AND lease_until>unixepoch()) THEN RAISE(ABORT,'multimedia coordinator required') END;
 SELECT CASE WHEN NEW.id IS NOT OLD.id OR NEW.user_id IS NOT OLD.user_id OR NEW.operation_kind IS NOT OLD.operation_kind OR NEW.operation_key IS NOT OLD.operation_key OR NEW.operation_source IS NOT OLD.operation_source OR NEW.request_fingerprint IS NOT OLD.request_fingerprint OR NEW.character_id IS NOT OLD.character_id OR NEW.inventory_reservation_id IS NOT OLD.inventory_reservation_id OR NEW.created_at IS NOT OLD.created_at OR NEW.claim_token IS NOT OLD.claim_token OR NEW.lease_until IS NOT OLD.lease_until OR NEW.attempt_count IS NOT OLD.attempt_count THEN RAISE(ABORT,'multimedia parent immutable identity') END;
 SELECT CASE WHEN OLD.status IN('succeeded','failed') OR (OLD.status='review' AND NEW.status<>'review') OR NEW.refunded<OLD.refunded THEN RAISE(ABORT,'multimedia terminal or invalid transition') END;
 SELECT CASE WHEN NEW.status='failed' AND NOT ((NEW.refunded=1 AND EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND compensated_at IS NOT NULL)) OR (EXISTS(SELECT 1 FROM multimedia_operation_details d WHERE d.operation_id=OLD.id AND d.funding_kind='free' AND d.units=0 AND d.debit_ledger_id IS NULL AND d.inventory_reservation_id IS NULL AND d.vip_cycle_marker IS NULL AND d.compensated_at IS NULL AND d.compensation_ledger_id IS NULL AND d.artifact_manifest_json IS NULL AND d.result_json IS NULL) AND NEW.refunded=0 AND NEW.provider_started_at IS NULL AND NEW.provider_attempt_id IS NULL AND NEW.provider_reference IS NULL AND NEW.provider_finished_at IS NULL AND NEW.generated_at IS NULL AND NEW.stored_at IS NULL AND NEW.published_at IS NULL AND NEW.delivered_at IS NULL AND NEW.image_id IS NULL AND NEW.message_id IS NULL AND NEW.offer_id IS NULL AND NEW.image_url IS NULL AND NEW.r2_key IS NULL AND NEW.blur_r2_key IS NULL AND NEW.audio_message_id IS NULL AND NEW.audio_r2_key IS NULL AND NEW.locked IS NULL AND NOT EXISTS(SELECT 1 FROM gem_transactions g WHERE g.charge_id IN('multimedia:v1:'||OLD.id||':debit','multimedia:v1:'||OLD.id||':compensation')) AND NOT EXISTS(SELECT 1 FROM inventory_consumption_reservations r WHERE r.user_id=OLD.user_id AND r.operation_kind=OLD.operation_kind AND r.operation_key=OLD.operation_key))) THEN RAISE(ABORT,'multimedia compensation required') END;
 SELECT CASE WHEN NEW.refunded=1 AND NEW.status<>'failed' THEN RAISE(ABORT,'multimedia inconsistent refund') END;
 SELECT CASE WHEN NEW.status='succeeded' AND NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND result_json IS NOT NULL AND artifact_manifest_json IS NOT NULL AND compensated_at IS NULL) THEN RAISE(ABORT,'multimedia result required') END;
 SELECT CASE WHEN NEW.status='succeeded' AND (NEW.stored_at IS NULL OR NEW.published_at IS NULL OR (NEW.operation_kind='image' AND (NEW.image_id IS NULL OR NEW.message_id IS NULL)) OR (NEW.operation_kind='audio' AND NEW.audio_message_id IS NULL)) THEN RAISE(ABORT,'multimedia publication incomplete') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_existing_artifacts WHERE operation_id=OLD.id) AND ((NEW.provider_started_at IS NOT NULL AND NEW.provider_attempt_id IS NULL) OR (NEW.provider_finished_at IS NOT NULL AND NEW.provider_started_at IS NULL) OR (NEW.generated_at IS NOT NULL AND NEW.provider_finished_at IS NULL) OR (NEW.stored_at IS NOT NULL AND (NEW.generated_at IS NULL OR NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND artifact_manifest_json IS NOT NULL)))) THEN RAISE(ABORT,'multimedia phase invalid') END;
END;

CREATE TRIGGER multimedia_existing_parent BEFORE UPDATE ON inventory_operation_results
WHEN EXISTS(SELECT 1 FROM multimedia_existing_artifacts WHERE operation_id=OLD.id) BEGIN
 SELECT CASE WHEN NEW.provider_started_at IS NOT NULL OR NEW.provider_attempt_id IS NOT NULL OR NEW.provider_reference IS NOT NULL OR NEW.provider_finished_at IS NOT NULL OR NEW.generated_at IS NOT NULL
 THEN RAISE(ABORT,'existing artifact must not simulate provider') END;
 SELECT CASE WHEN NEW.image_id IS NOT NULL AND NEW.image_id IS NOT (SELECT image_id FROM multimedia_existing_artifacts WHERE operation_id=OLD.id) THEN RAISE(ABORT,'existing image selection mismatch') END;
 SELECT CASE WHEN NEW.stored_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND artifact_manifest_json IS NOT NULL) THEN RAISE(ABORT,'existing artifact storage proof missing') END;
END;
CREATE TRIGGER multimedia_existing_origin_required BEFORE UPDATE ON inventory_operation_results
WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND json_extract(snapshot_json,'$.terms.artifactOrigin')='existing_verified') AND NOT EXISTS(SELECT 1 FROM multimedia_existing_artifacts WHERE operation_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'existing artifact selection missing'); END;

-- A pending acquisition of the same canonical content cannot be charged twice,
-- even through two different request IDs. SQL abort rolls back the entire debit.
CREATE TRIGGER multimedia_existing_pending BEFORE INSERT ON multimedia_existing_artifacts
WHEN EXISTS(SELECT 1 FROM multimedia_existing_artifacts a
 JOIN inventory_operation_results prior ON prior.id=a.operation_id
 JOIN inventory_operation_results current ON current.id=NEW.operation_id
 WHERE a.photo_id=NEW.photo_id AND prior.user_id=current.user_id
 AND prior.status IN('pending','review') AND prior.refunded=0)
BEGIN SELECT RAISE(ABORT,'existing photo acquisition pending'); END;
-- Publication/adoption rechecks privacy and membership, not mutable user outfits.
-- A changed or withdrawn asset remains pending/review; it is never regenerated.
CREATE TRIGGER multimedia_existing_current BEFORE UPDATE ON inventory_operation_results
WHEN NEW.stored_at IS NOT NULL AND (OLD.stored_at IS NULL OR NEW.status='succeeded') AND EXISTS(SELECT 1 FROM multimedia_existing_artifacts WHERE operation_id=OLD.id) BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_existing_artifacts a
 JOIN photo_assets p ON p.id=a.photo_id JOIN generated_images i ON i.id=a.image_id
 JOIN photo_asset_aliases l ON l.image_id=i.id AND l.photo_id=p.id
 JOIN photo_pool_members m ON m.photo_id=p.id JOIN photo_pool_epochs e ON e.id=1 AND e.version=16 AND e.token=m.epoch_token
 WHERE a.operation_id=OLD.id AND p.category='reusable' AND p.storage_access='private' AND i.status='active'
 AND p.original_key=a.original_key AND p.preview_key=a.preview_key AND p.storage_namespace=a.storage_namespace AND p.content_sha256=a.content_sha256
 AND i.r2_key=p.original_key AND i.blur_r2_key=p.preview_key AND i.id>e.image_floor AND p.rowid>e.asset_floor
 AND m.epoch_token=a.epoch_token AND m.provenance='server_generation' AND m.original_key=p.original_key AND m.preview_key=p.preview_key AND m.storage_namespace=p.storage_namespace AND m.content_sha256=p.content_sha256
 AND json_extract(p.metadata_json,'$.outfit') IS json_extract(a.selection_json,'$.outfit')
 AND (json_extract(a.selection_json,'$.turbo')=0 OR json_extract(p.metadata_json,'$.poolKey') IS json_extract(a.selection_json,'$.tagKey')))
 THEN RAISE(ABORT,'existing artifact no longer eligible') END;
END;


-- Existing unlock/delivery writers are transactional. Fence a conflicting
-- acquisition until the reserved operation publishes or resolves; its debit
-- and right must not race a second purchase of the same canonical photograph.
CREATE TRIGGER multimedia_existing_grant BEFORE INSERT ON photo_access_grants
WHEN EXISTS(SELECT 1 FROM multimedia_existing_artifacts a JOIN inventory_operation_results o ON o.id=a.operation_id WHERE a.photo_id=NEW.photo_id AND o.user_id=NEW.user_id AND o.status IN('pending','review') AND o.refunded=0)
 AND NOT EXISTS(SELECT 1 FROM multimedia_existing_artifacts a JOIN inventory_operation_results o ON o.id=a.operation_id JOIN multimedia_operation_details d ON d.operation_id=o.id WHERE a.photo_id=NEW.photo_id AND o.user_id=NEW.user_id AND o.status='pending' AND d.write_scope='operation' AND d.lease_until>unixepoch())
BEGIN SELECT RAISE(ABORT,'existing photo acquisition pending'); END;
CREATE TRIGGER multimedia_existing_acquisition BEFORE INSERT ON commercial_events
WHEN NEW.kind='acquisition_confirmed' AND EXISTS(SELECT 1 FROM multimedia_existing_artifacts a JOIN inventory_operation_results o ON o.id=a.operation_id WHERE a.photo_id=NEW.photo_id AND o.user_id=NEW.user_id AND o.status IN('pending','review') AND o.refunded=0)
 AND NOT EXISTS(SELECT 1 FROM multimedia_existing_artifacts a JOIN inventory_operation_results o ON o.id=a.operation_id JOIN multimedia_operation_details d ON d.operation_id=o.id WHERE a.photo_id=NEW.photo_id AND o.user_id=NEW.user_id AND o.status='pending' AND d.write_scope='operation' AND d.lease_until>unixepoch())
BEGIN SELECT RAISE(ABORT,'existing photo acquisition pending'); END;


-- Strict VIP epoch representation compatibility. Validation only: no UPDATE of
-- users, no conversion/backfill. Same marker, quota cap and atomic compensation.
DROP TRIGGER multimedia_initial;
CREATE TRIGGER multimedia_initial BEFORE INSERT ON multimedia_operation_details BEGIN
 SELECT CASE WHEN NEW.fence<>0 OR NEW.lease_token IS NOT NULL OR NEW.lease_until IS NOT NULL OR NEW.write_scope IS NOT NULL OR NEW.compensated_at IS NOT NULL OR NEW.artifact_manifest_json IS NOT NULL OR NEW.result_json IS NOT NULL
 THEN RAISE(ABORT,'multimedia invalid initial state') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inventory_operation_results o JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id
 WHERE o.id=NEW.operation_id AND o.operation_source='client' AND o.status='pending' AND o.refunded=0 AND o.provider_started_at IS NULL AND o.provider_attempt_id IS NULL AND o.provider_reference IS NULL AND o.provider_finished_at IS NULL AND o.generated_at IS NULL AND o.stored_at IS NULL AND o.published_at IS NULL AND o.image_id IS NULL AND o.message_id IS NULL AND o.audio_message_id IS NULL AND o.image_url IS NULL AND o.r2_key IS NULL AND o.blur_r2_key IS NULL AND o.audio_r2_key IS NULL AND o.offer_id IS NULL AND o.locked IS NULL
 AND (NEW.funding_kind<>'vip_photo' OR o.operation_kind='image') AND (NEW.funding_kind<>'vip_audio' OR o.operation_kind='audio')
 AND ((NEW.funding_kind<>'inventory' AND o.inventory_reservation_id IS NULL) OR (o.inventory_reservation_id=NEW.inventory_reservation_id AND EXISTS(SELECT 1 FROM inventory_consumption_reservations r WHERE r.id=NEW.inventory_reservation_id AND r.user_id=o.user_id AND r.operation_kind=o.operation_kind AND r.operation_key=o.operation_key AND r.status='pending'))))
 THEN RAISE(ABORT,'multimedia invalid source') END;
 SELECT CASE WHEN NEW.funding_kind='gems' AND NOT EXISTS(SELECT 1 FROM gem_transactions g JOIN inventory_operation_results o ON o.id=NEW.operation_id WHERE g.id=NEW.debit_ledger_id AND g.telegram_id=o.user_id AND typeof(g.amount)='integer' AND g.amount=-NEW.units AND g.transaction_type=CASE o.operation_kind WHEN 'image' THEN 'image' ELSE 'audio' END AND g.charge_id='multimedia:v1:'||o.id||':debit')
 THEN RAISE(ABORT,'multimedia invalid debit') END;
 SELECT CASE WHEN NEW.funding_kind IN('vip_photo','vip_audio') AND NOT EXISTS(SELECT 1 FROM users u JOIN inventory_operation_results o ON o.user_id=u.telegram_id WHERE o.id=NEW.operation_id AND
 ((NEW.funding_kind='vip_photo' AND typeof(u.photo_tokens_at) IN('integer','text') AND length(CAST(u.photo_tokens_at AS TEXT)) BETWEEN 1 AND 16 AND substr(CAST(u.photo_tokens_at AS TEXT),1,1) BETWEEN '1' AND '9' AND CAST(u.photo_tokens_at AS TEXT) NOT GLOB '*[^0-9]*' AND CAST(CAST(u.photo_tokens_at AS INTEGER) AS TEXT)=CAST(u.photo_tokens_at AS TEXT) COLLATE BINARY AND CAST(u.photo_tokens_at AS INTEGER) BETWEEN 1 AND 9007199254740991 AND CAST(u.photo_tokens_at AS TEXT)=NEW.vip_cycle_marker COLLATE BINARY AND u.photo_tokens=NEW.vip_after) OR (NEW.funding_kind='vip_audio' AND datetime(u.audio_last_refill_at) IS u.audio_last_refill_at AND u.audio_last_refill_at=NEW.vip_cycle_marker AND u.audio_tokens=NEW.vip_after))) THEN RAISE(ABORT,'multimedia invalid VIP receipt') END;
END;
DROP TRIGGER multimedia_compensation;
CREATE TRIGGER multimedia_compensation BEFORE UPDATE OF compensated_at ON multimedia_operation_details
WHEN OLD.compensated_at IS NULL AND NEW.compensated_at IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inventory_operation_results o WHERE o.id=NEW.operation_id AND o.status='pending' AND o.refunded=0 AND o.provider_started_at IS NULL AND o.provider_attempt_id IS NULL AND o.provider_reference IS NULL AND o.provider_finished_at IS NULL AND o.generated_at IS NULL AND o.stored_at IS NULL AND o.published_at IS NULL)
 THEN RAISE(ABORT,'multimedia unsafe compensation') END;
 SELECT CASE WHEN NEW.funding_kind='gems' AND NOT EXISTS(SELECT 1 FROM gem_transactions g JOIN inventory_operation_results o ON o.id=NEW.operation_id WHERE g.id=NEW.compensation_ledger_id AND g.telegram_id=o.user_id AND typeof(g.amount)='integer' AND g.amount=NEW.units AND g.transaction_type='refund' AND g.charge_id='multimedia:v1:'||o.id||':compensation') THEN RAISE(ABORT,'multimedia invalid compensation ledger') END;
 SELECT CASE WHEN NEW.funding_kind='inventory' AND NOT EXISTS(SELECT 1 FROM inventory_consumption_reservations r WHERE r.id=NEW.inventory_reservation_id AND r.status='refunded' AND r.refunded_inventory_id IS NOT NULL) THEN RAISE(ABORT,'multimedia inventory not restored') END;
 SELECT CASE WHEN NEW.funding_kind IN('vip_photo','vip_audio') AND NOT EXISTS(SELECT 1 FROM users u JOIN inventory_operation_results o ON o.user_id=u.telegram_id WHERE o.id=NEW.operation_id AND ((NEW.funding_kind='vip_photo' AND typeof(u.photo_tokens_at) IN('integer','text') AND length(CAST(u.photo_tokens_at AS TEXT)) BETWEEN 1 AND 16 AND substr(CAST(u.photo_tokens_at AS TEXT),1,1) BETWEEN '1' AND '9' AND CAST(u.photo_tokens_at AS TEXT) NOT GLOB '*[^0-9]*' AND CAST(CAST(u.photo_tokens_at AS INTEGER) AS TEXT)=CAST(u.photo_tokens_at AS TEXT) COLLATE BINARY AND CAST(u.photo_tokens_at AS INTEGER) BETWEEN 1 AND 9007199254740991 AND CAST(u.photo_tokens_at AS TEXT)=NEW.vip_cycle_marker COLLATE BINARY AND u.photo_tokens=NEW.compensation_vip_after) OR (NEW.funding_kind='vip_audio' AND datetime(u.audio_last_refill_at) IS u.audio_last_refill_at AND u.audio_last_refill_at=NEW.vip_cycle_marker AND u.audio_tokens=NEW.compensation_vip_after))) THEN RAISE(ABORT,'multimedia VIP cycle changed') END;
END;

CREATE TABLE multimedia_existing_schema(version INTEGER PRIMARY KEY CHECK(version=22));
INSERT INTO multimedia_existing_schema(version) VALUES(22);
