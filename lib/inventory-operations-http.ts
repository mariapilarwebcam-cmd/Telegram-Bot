// Etapa 3.1: utilidades HTTP y de publicaciÃ³n sobre las funciones de Fase 2.
// No modifica inventory-operations.ts ni el esquema: solo compone sus funciones
// dentro de la transacciÃ³n del llamador.
import { areInventoryLimitsActive } from '@/lib/inventory-capacity'
import { db } from '@/lib/turso'
import {
  InventoryOperationError,
  consumeForOperation,
  failOperation,
  getOperation, findOperation,
  markDelivered,
  markGenerated,
  markProviderFinished,
  markProviderStarted,
  markReview,
  markStored,
  publishOperation,
  startOperation,
  type InventoryOperationRow,
  type InventoryOperationTx,
} from '@/lib/inventory-operations'

export type HttpResponse = { status: number; body: Record<string, unknown> }

/** Mismo interruptor Ãºnico que C1: sin fila id=1 las operaciones quedan inactivas. */
export async function isInventoryOperationsEnabled(tx: InventoryOperationTx): Promise<boolean> {
  return areInventoryLimitsActive(tx)
}

function publicUrl(key: string): string | null {
  const base = process.env.NEXT_PUBLIC_R2_PUBLIC_URL
  if (!base) return null
  return `${base.replace(/\/$/, '')}/${key.replace(/^\//, '')}`
}

/**
 * Reconstruye una respuesta a partir de lo PERSISTIDO en 009.
 * Nunca inventa campos que la tabla no guarda (gemas, nivel, coste, modelo):
 * el cliente debe refrescar el chat para el resto. Incluye `message_id` para que
 * el cliente deduplique el mensaje ya publicado por el servidor.
 */
export function replayForOperation(operation: InventoryOperationRow): HttpResponse | null {
  if (operation.status === 'succeeded') {
    if (operation.operation_kind === 'image') {
      const locked = operation.locked === 1
      const blurUrl = operation.image_url?.startsWith('/api/photos/content?')
        ? operation.image_url.replace('&variant=original','&variant=preview')
        : operation.blur_r2_key ? publicUrl(operation.blur_r2_key) : null
      return {
        status: 200,
        body: {
          replay: true,
          source: 'generated',
          is_locked: locked,
          offer_id: locked ? operation.offer_id : null,
          blur_url: locked ? blurUrl ?? undefined : undefined,
          image_url: locked ? undefined : operation.image_url ?? undefined,
          message_id: operation.message_id,
        },
      }
    }
    const audioUrl = operation.audio_r2_key ? '/api/audio-operations/content?operation_id=' + operation.id : null
    return {
      status: 200,
      body: {
        replay: true,
        audio_url: audioUrl ?? undefined,
        message_id: operation.audio_message_id,
      },
    }
  }
  if (operation.status === 'pending') {
    return { status: 409, body: { error: 'operation_in_progress' } }
  }
  if (operation.status === 'review') {
    return { status: 409, body: { error: 'operation_under_review' } }
  }
  if (operation.status === 'failed') {
    return { status: 409, body: { error: 'operation_failed', refunded: operation.refunded === 1 } }
  }
  return null
}

export function repetitionConflictResponse(): HttpResponse {
  return { status: 409, body: { error: 'idempotency_conflict' } }
}

/** Traduce errores del mÃ³dulo a respuestas HTTP estables (sin filtrar detalles). */
export function operationErrorResponse(error: unknown): HttpResponse {
  if (error instanceof InventoryOperationError) {
    if (error.code === 'operation_not_found') return { status: 404, body: { error: 'operation_not_found' } }
    if (error.code === 'operation_not_owned') return { status: 403, body: { error: 'operation_not_owned' } }
    if (error.code === 'character_not_owned') return { status: 403, body: { error: 'character_not_owned' } }
    if (error.code === 'invalid_operation_input' || error.code === 'invalid_request_id') {
      return { status: 400, body: { error: error.code } }
    }
    return { status: 409, body: { error: error.code } }
  }
  return { status: 500, body: { error: 'inventory_operation_failed' } }
}

/**
 * Verifica propiedad, personaje y estado ANTES de insertar artefactos, dentro de
 * la misma transacción. Devuelve `null` si ya está publicada (no se debe insertar
 * nada) y lanza si no es publicable.
 * El vínculo operación-personaje es verificable: 009 guarda `character_id` y debe
 * coincidir exactamente con el personaje destino.
 */
export async function assertPublishable(tx: InventoryOperationTx, input: Readonly<{
  operationId: number
  telegramId: string
  characterId: number
}>): Promise<InventoryOperationRow | null> {
  const operation = await getOperation(tx, input.operationId)
  if (operation.user_id !== input.telegramId) throw new InventoryOperationError('operation_not_owned')
  // El vínculo operación↔personaje es verificable: 009 guarda character_id.
  if (operation.character_id === null || operation.character_id !== input.characterId) {
    throw new InventoryOperationError('character_mismatch')
  }
  const character = await tx.execute({
    sql: 'SELECT 1 AS ok FROM user_characters WHERE id = ? AND telegram_id = ?',
    args: [input.characterId, input.telegramId],
  })
  if (character.rows.length !== 1) throw new InventoryOperationError('character_not_owned')
  if (operation.status === 'succeeded' || operation.published_at !== null) return null
  if (operation.status !== 'pending') throw new InventoryOperationError('operation_not_pending')
  return operation
}

// CONTRATO DEL LLAMADOR: ambas funciones exigen una transacciÃ³n de escritura real
// (BEGIN IMMEDIATE) y ROLLBACK ante cualquier excepciÃ³n. AsÃ­ `publication_race`
// nunca deja artefactos duplicados ni operaciones a medio publicar.

export type ImagePublicationInput = Readonly<{
  operationId: number
  telegramId: string
  characterId: number
  image: {
    tagKey: string
    archetype: string
    gender: string
    mood: string
    levelBucket: string
    r2Key: string
    blurR2Key: string
    characterKey: string
    maxLevel: number
    imageUrl: string
    promptUsed: string
    firstUserId: string
  }
  offer: { priceGems: number; source: string } | null
  messageContent: string
  beforePublish?: (tx: InventoryOperationTx, result: {imageId:number;offerId:number|null;messageId:number;locked:boolean}) => Promise<void>
  provenance?: {source:string;operationRef?:string;classification?:'private'|'exclusive';mode:'gems'|'vip'|'free'|'inventory'}
}>

/**
 * Publica una imagen generada en UNA transacciÃ³n: fila en generated_images,
 * oferta (si procede), mensaje y transiciÃ³n de la operaciÃ³n + reserva.
 * - Si ya estaba publicada devuelve `already_published` SIN insertar nada.
 * - Si algo falla, el llamador debe hacer ROLLBACK (nada queda publicado).
 */
export async function publishImageOperation(tx: InventoryOperationTx, input: ImagePublicationInput): Promise<
  | { kind: 'published'; imageId: number; offerId: number | null; messageId: number; locked: boolean }
  | { kind: 'already_published' }
> {
  const operation = await assertPublishable(tx, input)
  if (!operation) return { kind: 'already_published' }
  if (operation.operation_kind !== 'image') throw new InventoryOperationError('operation_kind_mismatch')

  const imageRow = await tx.execute({
    sql: `INSERT INTO generated_images
           (tag_key, archetype, gender, mood, level_bucket, r2_key, blur_r2_key, character_key,
            max_level, status, r2_url, prompt_used, first_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
           RETURNING id`,
    args: [input.image.tagKey, input.image.archetype, input.image.gender, input.image.mood,
      input.image.levelBucket, input.image.r2Key, input.image.blurR2Key, input.image.characterKey,
      input.image.maxLevel, input.image.imageUrl, input.image.promptUsed, input.image.firstUserId],
  })
  if (imageRow.rows.length !== 1) throw new Error('image_publication_failed')
  const imageId = Number(imageRow.rows[0].id)

  let offerId: number | null = null
  let locked = false
  if (input.offer) {
    await tx.execute({
      sql: `INSERT OR IGNORE INTO photo_offers (user_id, image_id, character_id, price_gems, source)
             VALUES (?, ?, ?, ?, ?)`,
      args: [input.telegramId, imageId, input.characterId, input.offer.priceGems, input.offer.source],
    })
    const offer = await tx.execute({
      sql: 'SELECT id FROM photo_offers WHERE user_id = ? AND image_id = ?',
      args: [input.telegramId, imageId],
    })
    if (offer.rows.length !== 1) throw new Error('offer_publication_failed')
    offerId = Number(offer.rows[0].id)
    locked = input.offer.priceGems > 0
    if (!locked) {
      await tx.execute({
        sql: `UPDATE photo_offers SET state = 'unlocked', unlocked_at = unixepoch() WHERE id = ?`,
        args: [offerId],
      })
      await tx.execute({
        sql: `UPDATE generated_images SET status = 'active' WHERE id = ?`,
        args: [imageId],
      })
    }
  }

  const message = await tx.execute({
    sql: `INSERT INTO conversation_history (telegram_id, character_id, role, content)
           VALUES (?, ?, 'assistant', ?) RETURNING id`,
    args: [input.telegramId, input.characterId, input.messageContent],
  })
  if (message.rows.length !== 1) throw new Error('message_publication_failed')
  const messageId = Number(message.rows[0].id)

  await input.beforePublish?.(tx,{imageId,offerId,messageId,locked})

  const published = await publishOperation(tx, {
    operationId: input.operationId,
    image: { imageId, offerId, messageId, locked },
  })
  // La comprobaciÃ³n previa y la transacciÃ³n de escritura lo hacen imposible; si
  // ocurriera, el llamador debe revertir para no duplicar artefactos.
  if (published.kind === 'already_published') throw new Error('publication_race')

  await (await import('@/lib/photo-rights')).registerPublishedPhoto(tx,{
    imageId,userId:input.telegramId,characterId:input.characterId,messageId,unlocked:!locked,source:input.provenance?.source??'inventory_operation',classification:input.provenance?input.provenance.classification:'exclusive',mode:input.provenance?.mode??'inventory',operationId:input.operationId,operationRef:input.provenance?.operationRef})
  return { kind: 'published', imageId, offerId, messageId, locked }
}

/**
 * Publica un audio persistido: mensaje en conversation_history + transiciÃ³n de la
 * operaciÃ³n y reserva. Mismo criterio de idempotencia y mismo contrato de ROLLBACK.
 */
export async function publishAudioOperation(tx: InventoryOperationTx, input: Readonly<{
  operationId: number
  telegramId: string
  characterId: number
  audioR2Key: string
  messageContent: string
  beforePublish?: (tx:InventoryOperationTx,result:{messageId:number})=>Promise<void>
}>): Promise<{ kind: 'published'; messageId: number } | { kind: 'already_published' }> {
  const operation = await assertPublishable(tx, input)
  if (!operation) return { kind: 'already_published' }
  if (operation.operation_kind !== 'audio') throw new InventoryOperationError('operation_kind_mismatch')

  const message = await tx.execute({
    sql: `INSERT INTO conversation_history (telegram_id, character_id, role, content)
           VALUES (?, ?, 'assistant', ?) RETURNING id`,
    args: [input.telegramId, input.characterId, input.messageContent],
  })
  if (message.rows.length !== 1) throw new Error('message_publication_failed')
  const messageId = Number(message.rows[0].id)

  await input.beforePublish?.(tx,{messageId})

  const published = await publishOperation(tx, {
    operationId: input.operationId,
    audio: { audioMessageId: messageId, audioR2Key: input.audioR2Key },
  })
  if (published.kind === 'already_published') throw new Error('publication_race')
  return { kind: 'published', messageId }
}

// ── Orquestación transaccional para las rutas (Etapa 3.2) ────────────────────

// Read-only replay before mutable character configuration, rest gates or consumption.
// The fingerprint identifies explicit input, never the current level/outfit.
export async function lookupTokenImageOperation(input: Readonly<{
  telegramId: string; characterId: number; requestId?: string; fingerprint: string
}>): Promise<HttpResponse | null> {
  if (!input.requestId) return null
  const tx = await db.transaction('read')
  try {
    if (!(await isInventoryOperationsEnabled(tx))) return null
    const row = await findOperation(tx, input.telegramId, 'image', input.requestId)
    if (!row) return null
    if (row.character_id !== input.characterId || row.request_fingerprint !== input.fingerprint) {
      return repetitionConflictResponse()
    }
    return replayForOperation(row)
  } finally { await tx.rollback() }
}

// No record means UNKNOWN: paid/VIP/pass/disabled legacy requests are not covered.
// This action can never create an operation, consume stock or call a provider.
export async function reconcileTokenImageOperation(input: Readonly<{
  telegramId: string; characterId: number; requestId: string
}>): Promise<HttpResponse> {
  const tx = await db.transaction('read')
  let row: InventoryOperationRow | null
  try {
    row = await findOperation(tx, input.telegramId, 'image', input.requestId)
    if (row && row.character_id !== input.characterId) return repetitionConflictResponse()
  } finally { await tx.rollback() }
  if (!row) return { status: 409, body: {
    error: 'operation_unknown', idempotency_scope: 'photo_token_only', retry_safe: false,
  } }
  await recoverStaleTokenImageOperation(row.id)
  const read = await db.transaction('read')
  try {
    const current = await getOperation(read, row.id)
    return replayForOperation(current) ?? { status: 409, body: { error: 'operation_in_progress' } }
  } finally { await read.rollback() }
}

// 900s is the existing stale-operation threshold, NOT expiry of economic rights.
// A write transaction fences provider start, quota admission and concurrent sweepers.
export async function recoverStaleTokenImageOperation(operationId: number): Promise<void> {
  const tx = await db.transaction('write')
  try {
    const row = await getOperation(tx, operationId)
    const stale = await tx.execute({
      sql: `SELECT id FROM inventory_operation_results WHERE id = ?
              AND created_at <= datetime('now', '-900 seconds')
              AND (claim_token IS NULL OR lease_until <= unixepoch())`,
      args: [operationId],
    })
    if (row.operation_kind !== 'image' ||
        (row.status !== 'failed' && (row.status !== 'pending' || stale.rows.length !== 1))) {
      await tx.rollback()
      return
    }
    if (row.status === 'pending') {
      if (row.provider_started_at !== null || row.provider_attempt_id !== null ||
          row.provider_finished_at !== null || row.generated_at !== null ||
          row.stored_at !== null || row.published_at !== null || row.image_id !== null ||
          row.message_id !== null || row.r2_key !== null || row.image_url !== null ||
          row.provider_reference !== null || row.blur_r2_key !== null || row.offer_id !== null ||
          row.locked !== null) {
        await markReview(tx, { operationId, reason: 'delivery_unconfirmed' })
      } else {
        await failOperation(tx, { operationId, resolutionCode: 'non_delivery_refund', externalOutcome: 'not_invoked' })
      }
    }
    await tx.commit()
  } catch (error) { try { await tx.rollback() } catch {}; throw error }
  // Cleanup failure must never roll back the economic resolution (S32-02).
  try { await releaseFailedTokenImageQuota(operationId) } catch { /* Retain for reconciliation. */ }
}

// Only new, explicitly linked placeholders can be released. Historical unlinked rows stay.
export async function releaseFailedTokenImageQuota(operationId: number): Promise<void> {
  const tx = await db.transaction('write')
  try {
    await tx.execute({
      sql: `DELETE FROM image_generations
            WHERE model = ? AND EXISTS (
              SELECT 1 FROM inventory_operation_results o
              WHERE o.id = ? AND o.operation_kind = 'image' AND o.status = 'failed'
                AND o.provider_started_at IS NULL AND o.provider_attempt_id IS NULL
                AND o.provider_finished_at IS NULL AND o.generated_at IS NULL
                AND o.stored_at IS NULL AND o.published_at IS NULL
                AND o.image_id IS NULL AND o.message_id IS NULL
                AND o.r2_key IS NULL AND o.image_url IS NULL
                AND o.provider_reference IS NULL AND o.blur_r2_key IS NULL
                AND o.offer_id IS NULL AND o.locked IS NULL
                AND o.refunded = 1
                AND EXISTS (SELECT 1 FROM inventory_consumption_reservations r
                  WHERE r.id = o.inventory_reservation_id AND r.status = 'refunded'
                    AND r.user_id = o.user_id AND r.operation_kind = o.operation_kind
                    AND r.operation_key = o.operation_key)
                AND o.user_id = image_generations.telegram_id
                AND o.character_id = image_generations.character_id)`,
      args: [`pending:operation:${operationId}`, operationId],
    })
    await tx.commit()
  } catch (error) { try { await tx.rollback() } catch {}; throw error }
}
export type TokenImagePreparation =
  | { kind: 'disabled' }
  | { kind: 'unavailable' }
  | { kind: 'respond'; status: number; body: Record<string, unknown> }
  | { kind: 'consumed'; operationId: number; itemKey: string | null }

/**
 * S32 admission: read-only preflight, closed transaction, local provider readiness,
 * then one write transaction for operation + reservation + token consumption.
 * Existing trusted callers without a readiness callback retain their atomic path.
 */
export async function prepareTokenImageOperation(input: Readonly<{
  telegramId: string
  characterId: number
  requestId?: string
  // Runs only after the read transaction has rolled back and closed. No consumption.
  beforeConsume?: () => Promise<void>
  fingerprint: string
}>): Promise<TokenImagePreparation> {
  const respond = (error: string, status = 409): TokenImagePreparation =>
    ({ kind: 'respond', status, body: { error, retry_safe: false } })
  const unavailable = (error: unknown): TokenImagePreparation => respond(
    error instanceof InventoryOperationError && error.code === 'image_admission_context_changed'
      ? 'image_admission_context_changed' : 'image_admission_database_unavailable', 503)
  const existing = async (tx: InventoryOperationTx): Promise<TokenImagePreparation | null> => {
    if (typeof input.requestId !== 'string') return null
    const table = await tx.execute({ sql: "SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_operation_results'", args: [] })
    if (!table.rows.length) return null
    const columns = (await tx.execute({ sql: 'PRAGMA table_info(inventory_operation_results)', args: [] })).rows.map(r => String(r.name))
    if (['id','user_id','operation_kind','operation_key','character_id','request_fingerprint','status'].some(c => !columns.includes(c))) {
      throw new InventoryOperationError('image_admission_context_changed')
    }
    const row = await findOperation(tx, input.telegramId, 'image', input.requestId.trim())
    if (!row) return null
    if (row.character_id !== input.characterId || row.request_fingerprint !== input.fingerprint) {
      return { kind: 'respond', ...repetitionConflictResponse() }
    }
    const resultColumns = row.status === 'succeeded' ? ['locked','image_url','blur_r2_key','offer_id','message_id'] : row.status === 'failed' ? ['refunded'] : []
    if (resultColumns.some(c => !columns.includes(c))) throw new InventoryOperationError('image_admission_context_changed')
    const replay = replayForOperation(row)
    return { kind: 'respond', status: replay?.status ?? 409, body: replay?.body ?? { error: 'operation_in_progress' } }
  }
  const readClosed = async <T>(work: (tx: InventoryOperationTx) => Promise<T>): Promise<T> => {
    const tx = await db.transaction('read')
    try { return await work(tx) }
    finally {
      try { await tx.rollback() }
      catch { throw new Error('image_admission_rollback_uncertain') }
      finally { tx.close?.() }
    }
  }
  const stock = async (tx: InventoryOperationTx) => (await tx.execute({
    sql: "SELECT id,item_key FROM user_inventory WHERE user_id=? AND item_type='photo_token' AND length(trim(item_key))>0 ORDER BY id LIMIT 1",
    args: [input.telegramId],
  })).rows[0]
  const owner = async (tx: InventoryOperationTx) => (await tx.execute({
    sql: 'SELECT id FROM user_characters WHERE id=? AND telegram_id=?', args: [input.characterId, input.telegramId],
  })).rows.length > 0
  const configuration = async (tx: InventoryOperationTx) => {
    const rows = await tx.execute({
      sql: "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE tbl_name IN ('inventory_operation_results','inventory_consumption_reservations','user_inventory','inventory_limits_activation','user_characters') ORDER BY type,name",
      args: [],
    })
    const required = ['inventory_operation_results','inventory_consumption_reservations','user_inventory','inventory_limits_activation','user_characters']
    if (required.some(name => !rows.rows.some(r => r.type === 'table' && r.name === name))) {
      throw new InventoryOperationError('image_admission_context_changed')
    }
    const columns = await tx.execute({ sql: 'PRAGMA table_info(inventory_limits_activation)', args: [] })
    if (['id','activation_key'].some(name => !columns.rows.some(r => r.name === name))) throw new InventoryOperationError('image_admission_context_changed')
    const activation = await tx.execute({ sql: 'SELECT activation_key FROM inventory_limits_activation WHERE id=1', args: [] })
    return JSON.stringify([rows.rows.map(r => [r.type, r.name, r.tbl_name, r.sql]), activation.rows[0]?.activation_key ?? null])
  }
  type Admission = { kind: 'ready'; configuration: string; tokenId: unknown; tokenKey: unknown }
  let admitted: Admission | undefined
  if (input.beforeConsume) {
    const phase = await readClosed<Admission | TokenImagePreparation>(async tx => {
      const replay = await existing(tx)
      if (replay) return replay
      if (!(await isInventoryOperationsEnabled(tx))) return { kind: 'disabled' }
      if (typeof input.telegramId !== 'string' || !input.telegramId.trim() || input.telegramId.length > 200 ||
          typeof input.fingerprint !== 'string' || !input.fingerprint.trim() || input.fingerprint.length > 200) throw new InventoryOperationError('invalid_operation_input')
      if (!Number.isSafeInteger(input.characterId) || input.characterId <= 0) throw new InventoryOperationError('invalid_character_id')
      if (input.requestId != null && (typeof input.requestId !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId.trim()))) throw new InventoryOperationError('invalid_request_id')
      if (!await owner(tx)) return respond('character_not_found', 404)
      // Required persisted evidence must be readable before constructing a provider.
      await tx.execute({ sql: 'SELECT id,operation_key,request_fingerprint,character_id FROM inventory_operation_results LIMIT 0', args: [] })
      await tx.execute({ sql: 'SELECT id,consumed_inventory_id,status FROM inventory_consumption_reservations LIMIT 0', args: [] })
      const candidate = await stock(tx)
      if (!candidate) {
        const invalid = await tx.execute({ sql: "SELECT id FROM user_inventory WHERE user_id=? AND item_type='photo_token' LIMIT 1", args: [input.telegramId] })
        return invalid.rows.length ? { kind: 'respond', status: 409, body: { error: 'invalid_inventory_item_key' } } : { kind: 'unavailable' }
      }
      return { kind: 'ready', configuration: await configuration(tx), tokenId: candidate.id, tokenKey: candidate.item_key }
    })
    if (phase.kind !== 'ready') return phase
    // No transaction/lease is held while provider modules/configuration are constructed.
    try { await input.beforeConsume() }
    catch (error) {
      // A competing request may have committed while readiness was pending/denied.
      try {
        const replay = await readClosed(existing)
        if (replay) return replay
      } catch (lookupError) { return unavailable(lookupError) }
      throw error
    }
    admitted = phase
  }

  let tx: Awaited<ReturnType<typeof db.transaction>>
  try { tx = await db.transaction('write') }
  catch (error) { if (admitted) return unavailable(error); throw error }
  let settled = false, committing = false
  const rollback = async () => {
    if (settled) return
    settled = true
    try { await tx.rollback() }
    catch { throw new Error('image_admission_rollback_uncertain') }
  }
  try {
    if (admitted) {
      const replay = await existing(tx)
      if (replay) { await rollback(); return replay }
      // Inspect schema before queries that require tables/columns possibly removed.
      if (await configuration(tx) !== admitted.configuration) {
        await rollback(); return respond('image_admission_context_changed', 503)
      }
    }
    if (!(await isInventoryOperationsEnabled(tx))) {
      await rollback()
      return admitted ? respond('image_admission_context_changed', 503) : { kind: 'disabled' }
    }
    if (admitted) {
      if (!await owner(tx)) { await rollback(); return respond('character_not_found', 404) }
      const candidate = await stock(tx)
      if (!candidate || candidate.id !== admitted.tokenId || candidate.item_key !== admitted.tokenKey) {
        await rollback(); return respond('inventory_selection_changed')
      }
    }
    const started = await startOperation(tx, {
      userId: input.telegramId, kind: 'image', requestId: input.requestId ?? null,
      fingerprint: input.fingerprint, characterId: input.characterId,
    })
    if (started.kind === 'conflict') {
      await rollback(); return { kind: 'respond', ...repetitionConflictResponse() }
    }
    if (started.kind === 'replay') {
      await rollback()
      if (started.operation.character_id !== input.characterId) return { kind: 'respond', ...repetitionConflictResponse() }
      const replay = replayForOperation(started.operation)
      return { kind: 'respond', status: replay?.status ?? 409, body: replay?.body ?? { error: 'operation_in_progress' } }
    }
    const consumed = await consumeForOperation(tx, {
      operationId: started.operation.id, userId: input.telegramId, itemType: 'photo_token',
    })
    if (consumed.kind !== 'consumed') {
      await rollback()
      if (admitted) return respond('inventory_selection_changed')
      if (consumed.kind === 'invalid_legacy') return { kind: 'respond', status: 409, body: { error: 'invalid_inventory_item_key' } }
      return { kind: 'unavailable' }
    }
    committing = true
    await tx.commit()
    settled = true
    return { kind: 'consumed', operationId: started.operation.id, itemKey: consumed.itemKey }
  } catch (error) {
    try { await rollback() }
    catch (rollbackError) { if (!committing) throw rollbackError }
    if (committing) return respond('image_operation_commit_uncertain', 503)
    if (admitted) return unavailable(error)
    throw error
  } finally { tx.close?.() }
}

/** Confirma el intento ANTES de llamar al proveedor. `false` = no invocar. */
export async function beginProviderAttempt(operationId: number): Promise<boolean> {
  const tx = await db.transaction('write')
  try {
    const started = await markProviderStarted(tx, operationId)
    await tx.commit()
    return started.kind === 'started'
  } catch (error) {
    try { await tx.rollback() } catch {}
    throw error
  }
}

export async function recordProviderFinished(operationId: number, reference?: string | null): Promise<void> {
  const tx = await db.transaction('write')
  try {
    await markProviderFinished(tx, { operationId, reference })
    await tx.commit()
  } catch (error) {
    try { await tx.rollback() } catch {}
    throw error
  }
}

export async function recordGenerated(operationId: number): Promise<void> {
  const tx = await db.transaction('write')
  try {
    await markGenerated(tx, operationId)
    await tx.commit()
  } catch (error) {
    try { await tx.rollback() } catch {}
    throw error
  }
}

export async function recordStoredImage(operationId: number, image: {
  imageUrl: string; r2Key: string; blurR2Key: string
}): Promise<void> {
  const tx = await db.transaction('write')
  try {
    await markStored(tx, { operationId, image })
    await tx.commit()
  } catch (error) {
    try { await tx.rollback() } catch {}
    throw error
  }
}

/**
 * Resuelve un fallo según el estado PERSISTIDO (nunca una variable local):
 * - Cualquier intento de proveedor registrado: revisión, sin reembolso.
 * - Sin intento: reembolso seguro y reserva resuelta.
 * Si la operación ya terminó, no hace nada.
 */
export async function resolveOperationFailure(
  operationId: number
): Promise<'review' | 'refunded' | 'final'> {
  const tx = await db.transaction('write')
  try {
    const operation = await getOperation(tx, operationId)
    if (operation.status === 'succeeded' || operation.status === 'failed') {
      await tx.rollback()
      return 'final'
    }
    if (operation.status === 'review') {
      // Ya en revisión: idempotente, sin reembolso ni nueva escritura.
      await tx.rollback()
      return 'review'
    }
    if (operation.provider_started_at !== null) {
      await markReview(tx, { operationId, reason: 'delivery_unconfirmed' })
      await tx.commit()
      return 'review'
    }
    await failOperation(tx, {
      operationId, resolutionCode: 'non_delivery_refund', externalOutcome: 'not_invoked',
    })
    await tx.commit()
    return 'refunded'
  } catch (error) {
    try { await tx.rollback() } catch {}
    throw error
  }
}

/** Publica la imagen en su propia transacción de escritura (rollback ante error). */
export async function publishPreparedImageOperation(input: ImagePublicationInput): Promise<
  | { kind: 'published'; imageId: number; offerId: number | null; messageId: number; locked: boolean }
  | { kind: 'already_published' }
> {
  const tx = await db.transaction('write')
  try {
    const result = await publishImageOperation(tx, input)
    await tx.commit()
    return result
  } catch (error) {
    try { await tx.rollback() } catch {}
    throw error
  }
}

/** Registro best-effort de entrega; nunca altera el resultado ni decide reembolsos. */
export async function recordDelivered(operationId: number): Promise<void> {
  const tx = await db.transaction('write')
  try {
    await markDelivered(tx, operationId)
    await tx.commit()
  } catch (error) {
    try { await tx.rollback() } catch {}
    throw error
  }
}

/** Read-only dispatch probe, independent of activation008. DB errors never mean absence. */
export async function hasExtendedImageOperation(input:{telegramId:string;characterId:number;requestId?:string}):Promise<boolean>{
 if(!input.requestId)return false
 const schema=await db.execute({sql:"SELECT name FROM sqlite_master WHERE type='table' AND name='multimedia_operation_details'",args:[]})
 if(!schema.rows.length)return false
 const found=await db.execute({sql:"SELECT o.id FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id WHERE o.user_id=? AND o.operation_kind='image' AND o.operation_key=?",args:[input.telegramId,input.requestId]})
 return found.rows.length>0
}
