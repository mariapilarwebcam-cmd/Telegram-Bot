-- BL17: operational delivery only. Drain old webhook/notification writers before installation.
-- No historical delivery reconstruction, activation, deletion or economic writes.
CREATE TABLE telegram_delivery_policy (
 id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL CHECK(version=27),
 legacy_notification_max_id INTEGER NOT NULL CHECK(legacy_notification_max_id>=0),
 legacy_commission_max_id INTEGER NOT NULL CHECK(legacy_commission_max_id>=0),
 installed_at INTEGER NOT NULL DEFAULT(unixepoch())
);
INSERT INTO telegram_delivery_policy(id,version,legacy_notification_max_id,legacy_commission_max_id)
 SELECT 1,27,COALESCE(MAX(id),0),(SELECT COALESCE(MAX(id),0) FROM referral_commissions) FROM referral_commission_notifications;
CREATE TABLE support_message_operations (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),bot_id TEXT NOT NULL,
 source_chat_id TEXT NOT NULL,source_message_id INTEGER NOT NULL CHECK(typeof(source_message_id)='integer' AND source_message_id BETWEEN 1 AND 9007199254740991),
 update_id INTEGER CHECK(update_id IS NULL OR(typeof(update_id)='integer' AND update_id BETWEEN 0 AND 9007199254740991)),kind TEXT NOT NULL CHECK(kind IN('user','agent')),
 actor_id TEXT NOT NULL,target_user_id TEXT NOT NULL,admin_chat_id TEXT NOT NULL,
 parent_id TEXT REFERENCES support_message_operations(id),
 intent_json TEXT NOT NULL CHECK(json_valid(intent_json)),
 legacy_conversation_id INTEGER REFERENCES support_conversations(id),created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 UNIQUE(bot_id,source_chat_id,source_message_id),UNIQUE(bot_id,update_id),
 CHECK((kind='user' AND parent_id IS NULL AND actor_id=target_user_id AND source_chat_id=actor_id)
 OR(kind='agent' AND parent_id IS NOT NULL AND source_chat_id=admin_chat_id))
);
CREATE TABLE telegram_delivery_operations (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
 support_operation_id TEXT REFERENCES support_message_operations(id),
 notification_id INTEGER UNIQUE REFERENCES referral_commission_notifications(id),
 step TEXT NOT NULL CHECK(step IN('notice','forward','user_ack','agent_reply','agent_ack','commission')),
 method TEXT NOT NULL CHECK(method IN('send_message','forward_message','copy_message')),
 bot_id TEXT NOT NULL,target_chat_id TEXT NOT NULL,
 source_chat_id TEXT,source_message_id INTEGER,
 dependency_id TEXT REFERENCES telegram_delivery_operations(id),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN('pending','claimed','sent','uncertain','failed')),
 attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(typeof(attempt_count)='integer' AND attempt_count BETWEEN 0 AND 5),
 next_attempt_at INTEGER NOT NULL DEFAULT 0,
 lease_token TEXT,lease_until INTEGER,fence INTEGER NOT NULL DEFAULT 0 CHECK(typeof(fence)='integer' AND fence BETWEEN 0 AND 9007199254740991),
 result_message_id INTEGER CHECK(result_message_id IS NULL OR(typeof(result_message_id)='integer' AND result_message_id BETWEEN 1 AND 9007199254740991)),error_code TEXT CHECK(error_code IS NULL OR error_code IN('retry_after','rejected','delivery_uncertain','attempts_exhausted','dependency_unavailable')),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
 UNIQUE(support_operation_id,step),
 CHECK((support_operation_id IS NOT NULL AND notification_id IS NULL AND step!='commission') OR(support_operation_id IS NULL AND notification_id IS NOT NULL AND step='commission')),
 CHECK((state='claimed')=(lease_token IS NOT NULL)),CHECK((lease_token IS NULL)=(lease_until IS NULL)),
 CHECK(lease_token IS NULL OR(length(lease_token)=36 AND typeof(lease_until)='integer' AND lease_until>0)),
 CHECK((state='sent')=(result_message_id IS NOT NULL))
);
CREATE INDEX telegram_delivery_due ON telegram_delivery_operations(state,next_attempt_at,lease_until);
CREATE INDEX support_operation_parent ON support_message_operations(parent_id);
CREATE TABLE telegram_delivery_attempts (
 delivery_id TEXT NOT NULL REFERENCES telegram_delivery_operations(id),attempt INTEGER NOT NULL CHECK(typeof(attempt)='integer' AND attempt BETWEEN 1 AND 5),
 lease_token TEXT NOT NULL,fence INTEGER NOT NULL CHECK(typeof(fence)='integer' AND fence BETWEEN 1 AND 9007199254740991),
 started_at INTEGER,finished_at INTEGER,outcome TEXT NOT NULL DEFAULT 'prepared' CHECK(outcome IN('prepared','started','accepted','retryable','rejected','uncertain')),
 result_message_id INTEGER CHECK(result_message_id>0),http_code INTEGER,retry_after INTEGER CHECK(retry_after BETWEEN 1 AND 604800),
 PRIMARY KEY(delivery_id,attempt),
 CHECK((outcome='accepted')=(result_message_id IS NOT NULL)),
 CHECK((outcome IN('accepted','retryable','rejected','uncertain'))=(finished_at IS NOT NULL)),
 CHECK(outcome='prepared' OR started_at IS NOT NULL),CHECK(outcome!='retryable' OR(retry_after IS NOT NULL AND http_code=429)),
 CHECK(outcome!='accepted' OR http_code=200),CHECK(outcome NOT IN('prepared','started') OR http_code IS NULL),CHECK(outcome!='rejected' OR http_code IN(400,403))
);
CREATE TRIGGER support_operation_identity BEFORE UPDATE ON support_message_operations
 WHEN NEW.id IS NOT OLD.id OR NEW.bot_id IS NOT OLD.bot_id OR NEW.source_chat_id IS NOT OLD.source_chat_id OR NEW.source_message_id IS NOT OLD.source_message_id OR NEW.update_id IS NOT OLD.update_id OR NEW.kind IS NOT OLD.kind OR NEW.actor_id IS NOT OLD.actor_id OR NEW.target_user_id IS NOT OLD.target_user_id OR NEW.admin_chat_id IS NOT OLD.admin_chat_id OR NEW.parent_id IS NOT OLD.parent_id OR NEW.intent_json IS NOT OLD.intent_json OR NEW.created_at IS NOT OLD.created_at OR(OLD.legacy_conversation_id IS NOT NULL AND NEW.legacy_conversation_id IS NOT OLD.legacy_conversation_id)
 BEGIN SELECT RAISE(ABORT,'support_identity_immutable');END;
CREATE TRIGGER support_parent BEFORE INSERT ON support_message_operations WHEN NEW.kind='agent' AND NOT EXISTS(
 SELECT 1 FROM support_message_operations p JOIN telegram_delivery_operations d ON d.support_operation_id=p.id
 WHERE p.id=NEW.parent_id AND p.kind='user' AND p.bot_id=NEW.bot_id AND p.admin_chat_id=NEW.admin_chat_id AND p.target_user_id=NEW.target_user_id AND d.state='sent' AND d.step IN('notice','forward'))
 BEGIN SELECT RAISE(ABORT,'support_parent_invalid');END;
CREATE TRIGGER telegram_delivery_initial BEFORE INSERT ON telegram_delivery_operations
 WHEN NEW.state!='pending' OR NEW.attempt_count!=0 OR NEW.fence!=0 OR NEW.lease_token IS NOT NULL OR NEW.result_message_id IS NOT NULL OR
 (NEW.notification_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM referral_commission_notifications n JOIN referral_commissions c ON c.id=n.referral_commission_id JOIN telegram_delivery_policy p ON p.id=1
 WHERE n.id=NEW.notification_id AND n.id>p.legacy_notification_max_id AND c.id>p.legacy_commission_max_id AND n.status='pending' AND n.attempt_count=0 AND n.claim_token IS NULL AND c.source='stars' AND NEW.target_chat_id=c.referrer_id))
 BEGIN SELECT RAISE(ABORT,'delivery_initial_invalid');END;
CREATE TRIGGER telegram_delivery_identity BEFORE UPDATE ON telegram_delivery_operations
 WHEN NEW.id IS NOT OLD.id OR NEW.support_operation_id IS NOT OLD.support_operation_id OR NEW.notification_id IS NOT OLD.notification_id OR NEW.step IS NOT OLD.step OR NEW.method IS NOT OLD.method OR NEW.bot_id IS NOT OLD.bot_id OR NEW.target_chat_id IS NOT OLD.target_chat_id OR NEW.source_chat_id IS NOT OLD.source_chat_id OR NEW.source_message_id IS NOT OLD.source_message_id OR NEW.dependency_id IS NOT OLD.dependency_id OR NEW.created_at IS NOT OLD.created_at
 BEGIN SELECT RAISE(ABORT,'delivery_identity_immutable');END;
CREATE TRIGGER telegram_delivery_transition BEFORE UPDATE ON telegram_delivery_operations
 WHEN OLD.state IN('sent','uncertain','failed') OR NEW.fence<OLD.fence OR NEW.fence>OLD.fence+1 OR NEW.attempt_count<OLD.attempt_count OR NEW.attempt_count>OLD.attempt_count+1 OR
 (NEW.lease_token IS NOT OLD.lease_token AND NEW.lease_token IS NOT NULL AND(NEW.fence!=OLD.fence+1 OR NEW.attempt_count!=OLD.attempt_count+1 OR COALESCE(OLD.lease_until,0)>unixepoch())) OR
 (NEW.fence!=OLD.fence AND NEW.lease_token IS NULL) OR
 (NEW.state='claimed' AND OLD.state='pending' AND NEW.fence!=OLD.fence+1) OR
 (NEW.state='claimed' AND NEW.dependency_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM telegram_delivery_operations p WHERE p.id=NEW.dependency_id AND p.state='sent')) OR
 (NEW.state='sent' AND(OLD.state!='claimed' OR OLD.lease_until<=unixepoch() OR NOT EXISTS(SELECT 1 FROM telegram_delivery_attempts a WHERE a.delivery_id=OLD.id AND a.attempt=OLD.attempt_count AND a.lease_token=OLD.lease_token AND a.fence=OLD.fence AND a.outcome='accepted' AND a.result_message_id=NEW.result_message_id))) OR
 (NEW.state IN('pending','failed') AND OLD.state='claimed' AND EXISTS(SELECT 1 FROM telegram_delivery_attempts a WHERE a.delivery_id=OLD.id AND a.attempt=OLD.attempt_count AND a.started_at IS NOT NULL AND a.outcome NOT IN('retryable','rejected')))
 BEGIN SELECT RAISE(ABORT,'delivery_transition_invalid');END;
CREATE TRIGGER telegram_attempt_insert BEFORE INSERT ON telegram_delivery_attempts
 WHEN NEW.outcome!='prepared' OR NEW.started_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM telegram_delivery_operations d WHERE d.id=NEW.delivery_id AND d.state='claimed' AND d.attempt_count=NEW.attempt AND d.lease_token=NEW.lease_token AND d.fence=NEW.fence AND d.lease_until>unixepoch())
 BEGIN SELECT RAISE(ABORT,'delivery_attempt_invalid');END;
CREATE TRIGGER telegram_attempt_update BEFORE UPDATE ON telegram_delivery_attempts
 WHEN NEW.delivery_id IS NOT OLD.delivery_id OR NEW.attempt IS NOT OLD.attempt OR NEW.lease_token IS NOT OLD.lease_token OR NEW.fence IS NOT OLD.fence OR
 (OLD.started_at IS NOT NULL AND NEW.started_at IS NOT OLD.started_at) OR
 (OLD.outcome='prepared' AND NEW.outcome!='started') OR(OLD.outcome='started' AND NEW.outcome NOT IN('accepted','retryable','rejected','uncertain')) OR OLD.outcome NOT IN('prepared','started') OR
 NOT EXISTS(SELECT 1 FROM telegram_delivery_operations d WHERE d.id=NEW.delivery_id AND d.state='claimed' AND d.lease_token=NEW.lease_token AND d.fence=NEW.fence AND d.lease_until>unixepoch())
 BEGIN SELECT RAISE(ABORT,'delivery_fence_lost');END;
CREATE TRIGGER telegram_policy_immutable BEFORE UPDATE ON telegram_delivery_policy BEGIN SELECT RAISE(ABORT,'delivery_policy_immutable');END;
CREATE TRIGGER support_no_delete BEFORE DELETE ON support_message_operations BEGIN SELECT RAISE(ABORT,'delivery_history_retained');END;
CREATE TRIGGER delivery_no_delete BEFORE DELETE ON telegram_delivery_operations BEGIN SELECT RAISE(ABORT,'delivery_history_retained');END;
CREATE TRIGGER attempt_no_delete BEFORE DELETE ON telegram_delivery_attempts BEGIN SELECT RAISE(ABORT,'delivery_history_retained');END;
CREATE TRIGGER policy_no_delete BEFORE DELETE ON telegram_delivery_policy BEGIN SELECT RAISE(ABORT,'delivery_history_retained');END;

-- BL17 legacy writer guards: delivery only; no economic tables are intercepted.
CREATE TRIGGER referral_notification_new_identity BEFORE INSERT ON referral_commission_notifications
 WHEN NEW.status!='pending' OR NEW.attempt_count!=0 OR NEW.claim_token IS NOT NULL OR NEW.lease_until IS NOT NULL
 BEGIN SELECT RAISE(ABORT,'legacy_notification_writer_disabled');END;
CREATE TRIGGER referral_notification_delivery_guard BEFORE UPDATE ON referral_commission_notifications
 WHEN NEW.referral_commission_id IS NOT OLD.referral_commission_id OR NEW.referrer_id IS NOT OLD.referrer_id OR NEW.referred_id IS NOT OLD.referred_id OR NEW.reference IS NOT OLD.reference OR NEW.created_at IS NOT OLD.created_at OR NEW.attempt_count IS NOT OLD.attempt_count OR NEW.status='sending' OR NEW.claim_token IS NOT NULL OR NEW.lease_until IS NOT NULL OR
 NOT EXISTS(SELECT 1 FROM telegram_delivery_operations d JOIN telegram_delivery_policy p ON p.id=1 WHERE d.notification_id=OLD.id AND OLD.id>p.legacy_notification_max_id AND d.target_chat_id=OLD.referrer_id AND d.state=NEW.status AND d.state IN('sent','failed'))
 BEGIN SELECT RAISE(ABORT,'legacy_notification_writer_disabled');END;
CREATE TRIGGER referral_notification_retain BEFORE DELETE ON referral_commission_notifications BEGIN SELECT RAISE(ABORT,'delivery_history_retained');END;
CREATE TRIGGER support_link_update_guard BEFORE UPDATE ON support_conversations
 WHEN EXISTS(SELECT 1 FROM support_message_operations p WHERE p.legacy_conversation_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'support_association_immutable');END;
CREATE TRIGGER support_link_delete_guard BEFORE DELETE ON support_conversations
 WHEN EXISTS(SELECT 1 FROM support_message_operations p WHERE p.legacy_conversation_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'support_association_immutable');END;
CREATE TRIGGER support_link_replace_guard BEFORE INSERT ON support_conversations
 WHEN EXISTS(SELECT 1 FROM support_conversations c JOIN support_message_operations p ON p.legacy_conversation_id=c.id WHERE c.admin_message_id=NEW.admin_message_id)
 BEGIN SELECT RAISE(ABORT,'support_association_immutable');END;

CREATE TRIGGER support_link_attach BEFORE UPDATE ON support_message_operations
 WHEN NEW.legacy_conversation_id IS NOT OLD.legacy_conversation_id AND NOT EXISTS(
 SELECT 1 FROM support_conversations c JOIN telegram_delivery_operations n ON n.support_operation_id=OLD.id AND n.step='notice' AND n.state='sent' JOIN telegram_delivery_operations f ON f.support_operation_id=OLD.id AND f.step='forward' AND f.state='sent'
 WHERE c.id=NEW.legacy_conversation_id AND c.user_id=OLD.target_user_id AND c.admin_message_id=n.result_message_id AND c.user_message_id=f.result_message_id AND n.target_chat_id=OLD.admin_chat_id AND f.target_chat_id=OLD.admin_chat_id)
 BEGIN SELECT RAISE(ABORT,'support_association_unverified');END;
CREATE TRIGGER support_delivery_binding BEFORE INSERT ON telegram_delivery_operations
 WHEN NEW.support_operation_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM support_message_operations p WHERE p.id=NEW.support_operation_id AND p.bot_id=NEW.bot_id AND (
 (p.kind='user' AND NEW.step='notice' AND NEW.method='send_message' AND NEW.target_chat_id=p.admin_chat_id AND NEW.source_chat_id IS NULL AND NEW.source_message_id IS NULL AND NEW.dependency_id IS NULL) OR
 (p.kind='user' AND NEW.step='forward' AND NEW.method='forward_message' AND NEW.target_chat_id=p.admin_chat_id AND NEW.source_chat_id=p.source_chat_id AND NEW.source_message_id=p.source_message_id AND EXISTS(SELECT 1 FROM telegram_delivery_operations d WHERE d.id=NEW.dependency_id AND d.support_operation_id=p.id AND d.step='notice')) OR
 (p.kind='user' AND NEW.step='user_ack' AND NEW.method='send_message' AND NEW.target_chat_id=p.target_user_id AND NEW.source_chat_id IS NULL AND NEW.source_message_id IS NULL AND EXISTS(SELECT 1 FROM telegram_delivery_operations d WHERE d.id=NEW.dependency_id AND d.support_operation_id=p.id AND d.step='forward')) OR
 (p.kind='agent' AND NEW.step='agent_reply' AND NEW.method='copy_message' AND NEW.target_chat_id=p.target_user_id AND NEW.source_chat_id=p.source_chat_id AND NEW.source_message_id=p.source_message_id AND NEW.dependency_id IS NULL) OR
 (p.kind='agent' AND NEW.step='agent_ack' AND NEW.method='send_message' AND NEW.target_chat_id=p.admin_chat_id AND NEW.source_chat_id IS NULL AND NEW.source_message_id IS NULL AND EXISTS(SELECT 1 FROM telegram_delivery_operations d WHERE d.id=NEW.dependency_id AND d.support_operation_id=p.id AND d.step='agent_reply'))))
 BEGIN SELECT RAISE(ABORT,'support_delivery_binding_invalid');END;

-- REPLACE's implicit DELETE does not run delete triggers with recursive_triggers=OFF.
CREATE TRIGGER telegram_policy_no_replace BEFORE INSERT ON telegram_delivery_policy
 WHEN EXISTS(SELECT 1 FROM telegram_delivery_policy WHERE id=NEW.id)
 BEGIN SELECT RAISE(ABORT,'delivery_policy_immutable');END;
CREATE TRIGGER support_operation_no_replace BEFORE INSERT ON support_message_operations
 WHEN EXISTS(SELECT 1 FROM support_message_operations WHERE id=NEW.id OR(bot_id=NEW.bot_id AND source_chat_id=NEW.source_chat_id AND source_message_id=NEW.source_message_id) OR(NEW.update_id IS NOT NULL AND bot_id=NEW.bot_id AND update_id=NEW.update_id))
 BEGIN SELECT RAISE(ABORT,'support_identity_immutable');END;
CREATE TRIGGER telegram_delivery_no_replace BEFORE INSERT ON telegram_delivery_operations
 WHEN EXISTS(SELECT 1 FROM telegram_delivery_operations WHERE id=NEW.id OR(support_operation_id=NEW.support_operation_id AND step=NEW.step) OR(notification_id IS NOT NULL AND notification_id=NEW.notification_id))
 BEGIN SELECT RAISE(ABORT,'delivery_identity_immutable');END;
CREATE TRIGGER telegram_attempt_no_replace BEFORE INSERT ON telegram_delivery_attempts
 WHEN EXISTS(SELECT 1 FROM telegram_delivery_attempts WHERE delivery_id=NEW.delivery_id AND attempt=NEW.attempt)
 BEGIN SELECT RAISE(ABORT,'delivery_attempt_immutable');END;
