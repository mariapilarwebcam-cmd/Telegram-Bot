import {createHash,randomUUID,randomBytes} from 'node:crypto'
import {atomic,one,query,recoverySchema,recoveryInstalled,type DB,type SQL} from './operational-recovery-schema'
import {acquireMultimediaLease,withMultimediaLease,validVipPhotoCycleMarker,multimediaPublicationDeadlinePath,type MultimediaTx,type MultimediaLease} from './multimedia-operations'

export async function incident(db:SQL,kind:string,reference:string,reason:string,evidenceVersion=0){
 if(!/^[a-z_]{1,40}$/.test(kind)||!/^[a-z_]{1,80}$/.test(reason)||!reference||reference.length>100||!Number.isSafeInteger(evidenceVersion)||evidenceVersion<0)throw Error('invalid_incident')
 // Only a strictly newer source revision can reopen a closed episode.
 // Polling time is not evidence. Prior closures retain their actor/hash.
 const key=kind+':'+reference
 // One SQLite statement serializes recurrence against administrative closure.
 await query(db,`INSERT INTO recovery_incidents(incident_key,kind,reference,reason,evidence_version)
 SELECT COALESCE((SELECT incident_key FROM recovery_incidents WHERE kind=? AND reference=? AND resolved_at IS NULL),?),?,?,?,?
 WHERE NOT EXISTS(SELECT 1 FROM recovery_incidents WHERE kind=? AND reference=? AND evidence_version>=?)
 ON CONFLICT(incident_key) DO UPDATE SET evidence_version=excluded.evidence_version,reason=excluded.reason,last_at=unixepoch(),occurrences=occurrences+1
 WHERE recovery_incidents.resolved_at IS NULL AND excluded.evidence_version>recovery_incidents.evidence_version`,
 [kind,reference,evidenceVersion===0?key:key+':r'+evidenceVersion,kind,reference,reason,evidenceVersion,kind,reference,evidenceVersion])
}
export async function claimJob(db:DB,name:string,seconds=60){
 if(!/^[a-z_]{1,40}$/.test(name)||!Number.isInteger(seconds)||seconds<1||seconds>300)throw Error('invalid_job')
 return atomic(db,async tx=>{
  await recoverySchema(tx)
  await query(tx,'INSERT OR IGNORE INTO recovery_jobs(name)VALUES(?)',[name])
  return one(tx,"UPDATE recovery_jobs SET lease_token=?,lease_until=unixepoch()+?,fence=fence+1,last_started=unixepoch() WHERE name=? AND next_at<=unixepoch() AND lease_until<=unixepoch() RETURNING *",[randomUUID(),seconds,name])
 })
}
export async function finishJob(db:SQL,job:any,cursor:string,ok:boolean,metrics:Record<string,number>,code='ok'){
 const wait=ok?60:Math.min(3600,60*2**Math.min(job.failures,6))
 const result=await query(db,"UPDATE recovery_jobs SET cursor=?,next_at=unixepoch()+?,failures=?,last_finished=unixepoch(),last_code=?,metrics_json=?,lease_token=NULL,lease_until=0 WHERE name=? AND lease_token=? AND fence=? AND lease_until>unixepoch()",[cursor,wait,ok?0:job.failures+1,code,JSON.stringify(metrics),job.name,job.lease_token,job.fence])
 if(result.rowsAffected!==1)throw Error('recovery_finish_unconfirmed')
 return result
}
export async function resolutionReply(db:SQL,owner:string,kind:string,requestId:string){
 if(!await recoveryInstalled(db))return null
 const row=await one(db,'SELECT r.operation_id,r.funding_kind,r.units FROM recovery_resolutions r JOIN inventory_operation_results o ON o.id=r.operation_id WHERE o.user_id=? AND o.operation_kind=? AND o.operation_key=? AND r.owner=o.user_id',[owner,kind,requestId])
 return row?{status:409,body:{error:'operation_failed',status:'resolved',refunded:row.funding_kind!=='free',resolution:'exact_restitution',operation_id:Number(row.operation_id),retry_safe:false}}:null
}
export async function previewResolution(db:DB,actor:string,operation:number,evidence:string){
 if(!/^[1-9][0-9]{0,19}$/.test(actor)||!Number.isSafeInteger(operation)||operation<1||!/^[a-f0-9]{64}$/.test(evidence))throw Error('resolution_input_invalid')
 return atomic(db,async tx=>{
  await recoverySchema(tx)
  const o=await one(tx,'SELECT o.*,d.funding_kind,d.units FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id WHERE o.id=?',[operation])
  if(!o||!['pending','review'].includes(o.status)||o.published_at!==null||o.delivered_at!==null||o.stored_at!==null||o.refunded||
   await one(tx,'SELECT 1 FROM recovery_verified_artifacts WHERE operation_id=?',[operation]))throw Error('resolution_ineligible')
  const token=randomBytes(32).toString('hex')
  await query(tx,'INSERT INTO recovery_admin_confirmations(token,actor,operation_id,evidence_sha256,expires_at)VALUES(?,?,?,?,unixepoch()+300)',[token,actor,operation,evidence])
  return {token,operation_id:operation,funding:o.funding_kind,units:o.units,expires_in:300,evidence_required:'definitive_non_delivery'}
 })
}
/** Administrative certification only. Timeout/404/age alone never call this function.
 * The actor must certify definitive non-delivery and retention of supporting evidence.
 * No amount, funding kind or recipient comes from the request.
 */
export async function confirmResolution(db:DB,actor:string,token:string){
 await recoverySchema(db)
 if(!/^[a-f0-9]{64}$/.test(token))throw Error('resolution_token_invalid')
 const confirmation=await one(db,'SELECT * FROM recovery_admin_confirmations WHERE token=? AND actor=?',[token,actor])
 if(!confirmation)throw Error('resolution_token_invalid')
 const prior=await one(db,'SELECT * FROM recovery_resolutions WHERE operation_id=?',[confirmation.operation_id])
 if(prior)return {resolved:true,operation_id:Number(prior.operation_id),replay:true}
 const lease=await acquireMultimediaLease(db,Number(confirmation.operation_id),60)
 if(!lease)throw Error('resolution_busy')
 return withMultimediaLease(db,lease,async(tx,permit)=>{
  const conf=await one(tx,'SELECT * FROM recovery_admin_confirmations WHERE token=? AND actor=? AND used_at IS NULL AND expires_at>unixepoch()',[token,actor])
  if(!conf)throw Error('resolution_token_expired')
  const o=await one(tx,'SELECT * FROM inventory_operation_results WHERE id=?',[lease.operationId])
  const d=await one(tx,'SELECT * FROM multimedia_operation_details WHERE operation_id=?',[lease.operationId])
  await recordMultimediaRestitution(tx,permit,o,d,actor,conf.evidence_sha256)
  await query(tx,'UPDATE recovery_admin_confirmations SET used_at=unixepoch() WHERE token=? AND used_at IS NULL',[token])
  return {resolved:true,operation_id:Number(o.id),replay:false}
 })
}

async function recordMultimediaRestitution(tx:MultimediaTx,permit:(scope:'inventory',action:()=>Promise<unknown>)=>Promise<unknown>,o:any,d:any,actor:string,evidence:string,compensation=false){
  if(!o||!d||!['pending','review'].includes(o.status)||o.refunded||o.published_at!==null||o.delivered_at!==null||o.message_id!==null||o.audio_message_id!==null||d.result_json!==null||d.compensated_at!==null||
   (!compensation&&(o.stored_at!==null||await one(tx,'SELECT 1 FROM recovery_verified_artifacts WHERE operation_id=?',[o.id]))))throw Error('resolution_ineligible')
  let effect='no_debit:'+o.id
  if(d.funding_kind==='gems'){
   const original=await one(tx,"SELECT id FROM gem_transactions WHERE id=? AND telegram_id=? AND amount=? AND charge_id=?",[d.debit_ledger_id,o.user_id,-d.units,'multimedia:v1:'+o.id+':debit'])
   if(!original)throw Error('resolution_debit_unproven')
   if((await query(tx,'UPDATE users SET purchased_gems=purchased_gems+?,gems=gems+? WHERE telegram_id=?',[d.units,d.units,o.user_id])).rowsAffected!==1)throw Error('resolution_owner_missing')
   effect='multimedia:v1:'+o.id+':resolution'
   await query(tx,"INSERT INTO gem_transactions(telegram_id,amount,transaction_type,description,charge_id)VALUES(?,?,'refund',?,?)",[o.user_id,d.units,compensation?'Economic compensation for undelivered multimedia':'Certified non-delivery',effect])
  }else if(d.funding_kind==='inventory'){
   const r=await one(tx,"SELECT * FROM inventory_consumption_reservations WHERE id=? AND operation_kind=? AND operation_key=? AND user_id=? AND status='pending'",[d.inventory_reservation_id,o.operation_kind,o.operation_key,o.user_id])
   if(!r)throw Error('resolution_reservation_unproven')
   const item=await one(tx,'INSERT INTO user_inventory(user_id,item_type,item_key)VALUES(?,?,?) RETURNING id',[r.user_id,r.item_type,r.item_key])
   await permit('inventory',()=>query(tx,"UPDATE inventory_consumption_reservations SET status='refunded',refunded_inventory_id=?,resolved_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'",[item.id,r.id]))
   effect='inventory:'+r.id
  }else if(d.funding_kind==='vip_photo'||d.funding_kind==='vip_audio'){
   const photo=d.funding_kind==='vip_photo',field=photo?'photo_tokens':'audio_tokens',cycle=photo?'photo_tokens_at':'audio_last_refill_at'
   const user=await one(tx,'SELECT '+field+' balance,CAST('+cycle+' AS TEXT) marker,typeof('+cycle+') type FROM users WHERE telegram_id=?',[o.user_id])
   if(!user||user.marker!==d.vip_cycle_marker||!Number.isSafeInteger(user.balance)||user.balance<0||user.balance>=5||photo&&!validVipPhotoCycleMarker(user.marker,user.type))throw Error('resolution_vip_policy_required')
   if((await query(tx,'UPDATE users SET '+field+'='+field+'+1 WHERE telegram_id=? AND '+field+'=? AND CAST('+cycle+' AS TEXT)=?',[o.user_id,user.balance,d.vip_cycle_marker])).rowsAffected!==1)throw Error('resolution_vip_conflict')
   effect='vip:'+o.id
  }else if(d.funding_kind!=='free')throw Error('resolution_funding_invalid')
  await query(tx,'INSERT INTO recovery_resolutions(operation_id,owner,evidence_sha256,actor,funding_kind,units,effect_reference)VALUES(?,?,?,?,?,?,?)',[o.id,o.user_id,evidence,actor,d.funding_kind,d.units,effect])
  if(compensation)await query(tx,"UPDATE recovery_incidents SET resolved_at=unixepoch(),resolution_actor=?,resolution_evidence=? WHERE kind='multimedia' AND reference=? AND resolved_at IS NULL",[actor,evidence,String(o.id)])
  else await query(tx,"UPDATE recovery_incidents SET resolved_at=unixepoch() WHERE kind='multimedia' AND reference=? AND resolved_at IS NULL",[String(o.id)])
}

export const clientFailurePolicy='compensate_unpublished_v1'

export async function settleExpiredClientMedia(db:DB,operationId:number){
 const due=await one(db,`SELECT d.lease_token,d.fence,d.lease_until>unixepoch() AS live
  FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id
  WHERE o.id=? AND o.operation_source='client' AND o.operation_kind IN('image','audio')
  AND o.status IN('pending','review') AND json_extract(d.snapshot_json,'$.terms.failurePolicy')=?
  AND (json_extract(d.snapshot_json,'${multimediaPublicationDeadlinePath}')<=?
   OR (json_type(d.snapshot_json,'${multimediaPublicationDeadlinePath}') IS NULL
       AND o.created_at<=datetime('now','-75 seconds') AND COALESCE(d.lease_until,o.lease_until,0)<=unixepoch()))`,
  [operationId,clientFailurePolicy,Date.now()])
 if(!due)return false
 try{
  // The schema forbids taking a live lease. Only an expired publication may
  // settle under that lease, with the deadline rechecked in the write transaction.
  const lease=due.live?{operationId,token:due.lease_token,fence:Number(due.fence)}:await acquireMultimediaLease(db,operationId,60)
  if(lease)await compensateUnpublishedMultimedia(db,lease,'deadline_elapsed')
 }catch{/* A contending writer or the expiry worker owns settlement. */}
 return true
}

// An economic closure after failure does not certify what the provider produced.
// The existing immutable receipt fences publication and every other restitution.
export async function compensateUnpublishedMultimedia(db:DB,lease:MultimediaLease,reason:'request_failed'|'deadline_elapsed'){
 if(!await recoveryInstalled(db))return false
 try{return await withMultimediaLease(db,lease,async(tx,permit)=>{
  const o=await one(tx,"SELECT * FROM inventory_operation_results WHERE id=? AND operation_source='client' AND operation_kind IN('image','audio')",[lease.operationId])
  const d=await one(tx,'SELECT * FROM multimedia_operation_details WHERE operation_id=?',[lease.operationId])
  const terms=d&&JSON.parse(String(d.snapshot_json)).terms
  if(!o||!d||terms?.failurePolicy!==clientFailurePolicy)return false
  if(reason==='deadline_elapsed'&&terms.publicationDeadlineAt!==undefined&&Date.now()<terms.publicationDeadlineAt)return false
  if(await one(tx,'SELECT 1 FROM recovery_resolutions WHERE operation_id=?',[o.id]))return true
  if(!['pending','review'].includes(o.status))return false
  const actor='system:media_'+reason
  const evidence=createHash('sha256').update(JSON.stringify([clientFailurePolicy,reason,o.id,o.provider_attempt_id,lease.fence,d.funding_kind,d.units])).digest('hex')
  if(o.provider_started_at!==null&&o.provider_finished_at===null){
   await incident(tx,'multimedia',String(o.id),'outcome_uncertain',Number(lease.fence))
  }
  await recordMultimediaRestitution(tx,permit,o,d,actor,evidence,true)
  return true
 })}catch(error){
  if(error instanceof Error&&['resolution_ineligible','resolution_vip_policy_required','multimedia_lease_lost'].includes(error.message))return false
  throw error
 }
}

type AuthorizedCompensation={operationId:number;owner:string;debitId:number;units:number;evidence:string}
export async function compensateAuthorizedMultimedia(db:DB,actor:string,input:AuthorizedCompensation){
 if(!/^[1-9][0-9]{0,19}$/.test(actor)||!/^[1-9][0-9]{0,19}$/.test(input.owner)||
  ![input.operationId,input.debitId,input.units].every(n=>Number.isSafeInteger(n)&&n>0)||!/^[a-f0-9]{64}$/.test(input.evidence))throw Error('resolution_input_invalid')
 await recoverySchema(db)
 const match=async(tx:SQL)=>one(tx,`SELECT o.*,d.funding_kind,d.units,d.debit_ledger_id FROM inventory_operation_results o
 JOIN multimedia_operation_details d ON d.operation_id=o.id JOIN gem_transactions g ON g.id=d.debit_ledger_id
 WHERE o.id=? AND o.user_id=? AND o.operation_source='client' AND o.operation_kind IN('image','audio')
 AND d.funding_kind='gems' AND d.debit_ledger_id=? AND d.units=?
 AND g.telegram_id=o.user_id AND g.amount=-d.units AND g.charge_id='multimedia:v1:'||o.id||':debit'`,
 [input.operationId,input.owner,input.debitId,input.units])
 const receipt=async(tx:SQL,replay:boolean)=>{
  const r=await one(tx,`SELECT r.operation_id,r.units,r.effect_reference,r.actor,r.evidence_sha256,r.applied_at,g.id AS ledger_id
   FROM recovery_resolutions r JOIN gem_transactions g ON g.charge_id=r.effect_reference AND g.telegram_id=r.owner AND g.amount=r.units
   WHERE r.operation_id=? AND r.owner=? AND r.funding_kind='gems' AND r.units=?`,[input.operationId,input.owner,input.units])
  return r?{...r,replay}:null
 }
 if(!await match(db))throw Error('resolution_debit_unproven')
 const prior=await receipt(db,true);if(prior)return prior
 let lease:MultimediaLease|null
 try{lease=await acquireMultimediaLease(db,input.operationId,60)}catch(error){
  const raced=await receipt(db,true);if(raced)return raced
  throw error
 }
 if(!lease){const raced=await receipt(db,true);if(raced)return raced;throw Error('resolution_busy')}
 return withMultimediaLease(db,lease,async(tx,permit)=>{
  const o=await match(tx)
  if(!o)throw Error('resolution_debit_unproven')
  const d=await one(tx,'SELECT * FROM multimedia_operation_details WHERE operation_id=?',[o.id])
  await recordMultimediaRestitution(tx,permit,o,d,'compensation:'+actor,input.evidence,true)
  const applied=await receipt(tx,false)
  if(!applied)throw Error('resolution_receipt_missing')
  return applied
 })
}

// Call only with the current lease after the owner stopped, or after expiry takeover.
export async function resolveAudioBeforeTTS(db:DB,lease:MultimediaLease):Promise<boolean>{
 if(!await recoveryInstalled(db))return false
 return withMultimediaLease(db,lease,async(tx,permit)=>{
  const o=await one(tx,"SELECT * FROM inventory_operation_results WHERE id=? AND operation_kind='audio' AND operation_source='client'",[lease.operationId])
  if(!o||!['pending','review'].includes(o.status)||o.refunded||o.published_at!==null||o.message_id!==null||o.audio_message_id!==null||
   o.provider_started_at===null||o.provider_finished_at!==null||o.generated_at!==null||o.stored_at!==null||o.delivered_at!==null||o.audio_r2_key!==null)return false
  const a=await one(tx,'SELECT phrase_state,tts_state FROM inventory_audio_details WHERE operation_id=?',[o.id])
  if(a?.phrase_state!=='started'||a.tts_state!=='queued')return false
  const d=await one(tx,'SELECT * FROM multimedia_operation_details WHERE operation_id=?',[o.id])
  if(!d||d.artifact_manifest_json!==null||d.result_json!==null||d.compensated_at!==null||!['gems','inventory','vip_audio','free'].includes(d.funding_kind))return false
  if(await one(tx,'SELECT 1 FROM recovery_resolutions WHERE operation_id=?',[o.id]))return true
  const evidence=createHash('sha256').update(JSON.stringify(['audio_before_tts_v1',o.id,lease.fence,a.phrase_state,a.tts_state,d.funding_kind,d.units])).digest('hex')
  try{await recordMultimediaRestitution(tx,permit,o,d,'system:audio_before_tts',evidence)}catch(error){
   // A quota from an older cycle or already at the cap requires the existing review policy.
   if(error instanceof Error&&error.message==='resolution_vip_policy_required')return false
   throw error
  }
  return true
 })
}

/** Only for a definitive rejection of the original correlated Runware task. */
export function resolveRejectedRunwareImage(db:DB,lease:MultimediaLease,reference:string,code:string){
 return resolveRunwareNonDelivery(db,lease,reference,'rejection',code)
}

// Call only from the original Runware invocation when it explicitly reports no dispatch.
export function resolveUnsentRunwareImage(db:DB,lease:MultimediaLease,reference:string){
 return resolveRunwareNonDelivery(db,lease,reference,'not_sent','operation_deadline_exceeded')
}

async function resolveRunwareNonDelivery(db:DB,lease:MultimediaLease,reference:string,source:'rejection'|'not_sent',code:string){
 if(!await recoveryInstalled(db))return false
 return withMultimediaLease(db,lease,async(tx,permit)=>{
  const o=await one(tx,"SELECT * FROM inventory_operation_results WHERE id=? AND operation_kind='image' AND operation_source='client'",[lease.operationId])
  if(!o||o.provider_started_at===null||o.provider_attempt_id!==reference||o.provider_reference!==reference||
   o.provider_finished_at!==null||o.generated_at!==null||o.stored_at!==null||o.image_id!==null||o.r2_key!==null||o.blur_r2_key!==null)return false
  const d=await one(tx,'SELECT * FROM multimedia_operation_details WHERE operation_id=?',[o.id])
  if(!d||d.artifact_manifest_json!==null)return false
  const terms=JSON.parse(String(d.snapshot_json)).terms
  if(terms?.artifactOrigin!=='generated'||terms.plan?.providerId!=='runware'||terms.plan?.modelId!=='runware:z-image@turbo')return false
  const actor='system:runware_'+source
  const evidenceKind=source==='rejection'?'runware_definitive_rejection_v1':'runware_not_sent_v1'
  const evidence=createHash('sha256').update(JSON.stringify([evidenceKind,o.id,reference,code])).digest('hex')
  const prior=await one(tx,'SELECT actor,evidence_sha256 FROM recovery_resolutions WHERE operation_id=?',[o.id])
  if(prior)return prior.actor===actor&&prior.evidence_sha256===evidence
  try{await recordMultimediaRestitution(tx,permit,o,d,actor,evidence)}catch(error){
   if(error instanceof Error&&error.message==='resolution_vip_policy_required')return false
   throw error
  }
  return true
 })
}

/** Called only AFTER the existing storage adapter verified original/preview bytes and hashes. */
export async function reopenVerifiedArtifact(db:DB,lease:{operationId:number;token:string;fence:number},manifest:string){
 await recoverySchema(db)
 return withMultimediaLease(db,lease,async(tx,permit)=>{
  const row=await one(tx,'SELECT status FROM inventory_operation_results WHERE id=?',[lease.operationId])
  if(row?.status!=='review')return
  const existing=await one(tx,'SELECT manifest_json FROM recovery_verified_artifacts WHERE operation_id=?',[lease.operationId])
  if(existing&&existing.manifest_json!==manifest)throw Error('artifact_proof_conflict')
  if(!existing)await query(tx,'INSERT INTO recovery_verified_artifacts(operation_id,manifest_json)VALUES(?,?)',[lease.operationId,manifest])
  await permit('operation',()=>query(tx,"UPDATE inventory_operation_results SET status='pending',review_reason=NULL WHERE id=? AND status='review'",[lease.operationId]))
 })
}

import {refundChatInTx} from './chat-operations'
export async function previewChatResolution(db:DB,actor:string,operation:string,evidence:string){
 if(!/^[1-9][0-9]{0,19}$/.test(actor)||!/^[a-f0-9-]{36}$/.test(operation)||!/^[a-f0-9]{64}$/.test(evidence))throw Error('resolution_input_invalid')
 return atomic(db,async tx=>{
  await recoverySchema(tx)
  const o=await one(tx,"SELECT id,mode,units FROM chat_operations WHERE id=? AND status IN('provider_started','review') AND response_text IS NULL AND user_message_id IS NULL AND assistant_message_id IS NULL",[operation])
  if(!o)throw Error('resolution_ineligible')
  const token=randomBytes(32).toString('hex')
  await query(tx,'INSERT INTO recovery_admin_confirmations(token,actor,chat_operation_id,evidence_sha256,expires_at)VALUES(?,?,?,?,unixepoch()+300)',[token,actor,operation,evidence])
  return {token,operation_id:operation,funding:o.mode,units:o.units,expires_in:300,evidence_required:'definitive_non_delivery'}
 })
}
export async function confirmChatResolution(db:DB,actor:string,token:string){
 return atomic(db,async tx=>{
  await recoverySchema(tx)
  const conf=await one(tx,'SELECT * FROM recovery_admin_confirmations WHERE token=? AND actor=? AND chat_operation_id IS NOT NULL',[token,actor])
  if(!conf)throw Error('resolution_token_invalid')
  const old=await one(tx,'SELECT operation_id FROM recovery_chat_resolutions WHERE operation_id=?',[conf.chat_operation_id])
  if(old)return {resolved:true,operation_id:old.operation_id,replay:true}
  if(conf.used_at!==null||Number(conf.expires_at)<=Date.now()/1000)throw Error('resolution_token_expired')
  const op=await one(tx,"SELECT * FROM chat_operations WHERE id=? AND status IN('provider_started','review') AND response_text IS NULL",[conf.chat_operation_id])
  if(!op)throw Error('resolution_ineligible')
  await query(tx,'INSERT INTO recovery_chat_resolutions(operation_id,actor,evidence_sha256)VALUES(?,?,?)',[op.id,actor,conf.evidence_sha256])
  const result=await refundChatInTx(tx,op,'certified_non_delivery',true)
  if(result.status!=='refunded')throw Error('chat_refund_not_confirmed')
  await query(tx,'UPDATE recovery_admin_confirmations SET used_at=unixepoch() WHERE token=? AND used_at IS NULL',[token])
  await query(tx,"UPDATE recovery_incidents SET resolved_at=unixepoch() WHERE incident_key=? AND resolved_at IS NULL",['chat:'+op.id])
  return {resolved:true,operation_id:op.id,replay:false}
 })
}
