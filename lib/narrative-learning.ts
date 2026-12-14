import {randomUUID} from 'node:crypto'
import {readMemory,saveMemory,redactSource,suppressed,sourceGeneration,type State,type SQL} from './narrative-memory'
import {explicitFact,importantDeclarations,normalize,bytes,safeSource,type Memory,type Fact} from './narrative-memory-policy'
import {policyFor,RESOURCE_LIMITS,type EconomicProfile} from './chat-resource-policy'
import {verifyLearningDelta,parseLearningDelta,type LearningDelta,type LearningSource} from './narrative-learning-protocol'
import type {ConversationStyle} from './conversation-style'
export type LearningFrame={epoch:string;nonce:string;sources:LearningSource[]}
export type LearningReceipt={v:2;epoch:string;status:'complete'|'invalid'|'excluded'|'paused';map:number[];delta?:LearningDelta}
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
   if(!masked.excluded&&safeSource(masked.text)&&bytes(masked.text)<=RESOURCE_LIMITS.catchupBytes)sources.push({id:Number(row.id),userId:Number(row.userId),text:masked.text,...(index>=0?{contextIndex:index}:{})})
  }
 }
 if(sources.every(s=>s.excluded))return null
 return {epoch:state.epoch,nonce:randomUUID(),sources}
}
export function learningReceipt(frame:LearningFrame|null,delta:LearningDelta|undefined,status:'complete'|'invalid'='complete'):LearningReceipt|undefined{
 if(!frame)return
 if(!delta||status==='invalid')return {v:2,epoch:frame.epoch,status:'invalid',map:frame.sources.map(s=>s.id)}
 try{verifyLearningDelta(delta,frame.sources);return {v:2,epoch:frame.epoch,status:'complete',map:frame.sources.map(s=>s.id),delta}}
 catch{return {v:2,epoch:frame.epoch,status:'invalid',map:frame.sources.map(s=>s.id)}}
}
function applyQuote(state:State,m:Memory,text:string,source:number,start:number,end:number,kind:Fact['kind'],profile:EconomicProfile){
 if(!safeSource(text)||bytes(text)>RESOURCE_LIMITS.factBytes)return false
 m.items=m.items.filter(f=>f.origin!=='feedback'||!f.until||f.until>Math.floor(Date.now()/1000))
 const explicit=explicitFact(text)
 if(explicit&&explicit.text!==text){const offset=text.indexOf(explicit.text);if(offset>=0){start+=offset;text=explicit.text;end=start+text.length}}
 const key=explicit?.key??normalize(text),existing=m.items.find(f=>f.key===key)
 if(suppressed(state,text,key,source)&&!(existing&&explicit&&source>(existing.since??existing.source)&&(existing.source>0||existing.since!==undefined||explicit.correction)))return true // Explicit privacy exclusion, never reconstruction.
 if(existing&&(existing.text===text||existing.source>source||existing.since!==undefined&&source<=existing.since||existing.source===0&&existing.since===undefined&&!explicit?.correction))return true
 const item:Fact={id:existing?.id??randomUUID(),kind:explicit?.kind??kind,text,key,source,start,end,confirmed:!!explicit}
 const proposed={...m,items:existing?m.items.map(f=>f===existing?item:f):[...m.items,item]}
 const p=policyFor(profile),critical=explicit?.important||item.kind==='limit'
 const byteLimit=critical?RESOURCE_LIMITS.memoryJSON:Math.max(bytes(JSON.stringify(m)),Math.min(RESOURCE_LIMITS.memoryJSON,p.memoryBytes-RESOURCE_LIMITS.memoryOperationalReserve))
 if(!existing&&m.items.length>=(critical?RESOURCE_LIMITS.maxFacts:p.items)||bytes(JSON.stringify(proposed))>byteLimit)return false
 m.items=proposed.items;return true
}
async function sourceFor(db:SQL,state:State,id:number){
 const row=await one(db,`SELECT o.assistant_message_id AS id,o.user_message_id AS userId,h.content AS text,o.request_id,o.metadata_json FROM chat_operations o JOIN conversation_history h ON h.id=o.user_message_id AND h.telegram_id=o.user_id AND h.character_id=o.character_id WHERE o.assistant_message_id=? AND o.user_id=? AND o.character_id=? AND o.status='published'`,[id,state.user_id,state.character_id])
 if(!row||sourceGeneration(row)!==state.epoch)return null
 const masked=redactSource(state,row.userId,row.text);return {...row,text:masked.text,excluded:masked.excluded}
}
export async function consolidateLearning(db:SQL,owner:string,character:number,operationId:string,profile:EconomicProfile,count:number,currentText?:string){
 const quick=currentText===undefined?[]:importantDeclarations(currentText)
 if(currentText!==undefined&&!quick.length&&count%policyFor(profile).consolidate!==0)return {changed:false}
 const state=await readMemory(db,owner,character);if(!state?.enabled)return {changed:false}
 const current=await one(db,"SELECT o.*,h.content AS text FROM chat_operations o JOIN conversation_history h ON h.id=o.user_message_id AND h.telegram_id=o.user_id AND h.character_id=o.character_id WHERE o.id=? AND o.user_id=? AND o.character_id=? AND o.status='published'",[operationId,owner,character])
 if(!current||sourceGeneration(current)!==state.epoch)return {changed:false}
 const m=structuredClone(state.memory),before=JSON.stringify(m),direct=importantDeclarations(current.text)
 for(const declaration of direct)if(!applyQuote(state,m,declaration.text,Number(current.user_message_id),declaration.start,declaration.end,declaration.kind??'preference',profile))m.paused=true
 const due=count%policyFor(profile).consolidate===0
 if(!due){const saved=JSON.stringify(m)!==before?await saveMemory(db,state,m,{work:null}):state;return {changed:JSON.stringify(m)!==before,state:saved}}
 const rows=(await db.execute({sql:"SELECT o.*,h.content AS text FROM chat_operations o JOIN conversation_history h ON h.id=o.user_message_id AND h.telegram_id=o.user_id AND h.character_id=o.character_id WHERE o.user_id=? AND o.character_id=? AND o.status='published' AND o.assistant_message_id>? ORDER BY o.assistant_message_id LIMIT ?",args:[owner,character,state.cursor,RESOURCE_LIMITS.learningWindow]})).rows as any[]
 const receipts=new Map<number,{receipt:LearningReceipt;index:number}>()
 for(const row of [...rows,current]){
  let r:LearningReceipt;try{r=JSON.parse(row.metadata_json??'{}').learning}catch{continue}
  if(r?.v!==2||r.epoch!==state.epoch||r.status!=='complete'||!r.delta||!parseLearningDelta(r.delta)||!Array.isArray(r.map)||r.map.length>2||!r.map.every(id=>Number.isSafeInteger(id)&&id>=0))continue
  for(const index of r.delta.seen)if(Number.isInteger(index)&&index>=0&&index<r.map.length){const id=r.map[index]===0?Number(row.assistant_message_id):r.map[index];receipts.set(id,{receipt:r,index})}
 }
 let cursor=state.cursor,blocked=false
 for(const row of rows){
  const id=Number(row.assistant_message_id)
  if(sourceGeneration(row)!==state.epoch){cursor=id;continue}
  const masked=redactSource(state,Number(row.user_message_id),row.text)
  if(masked.excluded||!safeSource(masked.text)){cursor=id;continue}
  const record=receipts.get(id),local=explicitFact(masked.text)
  if(!record&&!local){blocked=true;break} // No silent omission of missing/truncated extraction.
  let accepted=true
  if(local)accepted=applyQuote(state,m,local.text,Number(row.user_message_id),masked.text.indexOf(local.text),masked.text.indexOf(local.text)+local.text.length,local.kind??'preference',profile)
  if(record){
   const ops=record.receipt.delta!.ops.filter(o=>o[0]===record.index)
   for(const [,start,end,kind] of ops){
    if(start<0||end>masked.text.length||masked.redacted.some(([a,b])=>start<b&&end>a))continue
    const quote=masked.text.slice(start,end)
    if(!accepted||!applyQuote(state,m,quote,Number(row.user_message_id),start,end,kind,profile)){accepted=false;break}
   }
  }
  if(!accepted){m.paused=true;blocked=true;break}
  cursor=id
 }
 const changed=JSON.stringify(m)!==before||cursor!==state.cursor
 const saved=changed?await saveMemory(db,state,m,{cursor,work:null,next:count+policyFor(profile).consolidate}):state
 return {changed,blocked,cursor,state:saved}
}
