-- Stop on first error and ROLLBACK on the same connection. Manual/local only.
PRAGMA foreign_keys=ON;
BEGIN IMMEDIATE;
SELECT CASE WHEN (SELECT foreign_keys FROM pragma_foreign_keys)=1 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='relationship_context_states') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='commercial_opportunities') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE name='multimedia_operation_details') AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE name IN ('commercial_audio_opportunities','commercial_media_events','commercial_learning_states','commercial_followups','commercial_promotion_budgets','commercial_media_scope','commercial_media_global','commercial_audio_owner')) THEN 1 ELSE abs(-9223372036854775808) END AS prerequisites_035;
CREATE TABLE commercial_audio_opportunities (
 id TEXT PRIMARY KEY CHECK(length(id)=36),user_id TEXT NOT NULL REFERENCES users(telegram_id),character_id INTEGER NOT NULL REFERENCES user_characters(id),
 message_id INTEGER NOT NULL UNIQUE REFERENCES conversation_history(id),mode TEXT NOT NULL CHECK(mode IN('audio','audio_promo')),
 status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN('ready','started','published','rejected')),
 request_id TEXT,operation_id INTEGER UNIQUE REFERENCES inventory_operation_results(id),
 revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>=0),
 context_json TEXT NOT NULL CHECK(json_valid(context_json) AND length(CAST(context_json AS BLOB))<=2048),
 invitation TEXT NOT NULL CHECK(length(invitation)<=500),created_at INTEGER NOT NULL DEFAULT(unixepoch()),expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 CHECK((status IN('started','published') AND request_id IS NOT NULL) OR status IN('ready','rejected'))
);
CREATE TABLE commercial_media_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,event_key TEXT NOT NULL UNIQUE CHECK(length(event_key) BETWEEN 1 AND 240),
 user_id TEXT NOT NULL REFERENCES users(telegram_id),character_id INTEGER NOT NULL REFERENCES user_characters(id),
 media TEXT NOT NULL CHECK(media IN('photo','audio')),reference TEXT NOT NULL CHECK(length(reference) BETWEEN 1 AND 160),
 kind TEXT NOT NULL CHECK(kind IN('action','presented','opened','acquired','published','delivered','play_started','play_ended','rejected','expired','unknown','unanswered','interest','preference','followup')),
 message_id INTEGER REFERENCES conversation_history(id),operation_id INTEGER REFERENCES inventory_operation_results(id),
 sequence INTEGER NOT NULL DEFAULT 0 CHECK(sequence>=0),source TEXT NOT NULL CHECK(source IN('server','client','explicit')),
 payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json) AND length(CAST(payload_json AS BLOB))<=512),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 CHECK(kind NOT IN('acquired','published','action','expired','unanswered','unknown','followup') OR source='server'),
 CHECK(kind NOT IN('play_started','play_ended') OR media='audio')
);
CREATE TABLE commercial_learning_states (
 user_id TEXT NOT NULL REFERENCES users(telegram_id),character_id INTEGER NOT NULL REFERENCES user_characters(id),
 revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision)='integer' AND revision>=0),floor_id INTEGER NOT NULL DEFAULT 0 CHECK(floor_id>=0),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN(0,1)),state_json TEXT NOT NULL DEFAULT '{"v":1,"preferences":[],"blocked":[]}' CHECK(json_valid(state_json) AND length(CAST(state_json AS BLOB))<=4096),
 paused_until INTEGER NOT NULL DEFAULT 0 CHECK(paused_until>=0),PRIMARY KEY(user_id,character_id)
) WITHOUT ROWID;
CREATE TABLE commercial_followups (
 user_id TEXT NOT NULL REFERENCES users(telegram_id),character_id INTEGER NOT NULL REFERENCES user_characters(id),
 media TEXT NOT NULL CHECK(media IN('photo','audio')),reference TEXT NOT NULL CHECK(length(reference) BETWEEN 1 AND 160),
 purpose TEXT NOT NULL CHECK(purpose IN('followup','reminder')),message_id INTEGER NOT NULL REFERENCES conversation_history(id),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),PRIMARY KEY(user_id,character_id,media,reference,purpose)
) WITHOUT ROWID;
CREATE TABLE commercial_promotion_budgets (
 budget_key TEXT PRIMARY KEY CHECK(length(budget_key) BETWEEN 1 AND 240),
 campaign TEXT NOT NULL CHECK(length(campaign) BETWEEN 1 AND 80),user_id TEXT REFERENCES users(telegram_id),
 opportunity_id TEXT REFERENCES commercial_audio_opportunities(id),request_id TEXT,operation_id INTEGER REFERENCES inventory_operation_results(id),
 reserved_microusd INTEGER NOT NULL DEFAULT 0 CHECK(typeof(reserved_microusd)='integer' AND reserved_microusd>=0),
 spent_microusd INTEGER NOT NULL DEFAULT 0 CHECK(typeof(spent_microusd)='integer' AND spent_microusd>=0),
 samples INTEGER NOT NULL DEFAULT 0 CHECK(samples>=0),paused_until INTEGER NOT NULL DEFAULT 0 CHECK(paused_until>=0),
 state TEXT NOT NULL DEFAULT 'held' CHECK(state IN('held','settled','review','counter')),
 period_keys_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(period_keys_json) AND length(period_keys_json)<=512),
 reported_microusd INTEGER CHECK(reported_microusd IS NULL OR reported_microusd>=0)
);
CREATE INDEX commercial_media_scope ON commercial_media_events(user_id,character_id,kind,created_at);
CREATE INDEX commercial_media_global ON commercial_media_events(user_id,kind,created_at);
CREATE INDEX commercial_audio_owner ON commercial_audio_opportunities(user_id,character_id,status,expires_at);
SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check) AND (SELECT integrity_check FROM pragma_integrity_check LIMIT 1)='ok' THEN 1 ELSE abs(-9223372036854775808) END AS verify_035;
COMMIT;
