// Recovery-only. Never admits an inference or a new economic intention.
import {query,one,type DB} from './operational-recovery-schema'
import {incident,settleExpiredClientMedia,clientFailurePolicy} from './operational-recovery'
import {multimediaPublicationDeadlinePath} from './multimedia-operations'
import {conversationLearningDue} from './conversation-learning-jobs'
import type {Lane} from './operational-recovery-runner'
const cursorId=(value:string)=>/^[0-9]+$/.test(value)?Number(value):0
const unseen=(kind:string,reference:string,revision='0')=>`NOT EXISTS(SELECT 1 FROM recovery_incidents z WHERE z.kind='${kind}' AND z.reference=CAST(${reference} AS TEXT) AND z.evidence_version>=${revision})`
const due=(key:string)=>`NOT EXISTS(SELECT 1 FROM recovery_jobs j WHERE j.name=${key} AND j.next_at>unixepoch())`
const revision='COALESCE(d.fence,0)'
async function chatRecoverySql(db:DB){
 const installed=await one(db,"SELECT 1 AS present FROM sqlite_schema WHERE type='table' AND name='conversation_projection_admissions'")
 const pending=installed?`OR(c.status='published'
  AND EXISTS(SELECT 1 FROM conversation_projection_admissions a WHERE a.operation_id=c.id AND a.disposition='pending')
  AND NOT EXISTS(SELECT 1 FROM recovery_jobs j WHERE j.cursor=c.id AND j.name GLOB 'cu_*'
    AND (j.next_at>unixepoch() OR j.lease_until>unixepoch())))`:''
 return `SELECT c.* FROM chat_operations c WHERE c.updated_at<=datetime('now','-120 seconds') AND
  (c.status IN('reserved','provider_started','response_ready') OR(c.status='published' AND c.presentation_json IS NULL)
   ${pending} OR(c.status='review' AND ${unseen('chat','c.id')}))`
}
const audioBeforeTTS="o.operation_kind='audio' AND o.operation_source='client' AND o.provider_started_at IS NOT NULL AND o.provider_finished_at IS NULL AND o.generated_at IS NULL AND o.stored_at IS NULL AND o.published_at IS NULL AND o.refunded=0 AND d.operation_id IS NOT NULL AND d.artifact_manifest_json IS NULL AND d.result_json IS NULL AND d.compensated_at IS NULL AND (d.funding_kind<>'vip_audio' OR EXISTS(SELECT 1 FROM users u WHERE u.telegram_id=o.user_id AND u.audio_last_refill_at=d.vip_cycle_marker AND typeof(u.audio_tokens)='integer' AND u.audio_tokens BETWEEN 0 AND 4)) AND EXISTS(SELECT 1 FROM inventory_audio_details a WHERE a.operation_id=o.id AND a.phrase_state='started' AND a.tts_state='queued')"
// Query the existing Runware task during the documented default output lifetime.
const runwareLookup=`o.operation_kind='image' AND o.operation_source='client' AND o.provider_started_at IS NOT NULL
 AND o.provider_reference=o.provider_attempt_id AND d.artifact_manifest_json IS NULL AND o.created_at>=datetime('now','-604800 seconds')
 AND json_extract(d.snapshot_json,'$.terms.artifactOrigin')='generated'
 AND json_extract(d.snapshot_json,'$.terms.plan.providerId')='runware'
 AND json_extract(d.snapshot_json,'$.terms.plan.modelId')='runware:z-image@turbo'`
const mediaLeaseExpired='COALESCE(d.lease_until,o.lease_until,0)<=unixepoch()'
const compensationDue=`o.operation_source='client' AND o.operation_kind IN('image','audio')
 AND json_extract(d.snapshot_json,'$.terms.failurePolicy')='${clientFailurePolicy}'
 AND (json_extract(d.snapshot_json,'${multimediaPublicationDeadlinePath}')<=unixepoch()*1000
  OR (json_type(d.snapshot_json,'${multimediaPublicationDeadlinePath}') IS NULL
      AND o.created_at<=datetime('now','-75 seconds') AND ${mediaLeaseExpired}))`
const MEDIA=`SELECT o.*,(${compensationDue}) AS compensation_due,(${audioBeforeTTS}) AS audio_before_tts,(${runwareLookup}) AS runware_lookup,d.artifact_manifest_json,d.lease_until AS detail_lease,${revision} AS evidence_version FROM inventory_operation_results o LEFT JOIN multimedia_operation_details d ON d.operation_id=o.id
 WHERE o.status IN('pending','review') AND ((o.created_at<=datetime('now','-300 seconds') AND ${mediaLeaseExpired}) OR (${compensationDue}))
 AND NOT EXISTS(SELECT 1 FROM recovery_resolutions r WHERE r.operation_id=o.id)
 AND (((${compensationDue}) AND ${due("'media_'||o.id")}) OR (d.artifact_manifest_json IS NOT NULL AND ${due("'media_'||o.id")}) OR(o.status='pending' AND o.provider_started_at IS NULL AND ${due("'media_'||o.id")})
 OR(((${audioBeforeTTS}) OR (${runwareLookup})) AND ${due("'media_'||o.id")})
 OR(NOT (${audioBeforeTTS}) AND NOT COALESCE((${runwareLookup}),0) AND d.artifact_manifest_json IS NULL AND (o.provider_started_at IS NOT NULL OR o.status='review') AND ${unseen('multimedia','o.id',revision)}))`
const GIFTS=`SELECT e.*,d.provider_started_at,d.artifact_manifest_json,d.review_reason,${revision} AS evidence_version FROM gift_events e LEFT JOIN gift_photo_operation_details d ON d.event_id=e.id
 WHERE e.photo_status<>'ready' AND COALESCE(d.lease_until,e.lease_until,0)<=unixepoch() AND
 ((d.artifact_manifest_json IS NOT NULL AND ${due("'gift_'||e.id")}) OR(d.artifact_manifest_json IS NULL AND (d.provider_started_at IS NOT NULL OR d.review_reason IS NOT NULL OR(d.event_id IS NULL AND e.attempt_count>0)) AND ${unseen('gift','e.id',revision)}))`
const CRYPTO=`SELECT i.* FROM crypto_invoices i LEFT JOIN recovery_probes p ON p.kind='crypto' AND p.reference=i.reference
 WHERE i.consuming_payment_id IS NULL AND COALESCE(p.next_at,0)<=unixepoch() AND COALESCE(p.human_review,0)=0
 AND NOT EXISTS(SELECT 1 FROM crypto_payment_receipts r WHERE r.invoice_reference=i.reference)
 AND NOT EXISTS(SELECT 1 FROM crypto_invoice_reviews v WHERE v.reference=i.reference)`
const VIP=`SELECT i.* FROM vip_ton_intents i LEFT JOIN recovery_probes p ON p.kind='vip' AND p.reference=i.reference
 WHERE i.wallet_dispatched=1 AND COALESCE(p.next_at,0)<=unixepoch() AND COALESCE(p.human_review,0)=0
 AND NOT EXISTS(SELECT 1 FROM vip_processed_payments v WHERE v.reference=i.reference AND v.telegram_id=i.telegram_id)`
const STARS_WATCH=`SELECT s.id,s.status,s.attempt_count AS evidence_version FROM stars_payment_inbox s WHERE s.status IN('pending','uncertain','review_required') AND ${unseen('stars','s.id','s.attempt_count')}`
const CRYPTO_WATCH=`SELECT i.reference FROM crypto_invoices i WHERE i.consuming_payment_id IS NULL AND EXISTS(SELECT 1 FROM crypto_payment_receipts r WHERE r.invoice_reference=i.reference) AND ${unseen('payment','i.reference')}`
const INVENTORY=`SELECT r.* FROM inventory_consumption_reservations r WHERE r.status='pending' AND NOT EXISTS(SELECT 1 FROM inventory_operation_results o WHERE o.user_id=r.user_id AND o.operation_kind=r.operation_kind AND o.operation_key=r.operation_key AND o.status IN('pending','review')) AND ${unseen('inventory','r.id')}`
const DELIVERY=`SELECT d.id,d.fence AS evidence_version FROM telegram_delivery_operations d WHERE d.state='uncertain' AND ${unseen('delivery','d.id','d.fence')}`
const STARS_DUE="SELECT 1 FROM stars_payment_inbox WHERE status IN('pending','uncertain') AND identity_conflict=0 AND (next_attempt_at IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP)"
const TON_DUE=`SELECT 1 FROM crypto_invoices i LEFT JOIN crypto_recovery_operations o ON o.invoice_reference=i.reference WHERE i.consuming_payment_id IS NULL AND
 (SELECT count(*) FROM crypto_payment_receipts r WHERE r.invoice_reference=i.reference)=1 AND EXISTS(SELECT 1 FROM crypto_payment_receipts r WHERE r.invoice_reference=i.reference AND r.telegram_id=i.telegram_id AND r.status='verified')
 AND NOT EXISTS(SELECT 1 FROM crypto_invoice_reviews v WHERE v.reference=i.reference AND v.telegram_id=i.telegram_id)
 AND (o.invoice_reference IS NULL OR(o.next_attempt_at<=unixepoch()*1000 AND(o.lease_token IS NULL OR o.lease_until<=unixepoch()*1000)))`
const ALERTS="SELECT 1 FROM recovery_incidents WHERE (alert_state='pending' AND resolved_at IS NULL AND next_alert_at<=unixepoch()) OR(alert_state='sending' AND alert_at<unixepoch()-120)"
const CLOSE_MEDIA=`SELECT z.incident_key FROM recovery_incidents z JOIN inventory_operation_results o ON o.id=CAST(z.reference AS INTEGER)
 WHERE z.kind='multimedia' AND z.resolved_at IS NULL
 AND (o.status IN('succeeded','failed') OR EXISTS(SELECT 1 FROM recovery_resolutions r WHERE r.operation_id=o.id))`
const CLOSE_STARS="SELECT z.incident_key FROM recovery_incidents z JOIN stars_payment_inbox s ON z.kind='stars' AND z.reference=CAST(s.id AS TEXT) WHERE z.resolved_at IS NULL AND s.status='applied'"
const CLOSE_CRYPTO="SELECT z.incident_key FROM recovery_incidents z JOIN crypto_invoices i ON z.kind='payment' AND z.reference=i.reference WHERE z.resolved_at IS NULL AND i.consuming_payment_id IS NOT NULL"

async function attemptItem(db:DB,key:string,work:()=>Promise<boolean>){
 const state=await one(db,'SELECT next_at>unixepoch() AS deferred,failures FROM recovery_jobs WHERE name=?',[key])
 if(state?.deferred)return false
 let retry=true
 try{retry=await work()}catch{/* Uncertain work is not regenerated. */}
 const failures=retry?Math.min(16,Number(state?.failures??0)+1):0
 const delay=retry?Math.min(3600,60*2**Math.min(failures,6)):60
 await query(db,'INSERT INTO recovery_jobs(name,next_at,failures,last_finished)VALUES(?,unixepoch()+?,?,unixepoch()) ON CONFLICT(name) DO UPDATE SET next_at=excluded.next_at,failures=excluded.failures,last_finished=excluded.last_finished',[key,delay,failures])
 return true
}
async function discoveryAttempt(db:DB,kind:string,row:any,work:()=>Promise<any>){
 const previous=await one(db,'SELECT failures FROM recovery_probes WHERE kind=? AND reference=?',[kind,row.reference])
 // Persist a delay BEFORE I/O. A crash/timeout must not turn an unpaid invoice
 // into an unbounded polling loop. Never age out an unpaid valid invoice.
 const failures=Math.min(16,Number(previous?.failures??0)+1),delay=Math.min(86400,300*2**Math.min(failures-1,9))
 await query(db,'INSERT INTO recovery_probes(kind,reference,next_at,failures)VALUES(?,?,unixepoch()+?,?) ON CONFLICT(kind,reference) DO UPDATE SET next_at=excluded.next_at,failures=excluded.failures',[kind,row.reference,delay,failures])
 const result=await work()
 if(result?.status==='review_required'||result?.body?.review_required)await query(db,'UPDATE recovery_probes SET human_review=1 WHERE kind=? AND reference=?',[kind,row.reference])
 return result
}
export function recoveryLanes(services:{
 learning?:(db:DB,deadline:number)=>Promise<{processed:number}>;
 chat:(db:DB,row:any)=>Promise<void>;image:(row:any,deadline:number)=>Promise<void>;audio:(row:any,deadline:number)=>Promise<void>;gift:(row:any,deadline:number)=>Promise<void>;
 vip:(row:any,cursor:unknown,deadline:number)=>Promise<any>;stars:(db:DB,deadline:number)=>Promise<any>;ton:(deadline:number)=>Promise<any>;discovery:(db:DB,row:any,deadline:number)=>Promise<any>;alerts:(db:DB,deadline:number)=>Promise<any>
}):Lane[]{
 const scan=(name:string,sql:string,id:string,numeric:boolean,act:(db:DB,row:any,deadline:number)=>Promise<void>):Lane=>({name,run:async(db,cursor,deadline)=>{
  // Cursor wraps without dropping deferred rows; due predicates are shared with
  // hasRecoveryWork. Only five actionable/previously unseen items are read.
  let rows=(await query(db,sql+' AND '+id+'>? ORDER BY '+id+' LIMIT 5',[numeric?cursorId(cursor):cursor])).rows
  if(!rows.length&&cursor)rows=(await query(db,sql+' ORDER BY '+id+' LIMIT 5')).rows
  let last=cursor,processed=0
  for(const row of rows){if(Date.now()>=deadline)break;await act(db,row,deadline);last=String(row[id.split('.').pop()!]);processed++}
  return {cursor:rows.length?last:'',processed}
 }})
 const close=async(db:DB,sql:string)=>query(db,'UPDATE recovery_incidents SET resolved_at=unixepoch() WHERE incident_key IN('+sql+' LIMIT 5)')
 return [
 {name:'chat',run:async(db,cursor,deadline)=>scan('chat',await chatRecoverySql(db),'c.id',false,async(sql,row)=>{
  await services.chat(sql,row)
  if(row.status==='review')await incident(sql,'chat',String(row.id),'outcome_uncertain')
 }).run(db,cursor,deadline)},
 {name:'multimedia',run:async(db,cursor,deadline)=>{
  await close(db,CLOSE_MEDIA)
  return scan('multimedia',MEDIA,'o.id',true,async(db,row,deadline)=>{
   if(row.compensation_due){
    await attemptItem(db,'media_'+row.id,async()=>{
     await settleExpiredClientMedia(db,Number(row.id))
     const stillOpen=await one(db,"SELECT 1 FROM inventory_operation_results o WHERE o.id=? AND o.status IN('pending','review') AND NOT EXISTS(SELECT 1 FROM recovery_resolutions r WHERE r.operation_id=o.id)",[row.id])
     if(stillOpen)await incident(db,'multimedia',String(row.id),'compensation_pending',Number(row.evidence_version))
     return !!stillOpen
    })
    return
   }
   if(!row.audio_before_tts&&!row.runware_lookup&&!row.artifact_manifest_json&&(row.provider_started_at!==null||row.status==='review')){
    await incident(db,'multimedia',String(row.id),'outcome_uncertain',Number(row.evidence_version));return
   }
   await attemptItem(db,'media_'+row.id,async()=>{
    if(row.operation_kind==='image')await services.image(row,deadline);else if(row.operation_kind==='audio')await services.audio(row,deadline)
    const live=await one(db,"SELECT o.status,EXISTS(SELECT 1 FROM recovery_resolutions r WHERE r.operation_id=o.id) AS resolved FROM inventory_operation_results o WHERE o.id=?",[row.id])
    const retry=!!live&&['pending','review'].includes(live.status)&&!live.resolved
    if(retry)await incident(db,'multimedia',String(row.id),row.artifact_manifest_json?'artifact_unavailable':'outcome_uncertain',Number(row.evidence_version))
    return retry
   })
  }).run(db,cursor,deadline)
 }},
 scan('gifts',GIFTS,'e.id',true,async(db,row,deadline)=>{
  if(!row.artifact_manifest_json){await incident(db,'gift',String(row.id),'outcome_uncertain',Number(row.evidence_version));return}
  await attemptItem(db,'gift_'+row.id,async()=>{
   await services.gift(row,deadline)
   if((await one(db,'SELECT photo_status FROM gift_events WHERE id=?',[row.id]))?.photo_status==='ready')return false
   await incident(db,'gift',String(row.id),'artifact_unavailable',Number(row.evidence_version));return true
  })
 }),
 {name:'stars',run:async(db,cursor,deadline)=>{const r=await services.stars(db,deadline);return {cursor,processed:r?.processed??0,errors:r?.errors??0}}},
 {name:'ton',run:async(_db,cursor,deadline)=>{const r=await services.ton(deadline);return {cursor,processed:r?.processed??0,errors:r?.retry??0}}},
 {name:'discovery',run:async(db,cursor,deadline)=>{
  const row=await one(db,CRYPTO+' ORDER BY COALESCE(p.next_at,0),i.reference LIMIT 1')
  if(!row||Date.now()+1000>=deadline)return {cursor,processed:0}
  const r=await discoveryAttempt(db,'crypto',row,()=>services.discovery(db,row,deadline))
  return {cursor:String(row.reference),processed:1,errors:r?.body?.retryable||r?.body?.reason==='tonapi_error'?1:0}
 }},
 {name:'vip_ton',run:async(db,cursor,deadline)=>{
  const row=await one(db,VIP+' ORDER BY COALESCE(p.next_at,0),i.reference LIMIT 1')
  if(!row||Date.now()+1000>=deadline)return {cursor,processed:0}
  const r=await discoveryAttempt(db,'vip',row,()=>services.vip(row,undefined,deadline))
  if(r?.status==='review_required')await incident(db,'vip',String(row.reference),'payment_review_required')
  return {cursor:String(row.reference),processed:1}
 }},
 {name:'stars_watch',run:async(db,cursor,deadline)=>{await close(db,CLOSE_STARS);return scan('stars_watch',STARS_WATCH,'s.id',true,async(sql,r)=>{await incident(sql,'stars',String(r.id),'payment_pending',Number(r.evidence_version))}).run(db,cursor,deadline)}},
 {name:'crypto_watch',run:async(db,cursor,deadline)=>{await close(db,CLOSE_CRYPTO);return scan('crypto_watch',CRYPTO_WATCH,'i.reference',false,async(sql,r)=>{await incident(sql,'payment',String(r.reference),'payment_pending')}).run(db,cursor,deadline)}},
 scan('inventory_watch',INVENTORY,'r.id',true,async(db,row)=>{await incident(db,'inventory',String(row.id),'reservation_evidence_incomplete')}),
 scan('delivery_watch',DELIVERY,'d.id',false,async(db,row)=>{await incident(db,'delivery',String(row.id),'delivery_uncertain',Number(row.evidence_version))}),
 {name:'alerts',run:async(db,cursor,deadline)=>{const r=await services.alerts(db,deadline);return {cursor,processed:r.processed??0,errors:r.errors??0}}},
 ...(services.learning?[{name:'conversation_learning',afterCore:true,run:async(db:DB,cursor:string,deadline:number)=>({cursor,...await services.learning!(db,Math.min(deadline,Date.now()+8000))})}]:[])
 ]
}
type Payments={stars:boolean;ton:boolean;bot?:string}
export async function recoveryWorkLanes(db:DB,payments:Payments){
 const sets:Record<string,string>={chat:await chatRecoverySql(db),multimedia:'SELECT 1 FROM ('+MEDIA+') UNION ALL SELECT 1 WHERE EXISTS('+CLOSE_MEDIA+')',gifts:GIFTS,stars_watch:STARS_WATCH+' UNION ALL SELECT 0,0,0 WHERE EXISTS('+CLOSE_STARS+')',crypto_watch:CRYPTO_WATCH+' UNION ALL SELECT 0 WHERE EXISTS('+CLOSE_CRYPTO+')',inventory_watch:INVENTORY,delivery_watch:DELIVERY,alerts:ALERTS}
 if(payments.stars&&payments.bot&&/^[1-9][0-9]{0,19}$/.test(payments.bot))sets.stars=STARS_DUE+" AND bot_id='"+payments.bot+"'"
 if(payments.ton){sets.ton=TON_DUE;sets.discovery=CRYPTO;sets.vip_ton=VIP}
 const learning=await conversationLearningDue(db)
 if(learning)sets.conversation_learning=learning
 const names=Object.keys(sets)
 const row=await one(db,'SELECT '+names.map(name=>`CASE WHEN ${due("'"+name+"'")} AND NOT EXISTS(SELECT 1 FROM recovery_jobs j WHERE j.name='${name}' AND j.lease_until>unixepoch()) THEN EXISTS(${sets[name]}) ELSE 0 END AS ${name}`).join(','))
 return names.filter(name=>Number(row[name])===1)
}
export async function hasRecoveryWork(db:DB,payments:Payments){return (await recoveryWorkLanes(db,payments)).length>0}
