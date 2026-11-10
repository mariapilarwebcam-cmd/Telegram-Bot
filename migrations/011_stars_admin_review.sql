-- Prepared locally only. Does not change receipts, invoices or economic tables.
CREATE TABLE stars_review_confirmations (
    token TEXT PRIMARY KEY CHECK (length(token) = 32),
    receipt_id INTEGER NOT NULL REFERENCES stars_payment_inbox(id),
    admin_id TEXT NOT NULL CHECK (length(admin_id) > 0),
    chat_id TEXT NOT NULL CHECK (length(chat_id) > 0),
    message_id TEXT NOT NULL CHECK (length(message_id) > 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL CHECK (julianday(expires_at) IS NOT NULL),
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'completed')),
    result TEXT CHECK (result IN ('applied', 'duplicate')),
    consumed_at TEXT,
    CHECK ((state = 'pending' AND result IS NULL AND consumed_at IS NULL) OR
           (state = 'completed' AND result IS NOT NULL AND consumed_at IS NOT NULL))
);
CREATE TABLE stars_review_audit (
    confirmation_token TEXT PRIMARY KEY REFERENCES stars_review_confirmations(token),
    receipt_id INTEGER NOT NULL REFERENCES stars_payment_inbox(id),
    admin_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    result TEXT NOT NULL CHECK (result IN ('applied', 'duplicate')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER stars_review_context_immutable
BEFORE UPDATE OF token, receipt_id, admin_id, chat_id, message_id, created_at, expires_at
ON stars_review_confirmations
BEGIN SELECT RAISE(ABORT, 'stars_review_context_immutable'); END;
CREATE TRIGGER stars_review_completed_immutable BEFORE UPDATE ON stars_review_confirmations
WHEN OLD.state = 'completed'
BEGIN SELECT RAISE(ABORT, 'stars_review_completed_immutable'); END;
CREATE TRIGGER stars_review_audit_no_update BEFORE UPDATE ON stars_review_audit
BEGIN SELECT RAISE(ABORT, 'stars_review_audit_immutable'); END;
CREATE TRIGGER stars_review_audit_no_delete BEFORE DELETE ON stars_review_audit
BEGIN SELECT RAISE(ABORT, 'stars_review_audit_immutable'); END;