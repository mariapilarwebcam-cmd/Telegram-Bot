type SQL = { execute(input: { sql: string; args: (string | number)[] }): Promise<{ rows: any[] }> }

async function installed(db: SQL) {
  const result = await db.execute({
    sql: "SELECT count(*) AS n FROM sqlite_schema WHERE (type='table' AND name IN ('acquired_message_balances','acquired_message_debits')) OR (type='trigger' AND tbl_name='users' AND name='acquired_messages_consume_first') OR (type='trigger' AND tbl_name='chat_operations' AND name='acquired_messages_restore_refund')",
    args: [],
  })
  const count = Number(result.rows[0]?.n)
  if (count > 0 && count < 4) throw Error('acquired_messages_schema_incomplete')
  return count === 4
}

export async function acquiredMessageUnits(db: SQL, owner: string) {
  if (!await installed(db)) return 0
  const result = await db.execute({
    sql: 'SELECT units FROM acquired_message_balances WHERE user_id=?',
    args: [owner],
  })
  return Number(result.rows[0]?.units ?? 0)
}

export async function creditAcquiredMessages(tx: SQL, owner: string, units: number) {
  if (!units || !await installed(tx)) return
  await tx.execute({
    sql: 'INSERT INTO acquired_message_balances(user_id,units) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET units=units+excluded.units',
    args: [owner, units],
  })
}

export async function reserveAcquiredMessages(tx: SQL, operation: string, units: number, hookUnits = 0) {
  if (!units) return
  await tx.execute({
    sql: 'INSERT INTO acquired_message_debits(operation_id,units,hook_units) VALUES(?,?,?)',
    args: [operation, units, hookUnits],
  })
}

export async function hasActiveMemoryVip(db: SQL, owner: string) {
  const result = await db.execute({
    sql: "SELECT 1 AS active FROM subscriptions WHERE telegram_id=? AND status='active' AND datetime(expires_at)>datetime('now') LIMIT 1",
    args: [owner],
  })
  return Boolean(result.rows[0]?.active)
}

export async function advancedMemoryAllowed(db: SQL, owner: string) {
  const result = await db.execute({
    sql: "SELECT COALESCE(bonus_gems,0) AS balance, EXISTS(SELECT 1 FROM subscriptions WHERE telegram_id=? AND status='active' AND datetime(expires_at)>datetime('now')) AS vip FROM users WHERE telegram_id=?",
    args: [owner, owner],
  })
  const account = result.rows[0]
  return Boolean(account?.vip) || Number(account?.balance ?? 0) > 0 && await acquiredMessageUnits(db, owner) > 0
}
