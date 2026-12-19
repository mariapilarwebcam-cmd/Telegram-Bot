import {createHash} from 'node:crypto'
import {db} from './turso'
import {one,query} from './operational-recovery-schema'
import {incident} from './operational-recovery'
import {recoveryLanes} from './operational-recovery-lanes'
import {sendRecoveryAlerts} from './operational-recovery-alerts'
export function defaultRecoveryLanes(){
 return recoveryLanes({
 learning:async(sql,deadline)=>{
  const {runConversationLearning}=await import('./conversation-learning-jobs')
  const {extractConversationCandidates}=await import('./ai')
  return runConversationLearning(sql,extractConversationCandidates,deadline)
 },
 vip:async(row,cursor,deadline)=>{
  if(process.env.PAYMENT_RECONCILIATION_ENABLED!=='true'||process.env.TON_VERIFIED_RECOVERY_ENABLED!=='true')return {status:'disabled'}
  const key='vipd_'+createHash('sha256').update(String(row.reference)).digest('hex').slice(0,32)
  const checkpoint=await one(db,'SELECT cursor,next_at FROM recovery_jobs WHERE name=?',[key])
  if(checkpoint&&checkpoint.next_at>Date.now()/1000)return {status:'deferred'}
  cursor=checkpoint?.cursor?JSON.parse(checkpoint.cursor):undefined
  const bounded:typeof fetch=(url,init)=>fetch(url,{...init,signal:AbortSignal.any([...(init?.signal?[init.signal]:[]),AbortSignal.timeout(Math.max(1,deadline-Date.now()))])})
  const result=await (await import('./vip-ton-intents')).confirmVipTonIntent(db,String(row.telegram_id),String(row.request_id),{discovery_cursor:cursor},{fetcher:bounded,beforeApply:async()=>Date.now()<deadline})
  await query(db,"INSERT INTO recovery_jobs(name,cursor,next_at)VALUES(?,?,unixepoch()+300) ON CONFLICT(name) DO UPDATE SET cursor=excluded.cursor,next_at=excluded.next_at",[key,JSON.stringify(result&&'discovery_cursor' in result?result.discovery_cursor??null:null)])
  return result
 },
 chat:async(sql,row)=>{
  const c=await import('./chat-operations')
  let op=await c.getChatOperation(sql,row.user_id,row.request_id)
  if(!op)return
  if(op.status==='response_ready')op=await c.publishChat(sql,op,Number(op.hook_grant??0))
  else if(op.status==='reserved')op=await c.refundChat(sql,op,'chat_never_started_expired')
  else if(op.status==='provider_started'){await c.markChatReview(sql,op,'provider_outcome_unknown')}
  if(op.status==='published')await c.recoverChatPresentation(sql,op)
  if(['provider_started','review'].includes(op.status))await incident(sql,'chat',String(op.id),'outcome_uncertain')
 },
 image:async(row,deadline)=>{
  const r=await (await import('./image-operation-adapter')).reconcileProtectedImage({owner:String(row.user_id),characterId:Number(row.character_id),requestId:String(row.operation_key),deadlineAt:deadline,signal:AbortSignal.timeout(Math.max(1,deadline-Date.now()))})
  if(!r){await (await import('./inventory-operations-http')).reconcileTokenImageOperation({telegramId:String(row.user_id),characterId:Number(row.character_id),requestId:String(row.operation_key)})}
  else if(r.status>=500)throw Error('image_recovery_unavailable')
 },
 audio:async(row,deadline)=>{
  const r=await (await import('./audio-operation-adapter')).reconcileProtectedAudio({owner:String(row.user_id),characterId:Number(row.character_id),requestId:String(row.operation_key),deadlineAt:deadline,signal:AbortSignal.timeout(Math.max(1,deadline-Date.now()))})
  if(r.status>=500)throw Error('audio_recovery_unavailable')
 },
 gift:async(row,deadline)=>{
  await (await import('./gift-photo-adapter')).createDurableGiftPhotoWorker(db,{deadlineAt:deadline,recoverOnly:true}).process({userId:String(row.user_id),characterId:Number(row.character_id),eventId:Number(row.id)})
 },
 stars:async(sql,deadline)=>{
  if(process.env.PAYMENT_RECONCILIATION_ENABLED!=='true'||process.env.STARS_PAYMENT_RECOVERY_ENABLED!=='true')return {processed:0}
  const bot=process.env.TELEGRAM_BOT_TOKEN?.split(':')[0]
  if(!bot||!/^[1-9][0-9]{0,19}$/.test(bot))throw Error('stars_not_configured')
  if(!await one(sql,"SELECT id FROM stars_payment_inbox WHERE bot_id=? AND status IN('pending','uncertain') AND identity_conflict=0 AND (next_attempt_at IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP) LIMIT 1",[bot]))return {processed:0}
  const budget=Math.max(1,Math.min(20000,deadline-Date.now()))
  return (await import('./stars-payment-recovery')).runStarsPaymentRecovery(sql,bot,{limit:2,budgetMs:budget,itemTimeoutMs:Math.min(8000,budget)})
 },
 ton:async(deadline)=>{
  if(process.env.PAYMENT_RECONCILIATION_ENABLED!=='true'||process.env.TON_VERIFIED_RECOVERY_ENABLED!=='true')return {processed:0}
  return (await import('./crypto-recovery-operations')).runVerifiedCryptoRecovery({budgetMs:Math.max(100,Math.min(15000,deadline-Date.now())),maxItems:2,leaseMs:60000})
 },
 discovery:async(sql,row,deadline)=>{
  if(process.env.PAYMENT_RECONCILIATION_ENABLED!=='true'||process.env.TON_VERIFIED_RECOVERY_ENABLED!=='true')return {body:{}}
  const bounded:typeof fetch=(url,init)=>fetch(url,{...init,signal:AbortSignal.any([...(init?.signal?[init.signal]:[]),AbortSignal.timeout(Math.max(1,deadline-Date.now()))])})
  const result=await (await import('./crypto-purchase-service')).checkCryptoPurchase(String(row.telegram_id),String(row.reference),{fetcher:bounded,beforeApply:async()=>Date.now()<deadline})
  if(result.body.review_required)await incident(sql,'payment',String(row.reference),'payment_review_required')
  return result
 },
 alerts:async(sql,deadline)=>{
  if(!process.env.SUPPORT_BOT_TOKEN||!process.env.ADMIN_CHAT_ID)return {processed:0,errors:1}
  return sendRecoveryAlerts(sql,async(text,signal)=>{
   const r=await fetch('https://api.telegram.org/bot'+process.env.SUPPORT_BOT_TOKEN+'/sendMessage',{method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:process.env.ADMIN_CHAT_ID,text})})
   const declared=r.headers.get('content-length');if(declared&&Number(declared)>16384)throw Error('alert_response_invalid')
   const raw=await r.text();if(raw.length>16384)throw Error('alert_response_invalid');const x=JSON.parse(raw)
   if(!r.ok||x?.ok!==true||!Number.isSafeInteger(x.result?.message_id)||x.result.message_id<1)throw Error('alert_unconfirmed')
   return String(x.result.message_id)
  },deadline)
 }
 })
}
