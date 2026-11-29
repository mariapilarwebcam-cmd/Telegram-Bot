-- Manual/local only. Stop on first error; ROLLBACK on the same connection.
PRAGMA foreign_keys=ON;
BEGIN IMMEDIATE;
SELECT CASE WHEN (SELECT foreign_keys FROM pragma_foreign_keys)=1 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='photo_pool_members') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='visual_context_states') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='commercial_media_events') AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE name IN('photo_pool_match_index','visual_wardrobe_states','photo_pool_match_contract','photo_pool_match_scene')) THEN 1 ELSE abs(-9223372036854775808) END AS prerequisites_036;
CREATE TABLE photo_pool_match_index (
 photo_id TEXT PRIMARY KEY REFERENCES photo_assets(id) ON DELETE CASCADE,
 character_key TEXT NOT NULL,contract_hash TEXT NOT NULL CHECK(length(contract_hash)=64),
 level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 5),face_level INTEGER NOT NULL CHECK(face_level BETWEEN 1 AND 5),
 outfit_key TEXT,scene_key TEXT NOT NULL,equivalence_hash TEXT NOT NULL CHECK(length(equivalence_hash)=64),
 descriptor_json TEXT NOT NULL CHECK(json_valid(descriptor_json) AND length(CAST(descriptor_json AS BLOB))<=2048),
 created_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE visual_wardrobe_states (
 user_id TEXT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
 character_id INTEGER NOT NULL REFERENCES user_characters(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision)='integer' AND revision BETWEEN 0 AND 9007199254740991),
 state_json TEXT NOT NULL CHECK(json_valid(state_json) AND length(CAST(state_json AS BLOB))<=1024),
 PRIMARY KEY(user_id,character_id)
) WITHOUT ROWID;
CREATE INDEX photo_pool_match_contract ON photo_pool_match_index(character_key,contract_hash,level,face_level,outfit_key);
CREATE INDEX photo_pool_match_scene ON photo_pool_match_index(character_key,scene_key,outfit_key);
SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check) AND (SELECT integrity_check FROM pragma_integrity_check LIMIT 1)='ok' THEN 1 ELSE abs(-9223372036854775808) END AS verification_036;
COMMIT;
