-- Stage 1. Additive sidecars only; no ALTER, backfill, economic changes or activation.
-- Existing commercial tables are prerequisites of writers, not created from README.
-- 007/008/009 remain prerequisites of inventory writers; 012 belongs only to audio.
CREATE TABLE IF NOT EXISTS photo_assets (
 id TEXT NOT NULL PRIMARY KEY CHECK(length(id)=36),
 character_key TEXT NOT NULL CHECK(length(trim(character_key))>0),
 category TEXT NOT NULL CHECK(category IN ('reusable','private','exclusive','unclassified')),
 classification_reason TEXT NOT NULL,
 storage_namespace TEXT NOT NULL,
 original_key TEXT NOT NULL,
 preview_key TEXT NOT NULL,
 storage_access TEXT NOT NULL CHECK(storage_access IN ('private','public_legacy','unverified')),
 content_sha256 TEXT CHECK(content_sha256 IS NULL OR length(content_sha256)=64),
 metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json)),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 UNIQUE(storage_namespace,original_key), UNIQUE(character_key,content_sha256),
 CHECK(storage_access<>'private' OR preview_key<>original_key)
);
CREATE INDEX IF NOT EXISTS photo_asset_hash ON photo_assets(content_sha256) WHERE content_sha256 IS NOT NULL;
CREATE TABLE IF NOT EXISTS photo_asset_aliases (
 image_id INTEGER PRIMARY KEY CHECK(image_id>0),
 photo_id TEXT NOT NULL REFERENCES photo_assets(id),
 evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json))
);
CREATE INDEX IF NOT EXISTS photo_asset_alias_photo ON photo_asset_aliases(photo_id);
CREATE TABLE IF NOT EXISTS photo_access_grants (
 user_id TEXT NOT NULL, photo_id TEXT NOT NULL REFERENCES photo_assets(id),
 source TEXT NOT NULL, source_ref TEXT NOT NULL,
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(user_id,photo_id)
);
CREATE TABLE IF NOT EXISTS photo_offer_details (
 offer_id INTEGER PRIMARY KEY CHECK(offer_id>0),
 photo_id TEXT NOT NULL REFERENCES photo_assets(id),
 context_json TEXT NOT NULL CHECK(json_valid(context_json)),
 created_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE IF NOT EXISTS photo_schema_versions (version INTEGER PRIMARY KEY);
INSERT OR IGNORE INTO photo_schema_versions(version) VALUES(13);