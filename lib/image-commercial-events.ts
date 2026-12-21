// Projection only: economic receipts remain authoritative. No balance/ledger writes.
import {commercialMoney} from '@/lib/commercial-events'
import type {InventoryOperationTx} from '@/lib/inventory-operations'
import type {MultimediaDB,MultimediaTx} from '@/lib/multimedia-operations'
export type ImageEventScope={owner:string;characterId:number;requestId:string}
const one=async(tx:InventoryOperationTx,sql:string,args:any[]=[]) => (await tx.execute({sql,args})).rows[0] as any
const integer=(v:unknown)=> (typeof v==='number'||typeof v==='bigint')&&Number.isSafeInteger(Number(v))
function invalid():never{throw Error('image_commercial_evidence_invalid')}

/** Only BL07 snapshots and their linked immutable receipts may produce events. */
export async function projectImageCommercialEvents(tx:InventoryOperationTx,scope:ImageEventScope):Promise<boolean>{
 if(!await one(tx,"SELECT name FROM sqlite_master WHERE type='table' AND name='multimedia_operation_details'"))return true
 const row=await one(tx,"SELECT d.*,o.user_id,o.operation_kind,o.operation_key,o.character_id,o.request_fingerprint,o.status,o.refunded,o.provider_started_at,o.provider_attempt_id,o.provider_reference,o.provider_finished_at,o.generated_at,o.stored_at,o.published_at FROM multimedia_operation_details d JOIN inventory_operation_results o ON o.id=d.operation_id WHERE o.user_id=? AND o.operation_kind='image' AND o.operation_key=? AND o.character_id=?",[scope.owner,scope.requestId,scope.characterId])
 if(!row)return true
 const snapshot=JSON.parse(String(row.snapshot_json)),terms=snapshot.terms
 // Do not reconstruct old operations or infer a product from current configuration.
 if(!terms?.plan||!terms.economicSelection||!['generated','existing_verified'].includes(terms.artifactOrigin))return true
 if(snapshot.version!==1||snapshot.owner!==scope.owner||snapshot.kind!=='image'||snapshot.requestId!==scope.requestId||snapshot.characterId!==scope.characterId||snapshot.fingerprint!==row.request_fingerprint)invalid()
 if(row.funding_kind!=='gems')return true // VIP/inventory are not gem debits.
 if(!integer(row.units)||Number(row.units)<=0||snapshot.funding?.kind!=='gems'||snapshot.funding.units!==Number(row.units)||terms.economicSelection.funding?.kind!=='gems'||terms.economicSelection.funding.units!==Number(row.units))invalid()
 const id=Number(row.operation_id),ref='multimedia:v1:'+id
 const emit=async(ledgerId:unknown,refund:boolean)=>{
  if(!integer(ledgerId)||Number(ledgerId)<=0)invalid()
  const ledger=await one(tx,'SELECT id,telegram_id,amount,transaction_type,charge_id FROM gem_transactions WHERE id=?',[Number(ledgerId)])
  const amount=(refund?1:-1)*Number(row.units),kind=refund?'economic_refund':'economic_debit'
  if(!ledger||ledger.telegram_id!==scope.owner||!integer(ledger.amount)||Number(ledger.amount)!==amount||ledger.transaction_type!==(refund?'refund':'image')||ledger.charge_id!==ref+(refund?':compensation':':debit'))invalid()
  const existing=await one(tx,'SELECT * FROM commercial_events WHERE event_key=?',['gem-transaction:'+Number(ledgerId)])
  const verify=(e:any)=>{
   let payload:any;try{payload=JSON.parse(String(e.payload_json))}catch{invalid()}
   if(e.user_id!==scope.owner||Number(e.character_id)!==scope.characterId||e.kind!==kind||e.payment_mode!=='gems'||Number(e.gems_delta)!==amount||e.operation_ref!==ref||e.operation_id!==null||e.photo_id!==null||e.image_id!==null||e.offer_id!==null||e.message_id!==null||payload.ledger!=='gem_transactions'||payload.ledger_id!==Number(ledgerId))invalid()
  }
  if(existing){verify(existing);return}
  await commercialMoney(tx,{userId:scope.owner,characterId:scope.characterId,ledgerId:Number(ledgerId),delta:amount,operationRef:ref})
  const saved=await one(tx,'SELECT * FROM commercial_events WHERE event_key=?',['gem-transaction:'+Number(ledgerId)])
  if(!saved)throw Error('image_commercial_events_unavailable')
  verify(saved)
 }
 await emit(row.debit_ledger_id,false)
 if(row.compensated_at!==null||row.compensation_ledger_id!==null){
  if(!integer(row.compensated_at)||Number(row.compensated_at)<=0||row.status!=='failed'||Number(row.refunded)!==1||[row.provider_started_at,row.provider_attempt_id,row.provider_reference,row.provider_finished_at,row.generated_at,row.stored_at,row.published_at].some(v=>v!==null))invalid()
  await emit(row.compensation_ledger_id,true)
 }
 // Immutable historical acquisitions cannot be moved behind a newly repaired debit.
 const late=await one(tx,"SELECT 1 FROM commercial_events a JOIN commercial_events d ON d.event_key=? WHERE a.kind='acquisition_confirmed' AND a.payment_mode='gems' AND a.user_id=? AND a.character_id=? AND (a.operation_id=? OR a.operation_ref=?) AND a.id<d.id LIMIT 1",['gem-transaction:'+Number(row.debit_ledger_id),scope.owner,scope.characterId,id,ref])
 return !late
}

/** Per-operation adapter only; no global SDK patch. A commit contains receipts AND events. */
export function imageCommercialDB(db:MultimediaDB,scope:ImageEventScope):MultimediaDB{
 return {execute:input=>db.execute(input),async transaction(mode){
  const tx=await db.transaction(mode)
  if(mode!=='write')return tx
  try{await projectImageCommercialEvents(tx,scope)}catch(e){try{await tx.rollback()}finally{tx.close?.()}throw e}
  let prepared=false
  const prepareCommit=async()=>{await projectImageCommercialEvents(tx,scope);prepared=true}
  const wrapped:MultimediaTx={execute:input=>tx.execute(input),prepareCommit,
   async commit(){if(!prepared)await prepareCommit();await tx.commit()},rollback:()=>tx.rollback(),close:()=>tx.close?.()}
  return wrapped
 }}
}
/** Committed receipts are a durable retry cursor; failure never invokes an economic writer. */
export async function repairImageCommercialEvents(db:MultimediaDB,scope:ImageEventScope):Promise<'ready'|'pending'|'review'>{
 let tx:MultimediaTx|undefined
 try{tx=await db.transaction('write');const ordered=await projectImageCommercialEvents(tx,scope);await tx.commit();return ordered?'ready':'review'}
 catch(e){if(tx)try{await tx.rollback()}catch{};return e instanceof Error&&e.message==='image_commercial_evidence_invalid'?'review':'pending'}
 finally{tx?.close?.()}
}
