import {acquiredMessageUnits,reserveAcquiredMessages} from './acquired-messages'
import {recoveryInstalled,one as recoveryOne} from './operational-recovery-schema'
import {onboardingState} from './onboarding-state'
import {effectiveConversationStyle,type ConversationStyle} from './conversation-style'
import {applyConversationPublication} from './conversation-projection'
import {validatedBubbles} from './chat-history-presentation'
import {actionableCommercialOffer,chatTurnPresentationInstalled,commercialTurnFields,readChatTurnPresentation,type CommercialOfferAvailability} from './chat-turn-presentation'
import { isVipArchetype } from './constants'
import { createHash,randomUUID } from 'node:crypto'
type Row=Record<string,any>
export interface ChatSQL {
 execute(input:any):Promise<{rows:any[];rowsAffected:number;lastInsertRowid?:number|bigint}>
 transaction?(mode:'write'):Promise<ChatTx>
}
interface ChatTx extends ChatSQL { commit():Promise<void>;rollback():Promise<void>;close?():void }
export interface ChatOperation extends Row {
 id:string;user_id:string;request_id:string;character_id:number;intent_hash:string;message:string
 penalty:number;history_slots:number;mode:string;units:number;pass_id:number|null;status:string
 response_text:string|null;metadata_json:string|null;result_json:string|null;presentation_json:string|null
 user_message_id:number|null;assistant_message_id:number|null;reason:string|null;created_at:string;updated_at:string
 conversation_style:ConversationStyle|null
}
const active="'reserved','provider_started','response_ready','review'"
export const validChatRequestId=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(x)
export const chatIntent=(characterId:number,message:string,penalty:number)=>createHash('sha256')
 .update(JSON.stringify([characterId,message,penalty])).digest('hex')
async function write<T>(db:ChatSQL,work:(tx:ChatTx)=>Promise<T>):Promise<T>{
 if(!db.transaction)throw Error('chat_transaction_required')
 const tx=await db.transaction('write');let committing=false,done=false
 try{const result=await work(tx);committing=true;await tx.commit();done=true;return result}
 catch(error){
  let rollbackError:unknown
  try{await tx.rollback()}catch(failure){rollbackError=failure}
  if(committing)throw new Error('chat_commit_uncertain',{cause:error})
  if(rollbackError)throw new Error('chat_rollback_uncertain',{cause:{operation:error,rollback:rollbackError}})
  throw error
 }
 finally{try{tx.close?.()}catch{if(done)throw Error('chat_close_uncertain')}}
}
async function one(db:ChatSQL,sql:string,args:any[]=[]){return (await db.execute({sql,args})).rows[0]??null}
export async function chatSchemaReady(db:ChatSQL){
 await recoveryInstalled(db)
 const names=['chat_operations','chat_pending_user','chat_initial_hook_claim','chat_identity_immutable',
 'chat_state_transition','chat_result_immutable','chat_presentation_once','chat_no_delete','chat_publication_once']
 const rows=await db.execute({sql:`SELECT name FROM sqlite_schema WHERE name IN (${names.map(()=>'?').join(',')})`,args:names})
 if(rows.rows.length!==names.length)throw Error('chat_schema_unavailable')
 await db.execute({sql:'SELECT mode,units,history_slots,result_json,presentation_json FROM chat_operations LIMIT 0',args:[]})
}
export async function getChatOperation(db:ChatSQL,owner:string,requestId:string):Promise<ChatOperation|null>{
 return one(db,'SELECT * FROM chat_operations WHERE user_id=? AND request_id=?',[owner,requestId])
}
export async function chatVipUsage(db:ChatSQL,owner:string):Promise<number>{
 // Published history retains the existing rule: ALL user messages, SQLite LENGTH, UTC.
 // Unpublished operations project that same history regardless of funding or reserve date.
 const row=await one(db,`SELECT
  (SELECT COALESCE(SUM(CASE WHEN LENGTH(content)>600 THEN 2 ELSE 1 END),0)
   FROM conversation_history WHERE telegram_id=? AND role='user' AND DATE(created_at)=DATE('now'))+
  (SELECT COALESCE(SUM(history_slots),0) FROM chat_operations WHERE user_id=? AND status IN (${active})) AS used`,[owner,owner])
 const used=Number(row?.used)
 if(!Number.isSafeInteger(used)||used<0)throw Error('chat_quota_unavailable')
 return used
}
export async function reserveChat(db:ChatSQL,input:{owner:string;requestId:string;characterId:number;message:string;penalty:number;
 isVip:boolean;vipLimit:number;hookGrant:number;validateNew?:(tx:ChatSQL,advancedMemory:boolean)=>Promise<void|{projectionEpoch:string}>}){
 await chatSchemaReady(db)
 return write(db,async tx=>{
  const intent=chatIntent(input.characterId,input.message,input.penalty)
  const old=await getChatOperation(tx,input.owner,input.requestId)
  if(old){if(old.intent_hash!==intent)throw Error('chat_intent_conflict');return {operation:old,replay:true}}
  const user=await one(tx,'SELECT bonus_gems,hook_messages_remaining,hook_used,age_verified,gender,interested_in,onboarding_complete,conversation_style FROM users WHERE telegram_id=?',[input.owner])
  if(!user)throw Error('chat_user_missing')
  const history=await one(tx,'SELECT id FROM conversation_history WHERE telegram_id=? AND character_id=? LIMIT 1',[input.owner,input.characterId])
  if(!history&&!onboardingState(user).complete)throw Object.assign(new Error('onboarding_required'),{onboarding:onboardingState(user)})
  const cost=1+input.penalty
  let mode='',units=0,hookUnits=0,passId:number|null=null
  const pass=await one(tx,`SELECT id FROM message_passes WHERE user_id=?
   AND typeof(expires_at)='integer' AND expires_at BETWEEN 1 AND 9007199254740991
   AND expires_at>CAST(strftime('%s','now') AS INTEGER) AND messages_used<messages_limit ORDER BY created_at DESC LIMIT 1`,[input.owner])
  const character=await one(tx,'SELECT archetype FROM user_characters WHERE id=? AND telegram_id=?',[input.characterId,input.owner])
  if(!character)throw Error('chat_character_missing')
  const requiresVip=isVipArchetype(String(character.archetype))
  // Pass funding is independent; access to a VIP character still requires current VIP.
  const vip=await one(tx,"SELECT id FROM subscriptions WHERE telegram_id=? AND status='active' AND datetime(expires_at)>datetime('now') LIMIT 1",[input.owner])
  const acquired=Math.min(Number(user.bonus_gems??0),await acquiredMessageUnits(tx,input.owner))
  if(!pass||requiresVip){
  if(await one(tx,"SELECT id FROM subscriptions WHERE telegram_id=? AND status='active' AND datetime(expires_at) IS NULL LIMIT 1",[input.owner]))throw Error('vip_subscription_unavailable')
  if((requiresVip&&!vip)||(!pass&&Boolean(vip)!==input.isVip))throw Error('chat_vip_eligibility_changed')
  }
  if(pass){
   const used=await tx.execute({sql:`UPDATE message_passes SET messages_used=messages_used+1 WHERE id=? AND user_id=?
    AND messages_used<messages_limit AND typeof(expires_at)='integer' AND expires_at BETWEEN 1 AND 9007199254740991 AND expires_at>CAST(strftime('%s','now') AS INTEGER) RETURNING id`,args:[pass.id,input.owner]})
   if(!used.rows.length)throw Error('chat_pass_unavailable')
   mode='pass';units=1;passId=Number(pass.id)
  }else if(input.isVip && await chatVipUsage(tx,input.owner)+cost<=input.vipLimit){
   mode='vip_daily'
  }else{
   const bonus=await tx.execute({sql:'UPDATE users SET bonus_gems=COALESCE(bonus_gems,0)-? WHERE telegram_id=? AND COALESCE(bonus_gems,0)>=? RETURNING bonus_gems',args:[cost,input.owner,cost]})
   if(bonus.rows.length){mode=input.isVip?'vip_bonus':'bonus';units=cost}
   else if(!input.isVip&&acquired>0&&Number(user.hook_messages_remaining)>=cost-acquired){
    units=acquired;hookUnits=cost-units
    const split=await tx.execute({sql:'UPDATE users SET bonus_gems=bonus_gems-?,hook_messages_remaining=hook_messages_remaining-? WHERE telegram_id=? AND bonus_gems>=? AND hook_messages_remaining>=? RETURNING telegram_id',args:[units,hookUnits,input.owner,units,hookUnits]})
    if(!split.rows.length)throw Error('chat_resource_unavailable')
    mode='bonus'
   }else if(!input.isVip && Number(user.hook_messages_remaining)>0){
    // Preserve existing clamp with a long message and one remaining hook unit.
    units=Math.min(Number(user.hook_messages_remaining),cost)
    const hook=await tx.execute({sql:'UPDATE users SET hook_messages_remaining=hook_messages_remaining-? WHERE telegram_id=? AND hook_messages_remaining>=? RETURNING hook_messages_remaining',args:[units,input.owner,units]})
    if(!hook.rows.length)throw Error('chat_hook_unavailable')
    mode='hook'
   }else if(!input.isVip && !user.hook_used){
    const initial=await one(tx,`SELECT 1 FROM chat_operations WHERE user_id=? AND mode='hook_initial' AND status IN (${active})`,[input.owner])
    if(initial)throw Error('chat_resource_unavailable')
    // First response is free; its five units become visible only on publication.
    mode='hook_initial'
   }else throw Error('chat_resource_unavailable')
  }
  const acquiredDebit=mode==='bonus'||mode==='vip_bonus'?Math.min(acquired,units):0
  // Paid access follows this reservation's funding. A pass or hook never borrows a balance it leaves unused.
  const advancedMemory=Boolean(vip)||acquiredDebit>0
  const admission=await input.validateNew?.(tx,advancedMemory)
  const id=randomUUID(),slots=Number((await one(tx,'SELECT CASE WHEN LENGTH(?)>600 THEN 2 ELSE 1 END AS slots',[input.message])).slots)
  await tx.execute({sql:`INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units,pass_id,hook_grant,conversation_style)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,args:[id,input.owner,input.requestId,input.characterId,intent,input.message,input.penalty,slots,mode,units,passId,mode==='hook_initial'?input.hookGrant:0,effectiveConversationStyle(user.conversation_style)]})
  if(mode==='bonus'||mode==='vip_bonus')await tx.execute({sql:`INSERT INTO gem_transactions(telegram_id,amount,transaction_type,description,charge_id)
   VALUES(?,?,?,?,?)`,args:[input.owner,-units,mode==='vip_bonus'?'message_vip_overflow':'message',
    input.penalty?'Mensaje + recargo por longitud':'Mensaje de chat','chat:'+id+':debit']})
  await reserveAcquiredMessages(tx,id,acquiredDebit,hookUnits)
  if(admission)await tx.execute({sql:'INSERT INTO conversation_projection_admissions(operation_id,epoch) VALUES(?,?)',args:[id,admission.projectionEpoch]})
  return {operation:(await getChatOperation(tx,input.owner,input.requestId))!,replay:false,advancedMemory}
 })
}
export async function beginChatProvider(db:ChatSQL,op:ChatOperation){
 const r=await db.execute({sql:"UPDATE chat_operations SET status='provider_started',updated_at=datetime('now') WHERE id=? AND user_id=? AND status='reserved' RETURNING id",args:[op.id,op.user_id]})
 return r.rows.length===1
}
export async function storeChatResponse(db:ChatSQL,op:ChatOperation,text:string,metadata:Row){
 if(typeof text!=='string'||!text.trim())throw Error('chat_empty_response')
 const r=await db.execute({sql:`UPDATE chat_operations SET status='response_ready',response_text=?,metadata_json=?,updated_at=datetime('now')
  WHERE id=? AND user_id=? AND status IN ('provider_started','review') AND response_text IS NULL RETURNING id`,args:[text,JSON.stringify(metadata),op.id,op.user_id]})
 if(r.rows.length!==1)throw Error('chat_response_not_saved')
}
export async function markChatReview(db:ChatSQL,op:ChatOperation,reason:string){
 await db.execute({sql:"UPDATE chat_operations SET status='review',reason=?,updated_at=datetime('now') WHERE id=? AND user_id=? AND status='provider_started'",args:[reason,op.id,op.user_id]})
}
export async function refundChat(db:ChatSQL,op:ChatOperation,reason:string,definiteProviderFailure=false){
 return write(db,tx=>refundChatInTx(tx,op,reason,definiteProviderFailure))
}
export async function refundChatInTx(tx:ChatSQL,op:ChatOperation,reason:string,definiteProviderFailure=false){
  const saved=await getChatOperation(tx,op.user_id,op.request_id)
  if(!saved)throw Error('chat_operation_missing')
  if(saved.status==='refunded')return saved
  const certified=saved.status==='review'&&await recoveryInstalled(tx)&&await recoveryOne(tx,'SELECT operation_id FROM recovery_chat_resolutions WHERE operation_id=?',[saved.id])
  if(saved.status!=='reserved' && !(definiteProviderFailure&&(saved.status==='provider_started'||certified)))return saved
  if(saved.mode==='bonus'||saved.mode==='vip_bonus'){
   const restored=await tx.execute({sql:'UPDATE users SET bonus_gems=COALESCE(bonus_gems,0)+? WHERE telegram_id=? RETURNING telegram_id',args:[saved.units,saved.user_id]})
   if(restored.rows.length!==1)throw Error('chat_refund_user_missing')
   await tx.execute({sql:"INSERT INTO gem_transactions(telegram_id,amount,transaction_type,description,charge_id) VALUES(?,?,'refund',?,?)",
    args:[saved.user_id,saved.units,reason,'chat:'+saved.id+':refund']})
  }else if(saved.mode==='pass'){
   const restored=await tx.execute({sql:'UPDATE message_passes SET messages_used=messages_used-? WHERE id=? AND user_id=? AND messages_used>=? RETURNING id',args:[saved.units,saved.pass_id,saved.user_id,saved.units]})
   if(restored.rows.length!==1)throw Error('chat_refund_pass_missing')
  }else if(saved.mode==='hook'){
   const restored=await tx.execute({sql:'UPDATE users SET hook_messages_remaining=COALESCE(hook_messages_remaining,0)+? WHERE telegram_id=? RETURNING telegram_id',args:[saved.units,saved.user_id]})
   if(restored.rows.length!==1)throw Error('chat_refund_user_missing')
  }
  // hook_initial has no shared grant/debit to undo; its exclusive claim ends here.
  await tx.execute({sql:"UPDATE chat_operations SET status='refunded',reason=?,updated_at=datetime('now') WHERE id=?",args:[reason,saved.id]})
  return (await getChatOperation(tx,saved.user_id,saved.request_id))!
}
export async function publishChat(db:ChatSQL,op:ChatOperation,hookGrant:number){
 let projectionCount:number|undefined
 let queuedProjection=false
 const published=await write(db,async tx=>{
  const saved=await getChatOperation(tx,op.user_id,op.request_id)
  if(!saved)throw Error('chat_operation_missing')
  if(saved.status==='published')return saved
  if(saved.status!=='response_ready')return saved
  const metadata=JSON.parse(saved.metadata_json||'{}')
  let responseText=saved.response_text
  let bubbles:string[]|undefined
  if(saved.conversation_style==='natural'){
   const stored:unknown=metadata.display_bubbles
   if(!Array.isArray(stored)||stored.length>3||!stored.every(bubble=>typeof bubble==='string')||
      stored.join('\n\n')!==responseText)throw Error('chat_display_invalid')
   // Older interrupted replies can have whitespace left by the character limiter.
   bubbles=validatedBubbles(stored.map(bubble=>bubble.trim()).filter(Boolean))
   if(!bubbles)throw Error('chat_display_invalid')
   responseText=bubbles.join('\n\n')
  }
  const ids:number[]=[]
  for(const [role,text]of [['user',saved.message],['assistant',responseText]]){
   const r=role==='assistant'&&bubbles
    ? await tx.execute({sql:'INSERT INTO conversation_history(telegram_id,character_id,role,content,display_bubbles_json) VALUES(?,?,?,?,?)',args:[saved.user_id,saved.character_id,role,text,JSON.stringify(bubbles)]})
    : await tx.execute({sql:'INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES(?,?,?,?)',args:[saved.user_id,saved.character_id,role,text]})
   ids.push(Number(r.lastInsertRowid))
  }
  if(saved.mode==='hook_initial'){
   const grant=await tx.execute({sql:'UPDATE users SET hook_messages_remaining=COALESCE(hook_messages_remaining,0)+?,hook_used=1 WHERE telegram_id=? AND COALESCE(hook_used,0)=0 RETURNING telegram_id',args:[saved.hook_grant,saved.user_id]})
   if(grant.rows.length!==1)throw Error('chat_hook_activation_conflict')
  }
  // Removing this pending projection and adding the pair share one transaction.
  const user=await one(tx,'SELECT gems,bonus_gems,hook_messages_remaining FROM users WHERE telegram_id=?',[saved.user_id])
  await tx.execute({sql:"UPDATE chat_operations SET status='published',user_message_id=?,assistant_message_id=?,result_json='{}',updated_at=datetime('now') WHERE id=?",args:[ids[0],ids[1],saved.id]})
  if(await chatTurnPresentationInstalled(tx))await tx.execute({
   sql:'INSERT INTO chat_turn_presentations(operation_id,user_message_id,assistant_message_id) VALUES(?,?,?)',args:[saved.id,...ids],
  })
  const used=await chatVipUsage(tx,saved.user_id)
  const pass=saved.mode==='pass'?await one(tx,'SELECT messages_used FROM message_passes WHERE id=? AND user_id=?',[saved.pass_id,saved.user_id]):null
  const count=await one(tx,"SELECT COUNT(*) n FROM conversation_history WHERE telegram_id=? AND character_id=? AND role='user'",[saved.user_id,saved.character_id])
  const {learning:_learning,text_usage:_usage,resource_policy:_resource,display_bubbles:_bubbles,mode_moment:_moment,conversation_projection:_projection,...publicMetadata}=metadata
  delete publicMetadata.narrative_scene
  const body={...publicMetadata,...(bubbles?{display_bubbles:bubbles}:{}),conversation_style:saved.conversation_style,response:responseText,user_message_id:ids[0],assistant_message_id:ids[1],
   remaining_gems:Number(user?.gems||0),remaining_bonus_gems:Number(user?.bonus_gems||0),
   hook_messages_remaining:Number(user?.hook_messages_remaining||0),used_pass:saved.mode==='pass',
   pass_id:saved.pass_id,pass_messages_used:pass?Number(pass.messages_used):undefined,
   vip_messages_today:metadata.is_vip?used:undefined,vip_remaining:metadata.is_vip?Math.max(0,Number(metadata.vip_daily_limit)-used):undefined,
   total_user_messages:Number(count.n),operation_id:saved.id,request_id:saved.request_id}
  await tx.execute({sql:'UPDATE chat_operations SET result_json=? WHERE id=?',args:[JSON.stringify(body),saved.id]})
  if(metadata.conversation_projection&&metadata.narrative_epoch&&saved.conversation_style==='immersive'){
   projectionCount=Number(count.n)
   const job=conversationUpdateJobName(saved.id)
   await tx.execute({sql:`INSERT INTO recovery_jobs(name,cursor,next_at,failures,last_finished,last_code,metrics_json)
    VALUES(?,?,0,0,NULL,NULL,?) ON CONFLICT(name) DO UPDATE SET cursor=excluded.cursor,next_at=0,failures=0,last_code=NULL,metrics_json=excluded.metrics_json`,
    args:[job,saved.id,JSON.stringify({operation_id:saved.id,count:Number(count.n)})]})
   queuedProjection=true
  }
  return (await getChatOperation(tx,saved.user_id,saved.request_id))!
 })
 if(published.status==='published'&&queuedProjection)try{await processPendingConversationUpdate(db,published.id,false,true,published,projectionCount)}catch{/* Canonical publication and single debit stay committed; recovery retries the durable job. */}
 return published
}
const conversationUpdateJobName=(id:string)=>'cu_'+createHash('sha256').update(id).digest('hex').slice(0,24)
type ConversationUpdateResult='applied'|'stale'|'absent'|'deferred'|'pending'|'dropped'
/** Processes one durable projection update. The canonical turn and its debit are already committed. */
export async function processPendingConversationUpdate(db:ChatSQL,operationId:string,force=false,knownJob=false,knownOperation?:ChatOperation,knownCount?:number):Promise<ConversationUpdateResult>{
 const jobName=conversationUpdateJobName(operationId)
 try{
  if(!knownJob){
   const peek=(await db.execute({sql:'SELECT next_at FROM recovery_jobs WHERE name=? AND cursor=?',args:[jobName,operationId]})).rows[0]
   if(!peek)return 'absent'
   if(!force&&Number(peek.next_at)>Math.floor(Date.now()/1000))return 'deferred'
  }
  const outcome=await write(db,async tx=>{
   const job=knownOperation?{metrics_json:JSON.stringify({count:knownCount})}:(await tx.execute({sql:'SELECT * FROM recovery_jobs WHERE name=? AND cursor=?',args:[jobName,operationId]})).rows[0]
   if(!job)return 'absent' as const
   if(!knownOperation&&!force&&Number(job.next_at)>Math.floor(Date.now()/1000))return 'deferred' as const
   const saved=knownOperation??(await tx.execute({sql:'SELECT * FROM chat_operations WHERE id=?',args:[operationId]})).rows[0]
   if(!saved||saved.status!=='published'){
    await tx.execute({sql:'DELETE FROM recovery_jobs WHERE name=? AND cursor=?',args:[jobName,operationId]})
    return 'dropped' as const
   }
   const metadata=JSON.parse(saved.metadata_json||'{}')
   if(!metadata.conversation_projection||!metadata.narrative_epoch||saved.conversation_style!=='immersive'){
    await tx.execute({sql:"UPDATE conversation_projection_admissions SET disposition='stale' WHERE operation_id=? AND disposition='pending'",args:[operationId]})
    await tx.execute({sql:'DELETE FROM recovery_jobs WHERE name=? AND cursor=?',args:[jobName,operationId]})
    return 'stale' as const
   }
   const counter=JSON.parse(job.metrics_json||'{}')
   const applied=await applyConversationPublication(tx,{operation:saved.id,owner:saved.user_id,character:saved.character_id,
    epoch:metadata.narrative_epoch,userId:Number(saved.user_message_id),assistantId:Number(saved.assistant_message_id),user:saved.message,
    assistant:saved.response_text,profile:metadata.resource_policy?.profile??'recurring_free',
    count:Number.isSafeInteger(Number(counter.count))?Number(counter.count):Number((await one(tx,"SELECT COUNT(*) n FROM conversation_history WHERE telegram_id=? AND character_id=? AND role='user'",[saved.user_id,saved.character_id])).n),
    advanced:metadata.conversation_projection.advanced===true,visual:metadata.conversation_projection.visual,mood:metadata.conversation_projection.mood})
   await tx.execute({sql:"UPDATE conversation_projection_admissions SET disposition=? WHERE operation_id=? AND disposition='pending'",args:[applied==='applied'?'applied':'stale',operationId]})
   await tx.execute({sql:'DELETE FROM recovery_jobs WHERE name=? AND cursor=?',args:[jobName,operationId]})
   return applied
  })
  return outcome
 }catch{
  try{await write(db,async tx=>{
   const job=(await tx.execute({sql:'SELECT failures FROM recovery_jobs WHERE name=? AND cursor=?',args:[jobName,operationId]})).rows[0]
   if(!job)return
   const failures=Math.min(16,Number(job.failures||0)+1)
   const delay=Math.min(3600,60*(2**Math.min(failures-1,6)))
   await tx.execute({sql:"UPDATE recovery_jobs SET failures=?,next_at=unixepoch()+?,last_finished=unixepoch(),last_code='conversation_update_failed' WHERE name=? AND cursor=?",args:[failures,delay,jobName,operationId]})
  })}catch{/* The job remains durable with its previous backoff if even this update is unavailable. */}
  return 'pending'
 }
}
function storeChatPresentation(tx:ChatSQL,op:ChatOperation,body:Row){
 return tx.execute({sql:"UPDATE chat_operations SET presentation_json=? WHERE id=? AND user_id=? AND status='published' AND presentation_json IS NULL",args:[JSON.stringify(body),op.id,op.user_id]})
}
export async function chatPresentation(db:ChatSQL,op:ChatOperation,body:Row){
 if(!await chatTurnPresentationInstalled(db)){
  await storeChatPresentation(db,op,body)
  return (await getChatOperation(db,op.user_id,op.request_id))!
 }
 return write(db,async tx=>{
  const saved=(await getChatOperation(tx,op.user_id,op.request_id))!
  if(saved.presentation_json||saved.status!=='published')return saved
  const turn=await readChatTurnPresentation(tx,saved.id)
  const presentation=turn?{...body,response:JSON.parse(saved.result_json||'{}').response,...commercialTurnFields(turn.commercial)}:body
  if(turn?.commercial?.kind==='offer'&&presentation.commercial_diagnostic) {
   presentation.commercial_diagnostic={code:'offer_created'}
  }
  await storeChatPresentation(tx,saved,presentation)
  return (await getChatOperation(tx,op.user_id,op.request_id))!
 })
}
export async function recoverChatPresentation(db:ChatSQL,op:ChatOperation,immediate=false){
 await processPendingConversationUpdate(db,op.id).catch(()=>{})
 const age=Date.now()-Date.parse(op.updated_at.replace(' ','T')+'Z')
 if(op.status==='published'&&!op.presentation_json&&(immediate||Number.isFinite(age)&&age>=120000)){
  const body=JSON.parse(op.result_json||'{}')
  if(body.commercial_diagnostic?.code==='pending')body.commercial_diagnostic={code:'offer_not_finalized'}
  return chatPresentation(db,op,{...body,refresh_presentation:true})
 }
 return op
}
export const chatOperationStatus=(op:ChatOperation,refundedStatus=409)=>op.status==='published'&&op.presentation_json?200:op.status==='refunded'?refundedStatus:202
export function chatOperationBody(op:ChatOperation){
 if(op.status==='published'&&op.presentation_json){
  const {commercial_diagnostic:_diagnostic,...body}=JSON.parse(op.presentation_json||op.result_json||'{}')
  delete body.narrative_scene
  return {...body,conversation_style:op.conversation_style}
 }
 return {status:op.status==='refunded'?'refunded':'pending',request_id:op.request_id,operation_id:op.id,
  review_required:op.status==='review',reason:op.reason}
}
export async function chatOperationResponse(db:ChatSQL,op:ChatOperation,availability?:CommercialOfferAvailability){
 const body=chatOperationBody(op)
 if(!body.commercial_presentation_text||!body.commercial_offer)return body
 if(await actionableCommercialOffer(db,{owner:op.user_id,character:op.character_id,offer:body.commercial_offer},availability))return body
 const {commercial_offer:_offer,commercial_opportunity_message_id:_message,...rest}=body
 return {...rest,photo_offer_available:false}
}
