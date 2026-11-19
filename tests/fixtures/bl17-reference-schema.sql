-- Schema-only local reference. No personal or production data.
CREATE TABLE referral_commission_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    referral_commission_id INTEGER NOT NULL,
    referrer_id TEXT NOT NULL,
    referred_id TEXT NOT NULL,
    reference TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
    attempt_count INTEGER NOT NULL DEFAULT 0
        CHECK (typeof(attempt_count) = 'integer' AND attempt_count >= 0),
    claim_token TEXT,
    lease_until TEXT,
    next_attempt_at TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at TEXT,
    UNIQUE (referral_commission_id),
    CHECK (
        (status = 'sending' AND claim_token IS NOT NULL AND lease_until IS NOT NULL)
        OR
        (status <> 'sending' AND claim_token IS NULL AND lease_until IS NULL)
    ),
    CHECK (status <> 'sent' OR sent_at IS NOT NULL)
);
CREATE TABLE referral_commissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_id TEXT NOT NULL,
  referred_id TEXT NOT NULL,
  purchase_gems INTEGER NOT NULL,
  commission_gems INTEGER NOT NULL,
  commission_pct INTEGER NOT NULL,
  source TEXT NOT NULL,
  reference TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE referral_notification_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    min_commission_id INTEGER NOT NULL DEFAULT 0
        CHECK (typeof(min_commission_id) = 'integer' AND min_commission_id >= 0),
    enabled INTEGER NOT NULL DEFAULT 1
        CHECK (enabled IN (0, 1)),
    activated_at TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE support_conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_message_id INTEGER UNIQUE NOT NULL,
    user_id INTEGER NOT NULL,
    user_message_id INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX referral_commission_notifications_due
ON referral_commission_notifications (status, next_attempt_at);
CREATE INDEX referral_commission_notifications_lease
ON referral_commission_notifications (status, lease_until);
CREATE INDEX idx_ref_commissions_referred
    ON referral_commissions(referred_id);
CREATE INDEX idx_ref_commissions_referrer
    ON referral_commissions(referrer_id);
CREATE INDEX idx_referral_commissions_referred  ON referral_commissions(referred_id);
CREATE INDEX idx_referral_commissions_referrer  ON referral_commissions(referrer_id);
CREATE INDEX idx_support_user_id ON support_conversations(user_id);
CREATE TRIGGER referral_commissions_unique_reference_insert
BEFORE INSERT ON referral_commissions
FOR EACH ROW
WHEN NEW.reference IS NOT NULL AND trim(NEW.reference) <> ''
BEGIN
    SELECT RAISE(ABORT, 'duplicate_referral_commission')
    WHERE EXISTS (
        SELECT 1 FROM referral_commissions
        WHERE referred_id = NEW.referred_id
          AND reference = NEW.reference
    );
END;
CREATE TRIGGER referral_commissions_unique_reference_update
BEFORE UPDATE OF referred_id, reference ON referral_commissions
FOR EACH ROW
WHEN NEW.reference IS NOT NULL AND trim(NEW.reference) <> ''
BEGIN
    SELECT RAISE(ABORT, 'duplicate_referral_commission')
    WHERE EXISTS (
        SELECT 1 FROM referral_commissions
        WHERE referred_id = NEW.referred_id
          AND reference = NEW.reference
          AND rowid <> OLD.rowid
    );
END;
