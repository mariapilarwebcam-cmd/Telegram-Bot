import {randomUUID} from 'node:crypto'
import {readMemory,saveMemory,redactSource,suppressed,sourceGeneration,type State,type SQL} from './narrative-memory'
import {normalize,bytes,safeSource,preferenceScope,type Memory,type Fact} from './narrative-memory-policy'
import {policyFor,RESOURCE_LIMITS,type EconomicProfile} from './chat-resource-policy'
import {verifyLearningDelta,parseLearningDelta,type LearningDelta,type LearningSource} from './narrative-learning-protocol'
import {activeDeclarations,acceptsNarrativeProposal,acknowledgesNarrativeEvent,characterEvent,characterMemory,characterProposal} from './narrative-recall'
import {semanticSpans} from './conversation-semantic-spans'
import type {ConversationStyle} from './conversation-style'
export type LearningFrame={epoch:string;nonce:string;sources:LearningSource[]}
export type LearningReceipt={v:2;epoch:string;status:'complete'|'invalid'|'excluded'|'paused';map:number[];delta?:LearningDelta;reason?:'missing'|'format'|'evidence'}
const one=async(db:SQL,sql:string,args:any[]=[]) => (await db.execute({sql,args})).rows[0] as any
type ReceiptSource={assistant_message_id:number;user_message_id:number;text:string;request_id:string;metadata_json:string|null}
const publishedUser=`FROM chat_operations o JOIN conversation_history h
 ON h.id=o.user_message_id AND h.telegram_id=o.user_id AND h.character_id=o.character_id AND h.role='user' AND h.content=o.message
 WHERE o.user_id=? AND o.character_id=? AND o.status='published' AND o.assistant_message_id>?`
const appliedAdmission="EXISTS(SELECT 1 FROM conversation_projection_admissions p WHERE p.operation_id=o.id AND p.disposition='applied')"

function learningIndex(rows:readonly ReceiptSource[],epoch:string){
 const records=new Map<number,{receipt:LearningReceipt;index:number}>()
 for(const row of rows){
  if(sourceGeneration(row)!==epoch)continue
  let receipt:LearningReceipt|undefined
  try{receipt=JSON.parse(row.metadata_json??'{}').learning}catch{continue}
  if(receipt?.v!==2||receipt.epoch!==epoch||receipt.status!=='complete'||!parseLearningDelta(receipt.delta)||
     !Array.isArray(receipt.map)||receipt.map.length>2||!receipt.map.every(id=>Number.isSafeInteger(id)&&id>=0))continue
  for(const index of receipt.delta!.seen){
   const source=receipt.map[index]
   if(source===undefined)continue
   const id=source===0?Number(row.assistant_message_id):source
   if(id>Number(row.assistant_message_id)||source!==0&&records.has(id))continue
   records.set(id,{receipt,index})
  }
 }
 return records
}

async function recoveriesFor(db:SQL,state:State,ids:readonly number[],projected:boolean){
 if(ids.length===0)return []
 const {rows}=await db.execute({sql:`SELECT o.assistant_message_id,o.request_id,o.metadata_json FROM chat_operations o
  WHERE o.user_id=? AND o.character_id=? AND o.status='published'
   AND o.assistant_message_id>? AND json_extract(o.metadata_json,'$.learning.epoch')=?
   AND json_extract(o.metadata_json,'$.learning.status')='complete'
   AND EXISTS(SELECT 1 FROM json_each(o.metadata_json,'$.learning.map') ref
     JOIN json_each(o.metadata_json,'$.learning.delta.seen') seen ON seen.value=ref.key
     WHERE ref.value IN (${ids.map(()=>'?').join(',')}))
   ${projected?'AND '+appliedAdmission:''} ORDER BY o.assistant_message_id`,
  args:[state.user_id,state.character_id,Math.min(...ids),state.epoch,...ids]})
 return rows as ReceiptSource[]
}

function declarationsAt(masked:{text:string;redacted:readonly [number,number][]},corroboratedOnly=false){
 return activeDeclarations(masked.text).filter(declaration=>
  (!corroboratedOnly||!declaration.key.startsWith('recalled-event:'))&&
  !masked.redacted.some(([start,end])=>declaration.start<end&&declaration.end>start))
}

export async function prepareLearning(db:SQL,state:State|null,message:string,history:readonly any[],count:number,profile:EconomicProfile,style?:ConversationStyle,projected=false):Promise<LearningFrame|null>{
 if(!state?.enabled||state.memory.paused)return null
 const current={id:0,userId:0,text:message,excluded:!safeSource(message),contextIndex:history.length}
 const sources:LearningSource[]=[current]
 if(count>0&&count%policyFor(profile).consolidate===0){
  const {rows}=await db.execute({sql:`SELECT o.assistant_message_id,o.user_message_id,h.content AS text,o.request_id,o.metadata_json
   ${publishedUser} ${style?'AND o.conversation_style=?':''} ${projected?'AND '+appliedAdmission:''}
   ORDER BY o.assistant_message_id LIMIT ?`,args:[state.user_id,state.character_id,state.cursor,...(style?[style]:[]),RESOURCE_LIMITS.learningWindow]})
  const pending=(rows as ReceiptSource[]).flatMap(row=>{
   if(sourceGeneration(row)!==state.epoch||!safeSource(row.text))return []
   const userId=Number(row.user_message_id),masked=redactSource(state,userId,row.text)
   if(masked.excluded||!safeSource(masked.text)||bytes(masked.text)>RESOURCE_LIMITS.catchupBytes)return []
   return [{id:Number(row.assistant_message_id),userId,text:masked.text,redacted:masked.redacted}]
  })
  const local=learningIndex(rows,state.epoch)
  const unresolved=pending.filter(source=>!local.has(source.id)&&!declarationsAt(source,projected).length)
  const recovered=learningIndex(await recoveriesFor(db,state,unresolved.map(source=>source.id),projected),state.epoch)
  const candidate=unresolved.find(source=>!recovered.has(source.id))
  if(candidate){
   const contextIndex=history.findIndex(turn=>turn.id===candidate.userId)
   sources.push({...candidate,...(contextIndex>=0?{contextIndex}:{})})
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
 if(existing){
  const older=existing.source>source||existing.source===source&&existing.start>start||existing.since!==undefined&&source<=existing.since
  const sameOccurrence=existing.source===source&&existing.start===start&&existing.end===end&&existing.text===text&&
   (!support||existing.support?.includes(support[0]))
  if(older||sameOccurrence||!explicit&&existing.confirmed||existing.source===0&&existing.since===undefined&&!explicit?.correction)return true
 }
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
 const projected=options.scopedPreferences===true
 const scope=publishedUser+(projected?' AND (o.id=? OR '+appliedAdmission+')':'')
 const args=[owner,character,state.cursor,...(projected?[operationId]:[]),RESOURCE_LIMITS.learningWindow]
 const scansql="SELECT o.*,h.content AS text "+scope
 const older=(await db.execute({sql:scansql+" ORDER BY o.assistant_message_id LIMIT ?",args})).rows as ReceiptSource[]
 // Keep the oldest recovery boundary and also consolidate fresh turns when a
 // pending hole pins a full window. Only the contiguous oldest scan moves it.
 const full=older.length===RESOURCE_LIMITS.learningWindow
 const recent=full?(await db.execute({sql:scansql+" ORDER BY o.assistant_message_id DESC LIMIT ?",args})).rows as ReceiptSource[]:[]
 const head=new Set(older.map(row=>Number(row.assistant_message_id)))
 const rows=[...older,...recent.reverse().filter(row=>!head.has(Number(row.assistant_message_id)))]
 const index=learningIndex([...rows,current],state.epoch)
 const holes=rows.filter(row=>sourceGeneration(row)===state.epoch&&!index.has(Number(row.assistant_message_id))).map(row=>Number(row.assistant_message_id))
 const recovered=learningIndex(await recoveriesFor(db,state,holes,projected),state.epoch)
 let cursor=state.cursor,blocked=false
 const pending:number[]=[]
 for(const row of rows){
  const id=Number(row.assistant_message_id)
  if(sourceGeneration(row)!==state.epoch||!safeSource(row.text)){
   if(!pending.length&&head.has(id))cursor=id
   continue
  }
  const masked=redactSource(state,Number(row.user_message_id),row.text)
  if(masked.excluded||!safeSource(masked.text)){
   if(!pending.length&&head.has(id))cursor=id
   continue
  }
  const record=index.get(id)??recovered.get(id)
  const local=declarationsAt(masked,options.corroboratedOnly)
  if(!record&&!local.length){
   blocked=true;pending.push(id);continue
  }
  let accepted=true
  for(const declaration of local)if(!applyQuote(state,m,declaration.text,Number(row.user_message_id),declaration.start,declaration.end,declaration.kind,profile,declaration,undefined,projected)&&declaration.kind==='limit'){accepted=false;break}
  if(record&&accepted){
   const ops=record.receipt.delta!.ops.filter(o=>o[0]===record.index)
   const semantic=projected&&ops.length?semanticSpans(masked.text):[]
   for(const [,start,end,kind] of ops){
    if(start<0||end>masked.text.length||masked.redacted.some(([a,b])=>start<b&&end>a))continue
    if(local.some(declaration=>declaration.start<=start&&declaration.end>=end))continue
    const declared=semantic.find(fact=>fact.start===start&&fact.end===end&&fact.kind===kind)
    if(!applyQuote(state,m,masked.text.slice(start,end),Number(row.user_message_id),start,end,kind,profile,declared,undefined,projected)){accepted=false;break}
   }
  }
  if(!accepted){m.paused=true;blocked=true;break}
  if(!pending.length&&head.has(id))cursor=id
 }
 const changed=JSON.stringify(m)!==before||cursor!==state.cursor
 const saved=changed?await saveMemory(db,state,m,{cursor,work:null,next:count+policyFor(profile).consolidate}):state
 return {changed,blocked,cursor,state:saved,pending}
}
