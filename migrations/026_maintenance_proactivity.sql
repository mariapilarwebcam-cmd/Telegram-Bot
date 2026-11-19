-- BL16. Additive operational metadata only. Drain old maintenance/proactive writers first.
-- No activation, backfill, historical repair, economic ledger or deletion.
CREATE TABLE maintenance_runs (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
 job TEXT NOT NULL CHECK(job IN ('tags','triggers')),
 period INTEGER NOT NULL CHECK(typeof(period)='integer' AND period>=0 AND period%86400=0),
 policy_version INTEGER NOT NULL CHECK(policy_version=1),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','completed','superseded')),
 lease_token TEXT, lease_until INTEGER, fence INTEGER NOT NULL DEFAULT 0 CHECK(typeof(fence)='integer' AND fence BETWEEN 0 AND 9007199254740991),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()), updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
 UNIQUE(job,period),CHECK((status='running')=(lease_token IS NOT NULL)),CHECK((lease_token IS NULL)=(lease_until IS NULL)),CHECK(lease_token IS NULL OR (typeof(lease_token)='text' AND length(lease_token)=36 AND typeof(lease_until)='integer' AND lease_until BETWEEN 1 AND 9007199254740991))
);
CREATE INDEX maintenance_runs_due ON maintenance_runs(job,status,period);
CREATE TABLE maintenance_items (
 run_id TEXT NOT NULL REFERENCES maintenance_runs(id),key_a TEXT NOT NULL,key_b TEXT NOT NULL,
 lease_token TEXT NOT NULL,fence INTEGER NOT NULL CHECK(typeof(fence)='integer' AND fence BETWEEN 1 AND 9007199254740991),
 completed_at INTEGER NOT NULL DEFAULT(unixepoch()),PRIMARY KEY(run_id,key_a,key_b)
);
CREATE TABLE notification_preferences (
 user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(telegram_id),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN(0,1)),timezone TEXT,
 version INTEGER NOT NULL CHECK(version>0),confirmed_at INTEGER,
 updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
 CHECK(enabled=0 OR (typeof(timezone)='text' AND length(timezone) BETWEEN 1 AND 100 AND confirmed_at IS NOT NULL))
);
CREATE TABLE proactive_deliveries (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),user_id TEXT NOT NULL REFERENCES users(telegram_id),
 slot INTEGER NOT NULL CHECK(slot BETWEEN 1 AND 3),eligibility_key TEXT NOT NULL CHECK(length(eligibility_key)=64 AND eligibility_key NOT GLOB '*[^0-9a-f]*'),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN('pending','claimed','sent','uncertain','failed')),
 attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 5),
 next_attempt_at INTEGER NOT NULL DEFAULT 0,
 lease_token TEXT,lease_until INTEGER,fence INTEGER NOT NULL DEFAULT 0 CHECK(typeof(fence)='integer' AND fence BETWEEN 0 AND 9007199254740991),
 reason TEXT CHECK(reason IS NULL OR reason IN('ineligible','lease_lost','delivery_uncertain','rejected','retry_after','attempts_exhausted')),
 counter_applied_at INTEGER,
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
 UNIQUE(user_id,slot,eligibility_key),CHECK((state='claimed')=(lease_token IS NOT NULL)),CHECK(state!='claimed' OR attempt_count>0),CHECK((lease_token IS NULL)=(lease_until IS NULL)),CHECK(lease_token IS NULL OR (typeof(lease_token)='text' AND length(lease_token)=36 AND typeof(lease_until)='integer' AND lease_until BETWEEN 1 AND 9007199254740991)),
 CHECK(state!='sent' OR counter_applied_at IS NOT NULL),CHECK(state='sent' OR counter_applied_at IS NULL)
);
CREATE UNIQUE INDEX proactive_one_open ON proactive_deliveries(user_id) WHERE state IN('pending','claimed','uncertain');
CREATE INDEX proactive_due ON proactive_deliveries(state,next_attempt_at,lease_until);
CREATE TABLE proactive_delivery_attempts (
 delivery_id TEXT NOT NULL REFERENCES proactive_deliveries(id),attempt INTEGER NOT NULL CHECK(attempt BETWEEN 1 AND 5),
 lease_token TEXT NOT NULL,fence INTEGER NOT NULL CHECK(typeof(fence)='integer' AND fence BETWEEN 1 AND 9007199254740991),
 started_at INTEGER,finished_at INTEGER,
 outcome TEXT NOT NULL DEFAULT 'prepared' CHECK(outcome IN('prepared','started','accepted','retryable','rejected','uncertain')),
 http_status INTEGER,telegram_message_id INTEGER,
 PRIMARY KEY(delivery_id,attempt),
 CHECK(outcome NOT IN('started','accepted','retryable','rejected','uncertain') OR started_at IS NOT NULL),
 CHECK((outcome='accepted')=(telegram_message_id IS NOT NULL)),CHECK((outcome IN('accepted','retryable','rejected','uncertain'))=(finished_at IS NOT NULL)),CHECK(outcome NOT IN('prepared','started') OR http_status IS NULL),
 CHECK(telegram_message_id IS NULL OR (typeof(telegram_message_id)='integer' AND telegram_message_id>0 AND http_status=200))
);
CREATE TRIGGER maintenance_run_initial BEFORE INSERT ON maintenance_runs
WHEN NEW.status!='pending' OR NEW.fence!=0 OR NEW.lease_token IS NOT NULL OR NEW.period!=unixepoch()/86400*86400
BEGIN SELECT RAISE(ABORT,'maintenance_initial_invalid');END;
CREATE TRIGGER maintenance_run_identity BEFORE UPDATE ON maintenance_runs
WHEN NEW.id IS NOT OLD.id OR NEW.job IS NOT OLD.job OR NEW.period IS NOT OLD.period OR NEW.policy_version IS NOT OLD.policy_version OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT,'maintenance_identity_immutable');END;
CREATE TRIGGER maintenance_run_transition BEFORE UPDATE ON maintenance_runs
WHEN (NEW.lease_token IS NOT OLD.lease_token AND NEW.lease_token IS NOT NULL AND NEW.fence!=OLD.fence+1) OR OLD.status IN('completed','superseded') OR NEW.fence<OLD.fence OR NEW.fence>OLD.fence+1 OR
 (NEW.fence!=OLD.fence AND (NEW.lease_token IS NULL OR COALESCE(OLD.lease_until,0)>unixepoch())) OR
 (NEW.status='completed' AND (OLD.status!='running' OR OLD.lease_until<=unixepoch()))
BEGIN SELECT RAISE(ABORT,'maintenance_transition_invalid');END;
CREATE TRIGGER maintenance_item_fence BEFORE INSERT ON maintenance_items
WHEN NOT EXISTS(SELECT 1 FROM maintenance_runs r WHERE r.id=NEW.run_id AND r.status='running' AND r.period=unixepoch()/86400*86400 AND r.lease_token=NEW.lease_token AND r.fence=NEW.fence AND r.lease_until>unixepoch())
BEGIN SELECT RAISE(ABORT,'maintenance_fence_lost');END;
CREATE TRIGGER preference_version BEFORE UPDATE ON notification_preferences
WHEN NEW.user_id IS NOT OLD.user_id OR NEW.version!=OLD.version+1
BEGIN SELECT RAISE(ABORT,'preference_version_conflict');END;
CREATE TRIGGER proactive_identity BEFORE UPDATE ON proactive_deliveries
WHEN NEW.id IS NOT OLD.id OR NEW.user_id IS NOT OLD.user_id OR NEW.slot IS NOT OLD.slot OR NEW.eligibility_key IS NOT OLD.eligibility_key OR NEW.snapshot_json IS NOT OLD.snapshot_json OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT,'proactive_identity_immutable');END;
CREATE TRIGGER proactive_initial BEFORE INSERT ON proactive_deliveries
WHEN json_type(NEW.snapshot_json,'$.owner') IS NOT 'text' OR json_extract(NEW.snapshot_json,'$.owner') IS NOT NEW.user_id OR json_extract(NEW.snapshot_json,'$.slot') IS NOT NEW.slot OR NOT EXISTS(SELECT 1 FROM user_characters c WHERE c.id=json_extract(NEW.snapshot_json,'$.active') AND c.telegram_id=NEW.user_id AND c.is_active=1 AND c.gender=json_extract(NEW.snapshot_json,'$.gender') AND c.archetype=json_extract(NEW.snapshot_json,'$.archetype')) OR NOT EXISTS(SELECT 1 FROM notification_preferences p WHERE p.user_id=NEW.user_id AND p.enabled=1 AND p.version=json_extract(NEW.snapshot_json,'$.preferenceVersion') AND p.timezone=json_extract(NEW.snapshot_json,'$.timezone') AND p.confirmed_at IS NOT NULL) OR NEW.state!='pending' OR NEW.fence!=0 OR NEW.attempt_count!=0 OR NEW.lease_token IS NOT NULL OR NEW.counter_applied_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'proactive_initial_invalid');END;
CREATE TRIGGER proactive_transition BEFORE UPDATE ON proactive_deliveries
WHEN (NEW.lease_token IS NOT OLD.lease_token AND NEW.lease_token IS NOT NULL AND NEW.fence!=OLD.fence+1) OR OLD.state IN('sent','failed','uncertain') OR NEW.fence<OLD.fence OR NEW.fence>OLD.fence+1 OR
 NEW.attempt_count<OLD.attempt_count OR NEW.attempt_count>OLD.attempt_count+1 OR
 (NEW.fence!=OLD.fence AND (NEW.lease_token IS NULL OR COALESCE(OLD.lease_until,0)>unixepoch())) OR
 (OLD.state='pending' AND NEW.state NOT IN('pending','claimed','failed')) OR
 (NEW.state='sent' AND (OLD.state!='claimed' OR OLD.lease_until<=unixepoch())) OR
 (NEW.state='sent' AND NOT EXISTS(SELECT 1 FROM proactive_delivery_attempts a WHERE a.delivery_id=OLD.id AND a.attempt=OLD.attempt_count AND a.outcome='accepted' AND a.fence=OLD.fence AND a.lease_token=OLD.lease_token)) OR
 (NEW.state='pending' AND OLD.state='claimed' AND EXISTS(SELECT 1 FROM proactive_delivery_attempts a WHERE a.delivery_id=OLD.id AND a.attempt=OLD.attempt_count AND a.started_at IS NOT NULL AND a.outcome!='retryable')) OR
 (NEW.state='failed' AND EXISTS(SELECT 1 FROM proactive_delivery_attempts a WHERE a.delivery_id=OLD.id AND a.attempt=OLD.attempt_count AND a.started_at IS NOT NULL AND a.outcome NOT IN('rejected','retryable')))
BEGIN SELECT RAISE(ABORT,'proactive_transition_invalid');END;
CREATE TRIGGER proactive_attempt_insert BEFORE INSERT ON proactive_delivery_attempts
WHEN NEW.outcome!='prepared' OR NEW.started_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM proactive_deliveries d WHERE d.id=NEW.delivery_id AND d.state='claimed' AND d.attempt_count=NEW.attempt AND d.fence=NEW.fence AND d.lease_token=NEW.lease_token AND d.lease_until>unixepoch())
BEGIN SELECT RAISE(ABORT,'proactive_attempt_invalid');END;
CREATE TRIGGER proactive_attempt_update BEFORE UPDATE ON proactive_delivery_attempts
WHEN NEW.delivery_id IS NOT OLD.delivery_id OR NEW.attempt IS NOT OLD.attempt OR NEW.fence IS NOT OLD.fence OR NEW.lease_token IS NOT OLD.lease_token OR
 OLD.outcome NOT IN('prepared','started') OR (OLD.started_at IS NOT NULL AND NEW.started_at IS NOT OLD.started_at) OR
 (OLD.outcome='prepared' AND NEW.outcome!='started') OR (OLD.outcome='started' AND NEW.outcome NOT IN('accepted','retryable','rejected','uncertain')) OR
 NOT EXISTS(SELECT 1 FROM proactive_deliveries d WHERE d.id=NEW.delivery_id AND d.state='claimed' AND d.fence=NEW.fence AND d.lease_token=NEW.lease_token AND d.lease_until>unixepoch())
BEGIN SELECT RAISE(ABORT,'proactive_attempt_fence_lost');END;
CREATE TRIGGER maintenance_runs_no_delete BEFORE DELETE ON maintenance_runs BEGIN SELECT RAISE(ABORT,'automation_history_retained');END;
CREATE TRIGGER maintenance_items_no_delete BEFORE DELETE ON maintenance_items BEGIN SELECT RAISE(ABORT,'automation_history_retained');END;
CREATE TRIGGER notification_preferences_no_delete BEFORE DELETE ON notification_preferences BEGIN SELECT RAISE(ABORT,'automation_history_retained');END;
CREATE TRIGGER proactive_deliveries_no_delete BEFORE DELETE ON proactive_deliveries BEGIN SELECT RAISE(ABORT,'automation_history_retained');END;
CREATE TRIGGER proactive_delivery_attempts_no_delete BEFORE DELETE ON proactive_delivery_attempts BEGIN SELECT RAISE(ABORT,'automation_history_retained');END;
CREATE TRIGGER maintenance_item_immutable BEFORE UPDATE ON maintenance_items BEGIN SELECT RAISE(ABORT,'maintenance_receipt_immutable');END;
