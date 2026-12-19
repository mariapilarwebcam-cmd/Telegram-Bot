import {safeSource} from './narrative-memory-policy'
import {randomUUID} from 'node:crypto'
import {individualFeedbackInstalled} from './narrative-learning-schema'
import {readMemory,createMemory,saveMemory,suppressed,type SQL,type State} from './narrative-memory'
import {RESOURCE_LIMITS,policyFor,type EconomicProfile} from './chat-resource-policy'
type DB=SQL&{transaction:(mode:'write')=>Promise<any>}
const one=async(db:SQL,sql:string,args:any[]=[]) => (await db.execute({sql,args})).rows[0] as any
async function atomic<T>(db:DB,work:(tx:any)=>Promise<T>){const tx=await db.transaction('write');try{const r=await work(tx);await tx.commit();return r}catch(e){await tx.rollback().catch(()=>{});throw e}finally{tx.close?.()}}
export async function readIndividualFeedback(db:SQL,owner:string,id:number){
 if(!Number.isSafeInteger(id)||id<1||!await individualFeedbackInstalled(db))throw Error('feedback_unavailable')
 const message=await one(db,"SELECT character_id FROM conversation_history WHERE id=? AND telegram_id=? AND role='assistant'",[id,owner]);if(!message)throw Error('feedback_not_found')
 const row=await one(db,"SELECT revision,polarity FROM narrative_learning_feedback WHERE user_id=? AND character_id=? AND message_id=? AND channel='opinion'",[owner,message.character_id,id])
 return {ok:true,version:2,message_id:id,feedback:Number(row?.polarity??0),revision:Number(row?.revision??0)}
}
export async function recordIndividualFeedback(db:DB,owner:string,id:number,polarity:number,expected:number,profile:EconomicProfile='occasional',channel:'opinion'|'emoji'='opinion',sourceRevision?:number){
 if(!Number.isSafeInteger(id)||id<1||![-1,0,1].includes(polarity)||!Number.isSafeInteger(expected)||expected<0)throw Error('feedback_invalid')
 return atomic(db,async tx=>{
  if(!await individualFeedbackInstalled(tx))throw Error('feedback_unavailable')
  const message=await one(tx,"SELECT character_id,content,CAST(strftime('%s',created_at)AS INTEGER) AS at FROM conversation_history WHERE id=? AND telegram_id=? AND role='assistant'",[id,owner]);if(!message)throw Error('feedback_not_found')
  let state=await readMemory(tx,owner,Number(message.character_id));if(!state)state=await createMemory(tx,owner,Number(message.character_id))
  if(id<=(state.memory.feedbackFloor??0))throw Error('feedback_expired')
  if(Number(message.at)<Math.floor(Date.now()/1000)-RESOURCE_LIMITS.feedbackDays*86400)throw Error('feedback_expired')
  const old=await one(tx,'SELECT * FROM narrative_learning_feedback WHERE user_id=? AND character_id=? AND message_id=? AND channel=?',[owner,message.character_id,id,channel])
  if(channel==='opinion'&&expected!==Number(old?.revision??0))throw Error('feedback_conflict')
  if(old&&old.polarity===polarity&&old.epoch===(state.enabled?state.epoch:null))return {ok:true,version:2,message_id:id,feedback:polarity,revision:Number(old.revision)}
  if(channel==='emoji'){
   const receipt=await one(tx,'SELECT revision,published_revision,reaction_value,eligible_epoch FROM message_reaction_receipts WHERE message_id=? AND owner_id=?',[id,owner])
   if(!receipt||receipt.eligible_epoch!==1||receipt.revision!==receipt.published_revision||receipt.revision!==sourceRevision||(receipt.reaction_value===null?0:1)!==polarity)throw Error('feedback_source_invalid')
   if(old&&Number(sourceRevision)<=Number(old.revision))return {ok:true,version:2,message_id:id,feedback:Number(old.polarity),revision:Number(old.revision)}
  }
  const total=Number((await one(tx,'SELECT count(*) AS n FROM narrative_learning_feedback WHERE user_id=? AND character_id=?',[owner,message.character_id])).n)
  if(!old&&total>=policyFor(profile).feedbackRows){
   const oldest=await one(tx,'SELECT min(message_id) AS id FROM narrative_learning_feedback WHERE user_id=? AND character_id=?',[owner,message.character_id])
   const floor=Number(oldest.id)
   await tx.execute({sql:'DELETE FROM narrative_learning_feedback WHERE user_id=? AND character_id=? AND message_id<=?',args:[owner,message.character_id,floor]})
   state=await saveMemory(tx,state,{...state.memory,feedbackFloor:Math.max(state.memory.feedbackFloor??0,floor)},{work:null})
   if(id<=floor)throw Error('feedback_expired')
  }
  const length=Array.from(String(message.content)).length
  const tendency=!safeSource(String(message.content))||/!\[|\/api\/(?:photos|audio)|https?:/i.test(String(message.content))?'unknown':length>=RESOURCE_LIMITS.feedbackLongChars?(polarity<0?'shorter':polarity>0?'longer':'unknown'):length<=RESOURCE_LIMITS.feedbackShortChars?(polarity>0?'shorter':polarity<0?'longer':'unknown'):'unknown'
  const revision=channel==='emoji'?Number(sourceRevision):Number(old?.revision??0)+1
  await tx.execute({sql:`INSERT INTO narrative_learning_feedback(user_id,character_id,message_id,channel,revision,polarity,epoch,tendency,message_at) VALUES(?,?,?,?,?,?,?,?,?)
   ON CONFLICT(user_id,character_id,message_id,channel) DO UPDATE SET revision=excluded.revision,polarity=excluded.polarity,epoch=excluded.epoch,tendency=excluded.tendency,updated_at=unixepoch()`,args:[owner,message.character_id,id,channel,revision,polarity,state.enabled?state.epoch:null,tendency,Number(message.at)||0]})
  return {ok:true,version:2,message_id:id,feedback:polarity,revision}
 })
}
export async function consolidateFeedback(db:DB|SQL,owner:string,character:number,profile:EconomicProfile,count:number,withinPublication=false){
 if(count%policyFor(profile).consolidate!==0)return
 if(!await individualFeedbackInstalled(db))return
 if(!await one(db,'SELECT message_id FROM narrative_learning_feedback WHERE user_id=? AND character_id=? AND (processed_revision<revision OR message_at<unixepoch()-?) LIMIT 1',[owner,character,RESOURCE_LIMITS.feedbackDays*86400]))return
 const consolidate=async(tx:SQL)=>{
  const expired=await tx.execute({sql:'DELETE FROM narrative_learning_feedback WHERE user_id=? AND character_id=? AND message_at<unixepoch()-?',args:[owner,character,RESOURCE_LIMITS.feedbackDays*86400]})
  const state=await readMemory(tx,owner,character);if(!state?.enabled)return
  const pending=await one(tx,'SELECT message_id FROM narrative_learning_feedback WHERE user_id=? AND character_id=? AND processed_revision<revision LIMIT 1',[owner,character]);if(!pending&&!expired.rowsAffected)return
  const rows=(await tx.execute({sql:"SELECT * FROM narrative_learning_feedback WHERE user_id=? AND character_id=? AND epoch=? AND message_at>=unixepoch()-? ORDER BY message_at,message_id",args:[owner,character,state.epoch,RESOURCE_LIMITS.feedbackDays*86400]})).rows as any[]
  // One content unit even if both an emoji and an opinion exist.
  const units=new Map<number,any>();for(const r of rows){const prior=units.get(Number(r.message_id));if(!prior||r.channel==='opinion')units.set(Number(r.message_id),r)}
  const active=[...units.values()].filter(r=>r.polarity!==0&&r.tendency!=='unknown')
  const m=structuredClone(state.memory),old=m.items.find(f=>f.key==='style:length')
  const short=active.filter(r=>r.tendency==='shorter'),long=active.filter(r=>r.tendency==='longer'),support=short.length>long.length?short:long
  const distinctSessions=support.length>0&&Math.max(...support.map(r=>Number(r.message_at)))-Math.min(...support.map(r=>Number(r.message_at)))>=RESOURCE_LIMITS.feedbackSessionSeconds
  const safe=support.length>=RESOURCE_LIMITS.feedbackSamples&&support.length>=Math.max(short.length,long.length)&&Math.abs(short.length-long.length)>=RESOURCE_LIMITS.feedbackMargin&&distinctSessions
  if(old?.origin==='feedback')m.items=m.items.filter(f=>f.id!==old.id)
  if(safe&&(!old||old.origin==='feedback')&&!suppressed(state,'communication length','style:length')&&m.items.length<policyFor(profile).items){
   const last=support[support.length-1],text=short.length>long.length?'Tentative preference for concise replies.':'Tentative preference for more detailed replies.'
   const item={id:old?.id??randomUUID(),kind:'preference' as const,key:'style:length',text,source:Number(last.message_id),start:0,end:0,confirmed:true,origin:'feedback' as const,support:support.slice(-8).map(r=>Number(r.message_id)),until:Math.floor(Date.now()/1000)+RESOURCE_LIMITS.feedbackDays*86400}
   const proposed={...m,items:[...m.items,item]};if(new TextEncoder().encode(JSON.stringify(proposed)).length<=RESOURCE_LIMITS.memoryJSON)m.items=proposed.items
  }
  const changed=JSON.stringify(m)!==JSON.stringify(state.memory),saved=changed?await saveMemory(tx,state,m,{work:null}):state
  await tx.execute({sql:'UPDATE narrative_learning_feedback SET processed_revision=revision WHERE user_id=? AND character_id=? AND processed_revision<revision',args:[owner,character]})
  return {changed,state:saved}
 }
 return withinPublication?consolidate(db):atomic(db as DB,consolidate)
}
export async function clearIndividualLearning(db:SQL,state:State,key?:string){
 if(!await individualFeedbackInstalled(db))return
 if(!key)await db.execute({sql:'DELETE FROM narrative_learning_feedback WHERE user_id=? AND character_id=?',args:[state.user_id,state.character_id]})
 else if(key==='style:length')await db.execute({sql:"DELETE FROM narrative_learning_feedback WHERE user_id=? AND character_id=? AND tendency<>'unknown'",args:[state.user_id,state.character_id]})
}
