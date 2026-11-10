-- H4: apply before deploying receipt capture. No backfill or economic changes.
CREATE TABLE IF NOT EXISTS stars_payment_inbox (
    id INTEGER PRIMARY KEY,
    bot_id TEXT NOT NULL CHECK (length(bot_id) > 0),
    telegram_charge_id TEXT NOT NULL CHECK (length(telegram_charge_id) > 0),
    telegram_id TEXT NOT NULL,
    invoice_payload TEXT NOT NULL,
    currency TEXT NOT NULL,
    total_amount INTEGER NOT NULL CHECK (typeof(total_amount) = 'integer'),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'uncertain', 'applied', 'review_required')),
    identity_conflict INTEGER NOT NULL DEFAULT 0 CHECK (identity_conflict IN (0, 1)),
    plan_json TEXT,
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    next_attempt_at TEXT,
    last_error_code TEXT,
    received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    applied_at TEXT,
    UNIQUE (bot_id, telegram_charge_id),
    CHECK (status <> 'applied' OR (applied_at IS NOT NULL AND plan_json IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS stars_payment_inbox_due
    ON stars_payment_inbox (bot_id, status, next_attempt_at, id);

CREATE TRIGGER IF NOT EXISTS stars_payment_inbox_identity_immutable
BEFORE UPDATE OF bot_id, telegram_charge_id, telegram_id, invoice_payload, currency, total_amount
ON stars_payment_inbox
BEGIN
    SELECT RAISE(ABORT, 'stars_receipt_immutable');
END;
CREATE TRIGGER IF NOT EXISTS stars_payment_inbox_plan_immutable
BEFORE UPDATE OF plan_json ON stars_payment_inbox
WHEN OLD.plan_json IS NOT NULL AND NEW.plan_json IS NOT OLD.plan_json
BEGIN
    SELECT RAISE(ABORT, 'stars_plan_immutable');
END;