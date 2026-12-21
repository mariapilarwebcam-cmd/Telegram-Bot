-- Run inside one write transaction, verify 045, then commit. Roll back on the first error.
-- Match the 032 application validator: compare complete DDL after normalizing whitespace.
CREATE TEMP TABLE runware_045_preflight(ok INTEGER NOT NULL CHECK(ok=1));
WITH RECURSIVE expected(name,type,ddl) AS (VALUES ('chat_state_transition','trigger','CREATE TRIGGER chat_state_transition BEFORE UPDATE OF status ON chat_operations
WHEN NOT (
 (OLD.status=''reserved'' AND NEW.status IN (''provider_started'',''refunded'')) OR
 (OLD.status=''provider_started'' AND NEW.status IN (''response_ready'',''review'',''refunded'')) OR
 (OLD.status=''response_ready'' AND NEW.status=''published'') OR
 (OLD.status=''review'' AND NEW.status=''response_ready'') OR (OLD.status=''review'' AND NEW.status=''refunded'' AND EXISTS(SELECT 1 FROM recovery_chat_resolutions WHERE operation_id=OLD.id))
)
BEGIN SELECT RAISE(ABORT,''chat_state_transition''); END'),('multimedia_parent_update','trigger','CREATE TRIGGER multimedia_parent_update BEFORE UPDATE ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id) BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND write_scope=''operation'' AND lease_until>unixepoch()) THEN RAISE(ABORT,''multimedia coordinator required'') END;
 SELECT CASE WHEN NEW.id IS NOT OLD.id OR NEW.user_id IS NOT OLD.user_id OR NEW.operation_kind IS NOT OLD.operation_kind OR NEW.operation_key IS NOT OLD.operation_key OR NEW.operation_source IS NOT OLD.operation_source OR NEW.request_fingerprint IS NOT OLD.request_fingerprint OR NEW.character_id IS NOT OLD.character_id OR NEW.inventory_reservation_id IS NOT OLD.inventory_reservation_id OR NEW.created_at IS NOT OLD.created_at OR NEW.claim_token IS NOT OLD.claim_token OR NEW.lease_until IS NOT OLD.lease_until OR NEW.attempt_count IS NOT OLD.attempt_count THEN RAISE(ABORT,''multimedia parent immutable identity'') END;
 SELECT CASE WHEN OLD.status IN(''succeeded'',''failed'') OR (OLD.status=''review'' AND NEW.status<>''review'' AND NOT (NEW.status=''pending'' AND EXISTS(SELECT 1 FROM recovery_verified_artifacts p JOIN multimedia_operation_details d ON d.operation_id=p.operation_id WHERE p.operation_id=OLD.id AND p.manifest_json=d.artifact_manifest_json AND d.compensated_at IS NULL AND d.result_json IS NULL) AND NOT EXISTS(SELECT 1 FROM recovery_resolutions WHERE operation_id=OLD.id))) OR NEW.refunded<OLD.refunded THEN RAISE(ABORT,''multimedia terminal or invalid transition'') END;
 SELECT CASE WHEN NEW.status=''failed'' AND NOT ((NEW.refunded=1 AND EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND compensated_at IS NOT NULL)) OR (EXISTS(SELECT 1 FROM multimedia_operation_details d WHERE d.operation_id=OLD.id AND d.funding_kind=''free'' AND d.units=0 AND d.debit_ledger_id IS NULL AND d.inventory_reservation_id IS NULL AND d.vip_cycle_marker IS NULL AND d.compensated_at IS NULL AND d.compensation_ledger_id IS NULL AND d.artifact_manifest_json IS NULL AND d.result_json IS NULL) AND NEW.refunded=0 AND NEW.provider_started_at IS NULL AND NEW.provider_attempt_id IS NULL AND NEW.provider_reference IS NULL AND NEW.provider_finished_at IS NULL AND NEW.generated_at IS NULL AND NEW.stored_at IS NULL AND NEW.published_at IS NULL AND NEW.delivered_at IS NULL AND NEW.image_id IS NULL AND NEW.message_id IS NULL AND NEW.offer_id IS NULL AND NEW.image_url IS NULL AND NEW.r2_key IS NULL AND NEW.blur_r2_key IS NULL AND NEW.audio_message_id IS NULL AND NEW.audio_r2_key IS NULL AND NEW.locked IS NULL AND NOT EXISTS(SELECT 1 FROM gem_transactions g WHERE g.charge_id IN(''multimedia:v1:''||OLD.id||'':debit'',''multimedia:v1:''||OLD.id||'':compensation'')) AND NOT EXISTS(SELECT 1 FROM inventory_consumption_reservations r WHERE r.user_id=OLD.user_id AND r.operation_kind=OLD.operation_kind AND r.operation_key=OLD.operation_key))) THEN RAISE(ABORT,''multimedia compensation required'') END;
 SELECT CASE WHEN NEW.refunded=1 AND NEW.status<>''failed'' THEN RAISE(ABORT,''multimedia inconsistent refund'') END;
 SELECT CASE WHEN NEW.status=''succeeded'' AND NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND result_json IS NOT NULL AND artifact_manifest_json IS NOT NULL AND compensated_at IS NULL) THEN RAISE(ABORT,''multimedia result required'') END;
 SELECT CASE WHEN NEW.status=''succeeded'' AND (NEW.stored_at IS NULL OR NEW.published_at IS NULL OR (NEW.operation_kind=''image'' AND (NEW.image_id IS NULL OR NEW.message_id IS NULL)) OR (NEW.operation_kind=''audio'' AND NEW.audio_message_id IS NULL)) THEN RAISE(ABORT,''multimedia publication incomplete'') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_existing_artifacts WHERE operation_id=OLD.id) AND ((NEW.provider_started_at IS NOT NULL AND NEW.provider_attempt_id IS NULL) OR (NEW.provider_finished_at IS NOT NULL AND NEW.provider_started_at IS NULL) OR (NEW.generated_at IS NOT NULL AND NEW.provider_finished_at IS NULL) OR (NEW.stored_at IS NOT NULL AND (NEW.generated_at IS NULL OR NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND artifact_manifest_json IS NOT NULL)))) THEN RAISE(ABORT,''multimedia phase invalid'') END;
END'),('recovery_admin_confirmations','table','CREATE TABLE recovery_admin_confirmations (
 token TEXT PRIMARY KEY CHECK(length(token)=64),
 actor TEXT NOT NULL, operation_id INTEGER REFERENCES inventory_operation_results(id), chat_operation_id TEXT REFERENCES chat_operations(id),
 evidence_sha256 TEXT NOT NULL CHECK(length(evidence_sha256)=64),
 expires_at INTEGER NOT NULL,
 used_at INTEGER,
 CHECK((operation_id IS NOT NULL)+(chat_operation_id IS NOT NULL)=1)
)'),('recovery_artifact_fence','trigger','CREATE TRIGGER recovery_artifact_fence BEFORE UPDATE ON multimedia_operation_details WHEN EXISTS(SELECT 1 FROM recovery_resolutions WHERE operation_id=OLD.operation_id) BEGIN SELECT RAISE(ABORT,''recovery_operation_resolved''); END'),('recovery_artifact_proof_initial','trigger','CREATE TRIGGER recovery_artifact_proof_initial BEFORE INSERT ON recovery_verified_artifacts BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_operation_details d JOIN inventory_operation_results o ON o.id=d.operation_id WHERE o.id=NEW.operation_id AND o.status=''review'' AND d.artifact_manifest_json=NEW.manifest_json AND d.lease_until>unixepoch() AND d.compensated_at IS NULL AND d.result_json IS NULL)
 OR EXISTS(SELECT 1 FROM recovery_resolutions WHERE operation_id=NEW.operation_id)
 THEN RAISE(ABORT,''recovery_artifact_proof_invalid'') END;
END'),('recovery_artifact_proof_no_delete','trigger','CREATE TRIGGER recovery_artifact_proof_no_delete BEFORE DELETE ON recovery_verified_artifacts BEGIN SELECT RAISE(ABORT,''recovery_artifact_proof_immutable''); END'),('recovery_artifact_proof_no_replace','trigger','CREATE TRIGGER recovery_artifact_proof_no_replace BEFORE INSERT ON recovery_verified_artifacts WHEN EXISTS(SELECT 1 FROM recovery_verified_artifacts WHERE operation_id=NEW.operation_id) BEGIN SELECT RAISE(ABORT,''recovery_artifact_proof_exists''); END'),('recovery_artifact_proof_no_update','trigger','CREATE TRIGGER recovery_artifact_proof_no_update BEFORE UPDATE ON recovery_verified_artifacts BEGIN SELECT RAISE(ABORT,''recovery_artifact_proof_immutable''); END'),('recovery_chat_due','index','CREATE INDEX recovery_chat_due ON chat_operations(status,updated_at,id)'),('recovery_chat_fence','trigger','CREATE TRIGGER recovery_chat_fence BEFORE UPDATE ON chat_operations WHEN EXISTS(SELECT 1 FROM recovery_chat_resolutions WHERE operation_id=OLD.id) AND NOT(OLD.status IN(''review'',''provider_started'') AND NEW.status=''refunded'' AND NEW.response_text IS NULL AND NEW.user_message_id IS NULL AND NEW.assistant_message_id IS NULL) BEGIN SELECT RAISE(ABORT,''recovery_chat_resolved''); END'),('recovery_chat_resolution_initial','trigger','CREATE TRIGGER recovery_chat_resolution_initial BEFORE INSERT ON recovery_chat_resolutions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM chat_operations WHERE id=NEW.operation_id AND status IN(''provider_started'',''review'') AND response_text IS NULL AND user_message_id IS NULL AND assistant_message_id IS NULL) THEN RAISE(ABORT,''recovery_chat_resolution_ineligible'') END;
END'),('recovery_chat_resolution_no_delete','trigger','CREATE TRIGGER recovery_chat_resolution_no_delete BEFORE DELETE ON recovery_chat_resolutions BEGIN SELECT RAISE(ABORT,''recovery_chat_resolution_immutable''); END'),('recovery_chat_resolution_no_replace','trigger','CREATE TRIGGER recovery_chat_resolution_no_replace BEFORE INSERT ON recovery_chat_resolutions WHEN EXISTS(SELECT 1 FROM recovery_chat_resolutions WHERE operation_id=NEW.operation_id) BEGIN SELECT RAISE(ABORT,''recovery_chat_resolution_exists''); END'),('recovery_chat_resolution_no_update','trigger','CREATE TRIGGER recovery_chat_resolution_no_update BEFORE UPDATE ON recovery_chat_resolutions BEGIN SELECT RAISE(ABORT,''recovery_chat_resolution_immutable''); END'),('recovery_chat_resolutions','table','CREATE TABLE recovery_chat_resolutions (
 operation_id TEXT PRIMARY KEY NOT NULL REFERENCES chat_operations(id),
 actor TEXT NOT NULL,
 evidence_sha256 TEXT NOT NULL CHECK(length(evidence_sha256)=64 AND evidence_sha256 NOT GLOB ''*[^a-f0-9]*''),
 applied_at INTEGER NOT NULL DEFAULT(unixepoch())
)'),('recovery_confirmation_identity','trigger','CREATE TRIGGER recovery_confirmation_identity BEFORE UPDATE ON recovery_admin_confirmations BEGIN
 SELECT CASE WHEN NEW.token IS NOT OLD.token OR NEW.actor IS NOT OLD.actor OR NEW.operation_id IS NOT OLD.operation_id
 OR NEW.chat_operation_id IS NOT OLD.chat_operation_id OR NEW.evidence_sha256 IS NOT OLD.evidence_sha256 OR NEW.expires_at IS NOT OLD.expires_at OR OLD.used_at IS NOT NULL OR NEW.used_at IS NULL
 THEN RAISE(ABORT,''recovery_confirmation_immutable'') END;
END'),('recovery_confirmation_no_delete','trigger','CREATE TRIGGER recovery_confirmation_no_delete BEFORE DELETE ON recovery_admin_confirmations BEGIN SELECT RAISE(ABORT,''recovery_confirmation_immutable''); END'),('recovery_confirmation_no_replace','trigger','CREATE TRIGGER recovery_confirmation_no_replace BEFORE INSERT ON recovery_admin_confirmations WHEN EXISTS(SELECT 1 FROM recovery_admin_confirmations WHERE token=NEW.token) BEGIN SELECT RAISE(ABORT,''recovery_confirmation_exists''); END'),('recovery_crypto_unpaid','index','CREATE INDEX recovery_crypto_unpaid ON crypto_invoices(reference) WHERE consuming_payment_id IS NULL'),('recovery_gift_due','index','CREATE INDEX recovery_gift_due ON gift_events(photo_status,id)'),('recovery_incident_open','index','CREATE UNIQUE INDEX recovery_incident_open ON recovery_incidents(kind,reference) WHERE resolved_at IS NULL'),('recovery_incident_resolution_once','trigger','CREATE TRIGGER recovery_incident_resolution_once BEFORE UPDATE ON recovery_incidents WHEN OLD.resolved_at IS NOT NULL AND (NEW.resolved_at IS NOT OLD.resolved_at OR NEW.resolution_actor IS NOT OLD.resolution_actor OR NEW.resolution_evidence IS NOT OLD.resolution_evidence) BEGIN SELECT RAISE(ABORT,''recovery_incident_already_resolved''); END'),('recovery_incident_source','index','CREATE INDEX recovery_incident_source ON recovery_incidents(kind,reference,evidence_version)'),('recovery_incidents','table','CREATE TABLE recovery_incidents (
 incident_key TEXT PRIMARY KEY CHECK(length(incident_key) BETWEEN 1 AND 160),
 kind TEXT NOT NULL CHECK(length(kind) BETWEEN 1 AND 40),
 reference TEXT NOT NULL CHECK(length(reference) BETWEEN 1 AND 100),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 80),
 first_at INTEGER NOT NULL DEFAULT(unixepoch()),
 last_at INTEGER NOT NULL DEFAULT(unixepoch()),
 occurrences INTEGER NOT NULL DEFAULT 1 CHECK(occurrences>0),
 evidence_version INTEGER NOT NULL DEFAULT 0 CHECK(typeof(evidence_version)=''integer'' AND evidence_version>=0),
 resolved_at INTEGER,
 resolution_actor TEXT,
 resolution_evidence TEXT CHECK(resolution_evidence IS NULL OR (length(resolution_evidence)=64 AND resolution_evidence NOT GLOB ''*[^a-f0-9]*'')),
 alert_state TEXT NOT NULL DEFAULT ''pending'' CHECK(alert_state IN(''pending'',''sending'',''sent'',''uncertain'')),
 alert_at INTEGER,
 alert_id TEXT,
 next_alert_at INTEGER NOT NULL DEFAULT 0
)'),('recovery_incidents_alert','index','CREATE INDEX recovery_incidents_alert ON recovery_incidents(alert_state,next_alert_at,first_at)'),('recovery_jobs','table','CREATE TABLE recovery_jobs (
 name TEXT PRIMARY KEY NOT NULL CHECK(length(name) BETWEEN 1 AND 40),
 cursor TEXT NOT NULL DEFAULT '''',
 next_at INTEGER NOT NULL DEFAULT 0 CHECK(next_at>=0),
 lease_token TEXT, lease_until INTEGER NOT NULL DEFAULT 0,
 fence INTEGER NOT NULL DEFAULT 0 CHECK(fence>=0),
 failures INTEGER NOT NULL DEFAULT 0 CHECK(failures>=0),
 last_started INTEGER, last_finished INTEGER, last_code TEXT,
 metrics_json TEXT NOT NULL DEFAULT ''{}'' CHECK(json_valid(metrics_json))
)'),('recovery_multimedia_due','index','CREATE INDEX recovery_multimedia_due ON inventory_operation_results(status,created_at,id)'),('recovery_probe_due','index','CREATE INDEX recovery_probe_due ON recovery_probes(kind,human_review,next_at,reference)'),('recovery_probes','table','CREATE TABLE recovery_probes (
 kind TEXT NOT NULL CHECK(kind IN(''crypto'',''vip'')),
 reference TEXT NOT NULL CHECK(length(reference) BETWEEN 1 AND 200),
 next_at INTEGER NOT NULL CHECK(typeof(next_at)=''integer'' AND next_at>=0),
 failures INTEGER NOT NULL CHECK(typeof(failures)=''integer'' AND failures BETWEEN 0 AND 16),
 human_review INTEGER NOT NULL DEFAULT 0 CHECK(human_review IN(0,1)),
 PRIMARY KEY(kind,reference)
)'),('recovery_publication_fence','trigger','CREATE TRIGGER recovery_publication_fence BEFORE UPDATE ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM recovery_resolutions WHERE operation_id=OLD.id) BEGIN SELECT RAISE(ABORT,''recovery_operation_resolved''); END'),('recovery_resolution_initial','trigger','CREATE TRIGGER recovery_resolution_initial BEFORE INSERT ON recovery_resolutions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id
 WHERE o.id=NEW.operation_id AND o.user_id=NEW.owner AND o.status IN(''pending'',''review'') AND o.refunded=0
 AND o.published_at IS NULL AND o.message_id IS NULL AND o.audio_message_id IS NULL
 AND d.result_json IS NULL AND d.compensated_at IS NULL AND d.funding_kind=NEW.funding_kind AND d.units=NEW.units)
 THEN RAISE(ABORT,''recovery_resolution_ineligible'') END;
END'),('recovery_resolution_no_delete','trigger','CREATE TRIGGER recovery_resolution_no_delete BEFORE DELETE ON recovery_resolutions BEGIN SELECT RAISE(ABORT,''recovery_resolution_immutable''); END'),('recovery_resolution_no_replace','trigger','CREATE TRIGGER recovery_resolution_no_replace BEFORE INSERT ON recovery_resolutions WHEN EXISTS(SELECT 1 FROM recovery_resolutions WHERE operation_id=NEW.operation_id) BEGIN SELECT RAISE(ABORT,''recovery_resolution_exists''); END'),('recovery_resolution_no_update','trigger','CREATE TRIGGER recovery_resolution_no_update BEFORE UPDATE ON recovery_resolutions BEGIN SELECT RAISE(ABORT,''recovery_resolution_immutable''); END'),('recovery_resolutions','table','CREATE TABLE recovery_resolutions (
 operation_id INTEGER PRIMARY KEY REFERENCES inventory_operation_results(id),
 owner TEXT NOT NULL REFERENCES users(telegram_id),
 evidence_sha256 TEXT NOT NULL CHECK(length(evidence_sha256)=64 AND evidence_sha256 NOT GLOB ''*[^a-f0-9]*''),
 actor TEXT NOT NULL CHECK(length(actor) BETWEEN 1 AND 40),
 funding_kind TEXT NOT NULL CHECK(funding_kind IN(''gems'',''inventory'',''vip_photo'',''vip_audio'',''free'')),
 units INTEGER NOT NULL CHECK(units>=0),
 effect_reference TEXT NOT NULL UNIQUE,
 applied_at INTEGER NOT NULL DEFAULT(unixepoch())
)'),('recovery_verified_artifacts','table','CREATE TABLE recovery_verified_artifacts (
 operation_id INTEGER PRIMARY KEY REFERENCES inventory_operation_results(id),
 manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json)),
 verified_at INTEGER NOT NULL DEFAULT(unixepoch())
)'),('recovery_vip_undelivered','index','CREATE INDEX recovery_vip_undelivered ON vip_ton_intents(reference) WHERE wallet_dispatched=1'),('multimedia_manifest','trigger','CREATE TRIGGER multimedia_manifest BEFORE UPDATE OF artifact_manifest_json ON multimedia_operation_details WHEN NOT EXISTS(SELECT 1 FROM multimedia_existing_artifacts WHERE operation_id=OLD.operation_id) AND OLD.artifact_manifest_json IS NULL AND NEW.artifact_manifest_json IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inventory_operation_results WHERE id=NEW.operation_id AND status=''pending'' AND generated_at IS NOT NULL AND provider_finished_at IS NOT NULL) OR NEW.compensated_at IS NOT NULL THEN RAISE(ABORT,''multimedia artifact phase invalid'') END;
END')),
expected_table(name,tbl_name) AS (VALUES
 ('chat_state_transition','chat_operations'),
 ('multimedia_parent_update','inventory_operation_results'),
 ('recovery_admin_confirmations','recovery_admin_confirmations'),
 ('recovery_artifact_fence','multimedia_operation_details'),
 ('recovery_artifact_proof_initial','recovery_verified_artifacts'),
 ('recovery_artifact_proof_no_delete','recovery_verified_artifacts'),
 ('recovery_artifact_proof_no_replace','recovery_verified_artifacts'),
 ('recovery_artifact_proof_no_update','recovery_verified_artifacts'),
 ('recovery_chat_due','chat_operations'),
 ('recovery_chat_fence','chat_operations'),
 ('recovery_chat_resolution_initial','recovery_chat_resolutions'),
 ('recovery_chat_resolution_no_delete','recovery_chat_resolutions'),
 ('recovery_chat_resolution_no_replace','recovery_chat_resolutions'),
 ('recovery_chat_resolution_no_update','recovery_chat_resolutions'),
 ('recovery_chat_resolutions','recovery_chat_resolutions'),
 ('recovery_confirmation_identity','recovery_admin_confirmations'),
 ('recovery_confirmation_no_delete','recovery_admin_confirmations'),
 ('recovery_confirmation_no_replace','recovery_admin_confirmations'),
 ('recovery_crypto_unpaid','crypto_invoices'),
 ('recovery_gift_due','gift_events'),
 ('recovery_incident_open','recovery_incidents'),
 ('recovery_incident_resolution_once','recovery_incidents'),
 ('recovery_incident_source','recovery_incidents'),
 ('recovery_incidents','recovery_incidents'),
 ('recovery_incidents_alert','recovery_incidents'),
 ('recovery_jobs','recovery_jobs'),
 ('recovery_multimedia_due','inventory_operation_results'),
 ('recovery_probe_due','recovery_probes'),
 ('recovery_probes','recovery_probes'),
 ('recovery_publication_fence','inventory_operation_results'),
 ('recovery_resolution_initial','recovery_resolutions'),
 ('recovery_resolution_no_delete','recovery_resolutions'),
 ('recovery_resolution_no_replace','recovery_resolutions'),
 ('recovery_resolution_no_update','recovery_resolutions'),
 ('recovery_resolutions','recovery_resolutions'),
 ('recovery_verified_artifacts','recovery_verified_artifacts'),
 ('recovery_vip_undelivered','vip_ton_intents'),
 ('multimedia_manifest','multimedia_operation_details')),
comparison(expected_type,actual_type,expected_table,actual_table,wanted,actual) AS (
 SELECT e.type,s.type,t.tbl_name,s.tbl_name,
  trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(e.ddl,char(9),' '),char(10),' '),char(11),' '),char(12),' '),char(13),' '),char(160),' '),char(5760),' '),char(8192),' '),char(8193),' '),char(8194),' '),char(8195),' '),char(8196),' '),char(8197),' '),char(8198),' '),char(8199),' '),char(8200),' '),char(8201),' '),char(8202),' '),char(8232),' '),char(8233),' '),char(8239),' '),char(8287),' '),char(12288),' '),char(65279),' ')),
  trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(s.sql,char(9),' '),char(10),' '),char(11),' '),char(12),' '),char(13),' '),char(160),' '),char(5760),' '),char(8192),' '),char(8193),' '),char(8194),' '),char(8195),' '),char(8196),' '),char(8197),' '),char(8198),' '),char(8199),' '),char(8200),' '),char(8201),' '),char(8202),' '),char(8232),' '),char(8233),' '),char(8239),' '),char(8287),' '),char(12288),' '),char(65279),' '))
 FROM expected e LEFT JOIN expected_table t ON t.name=e.name LEFT JOIN sqlite_schema s ON s.name=e.name
 UNION ALL
 SELECT expected_type,actual_type,expected_table,actual_table,replace(wanted,'  ',' '),replace(actual,'  ',' ')
 FROM comparison WHERE instr(wanted,'  ')>0 OR instr(actual,'  ')>0
)
INSERT INTO runware_045_preflight SELECT (SELECT foreign_keys FROM pragma_foreign_keys)=1
 AND (SELECT COUNT(*) FROM expected)=38
 AND NOT EXISTS(SELECT 1 FROM comparison WHERE instr(wanted,'  ')=0 AND COALESCE(instr(actual,'  '),0)=0
  AND (expected_table IS NULL OR expected_type IS NOT actual_type OR expected_table IS NOT actual_table OR wanted IS NOT actual))
 AND NOT EXISTS(SELECT 1 FROM sqlite_schema s WHERE s.tbl_name IN(SELECT name FROM expected WHERE type='table')
  AND s.name NOT IN(SELECT name FROM expected) AND NOT(s.sql IS NULL AND s.name GLOB 'sqlite_autoindex_*'));
DROP TABLE runware_045_preflight;
DROP TRIGGER multimedia_manifest;
CREATE TRIGGER multimedia_manifest BEFORE UPDATE OF artifact_manifest_json ON multimedia_operation_details WHEN NOT EXISTS(SELECT 1 FROM multimedia_existing_artifacts WHERE operation_id=OLD.operation_id) AND OLD.artifact_manifest_json IS NULL AND NEW.artifact_manifest_json IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.compensated_at IS NOT NULL OR NOT EXISTS(
  SELECT 1 FROM inventory_operation_results o WHERE o.id=NEW.operation_id AND (
   (o.status='pending' AND o.generated_at IS NOT NULL AND o.provider_finished_at IS NOT NULL)
   OR (o.status='review' AND o.review_reason='provider_outcome_unknown' AND o.operation_kind='image'
    AND o.operation_source='client' AND o.provider_started_at IS NOT NULL AND o.provider_reference=o.provider_attempt_id
    AND o.stored_at IS NULL AND o.published_at IS NULL AND o.delivered_at IS NULL AND o.image_id IS NULL
    AND o.message_id IS NULL AND o.r2_key IS NULL AND o.blur_r2_key IS NULL AND o.refunded=0
    AND NEW.result_json IS NULL AND json_extract(OLD.snapshot_json,'$.terms.artifactOrigin')='generated'
    AND json_extract(OLD.snapshot_json,'$.terms.plan.providerId')='runware'
    AND json_extract(OLD.snapshot_json,'$.terms.plan.modelId')='runware:z-image@turbo'
    AND NOT EXISTS(SELECT 1 FROM recovery_resolutions r WHERE r.operation_id=o.id))
  )
 ) THEN RAISE(ABORT,'multimedia reviewed Runware artifact phase invalid') END;
END;
