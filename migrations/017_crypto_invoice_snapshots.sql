-- BL02: additive durable TON purchase invoices. PREPARE ONLY; apply separately.
-- Prerequisites: users, star_purchases/gem_transactions and economic migrations002..005.
-- Does not alter balances, historical rows, inventory, pool, Stars/VIP tables or gates.
CREATE TABLE crypto_invoices (
  reference TEXT PRIMARY KEY NOT NULL CHECK(length(reference) BETWEEN 1 AND 200),
  telegram_id TEXT NOT NULL CHECK(length(telegram_id)>0),
  request_id TEXT NOT NULL CHECK(length(request_id) BETWEEN 16 AND 100),
  package_type TEXT NOT NULL CHECK(package_type IN ('gems','messages','hybrid')),
  package_index INTEGER NOT NULL CHECK(typeof(package_index)='integer' AND package_index>=0),
  expected_amount_units INTEGER NOT NULL CHECK(typeof(expected_amount_units)='integer' AND expected_amount_units BETWEEN 1 AND 9007199254740991),
  currency TEXT NOT NULL CHECK(currency='USDT'),
  network TEXT NOT NULL CHECK(network='mainnet'),
  jetton_master TEXT NOT NULL CHECK(length(jetton_master)>0),
  recipient TEXT NOT NULL CHECK(length(recipient)>0),
  plan_json TEXT NOT NULL CHECK(json_valid(plan_json)),
  display_json TEXT NOT NULL CHECK(json_valid(display_json)),
  format_version INTEGER NOT NULL CHECK(format_version=1),
  created_at TEXT NOT NULL DEFAULT(datetime('now')),
  consuming_payment_id TEXT,
  wallet_dispatched INTEGER NOT NULL DEFAULT 0 CHECK(wallet_dispatched IN (0,1)),
  UNIQUE(telegram_id,request_id),
  UNIQUE(reference,telegram_id),
  FOREIGN KEY(reference,consuming_payment_id) REFERENCES crypto_payment_receipts(invoice_reference,payment_id)
);
CREATE TABLE crypto_payment_receipts (
  payment_id TEXT PRIMARY KEY NOT NULL,
  invoice_reference TEXT NOT NULL,
  telegram_id TEXT NOT NULL,
  payment_scope TEXT NOT NULL CHECK(length(payment_scope)>0),
  provider_payment_id TEXT NOT NULL CHECK(length(provider_payment_id)=64 AND provider_payment_id NOT GLOB '*[^0-9a-f]*'),
  paid_amount_units INTEGER NOT NULL CHECK(typeof(paid_amount_units)='integer' AND paid_amount_units BETWEEN 1 AND 9007199254740991),
  status TEXT NOT NULL DEFAULT 'verified' CHECK(status IN ('verified','applied','review_required')),
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT(datetime('now')),
  applied_at TEXT,
  UNIQUE(payment_scope,provider_payment_id),
  UNIQUE(invoice_reference,payment_id),
  FOREIGN KEY(invoice_reference,telegram_id) REFERENCES crypto_invoices(reference,telegram_id),
  CHECK((status='verified' AND reason IS NULL AND applied_at IS NULL)
     OR (status='applied' AND reason IS NULL AND applied_at IS NOT NULL)
     OR (status='review_required' AND reason IS NOT NULL AND applied_at IS NULL))
);
CREATE INDEX crypto_receipts_invoice ON crypto_payment_receipts(invoice_reference,status);
-- Also records unknown legacy terms; never fabricates an invoice or payment.
CREATE TABLE crypto_invoice_reviews (
  reference TEXT NOT NULL,
  telegram_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(length(reason)>0),
  created_at TEXT NOT NULL DEFAULT(datetime('now')),
  PRIMARY KEY(reference,telegram_id,reason)
);
CREATE TRIGGER crypto_invoice_terms_immutable
BEFORE UPDATE OF reference,telegram_id,request_id,package_type,package_index,expected_amount_units,currency,network,jetton_master,recipient,plan_json,display_json,format_version,created_at ON crypto_invoices
BEGIN SELECT RAISE(ABORT,'crypto_invoice_immutable'); END;
CREATE TRIGGER crypto_invoice_no_delete BEFORE DELETE ON crypto_invoices
BEGIN SELECT RAISE(ABORT,'crypto_invoice_immutable'); END;
CREATE TRIGGER crypto_invoice_consumption_once BEFORE UPDATE OF consuming_payment_id ON crypto_invoices
WHEN (OLD.consuming_payment_id IS NOT NULL AND NEW.consuming_payment_id IS NOT OLD.consuming_payment_id)
 OR (NEW.consuming_payment_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM crypto_payment_receipts r WHERE r.payment_id=NEW.consuming_payment_id
 AND r.invoice_reference=NEW.reference AND r.telegram_id=NEW.telegram_id AND r.status='applied'))
BEGIN SELECT RAISE(ABORT,'crypto_invoice_consumption_invalid'); END;
CREATE TRIGGER crypto_receipt_facts_immutable
BEFORE UPDATE OF payment_id,invoice_reference,telegram_id,payment_scope,provider_payment_id,paid_amount_units,created_at ON crypto_payment_receipts
BEGIN SELECT RAISE(ABORT,'crypto_receipt_immutable'); END;
CREATE TRIGGER crypto_receipt_no_delete BEFORE DELETE ON crypto_payment_receipts
BEGIN SELECT RAISE(ABORT,'crypto_receipt_immutable'); END;
CREATE TRIGGER crypto_receipt_terminal BEFORE UPDATE ON crypto_payment_receipts
WHEN OLD.status IN ('applied','review_required')
BEGIN SELECT RAISE(ABORT,'crypto_receipt_terminal'); END;

-- Transport claim only: does not reserve eligibility, debit or expire invoices.
CREATE TRIGGER crypto_invoice_dispatch_once BEFORE UPDATE OF wallet_dispatched ON crypto_invoices
WHEN OLD.wallet_dispatched<>0 OR NEW.wallet_dispatched<>1
BEGIN SELECT RAISE(ABORT,'crypto_dispatch_already_claimed'); END;
