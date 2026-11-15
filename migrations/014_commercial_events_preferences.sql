-- Forward-only commercial evidence. No historical backfill, balances, rights or cleanup.
-- Requires the complete 013 catalog and the existing image/offer/message tables.
-- Apply 007/008/009/012 and the manual S32 quota-column prerequisite as appropriate.
-- Sidecars only: no objects on gift-gated tables. Tables/indexes are reapplicable.
CREATE TABLE IF NOT EXISTS commercial_epoch (
 id INTEGER NOT NULL PRIMARY KEY CHECK(id=1),
 version INTEGER NOT NULL CHECK(version=14),
 token TEXT NOT NULL UNIQUE DEFAULT(lower(hex(randomblob(16)))) ,
 image_floor INTEGER NOT NULL CHECK(image_floor>=0),
 offer_floor INTEGER NOT NULL CHECK(offer_floor>=0),
 message_floor INTEGER NOT NULL CHECK(message_floor>=0),
 created_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE IF NOT EXISTS commercial_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 event_key TEXT NOT NULL UNIQUE CHECK(length(event_key) BETWEEN 1 AND 240),
 user_id TEXT NOT NULL CHECK(length(trim(user_id))>0),
 character_id INTEGER NOT NULL CHECK(character_id>0),
 kind TEXT NOT NULL CHECK(kind IN ('opportunity_detected','opportunity_shown','offer_created','offer_shown','preview_requested','preview_shown','unlock_attempt','acquisition_confirmed','result_published','content_served','delivery_confirmed','explicit_rejection','interest_expressed','reminder_prepared','reminder_shown','pool_reused','generation_completed','economic_debit','economic_refund','quota_consumed','quota_restored','operation_failed')),
 photo_id TEXT REFERENCES photo_assets(id),
 image_id INTEGER,
 offer_id INTEGER,
 message_id INTEGER,
 operation_id INTEGER,
 operation_ref TEXT,
 payment_mode TEXT NOT NULL DEFAULT 'none' CHECK(payment_mode IN ('none','gems','vip','free','inventory')),
 gems_delta INTEGER NOT NULL DEFAULT 0,
 cash_minor INTEGER CHECK(cash_minor IS NULL OR cash_minor>=0),
 cash_currency TEXT,
 estimated_cost_microusd INTEGER CHECK(estimated_cost_microusd IS NULL OR estimated_cost_microusd>=0),
 estimate_basis TEXT,
 tags_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(tags_json) AND json_type(tags_json)='array'),
 payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json) AND json_type(payload_json)='object'),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 CHECK(kind<>'acquisition_confirmed' OR (photo_id IS NOT NULL AND image_id IS NOT NULL AND payment_mode IN ('gems','vip','free','inventory'))),
 CHECK((kind='economic_debit' AND gems_delta<0 AND payment_mode='gems') OR (kind='economic_refund' AND gems_delta>0 AND payment_mode='gems') OR (kind NOT IN ('economic_debit','economic_refund') AND gems_delta=0)),
 CHECK((cash_minor IS NULL AND cash_currency IS NULL) OR (cash_minor IS NOT NULL AND cash_currency IS NOT NULL)),
 CHECK((estimated_cost_microusd IS NULL AND estimate_basis IS NULL) OR (estimated_cost_microusd IS NOT NULL AND estimate_basis IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS commercial_events_user_character ON commercial_events(user_id,character_id,created_at);
CREATE INDEX IF NOT EXISTS commercial_events_photo ON commercial_events(photo_id,kind);
CREATE TRIGGER IF NOT EXISTS commercial_events_no_update BEFORE UPDATE ON commercial_events BEGIN SELECT RAISE(ABORT,'commercial events are immutable'); END;
CREATE TRIGGER IF NOT EXISTS commercial_events_no_delete BEFORE DELETE ON commercial_events BEGIN SELECT RAISE(ABORT,'commercial events are immutable'); END;
CREATE TABLE IF NOT EXISTS commercial_preferences (
 user_id TEXT NOT NULL,character_id INTEGER NOT NULL,tag TEXT NOT NULL,
 signal TEXT NOT NULL CHECK(signal IN ('gems','vip','free','inventory','explicit_rejection','interest')),
 sample_count INTEGER NOT NULL CHECK(sample_count>0),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(user_id,character_id,tag,signal)
);
CREATE TABLE IF NOT EXISTS commercial_event_receipts (
 event_id INTEGER PRIMARY KEY REFERENCES commercial_events(id),processor_version INTEGER NOT NULL CHECK(processor_version=1),processed_at INTEGER NOT NULL DEFAULT(unixepoch())
);
-- Maxima establish exclusion boundaries only; these are not sales/rights evidence.
-- Marker is LAST. A partial installation cannot be treated as active by the code.
INSERT OR IGNORE INTO commercial_epoch(id,version,image_floor,offer_floor,message_floor)
 SELECT 1,14,COALESCE((SELECT MAX(id) FROM generated_images),0),COALESCE((SELECT MAX(id) FROM photo_offers),0),COALESCE((SELECT MAX(id) FROM conversation_history),0)
 WHERE EXISTS(SELECT 1 FROM photo_schema_versions WHERE version=13);