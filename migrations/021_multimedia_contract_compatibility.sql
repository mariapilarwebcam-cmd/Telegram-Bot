-- 021: compatibility delta for complete 020. PREPARE ONLY, no activation/backfill.
-- Dependencies: 002,008,009,012,020; locked photos also require complete 013 catalog.
-- Apply the ENTIRE file atomically with the migration runner. Never pause between
-- DROP/CREATE TRIGGER. Only two trigger definitions are replaced; no data/table drops.
-- The final schema marker is not an operational activation gate.
SELECT operation_id,snapshot_json,funding_kind FROM multimedia_operation_details LIMIT 0;
SELECT id,user_id,operation_kind,refunded FROM inventory_operation_results LIMIT 0;
DROP TRIGGER multimedia_parent_update;
CREATE TRIGGER multimedia_parent_update BEFORE UPDATE ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id) BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND write_scope='operation' AND lease_until>unixepoch()) THEN RAISE(ABORT,'multimedia coordinator required') END;
 SELECT CASE WHEN NEW.id IS NOT OLD.id OR NEW.user_id IS NOT OLD.user_id OR NEW.operation_kind IS NOT OLD.operation_kind OR NEW.operation_key IS NOT OLD.operation_key OR NEW.operation_source IS NOT OLD.operation_source OR NEW.request_fingerprint IS NOT OLD.request_fingerprint OR NEW.character_id IS NOT OLD.character_id OR NEW.inventory_reservation_id IS NOT OLD.inventory_reservation_id OR NEW.created_at IS NOT OLD.created_at OR NEW.claim_token IS NOT OLD.claim_token OR NEW.lease_until IS NOT OLD.lease_until OR NEW.attempt_count IS NOT OLD.attempt_count THEN RAISE(ABORT,'multimedia parent immutable identity') END;
 SELECT CASE WHEN OLD.status IN('succeeded','failed') OR (OLD.status='review' AND NEW.status<>'review') OR NEW.refunded<OLD.refunded THEN RAISE(ABORT,'multimedia terminal or invalid transition') END;
 SELECT CASE WHEN NEW.status='failed' AND NOT ((NEW.refunded=1 AND EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND compensated_at IS NOT NULL)) OR (EXISTS(SELECT 1 FROM multimedia_operation_details d WHERE d.operation_id=OLD.id AND d.funding_kind='free' AND d.units=0 AND d.debit_ledger_id IS NULL AND d.inventory_reservation_id IS NULL AND d.vip_cycle_marker IS NULL AND d.compensated_at IS NULL AND d.compensation_ledger_id IS NULL AND d.artifact_manifest_json IS NULL AND d.result_json IS NULL) AND NEW.refunded=0 AND NEW.provider_started_at IS NULL AND NEW.provider_attempt_id IS NULL AND NEW.provider_reference IS NULL AND NEW.provider_finished_at IS NULL AND NEW.generated_at IS NULL AND NEW.stored_at IS NULL AND NEW.published_at IS NULL AND NEW.delivered_at IS NULL AND NEW.image_id IS NULL AND NEW.message_id IS NULL AND NEW.offer_id IS NULL AND NEW.image_url IS NULL AND NEW.r2_key IS NULL AND NEW.blur_r2_key IS NULL AND NEW.audio_message_id IS NULL AND NEW.audio_r2_key IS NULL AND NEW.locked IS NULL AND NOT EXISTS(SELECT 1 FROM gem_transactions g WHERE g.charge_id IN('multimedia:v1:'||OLD.id||':debit','multimedia:v1:'||OLD.id||':compensation')) AND NOT EXISTS(SELECT 1 FROM inventory_consumption_reservations r WHERE r.user_id=OLD.user_id AND r.operation_kind=OLD.operation_kind AND r.operation_key=OLD.operation_key))) THEN RAISE(ABORT,'multimedia compensation required') END;
 SELECT CASE WHEN NEW.refunded=1 AND NEW.status<>'failed' THEN RAISE(ABORT,'multimedia inconsistent refund') END;
 SELECT CASE WHEN NEW.status='succeeded' AND NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND result_json IS NOT NULL AND artifact_manifest_json IS NOT NULL AND compensated_at IS NULL) THEN RAISE(ABORT,'multimedia result required') END;
 SELECT CASE WHEN NEW.status='succeeded' AND (NEW.stored_at IS NULL OR NEW.published_at IS NULL OR (NEW.operation_kind='image' AND (NEW.image_id IS NULL OR NEW.message_id IS NULL)) OR (NEW.operation_kind='audio' AND NEW.audio_message_id IS NULL)) THEN RAISE(ABORT,'multimedia publication incomplete') END;
 SELECT CASE WHEN (NEW.provider_started_at IS NOT NULL AND NEW.provider_attempt_id IS NULL) OR (NEW.provider_finished_at IS NOT NULL AND NEW.provider_started_at IS NULL) OR (NEW.generated_at IS NOT NULL AND NEW.provider_finished_at IS NULL) OR (NEW.stored_at IS NOT NULL AND (NEW.generated_at IS NULL OR NOT EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id AND artifact_manifest_json IS NOT NULL))) THEN RAISE(ABORT,'multimedia phase invalid') END;
END;
DROP TRIGGER multimedia_publication_binding;
CREATE TRIGGER multimedia_publication_binding BEFORE UPDATE ON inventory_operation_results WHEN EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id) AND NEW.status='succeeded' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM conversation_history m WHERE m.id=CASE NEW.operation_kind WHEN 'image' THEN NEW.message_id ELSE NEW.audio_message_id END AND m.telegram_id=NEW.user_id AND m.character_id=NEW.character_id AND m.role='assistant') THEN RAISE(ABORT,'multimedia publication not owned') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM multimedia_operation_details d WHERE d.operation_id=OLD.id AND json_extract(d.result_json,'$.message_id') IS CASE NEW.operation_kind WHEN 'image' THEN NEW.message_id ELSE NEW.audio_message_id END AND ((NEW.operation_kind='image' AND EXISTS(SELECT 1 FROM generated_images i WHERE i.id=NEW.image_id AND i.r2_key=NEW.r2_key) AND json_extract(d.result_json,'$.image_url') IS NEW.image_url AND (NEW.locked IS NOT 1 OR json_extract(d.result_json,'$.is_locked') IS 1)) OR (NEW.operation_kind='audio' AND json_extract(d.result_json,'$.audio_url') IS '/api/audio-operations/content?operation_id='||NEW.id AND EXISTS(SELECT 1 FROM inventory_audio_details a WHERE a.operation_id=NEW.id AND a.phrase_state='finished' AND a.tts_state='finished')))) THEN RAISE(ABORT,'multimedia result binding mismatch') END;
END;

-- Internal result_json retains image_url for private recovery. A public response
-- MUST be projected through the allowlisted replay helper; never serialize this JSON.
CREATE TRIGGER multimedia_locked_publication
BEFORE UPDATE ON inventory_operation_results
WHEN NEW.operation_kind='image' AND NEW.status='succeeded' AND NEW.locked=1
 AND EXISTS(SELECT 1 FROM multimedia_operation_details WHERE operation_id=OLD.id)
BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM multimedia_operation_details d
  JOIN photo_offers f ON f.id=NEW.offer_id AND f.user_id=NEW.user_id
   AND f.character_id=NEW.character_id AND f.image_id=NEW.image_id
  JOIN photo_asset_aliases a ON a.image_id=NEW.image_id
  JOIN photo_assets p ON p.id=a.photo_id
  JOIN photo_offer_details od ON od.offer_id=f.id AND od.photo_id=p.id
  JOIN generated_images i ON i.id=NEW.image_id AND i.r2_key=NEW.r2_key
  JOIN user_characters c ON c.id=NEW.character_id AND c.telegram_id=NEW.user_id
  WHERE d.operation_id=OLD.id AND p.storage_access='private'
   AND p.character_key=c.gender||'_'||c.archetype
   AND p.original_key=NEW.r2_key AND p.preview_key=NEW.blur_r2_key
   AND NEW.image_url='/api/photos/content?photo_id='||p.id||'&variant=original'
   AND json_extract(d.result_json,'$.blur_url') IS '/api/photos/content?photo_id='||p.id||'&variant=preview'
   AND json_extract(d.result_json,'$.offer_id') IS NEW.offer_id
   AND json_extract(d.result_json,'$.is_locked') IS 1
   AND typeof(f.price_gems)='integer' AND f.price_gems>0 AND f.state='locked'
   AND json_extract(d.result_json,'$.offer_price_gems') IS f.price_gems
   AND NOT EXISTS(SELECT 1 FROM photo_access_grants g WHERE g.user_id=NEW.user_id AND g.photo_id=p.id)
 ) THEN RAISE(ABORT,'multimedia locked offer or rights mismatch') END;
 -- A locked message cannot contain the original reference/object key or a signed URL.
 SELECT CASE WHEN EXISTS(SELECT 1 FROM conversation_history m WHERE m.id=NEW.message_id AND
  (instr(m.content,NEW.image_url)>0 OR instr(m.content,NEW.r2_key)>0 OR instr(lower(m.content),'x-amz-')>0))
 THEN RAISE(ABORT,'multimedia locked message exposes original') END;
END;
CREATE TABLE multimedia_contract_versions (
 version INTEGER PRIMARY KEY CHECK(version=21)
);
INSERT INTO multimedia_contract_versions(version) VALUES(21);
