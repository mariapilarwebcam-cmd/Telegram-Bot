-- BL03 additive chat operation ledger. PREPARE ONLY; no production execution.
-- Existing users, message_passes, conversation_history and gem_transactions required.
CREATE TABLE chat_operations (
 id TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL,
 request_id TEXT NOT NULL,
 character_id INTEGER NOT NULL,
 intent_hash TEXT NOT NULL,
 message TEXT NOT NULL,
 penalty INTEGER NOT NULL CHECK(penalty IN (0,1)),
 hook_grant INTEGER NOT NULL DEFAULT 0 CHECK(hook_grant>=0),
 history_slots INTEGER NOT NULL CHECK(history_slots IN (1,2)),
 mode TEXT NOT NULL CHECK(mode IN ('bonus','vip_bonus','vip_daily','pass','hook','hook_initial')),
 units INTEGER NOT NULL CHECK(units>=0 AND typeof(units)='integer'),
 pass_id INTEGER,
 status TEXT NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','provider_started','response_ready','published','review','refunded')),
 response_text TEXT,
 metadata_json TEXT,
 result_json TEXT,
 presentation_json TEXT,
 user_message_id INTEGER,
 assistant_message_id INTEGER,
 reason TEXT,
 created_at TEXT NOT NULL DEFAULT(datetime('now')),
 updated_at TEXT NOT NULL DEFAULT(datetime('now')),
 UNIQUE(user_id,request_id),
 CHECK((mode='pass' AND pass_id IS NOT NULL AND units=1) OR (mode<>'pass' AND pass_id IS NULL)),
 CHECK((mode IN ('hook_initial','vip_daily') AND units=0) OR (mode NOT IN ('hook_initial','vip_daily') AND units>0)),
 CHECK((status IN ('response_ready','published') AND response_text IS NOT NULL) OR status NOT IN ('response_ready','published')),
 CHECK((status='published' AND user_message_id IS NOT NULL AND assistant_message_id IS NOT NULL AND result_json IS NOT NULL) OR status<>'published')
);
CREATE INDEX chat_pending_user ON chat_operations(user_id,status);
CREATE UNIQUE INDEX chat_initial_hook_claim ON chat_operations(user_id)
 WHERE mode='hook_initial' AND status IN ('reserved','provider_started','response_ready','review');
CREATE TRIGGER chat_identity_immutable BEFORE UPDATE OF id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units,pass_id,hook_grant,created_at ON chat_operations
BEGIN SELECT RAISE(ABORT,'chat_identity_immutable'); END;
CREATE TRIGGER chat_state_transition BEFORE UPDATE OF status ON chat_operations
WHEN NOT (
 (OLD.status='reserved' AND NEW.status IN ('provider_started','refunded')) OR
 (OLD.status='provider_started' AND NEW.status IN ('response_ready','review','refunded')) OR
 (OLD.status='response_ready' AND NEW.status='published') OR
 (OLD.status='review' AND NEW.status='response_ready')
)
BEGIN SELECT RAISE(ABORT,'chat_state_transition'); END;
CREATE TRIGGER chat_result_immutable BEFORE UPDATE OF response_text,metadata_json ON chat_operations
WHEN OLD.response_text IS NOT NULL
BEGIN SELECT RAISE(ABORT,'chat_result_immutable'); END;
CREATE TRIGGER chat_presentation_once BEFORE UPDATE OF presentation_json ON chat_operations
WHEN OLD.presentation_json IS NOT NULL OR OLD.status<>'published'
BEGIN SELECT RAISE(ABORT,'chat_presentation_once'); END;
CREATE TRIGGER chat_no_delete BEFORE DELETE ON chat_operations
BEGIN SELECT RAISE(ABORT,'chat_ledger_no_delete'); END;

CREATE TRIGGER chat_publication_once BEFORE UPDATE OF result_json,user_message_id,assistant_message_id ON chat_operations
WHEN OLD.status='published' AND OLD.result_json<>'{}'
BEGIN SELECT RAISE(ABORT,'chat_publication_immutable'); END;
