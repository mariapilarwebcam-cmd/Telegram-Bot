-- Empty forward-only pool. No activation, imports, backfill or economic changes.
-- Requires 013 catalog, 014 events and 015 opportunities. Manual application only.
CREATE TABLE IF NOT EXISTS photo_pool_epochs (
 id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL CHECK(version=16),
 token TEXT NOT NULL UNIQUE,asset_floor INTEGER NOT NULL CHECK(asset_floor>=0),
 image_floor INTEGER NOT NULL CHECK(image_floor>=0),activated_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE IF NOT EXISTS photo_pool_members (
 photo_id TEXT PRIMARY KEY REFERENCES photo_assets(id),epoch_token TEXT NOT NULL REFERENCES photo_pool_epochs(token),
 generation_id TEXT NOT NULL UNIQUE,original_key TEXT NOT NULL,preview_key TEXT NOT NULL,
 storage_namespace TEXT NOT NULL,content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
 provenance TEXT NOT NULL CHECK(provenance='server_generation'),created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 UNIQUE(storage_namespace,original_key)
);
CREATE INDEX IF NOT EXISTS photo_pool_members_epoch ON photo_pool_members(epoch_token);
CREATE TRIGGER IF NOT EXISTS photo_pool_epochs_no_update BEFORE UPDATE ON photo_pool_epochs BEGIN SELECT RAISE(ABORT,'immutable_photo_pool_epoch'); END;
CREATE TRIGGER IF NOT EXISTS photo_pool_epochs_no_delete BEFORE DELETE ON photo_pool_epochs BEGIN SELECT RAISE(ABORT,'immutable_photo_pool_epoch'); END;
CREATE TRIGGER IF NOT EXISTS photo_pool_members_no_update BEFORE UPDATE ON photo_pool_members BEGIN SELECT RAISE(ABORT,'immutable_photo_pool_member'); END;
CREATE TRIGGER IF NOT EXISTS photo_pool_members_no_delete BEFORE DELETE ON photo_pool_members BEGIN SELECT RAISE(ABORT,'immutable_photo_pool_member'); END;
