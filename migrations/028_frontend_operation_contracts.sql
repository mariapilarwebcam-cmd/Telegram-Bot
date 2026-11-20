-- BL18: additive operational contracts; apply only after schema verification and explicit authorization.
-- Independent VIP TON context and gem conversion operation sections; no backfill or new ledger.

-- 028 A: immutable context for NEW VIP TON invoices only. No historical backfill.
CREATE TABLE vip_ton_intents (
 telegram_id TEXT NOT NULL CHECK(length(telegram_id)>0),
 request_id TEXT NOT NULL CHECK(length(request_id)=36 AND request_id=lower(request_id) AND substr(request_id,9,1)='-' AND substr(request_id,14,1)='-' AND substr(request_id,19,1)='-' AND substr(request_id,24,1)='-' AND substr(request_id,15,1)='4' AND substr(request_id,20,1) IN ('8','9','a','b') AND length(replace(request_id,'-',''))=32 AND replace(request_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 reference TEXT NOT NULL UNIQUE REFERENCES vip_invoices(reference) ON DELETE RESTRICT,
 plan TEXT NOT NULL CHECK(plan IN ('weekly','monthly','quarterly','annual')),
 days INTEGER NOT NULL CHECK(typeof(days)='integer' AND ((plan='weekly' AND days=7) OR (plan='monthly' AND days=30) OR (plan='quarterly' AND days=90) OR (plan='annual' AND days=365))),
 expected_amount_units INTEGER NOT NULL CHECK(typeof(expected_amount_units)='integer' AND expected_amount_units BETWEEN 1 AND 9007199254740991),
 currency TEXT NOT NULL CHECK(currency='USDT'),network TEXT NOT NULL CHECK(network='ton-mainnet'),
 recipient TEXT NOT NULL CHECK(length(recipient)>0),jetton_master TEXT NOT NULL CHECK(jetton_master='EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs'),
 wallet_dispatched INTEGER NOT NULL DEFAULT 0 CHECK(wallet_dispatched IN (0,1)),dispatch_sender TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(telegram_id,request_id),
 CHECK((wallet_dispatched=0 AND dispatch_sender IS NULL) OR (wallet_dispatched=1 AND dispatch_sender IS NOT NULL AND length(dispatch_sender)>0))
);
CREATE TRIGGER vip_ton_no_replace BEFORE INSERT ON vip_ton_intents WHEN EXISTS(SELECT 1 FROM vip_ton_intents WHERE reference=NEW.reference OR (telegram_id=NEW.telegram_id AND request_id=NEW.request_id)) BEGIN SELECT RAISE(ABORT,'vip_ton_identity_exists'); END;
CREATE TRIGGER vip_ton_invoice_match BEFORE INSERT ON vip_ton_intents WHEN NEW.wallet_dispatched<>0 OR NOT EXISTS(SELECT 1 FROM vip_invoices i WHERE i.reference=NEW.reference AND i.telegram_id=NEW.telegram_id AND i.payment_method='crypto' AND i.plan=NEW.plan AND i.days=NEW.days AND i.expected_amount_units=NEW.expected_amount_units AND i.currency=NEW.currency) BEGIN SELECT RAISE(ABORT,'vip_ton_invoice_mismatch'); END;
CREATE TRIGGER vip_ton_identity_immutable BEFORE UPDATE ON vip_ton_intents WHEN OLD.telegram_id IS NOT NEW.telegram_id OR OLD.request_id IS NOT NEW.request_id OR OLD.reference IS NOT NEW.reference OR OLD.plan IS NOT NEW.plan OR OLD.days IS NOT NEW.days OR OLD.expected_amount_units IS NOT NEW.expected_amount_units OR OLD.currency IS NOT NEW.currency OR OLD.network IS NOT NEW.network OR OLD.recipient IS NOT NEW.recipient OR OLD.jetton_master IS NOT NEW.jetton_master OR OLD.created_at IS NOT NEW.created_at BEGIN SELECT RAISE(ABORT,'vip_ton_snapshot_immutable'); END;
CREATE TRIGGER vip_ton_dispatch_once BEFORE UPDATE OF wallet_dispatched,dispatch_sender ON vip_ton_intents WHEN OLD.wallet_dispatched<>0 OR NEW.wallet_dispatched<>1 OR NEW.dispatch_sender IS NULL OR length(NEW.dispatch_sender)=0 BEGIN SELECT RAISE(ABORT,'vip_ton_dispatch_already_claimed'); END;
CREATE TRIGGER vip_ton_no_delete BEFORE DELETE ON vip_ton_intents BEGIN SELECT RAISE(ABORT,'vip_ton_no_delete'); END;
CREATE TRIGGER vip_ton_invoice_immutable BEFORE UPDATE ON vip_invoices WHEN EXISTS(SELECT 1 FROM vip_ton_intents d WHERE d.reference=OLD.reference) AND (OLD.reference IS NOT NEW.reference OR OLD.telegram_id IS NOT NEW.telegram_id OR OLD.payment_method IS NOT NEW.payment_method OR OLD.plan IS NOT NEW.plan OR OLD.days IS NOT NEW.days OR OLD.expected_amount_units IS NOT NEW.expected_amount_units OR OLD.currency IS NOT NEW.currency OR OLD.created_at IS NOT NEW.created_at) BEGIN SELECT RAISE(ABORT,'vip_ton_invoice_immutable'); END;
CREATE TRIGGER vip_ton_invoice_no_replace BEFORE INSERT ON vip_invoices WHEN EXISTS(SELECT 1 FROM vip_ton_intents d WHERE d.reference=NEW.reference) BEGIN SELECT RAISE(ABORT,'vip_ton_invoice_exists'); END;
CREATE TRIGGER vip_ton_invoice_no_delete BEFORE DELETE ON vip_invoices WHEN EXISTS(SELECT 1 FROM vip_ton_intents d WHERE d.reference=OLD.reference) BEGIN SELECT RAISE(ABORT,'vip_ton_invoice_no_delete'); END;


-- BL18 conversion projection: existing gem_transactions remains the only ledger.
CREATE TABLE gem_exchange_operations (
 user_id TEXT NOT NULL CHECK(length(user_id)>0),
 request_id TEXT NOT NULL CHECK(length(request_id)=36 AND request_id=lower(request_id) AND substr(request_id,9,1)='-' AND substr(request_id,14,1)='-' AND substr(request_id,19,1)='-' AND substr(request_id,24,1)='-' AND substr(request_id,15,1)='4' AND substr(request_id,20,1) IN ('8','9','a','b') AND length(replace(request_id,'-',''))=32 AND replace(request_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 gems INTEGER NOT NULL CHECK(typeof(gems)='integer' AND gems>=2 AND gems%2=0 AND gems<=6004799503160660),
 messages INTEGER NOT NULL CHECK(typeof(messages)='integer' AND messages>0 AND messages<=9007199254740991 AND messages=(gems/2)*3),
 ledger_id INTEGER NOT NULL UNIQUE REFERENCES gem_transactions(id) CHECK(typeof(ledger_id)='integer' AND ledger_id>0),
 result_json TEXT NOT NULL CHECK(json_valid(result_json)) CHECK(json_extract(result_json,'$.success') IS 1 AND json_extract(result_json,'$.protocol') IS 'exchange_v2' AND json_extract(result_json,'$.request_id') IS request_id AND json_extract(result_json,'$.exchanged.gems') IS gems AND json_extract(result_json,'$.exchanged.messages') IS messages AND json_type(result_json,'$.remaining_gems') IS 'integer' AND json_extract(result_json,'$.remaining_gems')>=0 AND json_extract(result_json,'$.remaining_gems')<=9007199254740991 AND json_type(result_json,'$.remaining_bonus_gems') IS 'integer' AND json_extract(result_json,'$.remaining_bonus_gems')>=0 AND json_extract(result_json,'$.remaining_bonus_gems')<=9007199254740991),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(user_id,request_id)
);
CREATE INDEX exchange_owner_created ON gem_exchange_operations(user_id,created_at);
CREATE TRIGGER exchange_receipt_valid BEFORE INSERT ON gem_exchange_operations
WHEN NOT EXISTS(SELECT 1 FROM gem_transactions g WHERE g.id=NEW.ledger_id AND g.telegram_id=NEW.user_id AND g.amount=-NEW.gems AND g.transaction_type='exchange')
BEGIN SELECT RAISE(ABORT,'exchange_receipt_invalid'); END;
CREATE TRIGGER exchange_no_replace BEFORE INSERT ON gem_exchange_operations
WHEN EXISTS(SELECT 1 FROM gem_exchange_operations WHERE (user_id=NEW.user_id AND request_id=NEW.request_id) OR ledger_id=NEW.ledger_id)
BEGIN SELECT RAISE(ABORT,'exchange_no_replace'); END;
CREATE TRIGGER exchange_identity_immutable BEFORE UPDATE ON gem_exchange_operations
BEGIN SELECT RAISE(ABORT,'exchange_immutable'); END;
CREATE TRIGGER exchange_no_delete BEFORE DELETE ON gem_exchange_operations
BEGIN SELECT RAISE(ABORT,'exchange_no_delete'); END;
CREATE TRIGGER exchange_ledger_immutable BEFORE UPDATE ON gem_transactions
WHEN EXISTS(SELECT 1 FROM gem_exchange_operations WHERE ledger_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'exchange_ledger_immutable'); END;
CREATE TRIGGER exchange_ledger_no_delete BEFORE DELETE ON gem_transactions
WHEN EXISTS(SELECT 1 FROM gem_exchange_operations WHERE ledger_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'exchange_ledger_no_delete'); END;
CREATE TRIGGER exchange_ledger_no_replace BEFORE INSERT ON gem_transactions
WHEN EXISTS(SELECT 1 FROM gem_exchange_operations WHERE ledger_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'exchange_ledger_no_replace'); END;
