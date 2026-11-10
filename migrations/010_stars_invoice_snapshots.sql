-- H3: issuance terms are immutable; no catalogue reconstruction of old invoices.
CREATE TABLE IF NOT EXISTS stars_invoices (
    invoice_payload TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    telegram_id TEXT NOT NULL,
    currency TEXT NOT NULL CHECK (currency = 'XTR'),
    total_amount INTEGER NOT NULL CHECK (total_amount > 0 AND typeof(total_amount) = 'integer'),
    package_type TEXT NOT NULL CHECK (package_type IN ('gems', 'messages', 'hybrid')),
    package_index INTEGER NOT NULL CHECK (package_index >= 0),
    plan_json TEXT NOT NULL,
    format_version INTEGER NOT NULL CHECK (format_version = 1),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    consuming_charge_id TEXT,
    UNIQUE (bot_id, consuming_charge_id)
);
CREATE TRIGGER IF NOT EXISTS stars_invoices_terms_immutable
BEFORE UPDATE OF invoice_payload, bot_id, telegram_id, currency, total_amount,
    package_type, package_index, plan_json, format_version, created_at ON stars_invoices
BEGIN SELECT RAISE(ABORT, 'stars_invoice_immutable'); END;
CREATE TRIGGER IF NOT EXISTS stars_invoices_consumption_once
BEFORE UPDATE OF consuming_charge_id ON stars_invoices
WHEN OLD.consuming_charge_id IS NOT NULL AND NEW.consuming_charge_id IS NOT OLD.consuming_charge_id
BEGIN SELECT RAISE(ABORT, 'stars_invoice_already_consumed'); END;
CREATE TRIGGER IF NOT EXISTS stars_invoices_no_delete
BEFORE DELETE ON stars_invoices
BEGIN SELECT RAISE(ABORT, 'stars_invoice_immutable'); END;