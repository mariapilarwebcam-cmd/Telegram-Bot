-- Read only. No scheduled recovery or automatic manual credit is installed.
-- Apply migration 009 BEFORE deploying the receipt writer (never applied here).
-- Alerts reuse SUPPORT_BOT_TOKEN and ADMIN_CHAT_ID; both must be configured.
-- Alert failure / process termination may leave only this SQL-visible receipt.
-- Review pending receipts operationally; errors never prove absence of credit.
SELECT id, bot_id, telegram_charge_id, telegram_id, invoice_payload, currency,
       total_amount, status, identity_conflict, last_error_code, received_at, updated_at
FROM stars_payment_inbox
WHERE status <> 'applied' OR identity_conflict = 1
ORDER BY received_at, id;

-- Bind :bot_id and :charge_id. Current balance cannot prove delivery: it may be spent.
SELECT i.*, p.id AS purchase_id, p.status AS purchase_status,
       p.telegram_id AS credited_user, p.stars_amount, p.gems_amount, p.payment_method,
       p.applied_at AS purchase_applied_at,
       p.commission_referrer_id, p.commission_base_gems, p.commission_pct,
       g.id AS buyer_ledger_id, g.amount AS ledger_amount, g.transaction_type,
       c.id AS commission_id, c.referrer_id, c.commission_gems,
       cg.id AS commission_ledger_id
FROM stars_payment_inbox i
LEFT JOIN star_purchases p ON p.telegram_charge_id = i.telegram_charge_id
LEFT JOIN gem_transactions g ON g.charge_id = i.telegram_charge_id
LEFT JOIN referral_commissions c ON c.reference = i.telegram_charge_id AND c.referred_id = i.telegram_id
LEFT JOIN gem_transactions cg ON cg.charge_id = i.telegram_charge_id || ':commission'
WHERE i.bot_id = :bot_id AND i.telegram_charge_id = :charge_id;

-- Inspect original facts + plan_json + economic evidence before intervening.
-- Stars message-only purchases legitimately have no buyer ledger.
-- Legacy or contradictory evidence requires manual review, never blind credit.