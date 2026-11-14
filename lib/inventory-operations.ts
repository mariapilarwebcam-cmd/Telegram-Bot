// Fase 2: operaciones de inventario sobre las migraciones 007/008/009.
// Todo el trabajo se ejecuta dentro de la transacciÃ³n de escritura del llamador:
// consumo+reserva, publicaciÃ³n y reembolso son atÃ³micos o se revierten completos.
import { createHash, randomUUID } from 'node:crypto'

export type InventoryOperationKind = 'image' | 'audio'
export type InventoryOperationStatus = 'pending' | 'succeeded' | 'failed' | 'review'
export type InventoryOperationSource = 'client' | 'server'
export type InventoryItemType = 'photo_token' | 'audio_token' | 'fantasy_pass'
export type ResolutionCode =
  | 'published' | 'non_delivery_refund' | 'operator_refund'
  | 'goodwill_replacement' | 'operator_rejected'
export type ReviewReason =
  | 'provider_outcome_unknown' | 'delivery_unconfirmed' | 'publication_inconsistent'
  | 'storage_unconfirmed' | 'operator_review'

export type InventoryOperationTx = {
  execute(input: { sql: string; args: any[] }): Promise<{
    rows: any[]
    rowsAffected: number
    lastInsertRowid?: number | bigint
  }>
}

export type InventoryOperationRow = {
  id: number
  user_id: string
  operation_kind: InventoryOperationKind
  operation_key: string
  operation_source: InventoryOperationSource
  character_id: number | null
  request_fingerprint: string
  status: InventoryOperationStatus
  inventory_reservation_id: number | null
  refunded: number
  resolution_code: ResolutionCode | null
  provider_started_at: number | null
  provider_attempt_id: string | null
  provider_reference: string | null
  provider_finished_at: number | null
  generated_at: number | null
  stored_at: number | null
  published_at: number | null
  delivered_at: number | null
  image_url: string | null
  r2_key: string | null
  blur_r2_key: string | null
  image_id: number | null
  offer_id: number | null
  message_id: number | null
  locked: number | null
  audio_r2_key: string | null
  audio_message_id: number | null
  review_reason: string | null
  review_deadline: number | null
  reviewed_at: number | null
  reviewed_by: string | null
  claim_token: string | null
  lease_until: number | null
  attempt_count: number
  created_at: string
  updated_at: string
}

export class InventoryOperationError extends Error {
  constructor(readonly code: string) { super(code); this.name = 'InventoryOperationError' }
}
const stop = (code: string): never => { throw new InventoryOperationError(code) }

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const text = (value: unknown, max = 200): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max

export function buildRequestFingerprint(parts: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

const asRow = (row: any): InventoryOperationRow => ({ ...row }) as InventoryOperationRow

export async function findOperation(
  tx: InventoryOperationTx, userId: string, kind: InventoryOperationKind, key: string
): Promise<InventoryOperationRow | null> {
  const result = await tx.execute({
    sql: `SELECT * FROM inventory_operation_results
           WHERE user_id = ? AND operation_kind = ? AND operation_key = ?`,
    args: [userId, kind, key],
  })
  return result.rows.length > 0 ? asRow(result.rows[0]) : null
}

export async function getOperation(
  tx: InventoryOperationTx, operationId: number
): Promise<InventoryOperationRow> {
  if (!Number.isSafeInteger(operationId) || operationId <= 0) return stop('invalid_operation_id')
  const result = await tx.execute({
    sql: 'SELECT * FROM inventory_operation_results WHERE id = ?',
    args: [operationId],
  })
  if (result.rows.length === 0) return stop('operation_not_found')
  return asRow(result.rows[0])
}

function replayOrConflict(row: InventoryOperationRow, fingerprint: string) {
  if (row.request_fingerprint !== fingerprint) return { kind: 'conflict' as const }
  return { kind: 'replay' as const, operation: row }
}
/**
 * Crea (o recupera) la operaciÃ³n antes de cualquier consumo.
 * - `requestId` ausente (cliente antiguo): el servidor genera el identificador.
 *   Protege ante caÃ­das, pero dos HTTP independientes tendrÃ¡n claves distintas.
 * - `requestId` presente: debe ser UUID v4; vacÃ­o o invÃ¡lido se RECHAZA (no se
 *   sustituye silenciosamente por uno del servidor).
 */
export async function startOperation(tx: InventoryOperationTx, input: Readonly<{
  userId: string
  kind: InventoryOperationKind
  requestId?: string | null
  fingerprint: string
  characterId?: number | null
}>): Promise<
  | { kind: 'started'; operation: InventoryOperationRow }
  | { kind: 'replay'; operation: InventoryOperationRow }
  | { kind: 'conflict' }
> {
  if (!text(input.userId) || !text(input.fingerprint, 200)) return stop('invalid_operation_input')
  if (input.kind !== 'image' && input.kind !== 'audio') return stop('invalid_operation_kind')
  if (input.characterId !== undefined && input.characterId !== null &&
      (!Number.isSafeInteger(input.characterId) || input.characterId <= 0)) {
    return stop('invalid_character_id')
  }

  const provided = input.requestId !== undefined && input.requestId !== null
  let source: InventoryOperationSource = 'server'
  let key: string
  if (provided) {
    if (typeof input.requestId !== 'string') return stop('invalid_request_id')
    const candidate = input.requestId.trim()
    if (!UUID_V4.test(candidate)) return stop('invalid_request_id')
    source = 'client'
    key = candidate
  } else {
    key = randomUUID()
  }

  const existing = await findOperation(tx, input.userId, input.kind, key)
  if (existing) return replayOrConflict(existing, input.fingerprint)

  try {
    await tx.execute({
      sql: `INSERT INTO inventory_operation_results
             (user_id, operation_kind, operation_key, operation_source, request_fingerprint, character_id)
             VALUES (?, ?, ?, ?, ?, ?)`,
      args: [input.userId, input.kind, key, source, input.fingerprint, input.characterId ?? null],
    })
  } catch (error) {
    // Carrera con otra peticiÃ³n de la misma clave: la UNIQUE decide el ganador.
    const raced = await findOperation(tx, input.userId, input.kind, key)
    if (raced) return replayOrConflict(raced, input.fingerprint)
    throw error
  }

  const created = await findOperation(tx, input.userId, input.kind, key)
  if (!created) return stop('operation_not_found')
  return { kind: 'started', operation: created }
}

// â”€â”€ Contrato transaccional (obligatorio para el llamador) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// 1. Todas las funciones operan sobre `tx`, que DEBE ser una transacciÃ³n de
//    escritura abierta por el llamador. Cualquier `InventoryOperationError` o
//    error SQL debe propagarse sin capturarlo para provocar el ROLLBACK completo.
// 2. `markProviderStarted` se ejecuta en su propia transacciÃ³n, se CONFIRMA y
//    solo despuÃ©s se invoca al proveedor. Nunca se mantiene una transacciÃ³n
//    abierta durante la llamada externa.
// 3. Las transiciones de proveedor y de fases exigen `status = 'pending'`: una
//    operaciÃ³n ya finalizada no puede modificarse.

const ITEM_TYPES: readonly InventoryItemType[] = ['photo_token', 'audio_token', 'fantasy_pass']
const kindAllows = (kind: InventoryOperationKind, itemType: InventoryItemType) =>
  kind === 'audio' ? itemType === 'audio_token' : itemType === 'photo_token' || itemType === 'fantasy_pass'

/**
 * Consume exactamente una unidad y crea su reserva en la MISMA transacciÃ³n.
 * El DELETE condicional garantiza que dos peticiones no obtengan la misma fila.
 * Empty stock returns `unavailable`; invalid-only stock returns `invalid_legacy`.
 * Selects the oldest reservable key without trimming its stored value.
 * `itemKey` solo filtra cuando es una cadena; `null`/`undefined` consumen la
 * unidad mÃ¡s antigua de la categorÃ­a y conservan su clave real.
 */
export async function consumeForOperation(tx: InventoryOperationTx, input: Readonly<{
  operationId: number
  userId: string
  itemType: InventoryItemType
  itemKey?: string | null
}>): Promise<
  | { kind: 'consumed'; reservationId: number; itemType: InventoryItemType; itemKey: string | null }
  | { kind: 'unavailable' }
  | { kind: 'invalid_legacy' }
> {
  if (!ITEM_TYPES.includes(input.itemType)) return stop('invalid_item_type')
  const operation = await getOperation(tx, input.operationId)
  if (operation.user_id !== input.userId) return stop('operation_not_owned')
  if (operation.status !== 'pending') return stop('operation_not_pending')
  if (operation.inventory_reservation_id !== null) return stop('operation_already_consumed')
  if (!kindAllows(operation.operation_kind, input.itemType)) return stop('item_type_not_allowed')

  const restrictKey = input.itemKey != null
  const deleted = await tx.execute({
    sql: `DELETE FROM user_inventory
           WHERE id = (
             SELECT id FROM user_inventory
              WHERE user_id = ? AND item_type = ?${restrictKey ? ' AND item_key IS ?' : ''}
                AND length(trim(item_key)) > 0
              ORDER BY id LIMIT 1
           )
           AND user_id = ? AND item_type = ?
           RETURNING id, item_key`,
    args: restrictKey
      ? [input.userId, input.itemType, input.itemKey, input.userId, input.itemType]
      : [input.userId, input.itemType, input.userId, input.itemType],
  })
  if (deleted.rows.length !== 1) {
    // Match schema 008 eligibility without rewriting original keys.
    // Invalid stock must not enable the economic fallback for empty stock.
    const legacy = await tx.execute({
      sql: `SELECT id FROM user_inventory
             WHERE user_id = ? AND item_type = ?${restrictKey ? ' AND item_key IS ?' : ''}
               AND (item_key IS NULL OR length(trim(item_key)) = 0)
             LIMIT 1`,
      args: restrictKey
        ? [input.userId, input.itemType, input.itemKey]
        : [input.userId, input.itemType],
    })
    return { kind: legacy.rows.length > 0 ? 'invalid_legacy' : 'unavailable' }
  }
  const consumed = deleted.rows[0]

  const reservation = await tx.execute({
    sql: `INSERT INTO inventory_consumption_reservations
           (user_id, operation_kind, operation_key, consumed_inventory_id, item_type, item_key)
           VALUES (?, ?, ?, ?, ?, ?)
           RETURNING id`,
    args: [input.userId, operation.operation_kind, operation.operation_key,
      consumed.id, input.itemType, consumed.item_key],
  })
  if (reservation.rows.length !== 1) return stop('reservation_not_created')
  const reservationId = Number(reservation.rows[0].id)

  const linked = await tx.execute({
    sql: `UPDATE inventory_operation_results SET inventory_reservation_id = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND inventory_reservation_id IS NULL RETURNING id`,
    args: [reservationId, input.operationId],
  })
  if (linked.rows.length !== 1) return stop('reservation_link_failed')

  return { kind: 'consumed', reservationId, itemType: input.itemType, itemKey: consumed.item_key ?? null }
}

/**
 * Registra el intento ANTES de invocar al proveedor. El llamador debe confirmar
 * (COMMIT) esta transacciÃ³n antes de la llamada externa. Nunca se repite.
 */
export async function markProviderStarted(
  tx: InventoryOperationTx, operationId: number
): Promise<{ kind: 'started'; attemptId: string } | { kind: 'already_started' }> {
  const attemptId = randomUUID()
  const updated = await tx.execute({
    sql: `UPDATE inventory_operation_results
           SET provider_started_at = unixepoch(), provider_attempt_id = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'pending' AND provider_started_at IS NULL
           RETURNING id`,
    args: [attemptId, operationId],
  })
  if (updated.rows.length === 1) return { kind: 'started', attemptId }
  const operation = await getOperation(tx, operationId)
  // Solo es un reintento vÃ¡lido si la operaciÃ³n sigue pendiente; si ya terminÃ³,
  // el llamador no debe invocar al proveedor de nuevo.
  if (operation.provider_started_at !== null && operation.status === 'pending') {
    return { kind: 'already_started' }
  }
  return stop('provider_not_startable')
}

export async function markProviderFinished(tx: InventoryOperationTx, input: Readonly<{
  operationId: number
  reference?: string | null
}>): Promise<void> {
  const updated = await tx.execute({
    sql: `UPDATE inventory_operation_results
           SET provider_finished_at = unixepoch(),
               provider_reference = COALESCE(?, provider_reference),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'pending'
             AND provider_started_at IS NOT NULL AND provider_finished_at IS NULL
           RETURNING id`,
    args: [input.reference ?? null, input.operationId],
  })
  if (updated.rows.length !== 1) return stop('invalid_provider_transition')
}

export async function markGenerated(tx: InventoryOperationTx, operationId: number): Promise<void> {
  const updated = await tx.execute({
    sql: `UPDATE inventory_operation_results
           SET generated_at = unixepoch(), updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'pending'
             AND provider_finished_at IS NOT NULL AND generated_at IS NULL
           RETURNING id`,
    args: [operationId],
  })
  if (updated.rows.length !== 1) return stop('invalid_phase_transition')
}

export async function markStored(tx: InventoryOperationTx, input: Readonly<{
  operationId: number
  image?: { imageUrl: string; r2Key: string; blurR2Key: string }
  audio?: { audioR2Key: string }
}>): Promise<void> {
  const operation = await getOperation(tx, input.operationId)
  if (operation.status !== 'pending') return stop('operation_not_pending')
  if (operation.generated_at === null) return stop('invalid_phase_transition')
  if (operation.operation_kind === 'image') {
    const image = input.image
    if (!image || !text(image.imageUrl, 4000) || !text(image.r2Key, 1000) || !text(image.blurR2Key, 1000)) {
      return stop('missing_image_payload')
    }
  } else {
    const audio = input.audio
    if (!audio || !text(audio.audioR2Key, 1000)) return stop('missing_audio_payload')
  }

  const updated = await tx.execute({
    sql: `UPDATE inventory_operation_results
           SET stored_at = unixepoch(),
               image_url = COALESCE(?, image_url),
               r2_key = COALESCE(?, r2_key),
               blur_r2_key = COALESCE(?, blur_r2_key),
               audio_r2_key = COALESCE(?, audio_r2_key),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'pending' AND generated_at IS NOT NULL AND stored_at IS NULL
           RETURNING id`,
    args: [input.image?.imageUrl ?? null, input.image?.r2Key ?? null, input.image?.blurR2Key ?? null,
      input.audio?.audioR2Key ?? null, input.operationId],
  })
  if (updated.rows.length !== 1) return stop('invalid_phase_transition')
}

const validSqlId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0

/**
 * Publica el contenido y resuelve la reserva EN LA MISMA transacciÃ³n.
 * Exige contenido almacenado, identificadores vÃ¡lidos y `status = 'pending'`.
 * Es idempotente: solo devuelve `already_published` si la operaciÃ³n y su reserva
 * terminaron correctamente.
 */
export async function publishOperation(tx: InventoryOperationTx, input: Readonly<{
  operationId: number
  image?: { imageId: number; offerId?: number | null; messageId: number; locked: boolean }
  audio?: { audioMessageId: number; audioR2Key?: string | null }
}>): Promise<{ kind: 'published'; operation: InventoryOperationRow } | { kind: 'already_published' }> {
  const operation = await getOperation(tx, input.operationId)
  if (operation.published_at !== null) {
    if (operation.status !== 'succeeded') return stop('invalid_published_state')
    if (operation.inventory_reservation_id !== null) {
      const reservation = await tx.execute({
        sql: 'SELECT status FROM inventory_consumption_reservations WHERE id = ?',
        args: [operation.inventory_reservation_id],
      })
      if (reservation.rows.length !== 1 || reservation.rows[0].status !== 'succeeded') {
        return stop('reservation_not_succeeded')
      }
    }
    return { kind: 'already_published' }
  }
  if (operation.status !== 'pending') return stop('operation_not_pending')
  if (operation.stored_at === null) return stop('invalid_phase_transition')
  if (operation.operation_kind === 'image' && !input.image) return stop('missing_image_payload')
  if (operation.operation_kind === 'audio' && !input.audio) return stop('missing_audio_payload')

  if (input.image) {
    if (!validSqlId(input.image.imageId) || !validSqlId(input.image.messageId)) {
      return stop('invalid_publication_ids')
    }
    if (input.image.offerId !== undefined && input.image.offerId !== null && !validSqlId(input.image.offerId)) {
      return stop('invalid_publication_ids')
    }
  }
  if (input.audio && !validSqlId(input.audio.audioMessageId)) return stop('invalid_publication_ids')

  const published = await tx.execute({
    sql: `UPDATE inventory_operation_results
           SET status = 'succeeded', resolution_code = 'published', published_at = unixepoch(),
               image_id = COALESCE(?, image_id), offer_id = COALESCE(?, offer_id),
               message_id = COALESCE(?, message_id), locked = COALESCE(?, locked),
               audio_message_id = COALESCE(?, audio_message_id),
               audio_r2_key = COALESCE(?, audio_r2_key), updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'pending' AND published_at IS NULL
           RETURNING id`,
    args: [input.image?.imageId ?? null, input.image?.offerId ?? null, input.image?.messageId ?? null,
      input.image ? (input.image.locked ? 1 : 0) : null,
      input.audio?.audioMessageId ?? null, input.audio?.audioR2Key ?? null, input.operationId],
  })
  if (published.rows.length !== 1) return stop('invalid_phase_transition')

  if (operation.inventory_reservation_id !== null) {
    const resolved = await tx.execute({
      sql: `UPDATE inventory_consumption_reservations
             SET status = 'succeeded', resolved_at = CURRENT_TIMESTAMP
             WHERE id = ? AND status = 'pending' RETURNING id`,
      args: [operation.inventory_reservation_id],
    })
    if (resolved.rows.length !== 1) return stop('reservation_not_pending')
  }
  return { kind: 'published', operation: await getOperation(tx, input.operationId) }
}

export type ExternalOutcome = 'not_invoked' | 'unknown'

/**
 * Cierra la operaciÃ³n como fallida SOLO cuando no existe efecto externo:
 * `provider_started_at IS NULL`. Con cualquier intento registrado el resultado
 * puede ser incierto (009 aÃºn no guarda el desenlace del proveedor), asÃ­ que el
 * llamador debe usar `markReview`; nunca se reembolsa a ciegas.
 * Si consumiÃ³ una reserva, debe resolverse: no puede quedar pending.
 */
export async function failOperation(tx: InventoryOperationTx, input: Readonly<{
  operationId: number
  resolutionCode: Exclude<ResolutionCode, 'published' | 'goodwill_replacement'>
  externalOutcome: ExternalOutcome
  refund?: boolean
  reviewedBy?: string | null
}>): Promise<{ kind: 'failed'; refunded: boolean } | { kind: 'already_failed' }> {
  const operation = await getOperation(tx, input.operationId)
  if (operation.status === 'succeeded') return stop('operation_already_succeeded')
  if (operation.status === 'failed') return { kind: 'already_failed' }
  if (operation.published_at !== null) return stop('published_cannot_fail')
  if (operation.status === 'review' && !text(input.reviewedBy)) return stop('review_requires_audit')
  if (input.externalOutcome !== 'not_invoked') return stop('ambiguous_requires_review')
  if (operation.provider_started_at !== null) return stop('external_effect_unverified')

  const hasReservation = operation.inventory_reservation_id !== null
  const refund = input.refund ?? hasReservation
  if (hasReservation && !refund) return stop('reservation_requires_resolution')
  if (!hasReservation && refund) return stop('refund_without_reservation')

  if (refund) {
    const reservation = await tx.execute({
      sql: `SELECT id, user_id, item_type, item_key, status
              FROM inventory_consumption_reservations WHERE id = ?`,
      args: [operation.inventory_reservation_id],
    })
    if (reservation.rows.length !== 1) return stop('reservation_not_found')
    const held = reservation.rows[0]
    if (held.status !== 'pending') return stop('reservation_not_pending')

    const restored = await tx.execute({
      sql: 'INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, ?, ?) RETURNING id',
      args: [held.user_id, held.item_type, held.item_key],
    })
    if (restored.rows.length !== 1) return stop('refund_not_created')
    const restoredId = Number(restored.rows[0].id)

    const resolved = await tx.execute({
      sql: `UPDATE inventory_consumption_reservations
             SET status = 'refunded', resolved_at = CURRENT_TIMESTAMP, refunded_inventory_id = ?
             WHERE id = ? AND status = 'pending' RETURNING id`,
      args: [restoredId, held.id],
    })
    if (resolved.rows.length !== 1) return stop('reservation_not_pending')
  }

  const updated = await tx.execute({
    sql: `UPDATE inventory_operation_results
           SET status = 'failed', refunded = ?, resolution_code = ?,
               reviewed_at = CASE WHEN ? IS NULL THEN reviewed_at ELSE unixepoch() END,
               reviewed_by = COALESCE(?, reviewed_by), updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status IN ('pending','review') RETURNING id`,
    args: [refund ? 1 : 0, input.resolutionCode, input.reviewedBy ?? null,
      input.reviewedBy ?? null, input.operationId],
  })
  if (updated.rows.length !== 1) return stop('invalid_resolution_transition')
  return { kind: 'failed', refunded: refund }
}

/**
 * Marca la operaciÃ³n como ambigua. No reembolsa ni reintenta la generaciÃ³n.
 * Plazo por defecto: 24 h; lo resuelve la recuperaciÃ³n (Fase 4) o un operador.
 */
export async function markReview(tx: InventoryOperationTx, input: Readonly<{
  operationId: number
  reason: ReviewReason
  deadlineSeconds?: number
}>): Promise<{ kind: 'review'; deadlineSeconds: number } | { kind: 'not_reviewable' }> {
  const seconds = input.deadlineSeconds ?? 86400
  if (!Number.isSafeInteger(seconds) || seconds < 60 || seconds > 30 * 86400) {
    return stop('invalid_review_deadline')
  }
  const operation = await getOperation(tx, input.operationId)
  if (operation.status !== 'pending') return { kind: 'not_reviewable' }
  if (operation.published_at !== null) return stop('published_cannot_review')

  const updated = await tx.execute({
    sql: `UPDATE inventory_operation_results
           SET status = 'review', review_reason = ?, review_deadline = unixepoch() + ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'pending' AND published_at IS NULL RETURNING id`,
    args: [input.reason, seconds, input.operationId],
  })
  if (updated.rows.length !== 1) return { kind: 'not_reviewable' }
  return { kind: 'review', deadlineSeconds: seconds }
}

/**
 * SustituciÃ³n de buena fe para una operaciÃ³n ambigua sin publicaciÃ³n.
 * - AutomÃ¡tica solo cuando `review_deadline` ya venciÃ³.
 * - Antes del plazo exige autorizaciÃ³n de operador verificada en servidor mediante
 *   `operatorAuthorized` (nunca un booleano de confianza) y `reviewedBy`.
 * - Motivo auditado distinto por caso: `ambiguous_review_deadline` (automÃ¡tica)
 *   o `ambiguous_operator_override` (anticipada), con `resolution_code` coherente.
 * - MÃ¡ximo una por usuario cada 30 dÃ­as (trigger), atÃ³mica con la restauraciÃ³n.
 */
export async function grantGoodwillReplacement(tx: InventoryOperationTx, input: Readonly<{
  operationId: number
  reviewedBy: string
  operatorAuthorized?: (operatorId: string) => boolean | Promise<boolean>
}>): Promise<{ kind: 'granted'; inventoryId: number; resolutionCode: ResolutionCode }
  | { kind: 'window_active' }> {
  if (!text(input.reviewedBy)) return stop('review_requires_audit')
  const operation = await getOperation(tx, input.operationId)
  if (operation.status !== 'review') return stop('operation_not_in_review')
  if (operation.published_at !== null) return stop('published_cannot_compensate')
  if (operation.inventory_reservation_id === null) return stop('no_reservation_to_compensate')
  if (operation.review_deadline === null) return stop('review_deadline_missing')

  const clock = await tx.execute({ sql: 'SELECT unixepoch() AS now', args: [] })
  const deadlineReached = Number(clock.rows[0].now) >= Number(operation.review_deadline)
  if (!deadlineReached) {
    if (!input.operatorAuthorized) return stop('operator_not_authorized')
    if ((await input.operatorAuthorized(input.reviewedBy)) !== true) return stop('operator_not_authorized')
  }
  const resolutionCode: ResolutionCode = deadlineReached ? 'goodwill_replacement' : 'operator_refund'
  const auditReason = deadlineReached ? 'ambiguous_review_deadline' : 'ambiguous_operator_override'

  const recent = await tx.execute({
    sql: `SELECT id FROM inventory_goodwill_grants
           WHERE user_id = ? AND granted_at > unixepoch() - 2592000 LIMIT 1`,
    args: [operation.user_id],
  })
  if (recent.rows.length > 0) return { kind: 'window_active' }

  const reservation = await tx.execute({
    sql: `SELECT id, user_id, item_type, item_key, status
            FROM inventory_consumption_reservations WHERE id = ?`,
    args: [operation.inventory_reservation_id],
  })
  if (reservation.rows.length !== 1) return stop('reservation_not_found')
  const held = reservation.rows[0]
  if (held.status !== 'pending') return stop('reservation_not_pending')

  const restored = await tx.execute({
    sql: 'INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, ?, ?) RETURNING id',
    args: [held.user_id, held.item_type, held.item_key],
  })
  if (restored.rows.length !== 1) return stop('goodwill_not_granted')
  const inventoryId = Number(restored.rows[0].id)

  const resolved = await tx.execute({
    sql: `UPDATE inventory_consumption_reservations
           SET status = 'refunded', resolved_at = CURRENT_TIMESTAMP, refunded_inventory_id = ?
           WHERE id = ? AND status = 'pending' RETURNING id`,
    args: [inventoryId, held.id],
  })
  if (resolved.rows.length !== 1) return stop('reservation_not_pending')

  await tx.execute({
    sql: `INSERT INTO inventory_goodwill_grants
           (user_id, operation_result_id, item_type, item_key, granted_at, reason)
           VALUES (?, ?, ?, ?, unixepoch(), ?)`,
    args: [operation.user_id, operation.id, held.item_type, held.item_key, auditReason],
  })

  const closed = await tx.execute({
    sql: `UPDATE inventory_operation_results
           SET status = 'failed', refunded = 1, resolution_code = ?,
               reviewed_at = unixepoch(), reviewed_by = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'review' AND published_at IS NULL RETURNING id`,
    args: [resolutionCode, input.reviewedBy, input.operationId],
  })
  if (closed.rows.length !== 1) return stop('invalid_resolution_transition')
  return { kind: 'granted', inventoryId, resolutionCode }
}

export type RecoveryAction = 'skip' | 'succeeded' | 'refund' | 'review'

async function publicationArtifactsExist(
  tx: InventoryOperationTx, operation: InventoryOperationRow
): Promise<boolean> {
  if (operation.operation_kind === 'image') {
    if (operation.image_id === null || operation.message_id === null) return false
    const image = await tx.execute({
      sql: 'SELECT id FROM generated_images WHERE id = ?', args: [operation.image_id],
    })
    const message = await tx.execute({
      sql: 'SELECT id FROM conversation_history WHERE id = ? AND telegram_id = ?',
      args: [operation.message_id, operation.user_id],
    })
    return image.rows.length === 1 && message.rows.length === 1
  }
  if (operation.audio_message_id === null) return false
  const message = await tx.execute({
    sql: 'SELECT id FROM conversation_history WHERE id = ? AND telegram_id = ?',
    args: [operation.audio_message_id, operation.user_id],
  })
  return message.rows.length === 1
}

/**
 * ClasificaciÃ³n de recuperaciÃ³n sin efectos secundarios. Solo propone la acciÃ³n;
 * la Fase 4 la ejecuta con las funciones de este mÃ³dulo.
 * Reembolso Ãºnicamente si el proveedor nunca fue invocado y no hay publicaciÃ³n.
 * Con cualquier intento externo, la operaciÃ³n va a revisiÃ³n (ambigua).
 */
export async function classifyPendingOperation(
  tx: InventoryOperationTx, operationId: number
): Promise<{ action: RecoveryAction; reason: string }> {
  const operation = await getOperation(tx, operationId)
  if (operation.status !== 'pending') return { action: 'skip', reason: operation.status }
  if (operation.published_at !== null) {
    return await publicationArtifactsExist(tx, operation)
      ? { action: 'succeeded', reason: 'published' }
      : { action: 'review', reason: 'publication_inconsistent' }
  }
  if (operation.provider_started_at === null) return { action: 'refund', reason: 'never_invoked' }
  return { action: 'review', reason: 'delivery_unconfirmed' }
}

/** Registro de entrega best-effort: nunca altera el estado ni decide reembolsos. */
export async function markDelivered(tx: InventoryOperationTx, operationId: number): Promise<void> {
  await tx.execute({
    sql: `UPDATE inventory_operation_results SET delivered_at = unixepoch(), updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'succeeded' AND delivered_at IS NULL`,
    args: [operationId],
  })
}

// Pendientes solo tras el umbral de obsolescencia; revisiones, al vencer su plazo.
const CLAIMABLE = `((status = 'pending'
    AND CAST(strftime('%s', created_at) AS INTEGER) <= unixepoch() - ?)
  OR (status = 'review' AND review_deadline IS NOT NULL AND review_deadline <= unixepoch()))`

/**
 * Reclama un lote de operaciones para recuperaciÃ³n. Cada fila recibe un token y
 * un lease; un fallo del proceso deja que el lease expire y otra ejecuciÃ³n retome.
 * Las operaciones pendientes solo se reclaman tras `staleAfterSeconds`, para no
 * interferir con peticiones que aÃºn estÃ¡n en curso.
 */
export async function claimOperations(tx: InventoryOperationTx, input: Readonly<{
  limit?: number
  leaseSeconds?: number
  staleAfterSeconds?: number
}> = {}): Promise<Array<{ operationId: number; claimToken: string; attemptCount: number }>> {
  const limit = input.limit ?? 25
  const leaseSeconds = input.leaseSeconds ?? 300
  const staleAfterSeconds = input.staleAfterSeconds ?? 900
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) return stop('invalid_claim_limit')
  if (!Number.isSafeInteger(leaseSeconds) || leaseSeconds < 60 || leaseSeconds > 900) {
    return stop('invalid_claim_lease')
  }
  if (!Number.isSafeInteger(staleAfterSeconds) || staleAfterSeconds < 60 || staleAfterSeconds > 86400) {
    return stop('invalid_claim_staleness')
  }

  const candidates = await tx.execute({
    sql: `SELECT id FROM inventory_operation_results
           WHERE ${CLAIMABLE}
             AND (claim_token IS NULL OR lease_until <= unixepoch())
           ORDER BY created_at, id LIMIT ?`,
    args: [staleAfterSeconds, limit],
  })

  const claimed: Array<{ operationId: number; claimToken: string; attemptCount: number }> = []
  for (const row of candidates.rows) {
    const claimToken = randomUUID()
    const updated = await tx.execute({
      sql: `UPDATE inventory_operation_results
             SET claim_token = ?, lease_until = unixepoch() + ?,
                 attempt_count = attempt_count + 1, updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND ${CLAIMABLE}
               AND (claim_token IS NULL OR lease_until <= unixepoch())
             RETURNING id, attempt_count`,
      args: [claimToken, leaseSeconds, row.id, staleAfterSeconds],
    })
    if (updated.rows.length === 1) {
      claimed.push({ operationId: Number(row.id), claimToken, attemptCount: Number(updated.rows[0].attempt_count) })
    }
  }
  return claimed
}

/** Libera un claim que no se procesÃ³. Idempotente. */
export async function releaseClaim(
  tx: InventoryOperationTx, operationId: number, claimToken: string
): Promise<void> {
  await tx.execute({
    sql: `UPDATE inventory_operation_results SET claim_token = NULL, lease_until = NULL,
                 updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND claim_token = ? RETURNING id`,
    args: [operationId, claimToken],
  })
}
