// C1 inventory capacity. Pure decisions plus SQL executed only inside the
// caller's existing write transaction; no activation, migration or I/O here.
export const INVENTORY_CAPACITY = Object.freeze({
  spaces: 25,
  tokenUnitsPerCategory: 10,
  outfitCopiesPerKey: 5,
  compensationMessages: 40,
})

export type InventoryGrantType = 'photo_token' | 'audio_token' | 'fantasy_pass' | 'outfit'
export type CapacityReason = 'outfit_copies' | 'category' | 'spaces'
export type CapacityTx = {
  execute(input: { sql: string; args: any[] }): Promise<{ rows: any[]; rowsAffected: number }>
}

// Stock plus pending reservations. item_key is compared with IS so NULL, ''
// and real keys stay different; DISTINCT over both columns avoids concatenation.
const HELD = `SELECT item_type, item_key FROM user_inventory WHERE user_id = ?
  UNION ALL
  SELECT item_type, item_key FROM inventory_consumption_reservations
   WHERE user_id = ? AND status = 'pending'`

export function decideInventoryGrant(input: Readonly<{
  itemType: InventoryGrantType
  units: number
  spaces: number
  categoryUnits: number
  keyUnits: number
}>): { allowed: true } | { allowed: false; reason: CapacityReason } {
  const { itemType, units, spaces, categoryUnits, keyUnits } = input
  if (!Number.isSafeInteger(units) || units < 1) throw new Error('invalid_inventory_units')
  if (itemType === 'outfit') {
    if (keyUnits + units > INVENTORY_CAPACITY.outfitCopiesPerKey) {
      return { allowed: false, reason: 'outfit_copies' }
    }
  } else if (categoryUnits + units > INVENTORY_CAPACITY.tokenUnitsPerCategory) {
    return { allowed: false, reason: 'category' }
  }
  // Only a new (item_type, item_key) combination needs an extra space.
  if (keyUnits === 0 && spaces + 1 > INVENTORY_CAPACITY.spaces) {
    return { allowed: false, reason: 'spaces' }
  }
  return { allowed: true }
}

// 008 contract: inactive while inventory_limits_activation has no id=1 row.
// A missing table means "migrations not applied yet" (documented inactive state).
// Any other SQL error propagates: limits are never silently disabled.
export async function areInventoryLimitsActive(tx: CapacityTx): Promise<boolean> {
  const table = await tx.execute({
    sql: `SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'inventory_limits_activation'`,
    args: [],
  })
  if (table.rows.length === 0) return false
  const activation = await tx.execute({
    sql: `SELECT activation_key FROM inventory_limits_activation WHERE id = 1`,
    args: [],
  })
  return activation.rows.length > 0
}

export async function readCapacitySnapshot(
  tx: CapacityTx, userId: string, itemType: InventoryGrantType, itemKey: string
): Promise<{ spaces: number; categoryUnits: number; keyUnits: number }> {
  const result = await tx.execute({
    sql: `WITH held AS (${HELD})
      SELECT
        (SELECT COUNT(*) FROM (SELECT DISTINCT item_type, item_key
          FROM held WHERE item_type <> 'gacha_character')) AS spaces,
        (SELECT COUNT(*) FROM held WHERE item_type = ?) AS category_units,
        (SELECT COUNT(*) FROM held WHERE item_type = ? AND item_key IS ?) AS key_units`,
    args: [userId, userId, itemType, itemType, itemKey],
  })
  const row: any = result.rows[0] ?? {}
  return {
    spaces: Number(row.spaces ?? 0),
    categoryUnits: Number(row.category_units ?? 0),
    keyUnits: Number(row.key_units ?? 0),
  }
}


// Single self-contained statement. The space rule is (existing combination OR
// free space) AND the per-category/key limit, re-checked at insert time.
export function guardedGrantStatement(userId: string, itemType: InventoryGrantType, itemKey: string) {
  const checks: string[] = []
  const args: any[] = [userId, itemType, itemKey]
  checks.push(`EXISTS (SELECT 1 FROM (${HELD}) WHERE item_type = ? AND item_key IS ?)`)
  args.push(userId, userId, itemType, itemKey)
  checks.push(`(SELECT COUNT(*) FROM (SELECT DISTINCT item_type, item_key FROM (${HELD})
    WHERE item_type <> 'gacha_character')) < ?`)
  args.push(userId, userId, INVENTORY_CAPACITY.spaces)
  if (itemType === 'outfit') {
    checks.push(`(SELECT COUNT(*) FROM (${HELD}) WHERE item_type = 'outfit' AND item_key IS ?) < ?`)
    args.push(userId, userId, itemKey, INVENTORY_CAPACITY.outfitCopiesPerKey)
  } else {
    checks.push(`(SELECT COUNT(*) FROM (${HELD}) WHERE item_type = ?) < ?`)
    args.push(userId, userId, itemType, INVENTORY_CAPACITY.tokenUnitsPerCategory)
  }
  return {
    sql: `INSERT INTO user_inventory (user_id, item_type, item_key)
SELECT ?, ?, ?
WHERE (
  (${checks[0]})
  OR (${checks[1]})
)
  AND (${checks[2]})`,
    args,
  }
}

export async function grantInventoryReward(tx: CapacityTx, input: Readonly<{
  userId: string
  itemType: InventoryGrantType
  itemKey: string
  units?: number
  limitsActive: boolean
  legacy?: { sql: string; args: any[] }
}>): Promise<{ status: 'granted' } | { status: 'compensated'; reason: CapacityReason }> {
  const units = input.units ?? 1
  if (!Number.isSafeInteger(units) || units < 1) throw new Error('invalid_inventory_units')
  if (!input.limitsActive) {
    if (!input.legacy) throw new Error('missing_legacy_insert')
    for (let unit = 0; unit < units; unit++) {
      await tx.execute({ sql: input.legacy.sql, args: input.legacy.args })
    }
    return { status: 'granted' }
  }
  const snapshot = await readCapacitySnapshot(tx, input.userId, input.itemType, input.itemKey)
  const decision = decideInventoryGrant({ itemType: input.itemType, units, ...snapshot })
  if (!decision.allowed) return { status: 'compensated', reason: decision.reason }
  for (let unit = 0; unit < units; unit++) {
    const guard = guardedGrantStatement(input.userId, input.itemType, input.itemKey)
    const inserted = await tx.execute({ sql: guard.sql, args: guard.args })
    // Multi-unit atomicity: throwing here makes the caller roll the whole spin
    // back (spin/route.ts already does tx.rollback() in its catch), so no unit
    // of this prize survives and the debit is reverted too.
    if (inserted.rowsAffected !== 1) throw new Error('inventory_capacity_race')
  }
  return { status: 'granted' }
}

export function overflowCompensation(reason: CapacityReason) {
  const detail = reason === 'spaces'
    ? `¡Tu inventario está lleno (${INVENTORY_CAPACITY.spaces} espacios)! Te compensamos con ${INVENTORY_CAPACITY.compensationMessages} Mensajes de Chat.`
    : reason === 'category'
      ? `¡Has alcanzado el máximo de esta categoría! Te compensamos con ${INVENTORY_CAPACITY.compensationMessages} Mensajes de Chat.`
      : `¡Has alcanzado el máximo de copias de este outfit! Te compensamos con ${INVENTORY_CAPACITY.compensationMessages} Mensajes de Chat.`
  return {
    rewardType: 'bonus_gems' as const,
    rewardDetails: detail,
    itemKey: String(INVENTORY_CAPACITY.compensationMessages),
  }
}

// Chat messages are users.bonus_gems (consumed in app/api/chat/route.ts).
export async function compensateInventoryOverflow(tx: CapacityTx, userId: string): Promise<void> {
  await tx.execute({
    sql: `UPDATE users SET bonus_gems = COALESCE(bonus_gems, 0) + ? WHERE telegram_id = ?`,
    args: [INVENTORY_CAPACITY.compensationMessages, userId],
  })
}
