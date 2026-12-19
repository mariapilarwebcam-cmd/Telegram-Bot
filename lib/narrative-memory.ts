import {RESOURCE_LIMITS} from './chat-resource-policy'
import {narrativeSchema} from './narrative-memory-schema'
import {conversationProjectionInstalled} from './conversation-projection-schema'
import {randomBytes,randomUUID,createHmac} from 'node:crypto'
import {emptyMemory,validMemory,explicitFact,normalize,preferenceScope,bytes,sensitive,safeSource,admissibleMemoryText,conceptKeys,conceptSpans,type Memory,type Fact,generationOf} from './narrative-memory-policy'
import {verifyDelta,type Source,type Delta} from './narrative-memory-protocol'
export interface SQL {execute(input:any):Promise<any>}
export type State={user_id:string;character_id:number;epoch:string;revision:number;enabled:number;cursor:number;next_check_count:number;salt:string;memory_json:string;work_json:string|null;conversation_json?:string|null;memory:Memory}
const one=async(db:SQL,sql:string,args:any[]=[])=> (await db.execute({sql,args})).rows[0]
type MemoryPrivacy=Pick<State,'salt'>&{memory:Pick<Memory,'suppressed'|'forgotten'>}
export type ScenePrivacy=Pick<State,'salt'|'epoch'|'enabled'>&{memory:Pick<Memory,'suppressed'|'forgotten'|'paused'|'feedbackFloor'>}
export const digest=(s:Pick<State,'salt'>,key:string)=>createHmac('sha256',s.salt).update(normalize(key)).digest('hex')
export async function readMemory(db:SQL,owner:string,character:number):Promise<State|null>{
 await narrativeSchema(db)
 const s=await one(db,'SELECT n.* FROM narrative_memories n JOIN user_characters c ON c.id=n.character_id AND c.telegram_id=n.user_id WHERE n.user_id=? AND n.character_id=?',[owner,character])
 if(!s)return null
 const memory=JSON.parse(s.memory_json)
 if(!validMemory(memory)||!Number.isSafeInteger(s.cursor)||!Number.isSafeInteger(s.revision)||!/^[a-f0-9]{32}$/.test(s.epoch)||!/^[a-f0-9]{64}$/.test(s.salt)||![0,1].includes(s.enabled)||!Number.isSafeInteger(s.next_check_count)||s.next_check_count<0)throw Error('memory_corrupt')
 if(s.work_json){const w=JSON.parse(s.work_json);if(!w||typeof w.nonce!=='string'||!/^[a-f0-9]{32}$/.test(w.nonce)||!Number.isSafeInteger(w.until))throw Error('memory_corrupt')}
 return {...s,memory}
}
export async function readMemoryPrivacy(db:SQL,owner:string,character:number):Promise<ScenePrivacy|null>{
 await narrativeSchema(db)
 const s=await one(db,"SELECT n.salt,n.epoch,n.enabled,json_extract(n.memory_json,'$.paused') AS paused,json_extract(n.memory_json,'$.feedbackFloor') AS floor,json_extract(n.memory_json,'$.suppressed') AS suppressed,json_extract(n.memory_json,'$.forgotten') AS forgotten FROM narrative_memories n JOIN user_characters c ON c.id=n.character_id AND c.telegram_id=n.user_id WHERE n.user_id=? AND n.character_id=?",[owner,character])
 if(!s)return null
 const memory={...emptyMemory(),suppressed:JSON.parse(s.suppressed),forgotten:JSON.parse(s.forgotten??'[]'),paused:s.paused===1,feedbackFloor:s.floor??0}
 if(!validMemory(memory)||!/^[a-f0-9]{64}$/.test(s.salt)||!/^[a-f0-9]{32}$/.test(s.epoch)||![0,1].includes(s.enabled)||![0,1].includes(s.paused))throw Error('memory_corrupt')
 return {salt:s.salt,epoch:s.epoch,enabled:s.enabled,memory:{suppressed:memory.suppressed,forgotten:memory.forgotten,paused:memory.paused,feedbackFloor:memory.feedbackFloor}}
}
export async function checkHistory(db:SQL){
 const row=await one(db,"SELECT sql FROM sqlite_schema WHERE type='table' AND name='conversation_history'")
 if(!/id\s+INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT/i.test(row?.sql??''))throw Error('memory_history_incompatible')
 const n=Number((await one(db,"SELECT seq FROM sqlite_sequence WHERE name='conversation_history'"))?.seq??0)
 if(!Number.isSafeInteger(n)||n<0)throw Error('memory_sequence_invalid')
 return n
}
export async function createMemory(db:SQL,owner:string,character:number){
 const cursor=await checkHistory(db)
 await db.execute({sql:'INSERT INTO narrative_memories(user_id,character_id,epoch,salt,cursor,memory_json) VALUES(?,?,?,?,?,?)',args:[owner,character,randomBytes(16).toString('hex'),randomBytes(32).toString('hex'),cursor,JSON.stringify({...emptyMemory(),feedbackFloor:0})]})
 return (await readMemory(db,owner,character))!
}
export async function saveMemory(db:SQL,s:State,memory:Memory,options:{cursor?:number;next?:number;work?:unknown;epoch?:string;enabled?:number;conversationJson?:string|null}={}){
 if(!validMemory(memory))throw Error('memory_invalid')
 // Existing items may be retained/forgotten; new or modified facts must pass current admission.
 if(memory.items.some(item=>!s.memory.items.some(old=>JSON.stringify(old)===JSON.stringify(item))&&!admissibleMemoryText(item.text)))throw Error('memory_invalid')
 const work=options.work===undefined?s.work_json:options.work===null?null:JSON.stringify(options.work)
 const text=JSON.stringify(memory)
 if(bytes(text)>RESOURCE_LIMITS.memoryJSON||(work&&bytes(work)>RESOURCE_LIMITS.workJSON)||bytes(text)+bytes(work??'')+bytes(s.user_id)+608>RESOURCE_LIMITS.relationshipBytes)throw Error('memory_capacity')
 const unified=await conversationProjectionInstalled(db)
 const {conversationJson,...rest}=options
 const conversation=unified?(conversationJson!==undefined?conversationJson:(s.conversation_json??null)):null
 const r=unified
  ? await db.execute({sql:'UPDATE narrative_memories SET memory_json=?,work_json=?,cursor=?,next_check_count=?,epoch=?,enabled=?,conversation_json=?,revision=revision+1,updated_at=unixepoch() WHERE user_id=? AND character_id=? AND epoch=? AND revision=? RETURNING revision',
    args:[text,work,options.cursor??s.cursor,options.next??s.next_check_count,options.epoch??s.epoch,options.enabled??s.enabled,conversation,s.user_id,s.character_id,s.epoch,s.revision]})
  : await db.execute({sql:'UPDATE narrative_memories SET memory_json=?,work_json=?,cursor=?,next_check_count=?,epoch=?,enabled=?,revision=revision+1,updated_at=unixepoch() WHERE user_id=? AND character_id=? AND epoch=? AND revision=? RETURNING revision',
    args:[text,work,options.cursor??s.cursor,options.next??s.next_check_count,options.epoch??s.epoch,options.enabled??s.enabled,s.user_id,s.character_id,s.epoch,s.revision]})
 if(r.rows.length!==1)throw Error('memory_conflict')
 return {...s,...rest,memory,memory_json:text,work_json:work,conversation_json:unified?conversation:s.conversation_json,revision:s.revision+1,next_check_count:options.next??s.next_check_count,epoch:options.epoch??s.epoch,enabled:options.enabled??s.enabled}
}
async function importedConversation(db:SQL,s:State):Promise<string|undefined>{
 if(s.conversation_json)return s.conversation_json
 try{
  const {readConversationProjection}=await import('./conversation-projection')
  const maybe=await readConversationProjection(db,s) as any
  const {revision:_revision,sourceId:_sourceId,mood,...document}=maybe
  delete document.legacyFamiliarity
  if(maybe.legacyFamiliarity)document.legacyFamiliarity=maybe.legacyFamiliarity
  if(mood)document.mood=mood
  return JSON.stringify({...document,version:1,sourceId:maybe.sourceId??0})
 }catch{return undefined}
}
export async function mutateMemory(db:SQL,s:State,action:any,budget?:{items:number;jsonBytes:number},unified=false){
 const m=structuredClone(s.memory)
 if(action.type==='pause'&&unified){
  if(typeof action.value!=='boolean'||!s.enabled)throw Error('memory_invalid')
  m.paused=action.value
  return saveMemory(db,s,m,{work:null,epoch:randomBytes(16).toString('hex'),cursor:Math.max(s.cursor,await checkHistory(db)),conversationJson:null})
 }
 if(action.type==='clear'){if(!unified)await (await import('./relationship-context')).forgetRelationship(db,s);const floor=await checkHistory(db);await (await import('./narrative-feedback')).clearIndividualLearning(db,s);return saveMemory(db,s,{...emptyMemory(),feedbackFloor:floor},{cursor:Math.max(s.cursor,floor),work:null,epoch:randomBytes(16).toString('hex'),conversationJson:null})}
 if(action.type==='enabled'){
  if(!unified)await (await import('./relationship-context')).forgetRelationship(db,s)
  if(typeof action.value!=='boolean')throw Error('memory_invalid')
  const floor=await checkHistory(db);m.feedbackFloor=Math.max(m.feedbackFloor??0,floor);await (await import('./narrative-feedback')).clearIndividualLearning(db,s)
  return saveMemory(db,s,m,{enabled:action.value?1:0,work:null,epoch:randomBytes(16).toString('hex'),cursor:Math.max(s.cursor,floor),conversationJson:null})
 }

 if(action.type==='add'){
  if(!admissibleMemoryText(action.text))throw Error('memory_invalid')
  const explicit=explicitFact(action.text)
  const key=unified&&explicit?.kind==='preference'?preferenceScope(explicit.key):conceptKeys(action.text)[0]??normalize(action.text)
  if(unified&&explicit?.kind==='preference')m.items=m.items.filter(item=>item.kind!=='preference'||preferenceScope(item.key)!==key)
  if(m.items.length>=RESOURCE_LIMITS.maxFacts)throw Error('memory_invalid')
  if(!explicit?.important&&budget&&m.items.length>=budget.items)throw Error('memory_capacity')
  m.suppressed=m.suppressed.filter(h=>!conceptDigests(s,action.text,key).includes(h))
  m.items.push({id:randomUUID(),kind:explicit?.kind??'fact',text:action.text,key,source:0,start:0,end:action.text.length,confirmed:true,since:await checkHistory(db)})
  if(!explicit?.important&&budget&&bytes(JSON.stringify(m))>Math.max(budget.jsonBytes,bytes(s.memory_json)))throw Error('memory_capacity')
  const inherited=unified&&!s.conversation_json?await importedConversation(db,s):undefined
  return saveMemory(db,s,m,{work:null,...(unified?{epoch:randomBytes(16).toString('hex'),cursor:Math.max(s.cursor,await checkHistory(db))}:{}),...(inherited?{conversationJson:inherited}:{})})
 }
 const item=m.items.find(f=>f.id===action.id)
 if(!item)throw Error('memory_item_missing')
 if(action.type==='forget'||action.type==='correct'){
  if(!unified)await (await import('./relationship-context')).forgetRelationship(db,s,item.id)
  m.paused=false
  await (await import('./narrative-feedback')).clearIndividualLearning(db,s,item.key)
  const keys=conceptDigests(s,item.text,item.key)
  if((unified||!conceptKeys(item.text).length)&&item.source>0&&item.origin!=='feedback'){
   m.forgotten??=[]
   if(m.forgotten.length<32)m.forgotten.push({source:item.source,start:item.start,end:item.end})
   else{m.paused=true;await saveMemory(db,s,m,{work:null});throw Error('memory_privacy_capacity')}
  }
  if(m.suppressed.length+keys.filter(key=>!m.suppressed.includes(key)).length>32){m.paused=true;await saveMemory(db,s,m,{work:null});throw Error('memory_privacy_capacity')}
  for(const key of keys)if(!m.suppressed.includes(key))m.suppressed.push(key)
  m.items=m.items.filter(f=>f.id!==item.id&&!conceptDigests(s,f.text,f.key).some(key=>keys.includes(key)))
  if(action.type==='correct'){
   if(!admissibleMemoryText(action.text))throw Error('memory_invalid')
   const declared=explicitFact(action.text)
   const key=unified&&declared?.kind==='preference'?preferenceScope(declared.key):conceptKeys(action.text)[0]??normalize(action.text)
   if(unified&&declared?.kind==='preference')m.items=m.items.filter(f=>f.kind!=='preference'||preferenceScope(f.key)!==key)
   const f={...item,key,text:action.text,confirmed:true,source:0,start:0,end:action.text.length}
   delete f.origin;delete f.support;delete f.until;f.since=await checkHistory(db)
   // Explicit user correction, never take a new key from the client.
   m.items.push(f)
  }
 }else if(action.type==='confirm'){
  if(!admissibleMemoryText(item.text))throw Error('memory_invalid')
  if(suppressed(s,item.text,item.key,item.source))throw Error('memory_suppressed')
  item.confirmed=true
 }else throw Error('memory_action_invalid')
 const unifiedEdit=unified&&(action.type==='add'||action.type==='confirm'||action.type==='correct'||action.type==='forget')
 const clearConversation=unified&&(action.type==='correct'||action.type==='forget')
 const inherited=unified&&!clearConversation&&!s.conversation_json?await importedConversation(db,s):undefined
 return saveMemory(db,s,m,{work:null,...(unifiedEdit?{epoch:randomBytes(16).toString('hex'),cursor:Math.max(s.cursor,await checkHistory(db))}:{}),...(clearConversation?{conversationJson:null}:inherited?{conversationJson:inherited}:{})})
}
export type Batch={state:State;sources:Source[];nonce:string;count:number}
export async function prepareBatch(db:SQL,s:State,count:number):Promise<Batch|null>{
 if(!s.enabled||s.memory.paused||count<s.next_check_count)return null
 if(s.work_json){const work=JSON.parse(s.work_json);if(work.until>Date.now())return null}
 const rows=(await db.execute({sql:"SELECT o.assistant_message_id AS id,o.user_message_id AS userId,h.content AS text,o.request_id,o.metadata_json FROM chat_operations o JOIN conversation_history h ON h.id=o.user_message_id AND h.telegram_id=o.user_id AND h.character_id=o.character_id AND h.role='user' WHERE o.user_id=? AND o.character_id=? AND o.status='published' AND o.assistant_message_id>? ORDER BY o.assistant_message_id LIMIT 12",args:[s.user_id,s.character_id,s.cursor]})).rows
 if(rows.length<12)return null
 const sources:Source[]=[]
 let size=0
 // Old generations are explicit privacy exclusions, not input omissions.
 let cursor=s.cursor
 for(const r of rows){
  if(sourceGeneration(r)!==s.epoch){if(!sources.length)cursor=r.id;else break;continue}
  const masked=redactSource(s,r.userId,r.text)
  const excluded=!safeSource(r.text)||masked.excluded||(masked.redacted.length>0&&conceptKeys(masked.text).length===0)
  if(!excluded&&size+bytes(masked.text)>4096)break
  sources.push({id:r.id,userId:r.userId,text:excluded?'':masked.text,excluded,redacted:masked.redacted});size+=excluded?0:bytes(masked.text)
 }
 if(!sources.length){await saveMemory(db,s,s.memory,{cursor,next:count+12,work:null});return null}
 const nonce=randomBytes(16).toString('hex')
 const state=await saveMemory(db,s,s.memory,{cursor, next:count+12,work:{nonce,until:Date.now()+90000}})
 return {state,sources,nonce,count}
}
export async function applyBatch(db:SQL,b:Batch,delta:Delta|undefined,operationId:string){
 // Called ONLY after publication. No errors escape the public best-effort boundary.
 const op=await one(db,"SELECT status FROM chat_operations WHERE id=? AND user_id=? AND character_id=?",[operationId,b.state.user_id,b.state.character_id])
 if(op?.status!=='published')return
 const live=await readMemory(db,b.state.user_id,b.state.character_id)
 if(!live||live.epoch!==b.state.epoch||live.revision!==b.state.revision)return
 const work=JSON.parse(live.work_json??'null')
 if(work?.nonce!==b.nonce||work.until<Date.now())return
 const m=structuredClone(live.memory)
 if(!delta){
  const prefix:Source[]=[]
  for(const source of b.sources){if(source.excluded||!source.redacted?.length&&explicitFact(source.text))prefix.push(source);else break}
  if(prefix.length)delta={through:prefix[prefix.length-1].id,ops:[]}
 }
 const covered=delta?verifyDelta(delta,b.sources):[]
 if(!covered.length){await saveMemory(db,live,m,{work:null});return}
 for(const source of covered){
  const auto=source.redacted?.length?null:explicitFact(source.text)
  if(auto&&!m.items.some(f=>f.key===auto.key)&&m.items.length>=RESOURCE_LIMITS.maxFacts)throw Error('memory_capacity')
  if(auto&&!suppressed(live,auto.text,auto.key,source.userId)&&!m.items.some(f=>f.key===auto.key)&&m.items.length<RESOURCE_LIMITS.maxFacts){
   m.items.push({id:randomUUID(),kind:'preference',text:auto.text,key:auto.key,source:source.userId,start:0,end:source.text.length,confirmed:true})
  }
 }
 for(const o of delta!.ops){
  const source=covered.find(s=>s.id===o.source)!
  const text=source.text.slice(o.start,o.end),key=conceptKeys(text)[0]??normalize(text)
  if(suppressed(live,text,key,source.userId)||m.items.some(f=>f.key===key))continue
  if(m.items.length>=RESOURCE_LIMITS.maxFacts)throw Error('memory_capacity')
  const f:Fact={id:randomUUID(),kind:o.kind,text,key,source:source.userId,start:o.start,end:o.end,confirmed:false}
  m.items.push(f)
 }
 await saveMemory(db,live,m,{cursor:covered[covered.length-1].id,work:null})
}
export async function afterPublishedMemory(work:()=>Promise<unknown>){try{await work()}catch{/* Memory never enters economic recovery. No raw logs. */}}

export function conceptDigests(s:State,text:string,key?:string){
 return [...new Set([...(key?[key]:[]),'text:'+normalize(text),...conceptKeys(text)].map(k=>digest(s,k)))]
}
export function suppressed(s:State,text:string,key?:string,source?:number){
 return conceptDigests(s,text,key).some(h=>s.memory.suppressed.includes(h))
 ||!!source&&s.memory.suppressed.includes(digest(s,'source:'+source))
}
export function redactSource(s:MemoryPrivacy,source:number,text:string):{text:string;redacted:Array<[number,number]>;excluded:boolean}{
 if(s.memory.suppressed.includes(digest(s,'source:'+source)))return {text:'',redacted:[],excluded:true}
 const redacted:Array<[number,number]>=[]
 const chars=text.split('')
 for(const span of s.memory.forgotten??[])if(span.source===source){redacted.push([span.start,span.end]);for(let i=span.start;i<Math.min(text.length,span.end);i++)chars[i]=' '}
 for(const span of conceptSpans(text)){
  if(s.memory.suppressed.includes(digest(s,span.key))){
   redacted.push([span.start,span.end])
   for(let i=span.start;i<span.end;i++)chars[i]=' '
  }
 }
 return {text:chars.join(''),redacted,excluded:false}
}
export function filterRecentMemory(s:MemoryPrivacy,history:readonly any[]){
 return history.flatMap(turn=>{const masked=redactSource(s,turn.id,turn.content);return masked.excluded?[]:[{...turn,content:masked.text}]})
}
export function sourceGeneration(row:{metadata_json?:string|null;request_id:string}){
 try{
  const metadata=JSON.parse(row.metadata_json??'{}')
  if(Object.hasOwn(metadata,'narrative_epoch'))return typeof metadata.narrative_epoch==='string'&&/^[a-f0-9]{32}$/.test(metadata.narrative_epoch)?metadata.narrative_epoch:null
  return generationOf(row.request_id)
 }catch{return null}
}
export async function persistPace(db:SQL,owner:string,character:number,epoch:string,source:number,pace:Memory['pace']){
 for(let attempt=0;attempt<3;attempt++){
  const live=await readMemory(db,owner,character)
  if(!live?.enabled||live.epoch!==epoch||source<=live.memory.pace_source)return
  try{await saveMemory(db,live,{...live.memory,pace,pace_source:source},{work:null});return}
  catch(error){if(!(error instanceof Error)||error.message!=='memory_conflict'||attempt===2)throw error}
 }
}
export async function admitMemoryProvider(
 db:SQL & {transaction?:(mode:'write')=>Promise<SQL & {commit:()=>Promise<void>;rollback:()=>Promise<void>;close?:()=>void}>},
 snapshot:State|null,start:(tx:SQL,current:State|null)=>Promise<boolean>,scope:Pick<State,'user_id'|'character_id'>
){
 if(!db.transaction)throw Error('memory_transaction_required')
 const tx=await db.transaction('write')
 try{
  let current:State|null=null
  try{current=await readMemory(tx,scope.user_id,scope.character_id)}catch{/* invalid memory can never authorize a stale prompt */}
  const useMemory=!!snapshot&&!!current&&current.enabled===1&&current.epoch===snapshot.epoch&&current.revision===snapshot.revision
  const started=await start(tx,current)
  await tx.commit()
  return {started,current,useMemory}
 }catch(error){await tx.rollback().catch(()=>{});throw error}
 finally{tx.close?.()}
}
