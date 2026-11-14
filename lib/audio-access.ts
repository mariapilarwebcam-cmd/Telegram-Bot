import { db } from '@/lib/turso'

// Internal object keys are never accepted from a caller or serialized to the client.
export function privateAudioKey(operationId: number): string {
  if (!Number.isSafeInteger(operationId) || operationId <= 0) throw new Error('invalid_operation_id')
  return 'private-audio/v1/operations/' + operationId + '.wav'
}
export async function ownedAudioKey(input: {
  telegramId: string; operationId?: number; messageId?: number
}): Promise<string | null> {
  const tx = await db.transaction('read')
  try {
    const result = await tx.execute({
      sql: `SELECT o.id,o.audio_r2_key FROM inventory_operation_results o
        JOIN conversation_history m ON m.id=o.audio_message_id
          AND m.telegram_id=o.user_id AND m.character_id=o.character_id AND m.role='assistant'
        JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id
        WHERE o.user_id=? AND o.operation_kind='audio' AND o.status='succeeded'
          AND o.refunded=0 AND o.published_at IS NOT NULL AND o.stored_at IS NOT NULL
          AND ${input.operationId !== undefined ? 'o.id=?' : 'o.audio_message_id=?'}`,
      args: [input.telegramId, input.operationId ?? input.messageId!],
    })
    const row = result.rows[0]
    if (!row || row.audio_r2_key !== privateAudioKey(Number(row.id))) return null
    return String(row.audio_r2_key)
  } finally { await tx.rollback() }
}
