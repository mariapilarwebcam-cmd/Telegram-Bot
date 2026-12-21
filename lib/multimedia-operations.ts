import {recoveryInstalled} from './operational-recovery-schema'
import {resolutionReply} from './operational-recovery'
// BL06 infrastructure only. No route/provider integration, no activation of 008.
import { randomUUID } from 'node:crypto'
import { startOperation, consumeForOperation, getOperation, findOperation,
  type InventoryOperationTx, type InventoryItemType } from './inventory-operations'
export interface MultimediaTx extends InventoryOperationTx { prepareCommit?(): Promise<void>; commit(): Promise<void>; rollback(): Promise<void>; close?(): void }
export interface MultimediaDB extends InventoryOperationTx { transaction(mode: 'write'): Promise<MultimediaTx> }
export type MultimediaLease = { operationId: number; token: string; fence: number }
export type MultimediaPublication = { deadlineAt?:number; signal?:AbortSignal }
export const multimediaPublicationDeadlinePath='$.terms.publicationDeadlineAt'
export type MultimediaFunding = { kind: 'gems'; units: number } | { kind: 'vip_photo' | 'vip_audio' } |
  { kind: 'inventory'; itemType: InventoryItemType; itemKey?: string } | { kind: 'free' }
const sql = (tx: InventoryOperationTx, query: string, args: any[] = []) => tx.execute({ sql: query, args })
const one = async (tx: InventoryOperationTx, query: string, args: any[] = []) => (await sql(tx, query, args)).rows[0]
export const multimediaLegacyOperationsEnabled = () => process.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED === 'true'
// Validate the stored representation; never rewrite or normalize refill markers.
export function validVipPhotoCycleMarker(value: unknown, storageType: unknown): value is string {
  return (storageType === 'integer' || storageType === 'text') && typeof value === 'string' &&
    /^[1-9][0-9]*$/.test(value) && Number.isSafeInteger(Number(value)) && String(Number(value)) === value
}

async function write<T>(db: MultimediaDB, work: (tx: MultimediaTx) => Promise<T>, beforeCommit?:()=>void): Promise<T> {
  const tx = await db.transaction('write'); let committing = false
  try {
    const result = await work(tx)
    if (await one(tx, 'SELECT operation_id FROM multimedia_operation_details WHERE write_scope IS NOT NULL LIMIT 1')) throw Error('multimedia_open_permit')
    if(tx.prepareCommit)await tx.prepareCommit()
    beforeCommit?.()
    committing = true; await tx.commit(); return result
  } catch (error) {
    let rollbackFailed = false
    try { await tx.rollback() } catch { rollbackFailed = true }
    if (committing) throw new Error('multimedia_commit_uncertain', {cause:error})
    if (rollbackFailed) throw new Error('multimedia_rollback_uncertain', {cause:error})
    throw error
  } finally { tx.close?.() }
}
const required = ['multimedia_operation_details','multimedia_operation_lease','multimedia_no_replace','multimedia_initial','multimedia_identity','multimedia_lease','multimedia_evidence_once','multimedia_compensation','multimedia_manifest','multimedia_result','multimedia_no_delete','multimedia_parent_replace','multimedia_parent_delete','multimedia_parent_update','multimedia_parent_permit','multimedia_parent_evidence','multimedia_audio_insert','multimedia_audio_insert_permit','multimedia_audio_delete','multimedia_audio_update','multimedia_audio_permit','multimedia_reservation_update','multimedia_reservation_permit','multimedia_ledger_update','multimedia_ledger_delete','multimedia_ledger_replace','multimedia_snapshot','multimedia_stable_artifact','multimedia_storage_binding','multimedia_publication_binding','multimedia_exact_image_keys','multimedia_reference_binding','multimedia_no_signed_result']
export async function requireMultimediaSchema(tx: InventoryOperationTx) {
  await recoveryInstalled(tx)
  const placeholders = required.map(() => '?').join(',')
  const rows = await sql(tx, 'SELECT name FROM sqlite_master WHERE name IN (' + placeholders + ')', required)
  if (rows.rows.length !== required.length || Number((await one(tx, 'PRAGMA foreign_keys')).foreign_keys) !== 1) throw Error('multimedia_schema_unavailable')
  await sql(tx, 'SELECT charge_id FROM gem_transactions LIMIT 0')
  await sql(tx, 'SELECT snapshot_json,tts_state FROM inventory_audio_details LIMIT 0')
}
// Trusted backend inputs only. Callers select eligibility and refill in their
// economic transaction via prepare when integrated in BL07/08. No client use.
export async function reserveMultimedia(db: MultimediaDB, input: {
  owner: string; kind: 'image' | 'audio'; requestId: string; characterId: number;
  fingerprint: string; snapshot: Record<string, unknown>; funding: MultimediaFunding;
  requireInactiveScope?:boolean;
  publicationDeadlineAt?:number;
  prepare?: (tx: MultimediaTx) => Promise<{funding: MultimediaFunding; snapshot: Record<string, unknown>}>;
  onReserved?: (tx: MultimediaTx, operationId: number) => Promise<void>
}) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId)) throw Error('invalid_request_id')
  return write(db, async tx => {
    await requireMultimediaSchema(tx)
    const started = await startOperation(tx, {userId:input.owner, kind:input.kind, requestId:input.requestId,
      characterId:input.characterId, fingerprint:input.fingerprint})
    if (started.kind === 'conflict') throw Error('idempotency_conflict')
    if (started.operation.character_id !== input.characterId) throw Error('idempotency_conflict')
    // Never upgrade, recharge or rebuild snapshots of an existing operation.
    if (started.kind === 'replay') return {replay:true, operation:started.operation}
    const deadline=input.publicationDeadlineAt
    if(deadline!==undefined&&(!Number.isSafeInteger(deadline)||Date.now()>=deadline))throw Error('operation_deadline_exceeded')
    if(input.requireInactiveScope&&await one(tx,"SELECT 1 FROM sqlite_schema WHERE name='recovery_resolutions'")&&await one(tx,`SELECT 1 FROM inventory_operation_results o
      JOIN multimedia_operation_details d ON d.operation_id=o.id
      WHERE o.user_id=? AND o.character_id=? AND o.operation_kind=? AND o.operation_source='client'
      AND o.status='pending' AND d.lease_until>unixepoch()
      AND COALESCE(json_extract(d.snapshot_json,'${multimediaPublicationDeadlinePath}')>?,1)
      AND NOT EXISTS(SELECT 1 FROM recovery_resolutions r WHERE r.operation_id=o.id) LIMIT 1`,
      [input.owner,input.characterId,input.kind,Date.now()]))throw Error('media_generation_active')
    const selected = input.prepare ? await input.prepare(tx) : {funding:input.funding,snapshot:input.snapshot}
    const id = started.operation.id, f = selected.funding
    if (!(await one(tx, 'SELECT id FROM user_characters WHERE id=? AND telegram_id=?', [input.characterId,input.owner]))) throw Error('character_not_owned')
    let units = f.kind === 'free' ? 0 : f.kind === 'gems' ? f.units : 1
    if (!Number.isSafeInteger(units) || units < 0 || (f.kind === 'gems' && units === 0)) throw Error('invalid_funding_units')
    let reservation: number | null = null, debit: number | null = null, marker: string | null = null
    let before: number | null = null, after: number | null = null
    if (f.kind === 'inventory') {
      const consumed = await consumeForOperation(tx,{operationId:id,userId:input.owner,itemType:f.itemType,itemKey:f.itemKey})
      if (consumed.kind !== 'consumed') throw Error('inventory_' + consumed.kind)
      reservation = consumed.reservationId
    } else if (f.kind === 'gems') {
      if (!(await one(tx, 'UPDATE users SET purchased_gems=purchased_gems-?,gems=gems-? WHERE telegram_id=? AND purchased_gems>=? RETURNING telegram_id',[units,units,input.owner,units]))) throw Error('insufficient_gems')
      const ledger = await sql(tx, 'INSERT INTO gem_transactions(telegram_id,amount,transaction_type,description,charge_id) VALUES(?,?,?,?,?) RETURNING id',
        [input.owner,-units,input.kind === 'image' ? 'image' : 'audio','Multimedia operation '+id,'multimedia:v1:'+id+':debit'])
      debit = Number(ledger.rows[0].id)
    } else if (f.kind === 'vip_photo' || f.kind === 'vip_audio') {
      if ((f.kind === 'vip_photo') !== (input.kind === 'image')) throw Error('funding_kind_mismatch')
      const balance = f.kind === 'vip_photo' ? 'photo_tokens' : 'audio_tokens'
      const cycle = f.kind === 'vip_photo' ? 'photo_tokens_at' : 'audio_last_refill_at'
      const user = await one(tx, 'SELECT '+balance+' AS balance,CAST('+cycle+' AS TEXT) AS marker,typeof('+cycle+') AS marker_type FROM users WHERE telegram_id=?',[input.owner])
      if (!user || !Number.isSafeInteger(user.balance) || user.balance < 1 || user.balance > 5 || typeof user.marker !== 'string' || !user.marker) throw Error('vip_quota_unavailable')
      if (f.kind === 'vip_photo' ? !validVipPhotoCycleMarker(user.marker,user.marker_type) : !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(user.marker) || !Number.isFinite(Date.parse(user.marker+'Z')) || new Date(user.marker+'Z').toISOString().slice(0,19).replace('T',' ') !== user.marker) throw Error('vip_cycle_unavailable')
      before = user.balance; after = user.balance-1; marker = user.marker
      const changed = await sql(tx, 'UPDATE users SET '+balance+'='+balance+'-1 WHERE telegram_id=? AND '+balance+'=? AND CAST('+cycle+' AS TEXT)=?', [input.owner,before,marker])
      if (changed.rowsAffected !== 1) throw Error('vip_quota_conflict')
    }
    const terms=deadline===undefined?selected.snapshot:{...selected.snapshot,publicationDeadlineAt:deadline}
    const snapshot = JSON.stringify({version:1,owner:input.owner,kind:input.kind,requestId:input.requestId,
      characterId:input.characterId,fingerprint:input.fingerprint,terms,funding:{kind:f.kind,units}})
    await sql(tx, 'INSERT INTO multimedia_operation_details(operation_id,contract_version,snapshot_json,funding_kind,units,inventory_reservation_id,debit_ledger_id,vip_cycle_marker,vip_before,vip_after) VALUES(?,1,?,?,?,?,?,?,?,?)',
      [id,snapshot,f.kind,units,reservation,debit,marker,before,after])
    await input.onReserved?.(tx,id)
    return {replay:false,operation:await getOperation(tx,id)}
  })
}
export async function acquireMultimediaLease(db: MultimediaDB, operationId: number, seconds = 60): Promise<MultimediaLease | null> {
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 300) throw Error('invalid_lease_duration')
  return write(db, async tx => {
    await requireMultimediaSchema(tx)
    const token = randomUUID()
    const claimed = await one(tx, "UPDATE multimedia_operation_details SET lease_token=?,fence=fence+1,lease_until=unixepoch()+? WHERE operation_id=? AND COALESCE(lease_until,0)<=unixepoch() AND write_scope IS NULL AND EXISTS(SELECT 1 FROM inventory_operation_results o WHERE o.id=operation_id AND o.status IN('pending','review')) RETURNING fence",[token,seconds,operationId])
    return claimed ? {operationId,token,fence:Number(claimed.fence)} : null
  })
}
async function assertLease(tx: InventoryOperationTx, lease: MultimediaLease) {
  const d = await one(tx, 'SELECT * FROM multimedia_operation_details WHERE operation_id=? AND lease_token=? AND fence=? AND lease_until>unixepoch()', [lease.operationId,lease.token,lease.fence])
  if (!d) throw Error('multimedia_lease_lost')
  return d
}
export async function renewMultimediaLease(db: MultimediaDB, lease: MultimediaLease, seconds = 60) {
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 300) throw Error('invalid_lease_duration')
  return write(db, async tx => {
    await requireMultimediaSchema(tx)
    await assertLease(tx,lease)
    await sql(tx, 'UPDATE multimedia_operation_details SET lease_until=unixepoch()+? WHERE operation_id=? AND lease_token=? AND fence=? AND lease_until>unixepoch()', [seconds,lease.operationId,lease.token,lease.fence])
    await assertLease(tx,lease)
  })
}
export async function withMultimediaLease<T>(db: MultimediaDB, lease: MultimediaLease,
  work: (tx: MultimediaTx, permit: <R>(scope: 'operation' | 'audio' | 'inventory', action: () => Promise<R>) => Promise<R>) => Promise<T>,
  publication?:MultimediaPublication) {
  let checkPublication:(()=>void)|undefined
  return write(db, async tx => {
    await requireMultimediaSchema(tx)
    const detail=await assertLease(tx,lease)
    if(publication){
      const stored=JSON.parse(String(detail.snapshot_json)).terms?.publicationDeadlineAt
      if(stored!==undefined&&!Number.isSafeInteger(stored))throw Error('invalid_operation_deadline')
      const deadlineAt=Math.min(stored??Infinity,publication.deadlineAt??Infinity)
      checkPublication=()=>{
        if(publication.signal?.aborted||Date.now()>=deadlineAt)throw Error('operation_deadline_exceeded')
      }
      checkPublication()
    }
    const permit = async <R>(scope: 'operation' | 'audio' | 'inventory', action: () => Promise<R>): Promise<R> => {
      await assertLease(tx,lease)
      const opened = await sql(tx, 'UPDATE multimedia_operation_details SET write_scope=? WHERE operation_id=? AND lease_token=? AND fence=? AND lease_until>unixepoch() AND write_scope IS NULL',[scope,lease.operationId,lease.token,lease.fence])
      if (opened.rowsAffected !== 1) throw Error('multimedia_permit_unavailable')
      const result = await action()
      if ((await one(tx, 'SELECT write_scope FROM multimedia_operation_details WHERE operation_id=?',[lease.operationId])).write_scope !== null) throw Error('multimedia_permit_unused')
      return result
    }
    const result = await work(tx,permit)
    checkPublication?.()
    const checked = await one(tx, 'SELECT d.compensated_at,d.result_json,o.status,o.refunded FROM multimedia_operation_details d JOIN inventory_operation_results o ON o.id=d.operation_id WHERE d.operation_id=?',[lease.operationId])
    if ((checked.compensated_at !== null && (checked.status !== 'failed' || checked.refunded !== 1)) || (checked.result_json !== null && checked.status !== 'succeeded')) throw Error('multimedia_incomplete_closure')
    await assertLease(tx,lease)
    return result
  },()=>checkPublication?.())
}
export async function compensateMultimedia(db: MultimediaDB, lease: MultimediaLease): Promise<'compensated' | 'review' | 'final'> {
  return withMultimediaLease(db,lease,async (tx,permit) => {
    const o = await getOperation(tx,lease.operationId)
    const d = await assertLease(tx,lease)
    if (o.status === 'succeeded' || o.status === 'failed') return 'final'
    if (o.status === 'review') return 'review' // no administrative review bypass
    const review = async () => {await permit('operation',()=>sql(tx,"UPDATE inventory_operation_results SET status='review',review_reason='operator_review' WHERE id=?",[o.id])); return 'review' as const}
    if (o.provider_started_at !== null || o.provider_attempt_id !== null || o.provider_reference !== null || o.provider_finished_at !== null || o.generated_at !== null || o.stored_at !== null || o.published_at !== null || d.funding_kind === 'free') return review()
    let ledger: number | null = null, before: number | null = null, after: number | null = null
    if (d.funding_kind === 'gems') {
      await sql(tx,'UPDATE users SET purchased_gems=purchased_gems+?,gems=gems+? WHERE telegram_id=?',[d.units,d.units,o.user_id]).then(r=>{if(r.rowsAffected!==1)throw Error('refund_user_missing')})
      ledger = Number((await one(tx,"INSERT INTO gem_transactions(telegram_id,amount,transaction_type,description,charge_id) VALUES(?,?,'refund',?,?) RETURNING id",[o.user_id,d.units,'Multimedia compensation '+o.id,'multimedia:v1:'+o.id+':compensation'])).id)
    } else if (d.funding_kind === 'inventory') {
      const r = await one(tx,"SELECT * FROM inventory_consumption_reservations WHERE id=? AND status='pending'",[d.inventory_reservation_id])
      if (!r) throw Error('reservation_not_pending')
      const restored = await one(tx, 'INSERT INTO user_inventory(user_id,item_type,item_key) VALUES(?,?,?) RETURNING id',[r.user_id,r.item_type,r.item_key])
      await permit('inventory',()=>sql(tx,"UPDATE inventory_consumption_reservations SET status='refunded',refunded_inventory_id=?,resolved_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'",[restored.id,r.id]))
    } else {
      const balance = d.funding_kind === 'vip_photo' ? 'photo_tokens' : 'audio_tokens'
      const cycle = d.funding_kind === 'vip_photo' ? 'photo_tokens_at' : 'audio_last_refill_at'
      const user = await one(tx,'SELECT '+balance+' AS balance,CAST('+cycle+' AS TEXT) AS marker,typeof('+cycle+') AS marker_type FROM users WHERE telegram_id=?',[o.user_id])
      if (!user || user.marker !== d.vip_cycle_marker || (d.funding_kind === 'vip_photo' && !validVipPhotoCycleMarker(user.marker,user.marker_type)) || !Number.isSafeInteger(user.balance) || user.balance < 0 || user.balance >= 5) return review()
      before = user.balance; after = user.balance+1
      const changed = await sql(tx, 'UPDATE users SET '+balance+'='+balance+'+1 WHERE telegram_id=? AND '+balance+'=? AND CAST('+cycle+' AS TEXT)=?', [o.user_id,before,d.vip_cycle_marker])
      if (changed.rowsAffected !== 1) throw Error('vip_compensation_conflict')
    }
    await sql(tx,'UPDATE multimedia_operation_details SET compensated_at=unixepoch(),compensation_ledger_id=?,compensation_vip_before=?,compensation_vip_after=? WHERE operation_id=?',[ledger,before,after,o.id])
    await permit('operation',()=>sql(tx,"UPDATE inventory_operation_results SET status='failed',refunded=1,resolution_code='non_delivery_refund',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'",[o.id]))
    return 'compensated'
  })
}
export async function readMultimediaIntent(db: InventoryOperationTx, owner: string, kind: 'image' | 'audio', requestId: string) {
  return findOperation(db,owner,kind,requestId)
}

// Adapts the existing publication/reservation functions without changing them.
// Each guarded statement gets its own one-use permit; reads remain unchanged.
export function multimediaPublicationTx(tx: MultimediaTx,
  permit: <R>(scope: 'operation' | 'audio' | 'inventory', action: () => Promise<R>) => Promise<R>,
  beforePermit?:()=>void): InventoryOperationTx {
  return {execute(input) {
    const statement = input.sql.trim()
    const scope = /^UPDATE\s+inventory_operation_results\b/i.test(statement) ? 'operation' :
      /^UPDATE\s+inventory_consumption_reservations\b/i.test(statement) ? 'inventory' :
      /^(?:UPDATE\s+|INSERT\s+INTO\s+)inventory_audio_details\b/i.test(statement) ? 'audio' : null
    return scope ? permit(scope,()=>{beforePermit?.();return tx.execute(input)}) : tx.execute(input)
  }}
}

// Optional 021 adapter only. No legacy route is switched to this contract here.
export async function requireMultimediaCompatibility(tx: InventoryOperationTx) {
  await requireMultimediaSchema(tx)
  const objects = await sql(tx, "SELECT name FROM sqlite_master WHERE name IN ('multimedia_contract_versions','multimedia_locked_publication')")
  if (objects.rows.length !== 2 || !(await one(tx, 'SELECT version FROM multimedia_contract_versions WHERE version=21'))) throw Error('multimedia_compatibility_unavailable')
}
export async function closeFreeMultimediaFailure(db: MultimediaDB, lease: MultimediaLease): Promise<'closed' | 'review' | 'final'> {
  return withMultimediaLease(db,lease,async (tx,permit) => {
    await requireMultimediaCompatibility(tx)
    const d = await assertLease(tx,lease),o = await getOperation(tx,lease.operationId)
    if (d.funding_kind !== 'free' || d.units !== 0) throw Error('multimedia_not_free')
    if (o.status === 'succeeded' || o.status === 'failed') return 'final'
    if (o.status === 'review') return 'review'
    const evidence = [o.provider_started_at,o.provider_attempt_id,o.provider_reference,o.provider_finished_at,
      o.generated_at,o.stored_at,o.published_at,o.delivered_at,o.image_id,o.message_id,o.offer_id,
      o.image_url,o.r2_key,o.blur_r2_key,o.audio_message_id,o.audio_r2_key,o.locked,
      d.artifact_manifest_json,d.result_json]
    if (evidence.some(value=>value !== null)) {
      await permit('operation',()=>sql(tx,"UPDATE inventory_operation_results SET status='review',review_reason='operator_review' WHERE id=? AND status='pending'",[o.id]))
      return 'review'
    }
    await permit('operation',()=>sql(tx,"UPDATE inventory_operation_results SET status='failed',refunded=0,resolution_code='non_delivery_refund',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'",[o.id]))
    return 'closed'
  })
}
// Private result is backend-only evidence; never return it directly from an HTTP route.
export async function readPrivateMultimediaResult(db: InventoryOperationTx, owner: string, kind: 'image' | 'audio', requestId: string) {
  const row = await one(db, 'SELECT o.*,d.result_json FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id WHERE o.user_id=? AND o.operation_kind=? AND o.operation_key=?',[owner,kind,requestId])
  return row ? {operation:row, result:row.result_json === null ? null : JSON.parse(String(row.result_json)) as Record<string,unknown>} : null
}
// Whitelist projection: private JSON, keys and the locked original never enter a DTO.
export async function readPublicMultimediaReplay(db: InventoryOperationTx, owner: string, kind: 'image' | 'audio', requestId: string) {
 const resolved=await resolutionReply(db,owner,kind,requestId);if(resolved)return resolved

  const found = await readPrivateMultimediaResult(db,owner,kind,requestId)
  if (!found) return {status:409,body:{error:'operation_unknown',retry_safe:false}}
  const {operation:o,result:r} = found
  if (o.status !== 'succeeded') return {status:409,body:{error:o.status === 'failed' ? 'operation_failed' : o.status === 'review' ? 'operation_under_review' : 'operation_in_progress',refunded:o.refunded === 1}}
  if (!r || r.message_id !== (kind === 'image' ? o.message_id : o.audio_message_id)) throw Error('multimedia_result_inconsistent')
  const body: Record<string,unknown> = {replay:true,message_id:r.message_id}
  if (kind === 'image') {
    body.is_locked = o.locked === 1
    if (o.locked === 1) {
      const preview = String(o.image_url).replace('&variant=original','&variant=preview')
      const offer = await one(db, "SELECT id,price_gems FROM photo_offers WHERE id=? AND user_id=? AND character_id=? AND image_id=? AND state IN ('locked','unlocked')",[o.offer_id,owner,o.character_id,o.image_id])
      if (!offer || r.offer_id !== offer.id || r.blur_url !== preview || r.offer_price_gems !== offer.price_gems) throw Error('multimedia_offer_inconsistent')
      body.offer_id=offer.id;body.blur_url=preview;body.offer_price_gems=offer.price_gems
    } else {
      if (r.image_url !== o.image_url) throw Error('multimedia_result_inconsistent')
      body.image_url=o.image_url;body.offer_id=null
    }
    if (['generated','pool','r2_static'].includes(String(r.source))) body.source=r.source
  } else {
    const reference='/api/audio-operations/content?operation_id='+o.id
    if (r.audio_url !== reference) throw Error('multimedia_result_inconsistent')
    body.audio_url=reference
  }
  return {status:200,body}
}