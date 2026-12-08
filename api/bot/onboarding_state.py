"""BL13 transport-independent onboarding state; BL04 transaction is the write authority."""
from turso_client import turso_query_one, turso_write_transaction

_GENDERS = ("male", "female")
_INTERESTS = ("male", "female", "both")
_REQUIRED = ("telegram_id", "age_verified", "age_verified_at", "gender", "interested_in", "onboarding_complete")
_PROFILE_SQL = "SELECT telegram_id,age_verified,age_verified_at,gender,interested_in,onboarding_complete,language,pending_referral_code FROM users WHERE telegram_id=?"


def verified_flag(value):
    return value is True or (type(value) in (int, float) and value == 1) or (type(value) is str and value == "1")


def onboarding_state(user):
    user = user or {}
    age = verified_flag(user.get("age_verified"))
    gender = user.get("gender") in _GENDERS
    interest = user.get("interested_in") in _INTERESTS
    complete = age and gender and interest and verified_flag(user.get("onboarding_complete"))
    next_step = None if complete else "age" if not age else "gender" if not gender else "interest"
    return {"complete": complete, "next": next_step}


def advance_onboarding(telegram_id, step, value):
    if step not in ("age", "gender", "interest"):
        raise ValueError("invalid_onboarding_step")
    if (step == "age" and value is not True) or (step == "gender" and value not in _GENDERS) or (step == "interest" and value not in _INTERESTS):
        raise ValueError("invalid_onboarding_value")
    owner = str(telegram_id)
    result = None
    try:
        with turso_write_transaction() as tx:
            result = _advance_in_transaction(tx, owner, step, value)
    except RuntimeError as error:
        if str(error) != "registration_commit_uncertain" or result is None:
            raise
        # The write may already be durable. Confirm through an independent read and never repeat it here.
        stored = turso_query_one(_PROFILE_SQL, [owner])
        if not stored or any(field not in stored or stored[field] != result["user"][field] for field in _REQUIRED):
            raise
        return {**result, "user": stored, "state": onboarding_state(stored)}
    return result


def _advance_in_transaction(tx, owner, step, value):
    current = tx.query_one(_PROFILE_SQL, [owner], _REQUIRED)
    if not current:
        raise RuntimeError("onboarding_user_missing")
    before = onboarding_state(current)
    # Retransmitted callbacks recover persisted state without rewriting timestamps.
    repeated = (step == "age" and verified_flag(current.get("age_verified"))) or (
        step == "gender" and verified_flag(current.get("age_verified")) and current.get("gender") == value) or (
        step == "interest" and before["complete"] and current.get("interested_in") == value)
    if repeated:
        return {"user": current, "state": before, "changed": False, "was_complete": before["complete"]}
    if before["next"] != step and not (step == "gender" and verified_flag(current.get("age_verified"))) and not (before["complete"] and step == "interest"):
        raise RuntimeError("onboarding_out_of_order")
    if step == "age":
        sql = """UPDATE users SET age_verified=1,
          age_verified_at=COALESCE(age_verified_at,datetime('now')),updated_at=datetime('now')
          WHERE telegram_id=? AND (age_verified IS NULL OR age_verified NOT IN (1,'1'))"""
        args = [owner]
    elif step == "gender":
        sql = """UPDATE users SET gender=?,updated_at=datetime('now')
          WHERE telegram_id=? AND age_verified IN (1,'1')"""
        args = [value, owner]
    else:
        sql = """UPDATE users SET interested_in=?,onboarding_complete=1,updated_at=datetime('now')
          WHERE telegram_id=? AND age_verified IN (1,'1') AND gender IN ('male','female')"""
        args = [value, owner]
    changed = tx.execute(sql, args)
    if changed["affected_row_count"] != 1:
        raise RuntimeError("onboarding_transition_not_confirmed")
    stored = tx.query_one(_PROFILE_SQL, [owner], _REQUIRED)
    if not stored:
        raise RuntimeError("onboarding_snapshot_not_confirmed")
    return {"user": stored, "state": onboarding_state(stored), "changed": True, "was_complete": before["complete"]}
