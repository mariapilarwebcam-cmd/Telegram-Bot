import {randomUUID} from 'node:crypto'
import {readMemory,saveMemory,redactSource,suppressed,sourceGeneration,type State,type SQL} from './narrative-memory'
import {normalize,bytes,safeSource,preferenceScope,type Memory,type Fact} from './narrative-memory-policy'
import {policyFor,RESOURCE_LIMITS,type EconomicProfile} from './chat-resource-policy'
import {verifyLearningDelta,parseLearningDelta,type LearningDelta,type LearningSource} from './narrative-learning-protocol'
import {activeDeclarations,acceptsNarrativeProposal,acknowledgesNarrativeEvent,characterEvent,characterMemory,characterProposal} from './narrative-recall'
import type {ConversationStyle} from './conversation-style'
export type LearningFrame={epoch:string;nonce:string;sources:LearningSource[]}
export type LearningReceipt={v:2;epoch:string;status:'complete'|'invalid'|'excluded'|'paused';map:number[];delta?:LearningDelta;reason?:'missing'|'format'|'evidence'}
const one=async(db:SQL,sql:string,args:any[]=[]) => (await db.execute({sql,args})).rows[0] as any
export async function prepareLearning(db:SQL,state:State|null,message:string,history:readonly any[],count:number,profile:EconomicProfile,style?:ConversationStyle):Promise<LearningFrame|null>{
 if(!state?.enabled||state.memory.paused)return null
 const current={id:0,userId:0,text:message,excluded:!safeSource(message),contextIndex:history.length}
 const sources:LearningSource[]=[current]
 // Bounded legacy/malformed catch-up only on the existing consolidation cadence.
 if(count>0&&count%policyFor(profile).consolidate===0){
  const row=await one(db,`SELECT o.assistant_message_id AS id,o.user_message_id AS userId,h.content AS text,o.request_id,o.metadata_json FROM chat_operations o JOIN conversation_history h ON h.id=o.user_message_id AND h.telegram_id=o.user_id AND h.character_id=o.character_id
  WHERE o.user_id=? AND o.character_id=? AND o.status='published' AND o.assistant_message_id>? AND (json_extract(COALESCE(o.metadata_json,'{}'),'$.learning.status') IS NULL OR json_extract(o.metadata_json,'$.learning.status')='invalid') ${style?'AND o.conversation_style=?':''} ORDER BY o.assistant_message_id LIMIT 1`,[state.user_id,state.character_id,state.cursor,...(style?[style]:[])])
  if(row&&sourceGeneration(row)===state.epoch){
   const masked=redactSource(state,row.userId,row.text),index=history.findIndex(m=>m.id===row.userId)
   if(!masked.excluded&&safeSource(masked.text)&&bytes(masked.text)<=RESOURCE_LIMITS.catchupBytes)sources.push({id:Number(row.id),userId:Number(row.userId),text:masked.text,redacted:masked.redacted,...(index>=0?{contextIndex:index}:{})})
  }
 }
 if(sources.every(s=>s.excluded))return null
 return {epoch:state.epoch,nonce:randomUUID(),sources}
}
export function learningReceipt(frame:LearningFrame|null,delta:LearningDelta|undefined,status:'complete'|'invalid'='complete',reason?:LearningReceipt['reason']):LearningReceipt|undefined{
 if(!frame)return
 if(!delta||status==='invalid')return {v:2,epoch:frame.epoch,status:'invalid',map:frame.sources.map(s=>s.id),...(reason?{reason}:{})}
 try{verifyLearningDelta(delta,frame.sources);return {v:2,epoch:frame.epoch,status:'complete',map:frame.sources.map(s=>s.id),delta}}
 catch{return {v:2,epoch:frame.epoch,status:'invalid',map:frame.sources.map(s=>s.id),reason:'evidence'}}
}
function applyQuote(state:State,m:Memory,text:string,source:number,start:number,end:number,kind:Fact['kind'],profile:EconomicProfile,declared?:ReturnType<typeof activeDeclarations>[number],support?:number[],scopedPreferences=false){
 if(!safeSource(text)||bytes(text)>RESOURCE_LIMITS.factBytes)return false
 m.items=m.items.filter(f=>f.origin!=='feedback'||!f.until||f.until>Math.floor(Date.now()/1000))
 const explicit=declared
 if(explicit&&explicit.text!==text){const offset=text.indexOf(explicit.text);if(offset>=0){start+=offset;text=explicit.text;end=start+text.length}}
 if(!explicit&&m.items.some(f=>f.confirmed&&f.source===source&&f.start<=start&&f.end>=end))return true
 const rawKey=explicit?.key??normalize(text)
 const scope=scopedPreferences&&explicit?.kind==='preference'?preferenceScope:(key:string)=>key
 const key=scope(rawKey),same=m.items.filter(f=>scope(f.key)===key)
 const existing=same.reduce<Fact|undefined>((latest,f)=>!latest||(f.since??f.source)>(latest.since??latest.source)?f:latest,undefined)
 if(suppressed(state,text,key,source)&&!(existing&&explicit&&source>(existing.since??existing.source)&&(existing.source>0||existing.since!==undefined||explicit.correction)))return true // Explicit privacy exclusion, never reconstruction.
  if(existing&&(!explicit&&existing.confirmed||existing.text===text&&(!support||existing.support?.includes(support[0]))||existing.source>source||existing.source===source&&existing.start>start||existing.since!==undefined&&source<=existing.since||existing.source===0&&existing.since===undefined&&!explicit?.correction))return true
 const character=characterMemory(key)
 const item:Fact={id:existing?.id??randomUUID(),kind:explicit?.kind??kind,text,key,source,start,end,confirmed:!!explicit&&(!character||!!support),...(support?{support}:{})}
 const p=policyFor(profile),critical=explicit?.important||item.kind==='limit'
 const tentative=m.items.filter(f=>!f.confirmed&&characterMemory(f.key)).sort((a,b)=>a.source-b.source)
 const capacity=critical?RESOURCE_LIMITS.maxFacts:p.items
 const evict=!existing&&((character&&!item.confirmed&&tentative.length>=2)||m.items.length>=capacity)?tentative[0]:undefined
 if(evict&&evict.source>=source)return !item.confirmed
 const proposed={...m,items:existing?m.items.flatMap(f=>f===existing?[item]:same.includes(f)?[]:[f]):[...m.items.filter(f=>f!==evict),item]}
 const byteLimit=critical?RESOURCE_LIMITS.memoryJSON:Math.max(bytes(JSON.stringify(m)),Math.min(RESOURCE_LIMITS.memoryJSON,p.memoryBytes-RESOURCE_LIMITS.memoryOperationalReserve))
 if(!existing&&proposed.items.length>capacity||bytes(JSON.stringify(proposed))>byteLimit)return character&&!item.confirmed
 m.items=proposed.items;return true
}
export async function applySemanticLearning(db:SQL,state:State,source:number,profile:EconomicProfile,declarations:ReturnType<typeof activeDeclarations>){
 const memory=structuredClone(state.memory)
 let promoted=0
 for(const fact of [...declarations].sort((a,b)=>a.start-b.start||a.end-b.end||a.kind.localeCompare(b.kind))){
  const before=JSON.stringify(memory.items)
  applyQuote(state,memory,fact.text,source,fact.start,fact.end,fact.kind,profile,fact,undefined,true)
  if(JSON.stringify(memory.items)!==before)promoted++
 }
 if(promoted)await saveMemory(db,state,memory,{work:null})
 return promoted
}

async function sourceFor(db:SQL,state:State,id:number){
 const row=await one(db,`SELECT o.assistant_message_id AS id,o.user_message_id AS userId,h.content AS text,o.request_id,o.metadata_json FROM chat_operations o JOIN conversation_history h ON h.id=o.user_message_id AND h.telegram_id=o.user_id AND h.character_id=o.character_id WHERE o.assistant_message_id=? AND o.user_id=? AND o.character_id=? AND o.status='published'`,[id,state.user_id,state.character_id])
 if(!row||sourceGeneration(row)!==state.epoch)return null
 const masked=redactSource(state,row.userId,row.text);return {...row,text:masked.text,excluded:masked.excluded}
}
export async function consolidateLearning(db:SQL,owner:string,character:number,operationId:string,profile:EconomicProfile,count:number,currentText?:string,replyHint?:string,options:{deterministicOnly?:boolean;scopedPreferences?:boolean;corroboratedOnly?:boolean}={}){
 const due=!options.deterministicOnly&&count%policyFor(profile).consolidate===0
 if(currentText!==undefined&&!due&&!activeDeclarations(currentText).length&&!acceptsNarrativeProposal(currentText)&&!acknowledgesNarrativeEvent(currentText)&&
    !characterProposal(replyHint??'')&&!characterEvent(replyHint??''))return {changed:false}
 const state=await readMemory(db,owner,character);if(!state?.enabled||state.memory.paused)return {changed:false}
 const current=await one(db,"SELECT o.*,h.content AS text,a.content AS reply FROM chat_operations o JOIN conversation_history h ON h.id=o.user_message_id AND h.telegram_id=o.user_id AND h.character_id=o.character_id AND h.role='user' JOIN conversation_history a ON a.id=o.assistant_message_id AND a.telegram_id=o.user_id AND a.character_id=o.character_id AND a.role='assistant' WHERE o.id=? AND o.user_id=? AND o.character_id=? AND o.status='published'",[operationId,owner,character])
 if(!current||sourceGeneration(current)!==state.epoch)return {changed:false}
 const m=structuredClone(state.memory),before=JSON.stringify(m)
 const userId=Number(current.user_message_id),masked=redactSource(state,userId,current.text)
 if(!masked.excluded&&safeSource(current.text)){
  for(const declaration of activeDeclarations(masked.text)){
   if(masked.redacted.some(([a,b])=>declaration.start<b&&declaration.end>a))continue
   if(options.corroboratedOnly&&declaration.key.startsWith('recalled-event:'))continue
   const saved=applyQuote(state,m,declaration.text,userId,declaration.start,declaration.end,declaration.kind,profile,declaration,undefined,options.scopedPreferences)
   if(!saved&&declaration.kind==='limit')m.paused=true
  }
 }
 if(current.conversation_style==='immersive'&&!m.paused){
  if(!masked.excluded&&!masked.redacted.length&&(acceptsNarrativeProposal(masked.text)||acknowledgesNarrativeEvent(masked.text))){
   const prior=await one(db,"SELECT o.request_id,o.metadata_json,o.response_text,h.id,h.content FROM conversation_history h JOIN chat_operations o ON o.assistant_message_id=h.id AND o.user_id=h.telegram_id AND o.character_id=h.character_id AND o.status='published' WHERE h.telegram_id=? AND h.character_id=? AND h.role='assistant' AND o.conversation_style='immersive' AND h.id=(SELECT MAX(id) FROM conversation_history WHERE telegram_id=? AND character_id=? AND id<?)",[owner,character,owner,character,userId])
   if(prior&&sourceGeneration(prior)===state.epoch&&prior.response_text===prior.content){
    const source=Number(prior.id),quote=redactSource(state,source,prior.content)
    if(!quote.excluded&&!quote.redacted.length){
     const accepted=acceptsNarrativeProposal(masked.text)?characterProposal(quote.text):characterEvent(quote.text)
     if(accepted)applyQuote(state,m,accepted.text,source,accepted.start,accepted.end,accepted.kind,profile,accepted,[userId])
    }
   }
  }
  const source=Number(current.assistant_message_id),reply=redactSource(state,source,current.reply)
  if(!options.corroboratedOnly&&!masked.excluded&&!masked.redacted.length&&safeSource(current.text)&&current.reply===current.response_text&&!reply.excluded&&!reply.redacted.length){
   for(const candidate of [characterProposal(reply.text),characterEvent(reply.text)])
    if(candidate)applyQuote(state,m,candidate.text,source,candidate.start,candidate.end,candidate.kind,profile,candidate)
  }
 }
 if(!due){const saved=JSON.stringify(m)!==before?await saveMemory(db,state,m,{work:null}):state;return {changed:JSON.stringify(m)!==before,state:saved}}
 if(m.paused){const saved=await saveMemory(db,state,m,{work:null});return {changed:true,state:saved}}
 const rows=(await db.execute({sql:"SELECT o.*,h.content AS text FROM chat_operations o JOIN conversation_history h ON h.id=o.user_message_id AND h.telegram_id=o.user_id AND h.character_id=o.character_id WHERE o.user_id=? AND o.character_id=? AND o.status='published' AND o.assistant_message_id>?"+
  (options.scopedPreferences?" AND (?=o.id OR EXISTS(SELECT 1 FROM conversation_projection_admissions p WHERE p.operation_id=o.id AND p.disposition='applied'))":"")+
  " ORDER BY o.assistant_message_id LIMIT ?",args:[owner,character,state.cursor,...(options.scopedPreferences?[operationId]:[]),RESOURCE_LIMITS.learningWindow]})).rows as any[]
 const receipts=new Map<number,{receipt:LearningReceipt;index:number}>()
 for(const row of [...rows,current]){
  let r:LearningReceipt;try{r=JSON.parse(row.metadata_json??'{}').learning}catch{continue}
  if(r?.v!==2||r.epoch!==state.epoch||r.status!=='complete'||!r.delta||!parseLearningDelta(r.delta)||!Array.isArray(r.map)||r.map.length>2||!r.map.every(id=>Number.isSafeInteger(id)&&id>=0))continue
  for(const index of r.delta.seen)if(Number.isInteger(index)&&index>=0&&index<r.map.length){const id=r.map[index]===0?Number(row.assistant_message_id):r.map[index];receipts.set(id,{receipt:r,index})}
 }
 let cursor=state.cursor,blocked=false
 const pending:number[]=[]
 for(const row of rows){
  const id=Number(row.assistant_message_id)
  if(sourceGeneration(row)!==state.epoch){cursor=id;continue}
  const masked=redactSource(state,Number(row.user_message_id),row.text)
  if(masked.excluded||!safeSource(masked.text)){cursor=id;continue}
  const record=receipts.get(id),local=activeDeclarations(masked.text).filter(declaration=>
   (!options.corroboratedOnly||!declaration.key.startsWith('recalled-event:'))&&!masked.redacted.some(([a,b])=>declaration.start<b&&declaration.end>a))
  if(!record&&!local.length){
   // Keep the durable cursor before this row so prepareLearning can offer it as a
   // catch-up source on the next cadence, but do not let one absent receipt hide
   // later valid evidence. The immutable operation metadata remains the trace.
   blocked=true;pending.push(id);continue
  }
  let accepted=true
  for(const declaration of local)if(!applyQuote(state,m,declaration.text,Number(row.user_message_id),declaration.start,declaration.end,declaration.kind,profile,declaration,undefined,options.scopedPreferences)&&declaration.kind==='limit'){accepted=false;break}
  if(record){
   const ops=record.receipt.delta!.ops.filter(o=>o[0]===record.index)
   for(const [,start,end,kind] of ops){
    if(start<0||end>masked.text.length||masked.redacted.some(([a,b])=>start<b&&end>a))continue
    const quote=masked.text.slice(start,end)
    if(!accepted||!applyQuote(state,m,quote,Number(row.user_message_id),start,end,kind,profile)){accepted=false;break}
   }
  }
  if(!accepted){m.paused=true;blocked=true;break}
  if(!pending.length)cursor=id
 }
 const changed=JSON.stringify(m)!==before||cursor!==state.cursor
 const saved=changed?await saveMemory(db,state,m,{cursor,work:null,next:count+policyFor(profile).consolidate}):state
 return {changed,blocked,cursor,state:saved,pending}
}
