-- 020: shared multimedia infrastructure only. Requires complete 002,008,009,012.
-- No backfill, activation, balances or provider calls. Install once after schema preflight.
-- Trusted backend writers only: SQL cannot authenticate processes sharing DB credentials.
-- write_scope is a transaction-local-by-contract, single-mutation permit. The helper
-- never commits an open permit. Existing writers do not open it and fail closed.
CREATE TABLE multimedia_operation_details (
 operation_id INTEGER PRIMARY KEY REFERENCES inventory_operation_results(id) ON DELETE RESTRICT,
 contract_version INTEGER NOT NULL CHECK(contract_version=1),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json) AND json_type(snapshot_json)='object'),
 funding_kind TEXT NOT NULL CHECK(funding_kind IN('inventory','gems','vip_photo','vip_audio','free')),
 units INTEGER NOT NULL CHECK(typeof(units)='integer' AND units>=0),
 inventory_reservation_id INTEGER UNIQUE REFERENCES inventory_consumption_reservations(id) ON DELETE RESTRICT,
 debit_ledger_id INTEGER UNIQUE REFERENCES gem_transactions(id) ON DELETE RESTRICT,
 vip_cycle_marker TEXT,
 vip_before INTEGER,
 vip_after INTEGER,
 reserved_at INTEGER NOT NULL DEFAULT(unixepoch()) CHECK(typeof(reserved_at)='integer' AND reserved_at>0),
 compensation_ledger_id INTEGER UNIQUE REFERENCES gem_transactions(id) ON DELETE RESTRICT,
 compensated_at INTEGER CHECK(compensated_at IS NULL OR (typeof(compensated_at)='integer' AND compensated_at>0)),
 compensation_vip_before INTEGER,
 compensation_vip_after INTEGER,
 artifact_manifest_json TEXT CHECK(artifact_manifest_json IS NULL OR (json_valid(artifact_manifest_json) AND json_type(artifact_manifest_json)='object')),
 result_json TEXT CHECK(result_json IS NULL OR (json_valid(result_json) AND json_type(result_json)='object')),
 fence INTEGER NOT NULL DEFAULT 0 CHECK(typeof(fence)='integer' AND fence>=0),
 lease_token TEXT,
 lease_until INTEGER,
 write_scope TEXT CHECK(write_scope IS NULL OR write_scope IN('operation','audio','inventory')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((lease_token IS NULL AND lease_until IS NULL) OR (lease_token IS NOT NULL AND length(lease_token)>=16 AND typeof(lease_until)='integer' AND lease_until>0)),
 CHECK(
  (funding_kind='inventory' AND units=1 AND inventory_reservation_id IS NOT NULL AND debit_ledger_id IS NULL AND vip_cycle_marker IS NULL AND vip_before IS NULL AND vip_after IS NULL) OR
  (funding_kind='gems' AND units>0 AND inventory_reservation_id IS NULL AND debit_ledger_id IS NOT NULL AND vip_cycle_marker IS NULL AND vip_before IS NULL AND vip_after IS NULL) OR
  (funding_kind IN('vip_photo','vip_audio') AND units=1 AND inventory_reservation_id IS NULL AND debit_ledger_id IS NULL AND vip_cycle_marker IS NOT NULL AND length(vip_cycle_marker)>0 AND typeof(vip_before)='integer' AND vip_before BETWEEN 1 AND 5 AND typeof(vip_after)='integer' AND vip_after=vip_before-1) OR
  (funding_kind='free' AND units=0 AND inventory_reservation_id IS NULL AND debit_ledger_id IS NULL AND vip_cycle_marker IS NULL AND vip_before IS NULL AND vip_after IS NULL)
 ),
 CHECK((compensated_at IS NULL AND compensation_ledger_id IS NULL AND compensation_vip_before IS NULL AND compensation_vip_after IS NULL) OR
  (compensated_at IS NOT NULL AND funding_kind<>'free' AND result_json IS NULL AND artifact_manifest_json IS NULL AND
   ((funding_kind='gems' AND compensation_ledger_id IS NOT NULL AND compensation_ledger_id<>debit_ledger_id AND compensation_vip_before IS NULL AND compensation_vip_after IS NULL) OR
    (funding_kind='inventory' AND compensation_ledger_id IS NULL AND compensation_vip_before IS NULL AND compensation_vip_after IS NULL) OR
    (funding_kind IN('vip_photo','vip_audio') AND compensation_ledger_id IS NULL AND typeof(compensation_vip_before)='integer' AND compensation_vip_before BETWEEN 0 AND 4 AND typeof(compensation_vip_after)='integer' AND compensation_vip_after=compensation_vip_before+1))))
);
CREATE INDEX multimedia_operation_lease ON multimedia_operation_details(lease_until,operation_id);
CREATE TRIGGER multimedia_no_replace BEFORE INSERT ON multimedia_operation_details
WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=NEW.operation_id)
BEGIN SELECT RAISE(ABORT,'multimedia already exists'); END;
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
 ((NEW.funding_kind='vip_photo' AND typeof(u.photo_tokens_at)='integer' AND u.photo_tokens_at>0 AND CAST(u.photo_tokens_at AS TEXT)=NEW.vip_cycle_marker AND u.photo_tokens=NEW.vip_after) OR (NEW.funding_kind='vip_audio' AND datetime(u.audio_last_refill_at) IS u.audio_last_refill_at AND u.audio_last_refill_at=NEW.vip_cycle_marker AND u.audio_tokens=NEW.vip_after))) THEN RAISE(ABORT,'multimedia invalid VIP receipt') END;
END;
CREATE TRIGGER multimedia_identity BEFORE UPDATE ON multimedia_operation_details
WHEN NEW.operation_id IS NOT OLD.operation_id OR NEW.contract_version IS NOT OLD.contract_version OR NEW.snapshot_json IS NOT OLD.snapshot_json OR NEW.funding_kind IS NOT OLD.funding_kind OR NEW.units IS NOT OLD.units OR NEW.inventory_reservation_id IS NOT OLD.inventory_reservation_id OR NEW.debit_ledger_id IS NOT OLD.debit_ledger_id OR NEW.vip_cycle_marker IS NOT OLD.vip_cycle_marker OR NEW.vip_before IS NOT OLD.vip_before OR NEW.vip_after IS NOT OLD.vip_after OR NEW.reserved_at IS NOT OLD.reserved_at OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT,'multimedia immutable identity'); END;
CREATE TRIGGER multimedia_lease BEFORE UPDATE ON multimedia_operation_details BEGIN
 SELECT CASE WHEN NEW.lease_token IS NOT OLD.lease_token AND
  (COALESCE(OLD.lease_until,0)>unixepoch() OR NEW.lease_token IS NULL OR NEW.fence<>OLD.fence+1 OR NEW.lease_until<=unixepoch() OR NEW.lease_until>unixepoch()+300 OR OLD.write_scope IS NOT NULL)
 THEN RAISE(ABORT,'multimedia invalid lease acquisition') END;
 SELECT CASE WHEN NEW.lease_token IS OLD.lease_token AND (NEW.fence<>OLD.fence OR (NEW.lease_until IS NOT OLD.lease_until AND (OLD.lease_until<=unixepoch() OR NEW.lease_until<=unixepoch() OR NEW.lease_until>unixepoch()+300)))
 THEN RAISE(ABORT,'multimedia invalid lease renewal') END;
 SELECT CASE WHEN (NEW.write_scope IS NOT NULL OR NEW.compensated_at IS NOT OLD.compensated_at OR NEW.artifact_manifest_json IS NOT OLD.artifact_manifest_json OR NEW.result_json IS NOT OLD.result_json) AND (NEW.lease_token IS NULL OR NEW.lease_until<=unixepoch()) THEN RAISE(ABORT,'multimedia live lease required') END;
END;
CREATE TRIGGER multimedia_evidence_once BEFORE UPDATE ON multimedia_operation_details
WHEN (OLD.compensated_at IS NOT NULL AND (NEW.compensated_at IS NOT OLD.compensated_at OR NEW.compensation_ledger_id IS NOT OLD.compensation_ledger_id OR NEW.compensation_vip_before IS NOT OLD.compensation_vip_before OR NEW.compensation_vip_after IS NOT OLD.compensation_vip_after)) OR (OLD.artifact_manifest_json IS NOT NULL AND NEW.artifact_manifest_json IS NOT OLD.artifact_manifest_json) OR (OLD.result_json IS NOT NULL AND NEW.result_json IS NOT OLD.result_json)
BEGIN SELECT RAISE(ABORT,'multimedia immutable evidence'); END;
CREATE TRIGGER multimedia_compensation BEFORE UPDATE OF compensated_at ON multimedia_operation_details
WHEN OLD.compensated_at IS NULL AND NEW.compensated_at IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inventory_operation_results o WHERE o.id=NEW.operation_id AND o.status='pending' AND o.refunded=0 AND o.provider_started_at IS NULL AND o.provider_attempt_id IS NULL AND o.provider_reference IS NULL AND o.provider_finished_at IS NULL AND o.generated_at IS NULL AND o.stored_at IS NULL AND o.published_at IS NULL)
 THEN RAISE(ABORT,'multimedia unsafe compensation') END;
 SELECT CASE WHEN NEW.funding_kind='gems' AND NOT EXISTS(SELECT 1 FROM gem_transactions g JOIN inventory_operation_results o ON o.id=NEW.operation_id WHERE g.id=NEW.compensation_ledger_id AND g.telegram_id=o.user_id AND typeof(g.amount)='integer' AND g.amount=NEW.units AND g.transaction_type='refund' AND g.charge_id='multimedia:v1:'||o.id||':compensation') THEN RAISE(ABORT,'multimedia invalid compensation ledger') END;
 SELECT CASE WHEN NEW.funding_kind='inventory' AND NOT EXISTS(SELECT 1 FROM inventory_consumption_reservations r WHERE r.id=NEW.inventory_reservation_id AND r.status='refunded' AND r.refunded_inventory_id IS NOT NULL) THEN RAISE(ABORT,'multimedia inventory not restored') END;
 SELECT CASE WHEN NEW.funding_kind IN('vip_photo','vip_audio') AND NOT EXISTS(SELECT 1 FROM users u JOIN inventory_operation_results o ON o.user_id=u.telegram_id WHERE o.id=NEW.operation_id AND ((NEW.funding_kind='vip_photo' AND typeof(u.photo_tokens_at)='integer' AND u.photo_tokens_at>0 AND CAST(u.photo_tokens_at AS TEXT)=NEW.vip_cycle_marker AND u.photo_tokens=NEW.compensation_vip_after) OR (NEW.funding_kind='vip_audio' AND datetime(u.audio_last_refill_at) IS u.audio_last_refill_at AND u.audio_last_refill_at=NEW.vip_cycle_marker AND u.audio_tokens=NEW.compensation_vip_after))) THEN RAISE(ABORT,'multimedia VIP cycle changed') END;
END;
CREATE TRIGGER multimedia_manifest BEFORE UPDATE OF artifact_manifest_json ON multimedia_operation_details WHEN OLD.artifact_manifest_json IS NULL AND NEW.artifact_manifest_json IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inventory_operation_results WHERE id=NEW.operation_id AND status='pending' AND generated_at IS NOT NULL AND provider_finished_at IS NOT NULL) OR NEW.compensated_at IS NOT NULL THEN RAISE(ABORT,'multimedia artifact phase invalid') END;
END;
CREATE TRIGGER multimedia_result BEFORE UPDATE OF result_json ON multimedia_operation_details WHEN OLD.result_json IS NULL AND NEW.result_json IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.artifact_manifest_json IS NULL OR NEW.compensated_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM inventory_operation_results WHERE id=NEW.operation_id AND status='pending' AND stored_at IS NOT NULL) THEN RAISE(ABORT,'multimedia publication phase invalid') END;
END;
CREATE TRIGGER multimedia_no_delete BEFORE DELETE ON multimedia_operation_details BEGIN SELECT RAISE(ABORT,'multimedia detail cannot be deleted'); END;
-- Narrow guards: rows without 020 retain the existing 009/012 contract.
CREATE TRIGGER multimedia_parent_replace BEFORE INSERT ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id WHERE o.id=NEW.id OR (o.user_id=NEW.user_id AND o.operation_kind=NEW.operation_kind AND o.operation_key=NEW.operation_key)) BEGIN SELECT RAISE(ABORT,'multimedia operation cannot be replaced'); END;
CREATE TRIGGER multimedia_parent_delete BEFORE DELETE ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id) BEGIN SELECT RAISE(ABORT,'multimedia operation cannot be deleted'); END;
CREATE TRIGGER multimedia_parent_update BEFORE UPDATE ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id) BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND write_scope='operation' AND lease_until>unixepoch()) THEN RAISE(ABORT,'multimedia coordinator required') END;
 SELECT CASE WHEN NEW.id IS NOT OLD.id OR NEW.user_id IS NOT OLD.user_id OR NEW.operation_kind IS NOT OLD.operation_kind OR NEW.operation_key IS NOT OLD.operation_key OR NEW.operation_source IS NOT OLD.operation_source OR NEW.request_fingerprint IS NOT OLD.request_fingerprint OR NEW.character_id IS NOT OLD.character_id OR NEW.inventory_reservation_id IS NOT OLD.inventory_reservation_id OR NEW.created_at IS NOT OLD.created_at OR NEW.claim_token IS NOT OLD.claim_token OR NEW.lease_until IS NOT OLD.lease_until OR NEW.attempt_count IS NOT OLD.attempt_count THEN RAISE(ABORT,'multimedia parent immutable identity') END;
 SELECT CASE WHEN OLD.status IN('succeeded','failed') OR (OLD.status='review' AND NEW.status<>'review') OR NEW.refunded<OLD.refunded THEN RAISE(ABORT,'multimedia terminal or invalid transition') END;
 SELECT CASE WHEN NEW.status='failed' AND NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND compensated_at IS NOT NULL) THEN RAISE(ABORT,'multimedia compensation required') END;
 SELECT CASE WHEN (NEW.refunded=1 AND NEW.status<>'failed') OR (NEW.status='failed' AND NEW.refunded<>1) THEN RAISE(ABORT,'multimedia inconsistent refund') END;
 SELECT CASE WHEN NEW.status='succeeded' AND NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND result_json IS NOT NULL AND artifact_manifest_json IS NOT NULL AND compensated_at IS NULL) THEN RAISE(ABORT,'multimedia result required') END;
 SELECT CASE WHEN NEW.status='succeeded' AND (NEW.stored_at IS NULL OR NEW.published_at IS NULL OR (NEW.operation_kind='image' AND (NEW.image_id IS NULL OR NEW.message_id IS NULL)) OR (NEW.operation_kind='audio' AND NEW.audio_message_id IS NULL)) THEN RAISE(ABORT,'multimedia publication incomplete') END;
 SELECT CASE WHEN (NEW.provider_started_at IS NOT NULL AND NEW.provider_attempt_id IS NULL) OR (NEW.provider_finished_at IS NOT NULL AND NEW.provider_started_at IS NULL) OR (NEW.generated_at IS NOT NULL AND NEW.provider_finished_at IS NULL) OR (NEW.stored_at IS NOT NULL AND (NEW.generated_at IS NULL OR NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND artifact_manifest_json IS NOT NULL))) THEN RAISE(ABORT,'multimedia phase invalid') END;
END;
CREATE TRIGGER multimedia_parent_permit AFTER UPDATE ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=NEW.id) BEGIN UPDATE multimedia_operation_details SET write_scope=NULL WHERE operation_id=NEW.id; END;
CREATE TRIGGER multimedia_audio_insert BEFORE INSERT ON inventory_audio_details WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=NEW.operation_id) BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_audio_details WHERE operation_id=NEW.operation_id) OR NOT EXISTS(SELECT 1 FROM multimedia_operation_details d JOIN inventory_operation_results o ON o.id=d.operation_id WHERE d.operation_id=NEW.operation_id AND o.operation_kind='audio' AND d.write_scope='audio' AND d.lease_until>unixepoch() AND NEW.phrase_state='queued' AND NEW.tts_state='queued') THEN RAISE(ABORT,'multimedia audio coordinator required') END;
END;
CREATE TRIGGER multimedia_audio_insert_permit AFTER INSERT ON inventory_audio_details WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=NEW.operation_id) BEGIN UPDATE multimedia_operation_details SET write_scope=NULL WHERE operation_id=NEW.operation_id; END;
CREATE TRIGGER multimedia_audio_delete BEFORE DELETE ON inventory_audio_details WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.operation_id) BEGIN SELECT RAISE(ABORT,'multimedia audio cannot be deleted'); END;
CREATE TRIGGER multimedia_audio_update BEFORE UPDATE ON inventory_audio_details WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.operation_id) BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.operation_id AND write_scope='audio' AND lease_until>unixepoch()) OR NEW.operation_id<>OLD.operation_id OR NEW.snapshot_json IS NOT OLD.snapshot_json THEN RAISE(ABORT,'multimedia audio immutable or unfenced') END;
 SELECT CASE WHEN (NEW.phrase_state<>OLD.phrase_state AND NOT (OLD.phrase_state='queued' AND NEW.phrase_state='started') AND NOT(OLD.phrase_state='started' AND NEW.phrase_state='finished')) OR (NEW.tts_state<>OLD.tts_state AND NOT(OLD.tts_state='queued' AND NEW.tts_state='started') AND NOT(OLD.tts_state='started' AND NEW.tts_state='finished')) OR (OLD.phrase_state='finished' AND (NEW.phrase_text IS NOT OLD.phrase_text OR NEW.emotion IS NOT OLD.emotion OR NEW.exaggeration IS NOT OLD.exaggeration)) THEN RAISE(ABORT,'multimedia audio phase regression') END;
END;
CREATE TRIGGER multimedia_audio_permit AFTER UPDATE ON inventory_audio_details WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=NEW.operation_id) BEGIN UPDATE multimedia_operation_details SET write_scope=NULL WHERE operation_id=NEW.operation_id; END;
CREATE TRIGGER multimedia_reservation_update BEFORE UPDATE ON inventory_consumption_reservations WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE inventory_reservation_id=OLD.id) BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE inventory_reservation_id=OLD.id AND write_scope='inventory' AND lease_until>unixepoch()) THEN RAISE(ABORT,'multimedia inventory coordinator required') END;
END;
CREATE TRIGGER multimedia_reservation_permit AFTER UPDATE ON inventory_consumption_reservations WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE inventory_reservation_id=NEW.id) BEGIN UPDATE multimedia_operation_details SET write_scope=NULL WHERE inventory_reservation_id=NEW.id; END;
CREATE TRIGGER multimedia_ledger_update BEFORE UPDATE ON gem_transactions WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE debit_ledger_id=OLD.id OR compensation_ledger_id=OLD.id) BEGIN SELECT RAISE(ABORT,'multimedia linked ledger immutable'); END;
CREATE TRIGGER multimedia_ledger_delete BEFORE DELETE ON gem_transactions WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE debit_ledger_id=OLD.id OR compensation_ledger_id=OLD.id) BEGIN SELECT RAISE(ABORT,'multimedia linked ledger immutable'); END;
CREATE TRIGGER multimedia_ledger_replace BEFORE INSERT ON gem_transactions WHEN EXISTS(SELECT 1 FROM gem_transactions g JOIN multimedia_operation_details d ON d.debit_ledger_id=g.id OR d.compensation_ledger_id=g.id WHERE g.id=NEW.id OR (NEW.charge_id IS NOT NULL AND g.charge_id=NEW.charge_id)) BEGIN SELECT RAISE(ABORT,'multimedia linked ledger cannot be replaced'); END;

CREATE TRIGGER multimedia_parent_evidence BEFORE UPDATE ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id) AND ((OLD.provider_started_at IS NOT NULL AND NEW.provider_started_at IS NOT OLD.provider_started_at) OR (OLD.provider_attempt_id IS NOT NULL AND NEW.provider_attempt_id IS NOT OLD.provider_attempt_id) OR (OLD.provider_reference IS NOT NULL AND NEW.provider_reference IS NOT OLD.provider_reference) OR (OLD.provider_finished_at IS NOT NULL AND NEW.provider_finished_at IS NOT OLD.provider_finished_at) OR (OLD.generated_at IS NOT NULL AND NEW.generated_at IS NOT OLD.generated_at) OR (OLD.stored_at IS NOT NULL AND NEW.stored_at IS NOT OLD.stored_at) OR (OLD.published_at IS NOT NULL AND NEW.published_at IS NOT OLD.published_at) OR (OLD.delivered_at IS NOT NULL AND NEW.delivered_at IS NOT OLD.delivered_at) OR (OLD.image_url IS NOT NULL AND NEW.image_url IS NOT OLD.image_url) OR (OLD.r2_key IS NOT NULL AND NEW.r2_key IS NOT OLD.r2_key) OR (OLD.blur_r2_key IS NOT NULL AND NEW.blur_r2_key IS NOT OLD.blur_r2_key) OR (OLD.image_id IS NOT NULL AND NEW.image_id IS NOT OLD.image_id) OR (OLD.offer_id IS NOT NULL AND NEW.offer_id IS NOT OLD.offer_id) OR (OLD.message_id IS NOT NULL AND NEW.message_id IS NOT OLD.message_id) OR (OLD.locked IS NOT NULL AND NEW.locked IS NOT OLD.locked) OR (OLD.audio_r2_key IS NOT NULL AND NEW.audio_r2_key IS NOT OLD.audio_r2_key) OR (OLD.audio_message_id IS NOT NULL AND NEW.audio_message_id IS NOT OLD.audio_message_id)) BEGIN SELECT RAISE(ABORT,'multimedia parent evidence immutable'); END;

-- Versioned envelope binds caller-independent identity to the 009 row.
CREATE TRIGGER multimedia_snapshot BEFORE INSERT ON multimedia_operation_details BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inventory_operation_results o WHERE o.id=NEW.operation_id AND json_extract(NEW.snapshot_json,'$.version') IS 1 AND json_extract(NEW.snapshot_json,'$.owner') IS o.user_id AND json_extract(NEW.snapshot_json,'$.kind') IS o.operation_kind AND json_extract(NEW.snapshot_json,'$.requestId') IS o.operation_key AND json_extract(NEW.snapshot_json,'$.characterId') IS o.character_id AND json_extract(NEW.snapshot_json,'$.fingerprint') IS o.request_fingerprint AND json_type(NEW.snapshot_json,'$.terms') IS 'object' AND json_extract(NEW.snapshot_json,'$.funding.kind') IS NEW.funding_kind AND json_extract(NEW.snapshot_json,'$.funding.units') IS NEW.units)
 THEN RAISE(ABORT,'multimedia snapshot mismatch') END;
END;
CREATE TRIGGER multimedia_stable_artifact BEFORE UPDATE OF artifact_manifest_json ON multimedia_operation_details WHEN NEW.artifact_manifest_json IS NOT NULL BEGIN
 SELECT CASE WHEN json_type(NEW.artifact_manifest_json,'$.sha256') IS NOT 'text' OR length(json_extract(NEW.artifact_manifest_json,'$.sha256'))<>64 OR json_extract(NEW.artifact_manifest_json,'$.sha256') GLOB '*[^0-9a-f]*' OR json_type(NEW.artifact_manifest_json,'$.bytes') IS NOT 'integer' OR json_extract(NEW.artifact_manifest_json,'$.bytes')<=0 OR json_type(NEW.artifact_manifest_json,'$.key') IS NOT 'text' OR json_extract(NEW.artifact_manifest_json,'$.key') LIKE '%?%' OR json_extract(NEW.artifact_manifest_json,'$.key') LIKE '%..%' OR json_extract(NEW.artifact_manifest_json,'$.key') LIKE '%:%' OR json_extract(NEW.artifact_manifest_json,'$.key') LIKE '%\%' OR json_extract(NEW.artifact_manifest_json,'$.key') LIKE '%#%' OR instr(json_extract(NEW.artifact_manifest_json,'$.key'),'%')>0 OR NOT EXISTS(SELECT 1 FROM inventory_operation_results o WHERE o.id=NEW.operation_id AND ((o.operation_kind='image' AND json_extract(NEW.artifact_manifest_json,'$.key') GLOB 'private-photos/v1/original/*.webp' AND json_type(NEW.artifact_manifest_json,'$.previewKey') IS 'text' AND json_extract(NEW.artifact_manifest_json,'$.previewKey') GLOB 'private-photos/v1/preview/*.webp' AND json_extract(NEW.artifact_manifest_json,'$.previewKey') NOT GLOB '*[?:#%]*' AND json_extract(NEW.artifact_manifest_json,'$.previewKey') NOT LIKE '%..%') OR (o.operation_kind='audio' AND json_extract(NEW.artifact_manifest_json,'$.key')='private-audio/v1/operations/'||o.id||'.wav')))
 THEN RAISE(ABORT,'multimedia stable artifact required') END;
END;
CREATE TRIGGER multimedia_storage_binding BEFORE UPDATE ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id) AND NEW.stored_at IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_operation_details d WHERE d.operation_id=OLD.id AND ((NEW.operation_kind='image' AND json_extract(d.artifact_manifest_json,'$.key') IS NEW.r2_key AND json_extract(d.artifact_manifest_json,'$.previewKey') IS NEW.blur_r2_key AND NEW.image_url GLOB '/api/photos/content?photo_id=*&variant=original' AND NEW.image_url NOT LIKE '%X-Amz-%') OR (NEW.operation_kind='audio' AND json_extract(d.artifact_manifest_json,'$.key') IS NEW.audio_r2_key))) THEN RAISE(ABORT,'multimedia storage binding mismatch') END;
END;
CREATE TRIGGER multimedia_publication_binding BEFORE UPDATE ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id) AND NEW.status='succeeded' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM conversation_history m WHERE m.id=CASE NEW.operation_kind WHEN 'image' THEN NEW.message_id ELSE NEW.audio_message_id END AND m.telegram_id=NEW.user_id AND m.character_id=NEW.character_id AND m.role='assistant') THEN RAISE(ABORT,'multimedia publication not owned') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_operation_details d WHERE d.operation_id=OLD.id AND json_extract(d.result_json,'$.message_id') IS CASE NEW.operation_kind WHEN 'image' THEN NEW.message_id ELSE NEW.audio_message_id END AND ((NEW.operation_kind='image' AND EXISTS(SELECT 1 FROM generated_images i WHERE i.id=NEW.image_id AND i.r2_key=NEW.r2_key) AND json_extract(d.result_json,'$.image_url') IS NEW.image_url) OR (NEW.operation_kind='audio' AND json_extract(d.result_json,'$.audio_url') IS '/api/audio-operations/content?operation_id='||NEW.id AND EXISTS(SELECT 1 FROM inventory_audio_details a WHERE a.operation_id=NEW.id AND a.phrase_state='finished' AND a.tts_state='finished')))) THEN RAISE(ABORT,'multimedia result binding mismatch') END;
END;

CREATE TRIGGER multimedia_exact_image_keys BEFORE UPDATE OF artifact_manifest_json ON multimedia_operation_details
WHEN NEW.artifact_manifest_json IS NOT NULL AND EXISTS(SELECT 1 FROM inventory_operation_results WHERE id=NEW.operation_id AND operation_kind='image') BEGIN
 SELECT CASE WHEN NOT (length(json_extract(NEW.artifact_manifest_json,'$.key'))=68 AND (length(substr(json_extract(NEW.artifact_manifest_json,'$.key'),28,36))=36 AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.key'),28,36),9,1)='-' AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.key'),28,36),14,1)='-' AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.key'),28,36),19,1)='-' AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.key'),28,36),24,1)='-' AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.key'),28,36),15,1)='4' AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.key'),28,36),20,1) IN('8','9','a','b') AND length(replace(substr(json_extract(NEW.artifact_manifest_json,'$.key'),28,36),'-',''))=32 AND replace(substr(json_extract(NEW.artifact_manifest_json,'$.key'),28,36),'-','') NOT GLOB '*[^0-9a-f]*') AND length(json_extract(NEW.artifact_manifest_json,'$.previewKey'))=67 AND (length(substr(json_extract(NEW.artifact_manifest_json,'$.previewKey'),27,36))=36 AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.previewKey'),27,36),9,1)='-' AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.previewKey'),27,36),14,1)='-' AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.previewKey'),27,36),19,1)='-' AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.previewKey'),27,36),24,1)='-' AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.previewKey'),27,36),15,1)='4' AND substr(substr(json_extract(NEW.artifact_manifest_json,'$.previewKey'),27,36),20,1) IN('8','9','a','b') AND length(replace(substr(json_extract(NEW.artifact_manifest_json,'$.previewKey'),27,36),'-',''))=32 AND replace(substr(json_extract(NEW.artifact_manifest_json,'$.previewKey'),27,36),'-','') NOT GLOB '*[^0-9a-f]*')) THEN RAISE(ABORT,'multimedia exact image key required') END;
END;
CREATE TRIGGER multimedia_reference_binding BEFORE UPDATE ON inventory_operation_results
WHEN NEW.stored_at IS NOT NULL AND NEW.operation_kind='image' AND EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id) BEGIN
 SELECT CASE WHEN NEW.image_url IS NOT ('/api/photos/content?photo_id='||substr(NEW.r2_key,28,36)||'&variant=original') THEN RAISE(ABORT,'multimedia exact photo reference required') END;
END;
CREATE TRIGGER multimedia_no_signed_result BEFORE UPDATE OF result_json ON multimedia_operation_details WHEN NEW.result_json IS NOT NULL AND (instr(lower(NEW.result_json),'x-amz-')>0 OR instr(lower(NEW.result_json),'cloudflarestorage.com')>0) BEGIN SELECT RAISE(ABORT,'multimedia transport URL is not durable'); END;
