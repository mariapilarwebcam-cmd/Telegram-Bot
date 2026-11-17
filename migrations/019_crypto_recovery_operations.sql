-- PREPARE ONLY. Operational scheduling metadata; requires complete migration017.
-- No balances, payment evidence, eligibility reservations, invoice terms or backfill.
CREATE TABLE crypto_recovery_operations (
  invoice_reference TEXT PRIMARY KEY NOT NULL,
  telegram_id TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(typeof(attempt_count)='integer' AND attempt_count>=0),
  next_attempt_at INTEGER NOT NULL DEFAULT 0 CHECK(typeof(next_attempt_at)='integer' AND next_attempt_at>=0),
  lease_token TEXT,
  lease_until INTEGER,
  last_error TEXT,
  updated_at INTEGER NOT NULL DEFAULT 0 CHECK(typeof(updated_at)='integer' AND updated_at>=0),
  FOREIGN KEY(invoice_reference,telegram_id) REFERENCES crypto_invoices(reference,telegram_id),
  CHECK((lease_token IS NULL AND lease_until IS NULL) OR
        (lease_token IS NOT NULL AND length(lease_token)>=16 AND typeof(lease_until)='integer' AND lease_until>0))
);
CREATE INDEX crypto_recovery_due ON crypto_recovery_operations(next_attempt_at,invoice_reference);
CREATE INDEX crypto_recovery_lease ON crypto_recovery_operations(lease_until);
