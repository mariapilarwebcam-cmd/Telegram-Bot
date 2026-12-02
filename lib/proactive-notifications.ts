import {randomUUID,createHash} from 'node:crypto'
import {recoveryInstalled} from './operational-recovery-schema'
import {claimJob,finishJob} from './operational-recovery'
import {isOfficialCharacter} from './character-catalog'
import {atomic,automationSchema,one,query,utcEpoch,type AutomationDB,type AutomationSQL} from './automation-schema'
import {notificationWindow} from './notification-preferences'
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export async function eligibleNotification(tx:AutomationSQL,owner:string){
 const user=await one(tx,'SELECT *,unixepoch() AS now FROM users WHERE telegram_id=?',[owner])
 const pref=await one(tx,'SELECT * FROM notification_preferences WHERE user_id=?',[owner])
 if(!user||!pref||Number(pref.enabled)!==1||!pref.confirmed_at||Number(user.age_verified)!==1||Number(user.bot_blocked)!==0||!Number.isInteger(user.proactive_count)||user.proactive_count<0||user.proactive_count>=3||!notificationWindow(pref.timezone,Number(user.now)))return null
 const active=await query(tx,'SELECT id,gender,archetype FROM user_characters WHERE telegram_id=? AND is_active=1',[owner])
 if(active.rows.length!==1||!isOfficialCharacter(active.rows[0].gender,active.rows[0].archetype))return null
 const last=utcEpoch(user.last_active),prior=user.last_proactive_at===null?null:utcEpoch(user.last_proactive_at),now=Number(user.now)
 if(user.proactive_count>0&&prior===null)return null
 if(last===null||last>now||now-last<[2,5,10][user.proactive_count]*86400||user.last_proactive_at!==null&&(prior===null||prior>now||now-prior<172800))return null
 const snapshot={owner,slot:user.proactive_count+1,active:Number(active.rows[0].id),gender:active.rows[0].gender,archetype:active.rows[0].archetype,lastActive:last,lastProactive:prior,preferenceVersion:Number(pref.version),timezone:pref.timezone,language:user.language==='en'?'en':'es',templateVersion:1}
 return {snapshot,key:hash(snapshot)}
}
async function owned(tx:AutomationSQL,d:any,margin=0){
 const row=await one(tx,"SELECT * FROM proactive_deliveries WHERE id=? AND state='claimed' AND lease_token=? AND fence=? AND lease_until>unixepoch()+?",[d.id,d.lease_token,d.fence,margin]);if(!row)throw Error('proactive_lease_lost');return row
}
export async function recoverProactive(db:AutomationDB){
 return atomic(db,async tx=>{
  // Never re-send an expired claim with a recorded external start.
  await query(tx,"UPDATE proactive_deliveries SET state='uncertain',reason='delivery_uncertain',lease_token=NULL,lease_until=NULL,updated_at=unixepoch() WHERE id IN(SELECT d.id FROM proactive_deliveries d WHERE d.state='claimed' AND d.lease_until<=unixepoch() AND EXISTS(SELECT 1 FROM proactive_delivery_attempts a WHERE a.delivery_id=d.id AND a.attempt=d.attempt_count AND a.started_at IS NOT NULL) ORDER BY d.lease_until,d.id LIMIT 100)")
  await query(tx,"UPDATE proactive_deliveries SET state='pending',lease_token=NULL,lease_until=NULL,updated_at=unixepoch() WHERE id IN(SELECT d.id FROM proactive_deliveries d WHERE d.state='claimed' AND d.lease_until<=unixepoch() AND NOT EXISTS(SELECT 1 FROM proactive_delivery_attempts a WHERE a.delivery_id=d.id AND a.attempt=d.attempt_count AND a.started_at IS NOT NULL) ORDER BY d.lease_until,d.id LIMIT 100)")
 })
}
export async function claimNotification(db:AutomationDB,owner:string){
 return atomic(db,async tx=>{
  const current=await eligibleNotification(tx,owner)
  let d=await one(tx,"SELECT * FROM proactive_deliveries WHERE user_id=? AND state IN('pending','claimed','uncertain')",[owner])
  if(d&&d.state!=='pending')return null
  if(d&&(!current||d.eligibility_key!==current.key)){
   await query(tx,"UPDATE proactive_deliveries SET state='failed',reason='ineligible',updated_at=unixepoch() WHERE id=? AND state='pending'",[d.id]);return null
  }
  if(!current)return null
  if(!d){
   await query(tx,'INSERT INTO proactive_deliveries(id,user_id,slot,eligibility_key,snapshot_json) VALUES(?,?,?,?,?) ON CONFLICT(user_id,slot,eligibility_key) DO NOTHING',[randomUUID(),owner,current.snapshot.slot,current.key,JSON.stringify(current.snapshot)])
   d=await one(tx,'SELECT * FROM proactive_deliveries WHERE user_id=? AND slot=? AND eligibility_key=?',[owner,current.snapshot.slot,current.key])
  }
  if(!d||d.state!=='pending')return null
  if(d.attempt_count>=5){await query(tx,"UPDATE proactive_deliveries SET state='failed',reason='attempts_exhausted',updated_at=unixepoch() WHERE id=?",[d.id]);return null}
  const token=randomUUID()
  const claimed=await one(tx,"UPDATE proactive_deliveries SET state='claimed',lease_token=?,lease_until=unixepoch()+120,fence=fence+1,attempt_count=attempt_count+1,updated_at=unixepoch() WHERE id=? AND state='pending' AND next_attempt_at<=unixepoch() AND COALESCE(lease_until,0)<=unixepoch() RETURNING *",[token,d.id])
  if(claimed)await query(tx,'INSERT INTO proactive_delivery_attempts(delivery_id,attempt,lease_token,fence) VALUES(?,?,?,?)',[claimed.id,claimed.attempt_count,token,claimed.fence])
  return claimed??null
 })
}
export async function dispatchNotification(db:AutomationDB,d:any,send:typeof fetch,config:{token:string;appUrl:string;deadline:number}){
 if(Date.now()+10000>=config.deadline)return 'deferred'
 const started=await atomic(db,async tx=>{
  await owned(tx,d,10);if(Date.now()+10000>=config.deadline)return false;const eligible=await eligibleNotification(tx,d.user_id)
  if(!eligible||eligible.key!==d.eligibility_key){await query(tx,"UPDATE proactive_deliveries SET state='failed',reason='ineligible',lease_token=NULL,lease_until=NULL WHERE id=?",[d.id]);return false}
  if(Date.now()+10000>=config.deadline)return false
  const changed=await query(tx,"UPDATE proactive_delivery_attempts SET started_at=unixepoch(),outcome='started' WHERE delivery_id=? AND attempt=? AND lease_token=? AND fence=?",[d.id,d.attempt_count,d.lease_token,d.fence]);if(changed.rowsAffected!==1)throw Error('proactive_start_unconfirmed');return true
 })
 if(!started)return 'ineligible'
 const snapshot=JSON.parse(d.snapshot_json)
 let outcome:'accepted'|'retryable'|'rejected'|'uncertain'='uncertain',status:number|null=null,messageId:number|null=null,delay=0
 try{
  const signal=AbortSignal.timeout(Math.min(8000,Math.max(1,config.deadline-Date.now())))
  const response=await send('https://api.telegram.org/bot'+config.token+'/sendMessage',{method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:d.user_id,text:snapshot.language==='es'?'Puedes volver a tu conversacion cuando quieras.':'You can return to your conversation whenever you like.',disable_notification:true,reply_markup:{inline_keyboard:[[{text:snapshot.language==='es'?'Abrir':'Open',web_app:{url:config.appUrl+'/chat/'+snapshot.active}}]]}})})
  status=response.status
  // Small explicit Telegram acknowledgement only. No provider bodies are logged or persisted.
  const body=await readTelegramAck(response,signal)
  if(status===200&&body.ok===true&&Number.isSafeInteger(body.result?.message_id)&&body.result.message_id>0&&Number.isSafeInteger(body.result?.chat?.id)&&body.result.chat.id>0&&String(body.result.chat.id)===d.user_id){outcome='accepted';messageId=body.result.message_id}
  else if(status===429&&body.ok===false&&body.error_code===429&&Number.isSafeInteger(body.parameters?.retry_after)&&body.parameters.retry_after>0&&body.parameters.retry_after<=604800){outcome='retryable';delay=Math.max(body.parameters.retry_after,Math.min(3600,60*2**(d.attempt_count-1)))}
  else if([400,403].includes(status)&&body.ok===false&&body.error_code===status)outcome='rejected'
 }catch{/* External start is durable: absence of an ACK is not non-delivery. */}
 await atomic(db,async tx=>{
  await owned(tx,d)
  const receipt=await query(tx,'UPDATE proactive_delivery_attempts SET outcome=?,finished_at=unixepoch(),http_status=?,telegram_message_id=? WHERE delivery_id=? AND attempt=? AND lease_token=? AND fence=?',[outcome,status,messageId,d.id,d.attempt_count,d.lease_token,d.fence]);if(receipt.rowsAffected!==1)throw Error('proactive_ack_unconfirmed')
  if(outcome==='accepted'){
   const changed=await query(tx,"UPDATE users SET proactive_count=proactive_count+1,last_proactive_at=datetime('now'),updated_at=datetime('now') WHERE telegram_id=? AND proactive_count=?",[d.user_id,d.slot-1])
   if(changed.rowsAffected!==1)throw Error('proactive_counter_conflict')
   await query(tx,"UPDATE proactive_deliveries SET state='sent',counter_applied_at=unixepoch(),lease_token=NULL,lease_until=NULL,updated_at=unixepoch() WHERE id=?",[d.id])
  }else{
   const state=outcome==='retryable'&&d.attempt_count<5?'pending':outcome==='rejected'||outcome==='retryable'?'failed':'uncertain'
   await query(tx,'UPDATE proactive_deliveries SET state=?,reason=?,next_attempt_at=unixepoch()+?,lease_token=NULL,lease_until=NULL,updated_at=unixepoch() WHERE id=?',[state,outcome==='retryable'?state==='pending'?'retry_after':'attempts_exhausted':outcome==='rejected'?'rejected':'delivery_uncertain',delay,d.id])
   if(outcome==='rejected'&&status===403)await query(tx,'UPDATE users SET bot_blocked=1 WHERE telegram_id=?',[d.user_id])
  }
 })
 return outcome
}
export async function runProactiveNotifications(db:AutomationDB,config:{token:string;appUrl:string;send?:typeof fetch;onMonitorResult?:(ok:boolean)=>void}){
 const observe=(ok:boolean)=>{try{void Promise.resolve(config.onMonitorResult?.(ok)).catch(()=>{})}catch{}}
 const deadline=Date.now()+45000
 await automationSchema(db)
 const app=new URL(config.appUrl);if(app.protocol!=='https:'||app.username||app.password||app.search||app.hash||app.pathname!=='/')throw Error('proactive_origin_invalid')
 const summary={processed:0,sent:0,uncertain:0,deferred:0,errors:0}
 await recoverProactive(db)
 // Keyset through opted-in accounts prevents archived/ambiguous candidates starving others.
 const job=await recoveryInstalled(db)?await claimJob(db,'proactive_cursor',60):null
 if(await recoveryInstalled(db)&&!job){observe(false);return summary}
 let cursor=job?.cursor??''
 for(let batch=0;batch<5&&Date.now()+10000<deadline;batch++){
  const rows=await query(db,'SELECT user_id FROM notification_preferences WHERE enabled=1 AND user_id>? ORDER BY user_id LIMIT 20',[cursor])
  if(!rows.rows.length){cursor='';break}
  for(const row of rows.rows){if(Date.now()+10000>=deadline)break;cursor=String(row.user_id)
   try{const d=await claimNotification(db,cursor);if(!d)continue;summary.processed++;const result=await dispatchNotification(db,d,config.send??fetch,{...config,appUrl:app.origin,deadline});if(result==='accepted')summary.sent++;else if(result==='uncertain')summary.uncertain++;else summary.deferred++}catch{summary.errors++}
  }
 }
 if(job)await finishJob(db,job,cursor,summary.errors===0,{processed:summary.processed,errors:summary.errors})
 observe(summary.errors===0&&summary.uncertain===0&&summary.deferred===0)
 return summary
}

async function readTelegramAck(response:Response,signal:AbortSignal):Promise<any>{
 const reader=response.body?.getReader();if(!reader)throw Error('ack_missing')
 let abort:()=>void=()=>{}
 const stopped=new Promise<never>((_,reject)=>{abort=()=>{void reader.cancel().catch(()=>{});reject(Error('ack_timeout'))};signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()})
 try{return await Promise.race([(async()=>{let length=0;const parts:Uint8Array[]=[];while(true){const r=await reader.read();if(r.done)break;length+=r.value.length;if(length>65536)throw Error('ack_too_large');parts.push(r.value)}const bytes=new Uint8Array(length);let pos=0;for(const part of parts){bytes.set(part,pos);pos+=part.length}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))})(),stopped])}
 finally{signal.removeEventListener('abort',abort);void reader.cancel().catch(()=>{})}
}
