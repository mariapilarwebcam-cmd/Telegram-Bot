import {audioRequest} from './audio-preparation-protocol'
import { db } from '@/lib/turso'
import { buildRequestFingerprint, startOperation, consumeForOperation, findOperation,
  getOperation, failOperation, markReview, markProviderStarted, markProviderFinished, markGenerated, markStored,
  type InventoryOperationTx } from '@/lib/inventory-operations'
import { isInventoryOperationsEnabled, replayForOperation, repetitionConflictResponse,
  publishAudioOperation, resolveOperationFailure, type HttpResponse } from '@/lib/inventory-operations-http'
import { generateShortAudioLine, generateAudio } from '@/lib/ai'
import { audioStorageReady, storeAudio } from '@/lib/audio-storage'

type Snapshot = { messages: Array<{role: string; content: string}>; prompt: string;
  presentationLevel?: number; level: number; lang: 'es' | 'en'; gender: 'male' | 'female' }
type Input = { telegramId: string; characterId: number; requestId?: string; fingerprint: string }
export function audioContext(body: any): Snapshot['messages'] {
  let context: Snapshot['messages'] = []
  if (Array.isArray(body.recent_messages) && body.recent_messages.length) {
    context = body.recent_messages.filter((m: any) => m && typeof m.content === 'string' &&
      m.content.trim() && (m.role === 'user' || m.role === 'assistant')).slice(-3)
      .map((m: any) => ({role: m.role, content: m.content.slice(0,600)}))
  } else if (typeof body.text === 'string' && body.text.trim()) {
    context = [{role: 'assistant', content: body.text.slice(0,600)}]
  }
  return context.length ? context : [{role: 'user', content: '...'}]
}
export function audioFingerprint(characterId: number, body: any): string {
  const request=audioRequest(body)
  if(body.commercial_opportunity_id!==undefined){if(typeof body.commercial_opportunity_id!=='string'||!/^[a-f0-9-]{36}$/i.test(body.commercial_opportunity_id))throw Error('audio_request_invalid');return buildRequestFingerprint(['audio-commercial-v1',characterId,body.audio_token_only===true,audioContext(body),request??null,body.commercial_opportunity_id])}
  return request?buildRequestFingerprint(['audio-intent-v2',characterId,body.audio_token_only===true,audioContext(body),request]):buildRequestFingerprint(['audio-intent-v1', characterId, body.audio_token_only===true, audioContext(body)])
}
async function write<T>(work: (tx: InventoryOperationTx) => Promise<T>): Promise<T> {
  const tx = await db.transaction('write')
  try { const value = await work(tx); await tx.commit(); return value }
  catch(error) { try { await tx.rollback() } catch {} ; throw error }
}
async function audioReply(tx: InventoryOperationTx, operationId: number): Promise<HttpResponse> {
  const row = await getOperation(tx, operationId)
  const result = replayForOperation(row)!
  if (row.status === 'succeeded') {
    const detail = await tx.execute({sql: 'SELECT * FROM inventory_audio_details WHERE operation_id = ?', args:[operationId]})
    const d = detail.rows[0]
    if (!d || !result.body.audio_url) throw new Error('audio_result_unavailable')
    const snapshot = JSON.parse(String(d.snapshot_json))
    Object.assign(result.body, {audio_text:d.phrase_text, emotion:d.emotion,
      level:snapshot.level, cost:0, free_token_used:true, vip_token_used:false})
  }
  return {status:result.status,body:{...result.body, idempotency_scope:'audio_token_only'}}
}
export async function lookupAudio(input: Input): Promise<HttpResponse | null> {
  if (!input.requestId) return null
  const tx = await db.transaction('read')
  try {
    const row = await findOperation(tx,input.telegramId,'audio',input.requestId)
    if (!row) return null
    if (row.character_id !== input.characterId || row.request_fingerprint !== input.fingerprint) return repetitionConflictResponse()
    const owner=await tx.execute({sql:'SELECT id FROM user_characters WHERE id=? AND telegram_id=?',args:[input.characterId,input.telegramId]})
    if(!owner.rows.length)return {status:403,body:{error:'character_not_owned'}}
    return await audioReply(tx,row.id)
  } finally { await tx.rollback() }
}
export async function prepareAudio(input: Input & {snapshot: Snapshot}): Promise<
  {kind:'disabled'|'unavailable'} | {kind:'respond';result:HttpResponse} | {kind:'prepared';id:number}
> {
  return write(async tx => {
    if (!(await isInventoryOperationsEnabled(tx))) return {kind:'disabled'}
    // Recheck identity under the write lock BEFORE looking at stock. Another
    // request may just have reserved the last token with this same ID.
    if(input.requestId) {
      const existing=await findOperation(tx,input.telegramId,'audio',input.requestId)
      if(existing) return {kind:'respond',result:
        existing.character_id===input.characterId && existing.request_fingerprint===input.fingerprint
          ? await audioReply(tx,existing.id) : repetitionConflictResponse()}
    }
    const stock = await tx.execute({sql:"SELECT id FROM user_inventory WHERE user_id=? AND item_type='audio_token' LIMIT 1",args:[input.telegramId]})
    if (!stock.rows.length) return {kind:'unavailable'}
    // Fail closed before consuming if 012 or storage is absent.
    await tx.execute({sql:'SELECT operation_id FROM inventory_audio_details LIMIT 1',args:[]})
    if (!audioStorageReady()) return {kind:'respond',result:{status:503,body:{error:'audio_storage_unavailable'}}}
    const started = await startOperation(tx,{userId:input.telegramId,kind:'audio',
      requestId:input.requestId, fingerprint:input.fingerprint,characterId:input.characterId})
    if (started.kind === 'conflict') return {kind:'respond',result:repetitionConflictResponse()}
    if (started.kind === 'replay') {
      if (started.operation.character_id !== input.characterId) return {kind:'respond',result:repetitionConflictResponse()}
      return {kind:'respond',result:await audioReply(tx,started.operation.id)}
    }
    const id = started.operation.id
    const consumed = await consumeForOperation(tx,{operationId:id,userId:input.telegramId,itemType:'audio_token'})
    if (consumed.kind !== 'consumed') {
      // No economic effects: remove ONLY this newly created, unreserved operation.
      await tx.execute({sql:'DELETE FROM inventory_operation_results WHERE id = ? AND inventory_reservation_id IS NULL',args:[id]})
      return consumed.kind === 'invalid_legacy'
        ? {kind:'respond',result:{status:409,body:{error:'invalid_inventory_item_key'}}}
        : {kind:'unavailable'}
    }
    await tx.execute({sql:'INSERT INTO inventory_audio_details (operation_id,snapshot_json) VALUES (?,?)',
      args:[id,JSON.stringify(input.snapshot)]})
    return {kind:'prepared',id}
  })
}
async function publishStored(tx: InventoryOperationTx, id: number): Promise<void> {
  const row = await getOperation(tx,id)
  if (row.status !== 'pending' || row.stored_at === null || !row.audio_r2_key) return
  if(row.audio_r2_key !== 'private-audio/v1/operations/' + row.id + '.wav') throw new Error('private_audio_import_required')
  const detail = await tx.execute({sql:'SELECT phrase_text,phrase_state,tts_state FROM inventory_audio_details WHERE operation_id = ?',args:[id]})
  const d=detail.rows[0]
  if (!d || d.phrase_state!=='finished' || d.tts_state!=='finished' ||
      typeof d.phrase_text!=='string' || !d.phrase_text.trim() ||
      row.provider_started_at===null || row.provider_finished_at===null ||
      row.generated_at===null) throw new Error('audio_publication_evidence_incomplete')
  const url=replayForOperation({...row,status:'succeeded'})!.body.audio_url
  if(typeof url!=='string'||!url.startsWith('/api/audio-operations/content?operation_id='))throw new Error('audio_url_unavailable')
  // Store transcript, never raw HTML/URL from user input.
  await publishAudioOperation(tx,{operationId:id,telegramId:row.user_id,characterId:row.character_id!,
    audioR2Key:row.audio_r2_key,messageContent:String(detail.rows[0].phrase_text).replace(/\[\[audio:[^\]]*\]\]/g,'') + '\n\n[[audio:' + url + ']]'})
}
export async function executeAudio(id: number): Promise<HttpResponse> {
  let initialAudio: string | undefined
  try {
    const snapshot = await write(async tx => {
      const result = await markProviderStarted(tx,id)
      if (result.kind !== 'started') return null
      const detail = await tx.execute({sql:'SELECT snapshot_json FROM inventory_audio_details WHERE operation_id = ?',args:[id]})
      if (!detail.rows[0]) throw new Error('audio_details_missing')
      await tx.execute({sql:"UPDATE inventory_audio_details SET phrase_state = 'started' WHERE operation_id = ?",args:[id]})
      return JSON.parse(String(detail.rows[0].snapshot_json)) as Snapshot
    })
    if (snapshot) {
      const signal = AbortSignal.timeout(45000)
      const phrase = await generateShortAudioLine(snapshot.messages,snapshot.prompt,snapshot.lang,snapshot.presentationLevel??snapshot.level,signal)
      if (!phrase.text?.trim() || !Number.isFinite(phrase.exaggeration) ||
          phrase.exaggeration < 0 || phrase.exaggeration > 1) throw new Error('invalid_phrase')
      await write(async tx => {
        const row = await getOperation(tx,id)
        if (row.status !== 'pending') throw new Error('audio_not_pending')
        await tx.execute({sql:"UPDATE inventory_audio_details SET phrase_state='finished',phrase_text=?,emotion=?,exaggeration=?,tts_state='started' WHERE operation_id=? AND phrase_state='started'",
          args:[phrase.text,phrase.emotion,phrase.exaggeration,id]})
      })
      signal.throwIfAborted()
      const data = await generateAudio(phrase.text,snapshot.gender,snapshot.lang,phrase.exaggeration,signal)
      await write(async tx => {
        await markProviderFinished(tx,{operationId:id})
        await markGenerated(tx,id)
        await tx.execute({sql:"UPDATE inventory_audio_details SET tts_state='finished' WHERE operation_id=?",args:[id]})
      })
      const stored = await storeAudio(id,data,signal)
      initialAudio = stored.base64
      await write(tx=>markStored(tx,{operationId:id,audio:{audioR2Key:stored.key}}))
      await write(tx=>publishStored(tx,id))
    }
  } catch {
    // A stored result can be published on reconciliation without repeating a provider.
    try {
      await write(async tx => {
        const row = await getOperation(tx,id)
        if (row.stored_at !== null && row.status === 'pending') await publishStored(tx,id)
      })
    } catch { /* Keep persisted evidence; reconciliation can retry SQL publication. */ }
    const read = await db.transaction('read')
    let recover = false
    try { const row=await getOperation(read,id); recover=row.status==='pending' && row.stored_at===null }
    finally { await read.rollback() }
    if (recover) { try { await resolveOperationFailure(id) } catch { /* Preserve pending for reconciliation. */ } }
  }
  const tx = await db.transaction('read')
  try {
    const result = await audioReply(tx,id)
    if (result.status === 200 && initialAudio) { result.body.replay=false; result.body.audio=initialAudio } // old clients, first response only
    return result
  } finally { await tx.rollback() }
}
export async function reconcileAudio(input: Omit<Input,'fingerprint'>): Promise<HttpResponse> {
  return write(async tx => {
    const row = await findOperation(tx,input.telegramId,'audio',input.requestId!)
    if (!row) return {status:409,body:{error:'operation_unknown',idempotency_scope:'audio_token_only',retry_safe:false}}
    if (row.character_id !== input.characterId) return repetitionConflictResponse()
    const owner=await tx.execute({sql:'SELECT id FROM user_characters WHERE id=? AND telegram_id=?',args:[input.characterId,input.telegramId]})
    if (!owner.rows.length) return {status:403,body:{error:'character_not_owned'}}
    // 900s is a stale-worker fence, not economic expiry. Late workers cannot start
    // after failOperation has committed; attempts/evidence are never auto-refunded.
    const stale=await tx.execute({sql:"SELECT id FROM inventory_operation_results WHERE id=? AND created_at<=datetime('now','-900 seconds') AND (claim_token IS NULL OR lease_until<=unixepoch())",args:[row.id]})
    if(row.status==='pending' && row.stored_at===null && stale.rows.length) {
      const d=await tx.execute({sql:'SELECT phrase_state,tts_state FROM inventory_audio_details WHERE operation_id=?',args:[row.id]})
      if(row.provider_started_at===null && row.provider_attempt_id===null &&
        row.provider_reference===null && row.provider_finished_at===null &&
        row.generated_at===null && row.audio_r2_key===null && row.audio_message_id===null &&
        row.published_at===null && d.rows[0]?.phrase_state==='queued' && d.rows[0]?.tts_state==='queued') {
        await failOperation(tx,{operationId:row.id,resolutionCode:'non_delivery_refund',externalOutcome:'not_invoked'})
      } else await markReview(tx,{operationId:row.id,reason:'provider_outcome_unknown'})
    }
    // Only SQL publication of a known stored result; never re-invoke a provider.
    await publishStored(tx,row.id)
    return audioReply(tx,row.id)
  })
}

/** Read-only dispatch independent of activation008; errors never mean absence. */
export async function hasExtendedAudioOperation(input:{telegramId:string;characterId:number;requestId?:string}):Promise<boolean>{
 if(!input.requestId)return false
 const tx=await db.transaction('read')
 try{
  const present=await tx.execute({sql:"SELECT name FROM sqlite_master WHERE type='table' AND name='multimedia_operation_details'",args:[]})
  if(!present.rows.length)return false
  const rows=await tx.execute({sql:"SELECT o.id FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id WHERE o.user_id=? AND o.operation_kind='audio' AND o.operation_key=?",args:[input.telegramId,input.requestId]})
  return rows.rows.length>0
 }finally{await tx.rollback()}
}
