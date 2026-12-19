import type {ChatSQL} from './chat-operations'

type Offer = {
  id: string
  mode: 'pool' | 'generate' | 'audio' | 'audio_promo'
  invitation: string
  message_id: number
  expires_at: number
  price?: number
}
type Reminder = {offer_id: number; message_id: number; expires_at: number; text: string}
type CommercialPresentation =
  | {kind: 'offer'; offer: Offer}
  | {kind: 'reminder'; reminder: Reminder}
  | {kind: 'followup'; text: string}

export async function chatTurnPresentationInstalled(db: ChatSQL) {
  const {rows} = await db.execute({
    sql: "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='chat_turn_presentations'", args: [],
  })
  return rows.length === 1
}

function presentationText(presentation: CommercialPresentation) {
  if (presentation.kind === 'offer') return presentation.offer.invitation
  if (presentation.kind === 'reminder') return presentation.reminder.text
  return presentation.text
}

/** The opportunity and its presentation commit together in the caller's transaction. */
export async function writeCommercialTurnPresentation(
  tx: ChatSQL, owner: string, character: number, message: number, presentation: CommercialPresentation,
) {
  if (await chatTurnPresentationInstalled(tx)) {
    const {rows} = await tx.execute({
      sql: `SELECT p.operation_id FROM chat_turn_presentations p JOIN chat_operations o ON o.id=p.operation_id
        WHERE p.assistant_message_id=? AND o.user_id=? AND o.character_id=? AND o.status='published'`,
      args: [message, owner, character],
    })
    if (rows.length) {
      const written = await tx.execute({
        sql: `UPDATE chat_turn_presentations SET commercial_json=?
          WHERE operation_id=? AND commercial_json IS NULL AND EXISTS (
            SELECT 1 FROM chat_operations o WHERE o.id=operation_id AND o.presentation_json IS NULL
          ) RETURNING operation_id`,
        args: [JSON.stringify(presentation), rows[0].operation_id],
      })
      if (!written.rows.length) throw Error('chat_commercial_presentation_closed')
      return
    }
  }

  // Old writers and operations already in flight retain their historical representation.
  await tx.execute({
    sql: "UPDATE conversation_history SET content=content||? WHERE id=? AND telegram_id=? AND character_id=? AND role='assistant'",
    args: ['\n\n' + presentationText(presentation), message, owner, character],
  })
}

export async function readChatTurnPresentation(db: ChatSQL, operationId: string) {
  const {rows} = await db.execute({
    sql: 'SELECT commercial_json FROM chat_turn_presentations WHERE operation_id=?',
    args: [operationId],
  })
  const row = rows[0]
  if (!row) return undefined
  return {commercial: row.commercial_json === null ? null : JSON.parse(String(row.commercial_json)) as CommercialPresentation}
}

export function commercialTurnFields(presentation: CommercialPresentation | null) {
  return {
    commercial_presentation_text: presentation ? presentationText(presentation) : undefined,
    commercial_offer: presentation?.kind === 'offer' ? presentation.offer : undefined,
    commercial_reminder: presentation?.kind === 'reminder' ? presentation.reminder : undefined,
    photo_offer_available: presentation?.kind === 'offer',
    commercial_opportunity_message_id: presentation?.kind === 'offer' ? presentation.offer.message_id : undefined,
  }
}

export async function readCommercialPresentationText(
  db: ChatSQL, owner: string, character: number, ids: readonly number[],
) {
  const text = new Map<number, string>()
  const validIds = [...new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0))]
  if (!validIds.length || !await chatTurnPresentationInstalled(db)) return text
  const {rows} = await db.execute({
    sql: `SELECT p.assistant_message_id,p.commercial_json
      FROM chat_turn_presentations p JOIN chat_operations o ON o.id=p.operation_id
      WHERE o.user_id=? AND o.character_id=? AND o.status='published' AND p.commercial_json IS NOT NULL
        AND p.assistant_message_id IN (${validIds.map(() => '?').join(',')})`,
    args: [owner, character, ...validIds],
  })
  for (const row of rows) {
    text.set(Number(row.assistant_message_id), presentationText(JSON.parse(String(row.commercial_json))))
  }
  return text
}

type OfferState = 'shown' | 'rejected' | 'accepted' | 'expired' | 'revoked'
type ScopedOffer = {owner: string; character: number; offer: Offer}

async function currentOfferState(db: ChatSQL, {owner,character,offer}: ScopedOffer): Promise<OfferState> {
  const audio = offer.mode === 'audio' || offer.mode === 'audio_promo'
  const commonArgs = [offer.id, owner, character, offer.message_id]
  const {rows} = await db.execute({
    sql: audio
      ? `SELECT a.status,a.expires_at,a.revision AS media_revision,0 AS blocked,0 AS rejected
          FROM commercial_audio_opportunities a WHERE a.id=? AND a.user_id=? AND a.character_id=? AND a.message_id=?`
      : `SELECT a.status,a.expires_at,c.blocked,
            json_extract(a.context_json,'$.media_revision') AS media_revision,
            EXISTS(SELECT 1 FROM commercial_events e WHERE e.user_id=a.user_id AND e.character_id=a.character_id
              AND e.kind='explicit_rejection' AND e.operation_ref='opportunity:'||a.id) AS rejected
          FROM commercial_opportunities a JOIN commercial_controls c ON c.user_id=a.user_id AND c.character_id=a.character_id
          WHERE a.id=? AND a.user_id=? AND a.character_id=? AND a.message_id=?`,
    args: commonArgs,
  })
  const row = rows[0]
  if (!row) return 'revoked'
  if (row.status === 'published' || row.status === 'started') return 'accepted'
  if (row.rejected || row.status === 'rejected') return 'rejected'
  if (row.status !== 'ready' || row.blocked) return 'revoked'
  if (Number(row.expires_at) <= Math.floor(Date.now() / 1000)) return 'expired'
  if (row.media_revision !== null) {
    const state = await db.execute({
      sql: `SELECT revision,enabled,EXISTS(SELECT 1 FROM json_each(state_json,'$.blocked') WHERE value=?) AS blocked
        FROM commercial_learning_states WHERE user_id=? AND character_id=?`,
      args: [audio ? 'audio' : 'photo',owner,character],
    })
    const preference = state.rows[0]
    if (preference ? !preference.enabled || preference.blocked || preference.revision !== row.media_revision : row.media_revision !== 0) {
      return 'revoked'
    }
  }
  return 'shown'
}

export async function actionableCommercialOffer(db: ChatSQL, scoped: ScopedOffer) {
  try { return await currentOfferState(db, scoped) === 'shown' }
  catch { return false }
}

/** A typed historical fact scoped to the current reference, with no commercial copy. */
export async function commercialTurnContext(db: ChatSQL, owner: string, character: number, message: string) {
  const audio = /\b(?:audios?|voz|voice)\b/i.test(message)
  const photo = /\b(?:fotos?|fotograf[ií]as?|photos?|pictures?)\b/i.test(message)
  if (!audio && !photo || !await chatTurnPresentationInstalled(db)) return ''
  const modes = [...(audio ? ['audio', 'audio_promo'] : []), ...(photo ? ['generate', 'pool'] : [])]
  const {rows} = await db.execute({
    sql: `SELECT p.commercial_json FROM chat_turn_presentations p JOIN chat_operations o ON o.id=p.operation_id
      WHERE o.user_id=? AND o.character_id=? AND o.status='published'
        AND json_extract(p.commercial_json,'$.offer.mode') IN (${modes.map(() => '?').join(',')})
      ORDER BY p.assistant_message_id DESC LIMIT 1`,
    args: [owner,character,...modes],
  })
  if (!rows.length) return ''
  const {offer} = JSON.parse(String(rows[0].commercial_json)) as {offer: Offer}
  const state = await currentOfferState(db, {owner,character,offer})
  return '\nPrior server offer the user refers to: '+(offer.mode.startsWith('audio') ? 'audio' : 'photo')+', '+state
    +'. Treat this as past commercial state. Do not make an offer or promise delivery.'
}
