"""BL04 initial account and referral attribution; no provider calls or inventory attestations."""
from turso_client import turso_write_transaction


def create_registered_user(telegram_id, username, first_name, language, referral_code, pending_code=None):
    owner = str(telegram_id)
    with turso_write_transaction() as tx:
        existing = tx.query_one("SELECT * FROM users WHERE telegram_id=?", [owner], ("telegram_id", "gems", "bonus_gems", "referral_code"))
        if existing:
            return existing
        seen = tx.query_one("SELECT telegram_id FROM telegram_ids_seen WHERE telegram_id=?", [owner], ("telegram_id",))
        tx.execute("INSERT INTO telegram_ids_seen(telegram_id) VALUES(?) ON CONFLICT(telegram_id) DO NOTHING", [owner])
        tx.execute("""INSERT INTO users
          (telegram_id,username,first_name,language,gems,purchased_gems,bonus_gems,referral_code,referred_by,total_referrals,
           paying_referrals_count,hook_messages_remaining,hook_used,age_verified,pending_referral_code,
           gender,interested_in,onboarding_complete,last_active,photo_tokens,photo_tokens_at)
          VALUES(?,?,?,?,0,0,?,?,NULL,0,0,0,0,0,?,NULL,NULL,0,datetime('now'),1,unixepoch())""",
          [owner, username or None, first_name or "User", language or "es", 0 if seen else 10,
           referral_code, pending_code or None])
        result = tx.query_one("SELECT * FROM users WHERE telegram_id=?", [owner], ("telegram_id", "gems", "bonus_gems", "referral_code"))
        if not result:
            raise RuntimeError("registration_user_not_confirmed")
        return result  # Context COMMIT completes before returning to caller.


def attribute_referral(telegram_id, explicit_code=None):
    owner = str(telegram_id)
    with turso_write_transaction() as tx:
        user = tx.query_one("SELECT telegram_id,referred_by,pending_referral_code,age_verified FROM users WHERE telegram_id=?", [owner], ("telegram_id", "referred_by", "pending_referral_code", "age_verified"))
        if not user:
            raise RuntimeError("referral_user_missing")
        referral = tx.query_one("SELECT id,referrer_id,reward_paid FROM referrals WHERE referred_id=?", [owner], ("id", "referrer_id", "reward_paid"))
        linked = user.get("referred_by")
        if bool(linked) != bool(referral) or (referral and str(referral["referrer_id"]) != str(linked)):
            return {"status": "review_required"}
        if referral:
            if str(linked) == owner or not tx.query_one("SELECT telegram_id FROM users WHERE telegram_id=?", [str(linked)], ("telegram_id",)):
                return {"status": "review_required"}
            tx.execute("UPDATE users SET pending_referral_code=NULL WHERE telegram_id=?", [owner])
            return {"status": "existing", "referrer_id": str(referral["referrer_id"])}
        if explicit_code is None and not user.get("age_verified"):
            return {"status": "pending"}
        code = str(explicit_code if explicit_code is not None else user.get("pending_referral_code") or "").replace("@", "", 1).strip()
        if not code:
            return {"status": "none"}
        referrer = tx.query_one("SELECT telegram_id FROM users WHERE LOWER(username)=LOWER(?) LIMIT 1", [code], ("telegram_id",))
        if not referrer:
            referrer = tx.query_one("SELECT telegram_id FROM users WHERE referral_code=? LIMIT 1", [code], ("telegram_id",))
        if not referrer:
            raise RuntimeError("referral_code_invalid")
        if str(referrer["telegram_id"]) == owner:
            raise RuntimeError("referral_self")
        tx.execute("INSERT INTO referrals(referrer_id,referred_id,reward_paid,referred_message_count) VALUES(?,?,0,0)",
                   [str(referrer["telegram_id"]), owner])
        update = tx.execute("""UPDATE users SET referred_by=?,pending_referral_code=NULL,updated_at=datetime('now')
           WHERE telegram_id=? AND (referred_by IS NULL OR referred_by='')""", [str(referrer["telegram_id"]), owner])
        if update["affected_row_count"] != 1:
            raise RuntimeError("referral_link_not_confirmed")
        return {"status": "created", "referrer_id": str(referrer["telegram_id"])}
