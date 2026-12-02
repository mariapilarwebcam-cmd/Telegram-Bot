"""Bounded recovery of existing support deliveries only. No admission/economy."""
import time
from api.support.delivery_db import DeliveryDB
from api.support.delivery_operations import schema, recover_expired, claim, dispatch

async def sweep_support(bot, db=None, limit=5, budget=35, on_outcome=None):
    if type(limit) is not int or not 1 <= limit <= 5 or not 1 <= budget <= 35:
        raise ValueError('invalid_recovery_budget')
    db = db or DeliveryDB()
    deadline = time.monotonic() + budget
    await recover_expired(db)
    async with db.transaction() as tx:
        await schema(tx)
        # Read cursor is durable; do not restart at the oldest blocked delivery forever.
        rows = await tx.query("SELECT cursor FROM recovery_jobs WHERE name='support_cursor'")
        cursor = rows[0]['cursor'] if rows else ''
        candidates = await tx.query("""SELECT d.id FROM telegram_delivery_operations d
          WHERE d.id>? AND d.bot_id=? AND d.support_operation_id IS NOT NULL
            AND d.state='pending' ORDER BY d.id LIMIT ?""", [cursor, str(bot.id), limit])
    done = 0
    observed_ok = True

    def observe(ok):
        nonlocal observed_ok
        observed_ok = observed_ok and ok is True

    last = cursor
    for row in candidates:
        if time.monotonic() + 10 >= deadline:
            observe(False)
            break
        delivery = await claim(db, row['id'])
        if delivery:
            if on_outcome is None:
                await dispatch(db, delivery, bot, deadline)
            else:
                await dispatch(db, delivery, bot, deadline, on_outcome=observe)
        else:
            observe(False)
        done += 1
        last = row['id']
    async with db.transaction() as tx:
        await tx.query("""INSERT INTO recovery_jobs(name,cursor,last_finished)
          VALUES('support_cursor',?,unixepoch())
          ON CONFLICT(name) DO UPDATE SET cursor=excluded.cursor,last_finished=excluded.last_finished""",
          [last if candidates else ''])
    # Observation is after the cursor transaction committed. No monitoring I/O here.
    if on_outcome is not None:
        try:
            on_outcome(observed_ok)
        except BaseException:
            pass
    return {'processed': done}
