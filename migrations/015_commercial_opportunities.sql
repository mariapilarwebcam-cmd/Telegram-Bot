-- Manual only. Requires complete 013 catalog + 014; never activates storage/inventory.
CREATE TABLE IF NOT EXISTS commercial_opportunity_schema(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL CHECK(version=15));
CREATE TABLE IF NOT EXISTS commercial_controls(
 user_id TEXT NOT NULL,character_id INTEGER NOT NULL,blocked INTEGER NOT NULL DEFAULT 0 CHECK(blocked IN(0,1)),
 last_offer_sequence INTEGER NOT NULL DEFAULT -100,last_offer_at INTEGER NOT NULL DEFAULT 0,last_reminder_at INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(user_id,character_id)
);
CREATE TABLE IF NOT EXISTS commercial_opportunities(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL,character_id INTEGER NOT NULL,message_id INTEGER NOT NULL UNIQUE,
 mode TEXT NOT NULL CHECK(mode IN('pool','generate')),image_id INTEGER,context_json TEXT NOT NULL CHECK(json_valid(context_json)),
 invitation TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN('ready','started','published')),
 request_id TEXT,result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),created_at INTEGER NOT NULL DEFAULT(unixepoch()),expires_at INTEGER NOT NULL,
 CHECK((mode='pool' AND image_id IS NOT NULL) OR (mode='generate' AND image_id IS NULL)),
 CHECK((status='published' AND result_json IS NOT NULL) OR (status<>'published' AND result_json IS NULL))
);
CREATE INDEX IF NOT EXISTS commercial_opportunities_owner ON commercial_opportunities(user_id,character_id,created_at);
CREATE TABLE IF NOT EXISTS commercial_reminders(
 offer_id INTEGER PRIMARY KEY,user_id TEXT NOT NULL,character_id INTEGER NOT NULL,message_id INTEGER NOT NULL UNIQUE,
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),expires_at INTEGER NOT NULL
);
-- Last marker: partial installation is unavailable, not legacy fallback.
INSERT OR IGNORE INTO commercial_opportunity_schema SELECT 1,15 WHERE EXISTS(SELECT 1 FROM commercial_epoch WHERE id=1 AND version=14);
