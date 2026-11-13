// Etapa 3.1: utilidades HTTP y de publicaciÃ³n sobre las funciones de Fase 2.
// No modifica inventory-operations.ts ni el esquema: solo compone sus funciones
// dentro de la transacciÃ³n del llamador.
import { areInventoryLimitsActive } from '@/lib/inventory-capacity'
import { db } from '@/lib/turso'
import {
  InventoryOperationError,
  consumeForOperation,
  failOperation,
  getOperation,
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
      const blurUrl = operation.blur_r2_key ? publicUrl(operation.blur_r2_key) : null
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
    const audioUrl = operation.audio_r2_key ? publicUrl(operation.audio_r2_key) : null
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

  const published = await publishOperation(tx, {
    operationId: input.operationId,
    image: { imageId, offerId, messageId, locked },
  })
  // La comprobaciÃ³n previa y la transacciÃ³n de escritura lo hacen imposible; si
  // ocurriera, el llamador debe revertir para no duplicar artefactos.
  if (published.kind === 'already_published') throw new Error('publication_race')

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

  const published = await publishOperation(tx, {
    operationId: input.operationId,
    audio: { audioMessageId: messageId, audioR2Key: input.audioR2Key },
  })
  if (published.kind === 'already_published') throw new Error('publication_race')
  return { kind: 'published', messageId }
}

// ── Orquestación transaccional para las rutas (Etapa 3.2) ────────────────────

export type TokenImagePreparation =
  | { kind: 'disabled' }
  | { kind: 'unavailable' }
  | { kind: 'respond'; status: number; body: Record<string, unknown> }
  | { kind: 'consumed'; operationId: number; itemKey: string | null }

/**
 * Crea la operación y consume el token en UNA transacción de escritura.
 * - Desactivado: no escribe nada.
 * - Sin token: revierte también la operación (no quedan filas huérfanas).
 * - Replay/conflicto: responde sin consumir ni generar.
 */
export async function prepareTokenImageOperation(input: Readonly<{
  telegramId: string
  characterId: number
  requestId?: string
  fingerprint: string
}>): Promise<TokenImagePreparation> {
  const tx = await db.transaction('write')
  try {
    if (!(await isInventoryOperationsEnabled(tx))) {
      await tx.rollback()
      return { kind: 'disabled' }
    }
    const started = await startOperation(tx, {
      userId: input.telegramId,
      kind: 'image',
      requestId: input.requestId ?? null,
      fingerprint: input.fingerprint,
      characterId: input.characterId,
    })
    if (started.kind === 'conflict') {
      await tx.rollback()
      return { kind: 'respond', ...repetitionConflictResponse() }
    }
    if (started.kind === 'replay') {
      await tx.rollback()
      if (started.operation.character_id !== input.characterId) {
        return { kind: 'respond', ...repetitionConflictResponse() }
      }
      const replay = replayForOperation(started.operation)
      return {
        kind: 'respond',
        status: replay?.status ?? 409,
        body: replay?.body ?? { error: 'operation_in_progress' },
      }
    }
    const consumed = await consumeForOperation(tx, {
      operationId: started.operation.id, userId: input.telegramId, itemType: 'photo_token',
    })
    if (consumed.kind !== 'consumed') {
      await tx.rollback()
      return { kind: 'unavailable' }
    }
    await tx.commit()
    return { kind: 'consumed', operationId: started.operation.id, itemKey: consumed.itemKey }
  } catch (error) {
    try { await tx.rollback() } catch {}
    throw error
  }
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
