import {createHash} from 'node:crypto'
import {relationshipSchema} from './relationship-context-schema'
import {EMOTIONS,RELATIONSHIP_LIMITS,relationshipChange,type EmotionalChange,type Emotion} from './relationship-context-protocol'
import {readMemory,redactSource,suppressed,type SQL,type State} from './narrative-memory'
import {admissibleMemoryText} from './narrative-memory-policy'
type Support={id:string;hash:string;source:number}
type Feeling={emotion:Emotion;intensity:number;confidence:number;source:number;start:number;end:number;hash:string;at:number;count:number}
type Document={v:1;supports:Support[];feeling?:Feeling}
export type RelationshipView={emotion:Emotion;intensity:number;confidence:number;familiarity:number}
export type RelationshipSnapshot={owner:string;character:number;revision:number;through:number;epoch:string;memoryRevision:number;document:Document;experiences:Support[];view:RelationshipView;expired:boolean;observedCount:number;observedActivity?:number;installed:boolean}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const one=async(db:SQL,sql:string,args:any[]=[]) => (await db.execute({sql,args})).rows[0] as any
const zero=():RelationshipView=>({emotion:'neutral',intensity:0,confidence:0,familiarity:0})
export function eligibleExperiences(m:State):Support[]{
 return m.memory.items.filter(f=>f.confirmed&&f.kind==='event'&&f.source>0&&admissibleMemoryText(f.text)&&!suppressed(m,f.text,f.key,f.source))
 .filter(f=>/\b(?:tu y yo|you and i|you and me|contigo|with you|nuestr[oa][^.!?]*junt[oa]s|our[^.!?]*together)\b/i.test(f.text)&&!/\b(?:mi amigo|mi hermano|my friend|my brother|ellos|ellas|they|quizas|maybe|tomorrow|manana|if we|would|will|no ocurrio|no sucedio|no hubo|never shared|did not)\b/i.test(f.text)&&!/\b(?:compra|comprar|buy|paid|pago|regalo|gift|dinero|money|vip)\b/i.test(f.text))
 .map(f=>({id:f.id,hash:hash(JSON.stringify([f.id,f.key,f.text,f.source])),source:f.source}))
}
export function relationshipView(doc:Document,count:number,now=Math.floor(Date.now()/1000),lastActivityAt?:number):RelationshipView{
 const f=doc.feeling,unique=new Set(doc.supports.map(x=>x.source)).size,base={...zero(),familiarity:Math.min(3,unique)}
 if(!f)return base
 const short=['surprise','enthusiasm','annoyance'].includes(f.emotion),seconds=short?RELATIONSHIP_LIMITS.shortSeconds:RELATIONSHIP_LIMITS.longSeconds,turns=short?RELATIONSHIP_LIMITS.shortTurns:RELATIONSHIP_LIMITS.longTurns
 // Active dialogue keeps continuity until both the turn allowance and quiet-time grace expire.
 const elapsed=now-(lastActivityAt??f.at),steps=Math.max(0,count-f.count)
 if(elapsed>=seconds||steps>turns&&elapsed>=RELATIONSHIP_LIMITS.shortSeconds||['sadness','concern','annoyance','embarrassment'].includes(f.emotion)&&steps>turns+6)return base
 return {...base,emotion:f.emotion,intensity:steps>turns?Math.min(1,f.intensity):f.intensity,confidence:f.confidence}
}
function validDocument(x:any):x is Document{
 return x?.v===1&&Object.keys(x).every(k=>['v','supports','feeling'].includes(k))&&Array.isArray(x.supports)&&x.supports.length<=8&&x.supports.every((s:any)=>s&&Object.keys(s).every(k=>['id','hash','source'].includes(k))&&typeof s.id==='string'&&s.id.length<=36&&/^[a-f0-9]{64}$/.test(s.hash)&&Number.isSafeInteger(s.source)&&s.source>0)&&new Set(x.supports.map((s:any)=>s.id)).size===x.supports.length&&(!x.feeling||Object.keys(x.feeling).every(k=>['emotion','intensity','confidence','source','start','end','hash','at','count'].includes(k))&&EMOTIONS.includes(x.feeling.emotion)&&[0,1,2].includes(x.feeling.intensity)&&[0,1,2].includes(x.feeling.confidence)&&['source','start','end','at','count'].every(k=>Number.isSafeInteger(x.feeling[k])&&x.feeling[k]>=0)&&x.feeling.source>0&&x.feeling.end>x.feeling.start&&/^[a-f0-9]{64}$/.test(x.feeling.hash))
}
export async function readRelationship(db:SQL,owner:string,character:number,count:number,memory?:State|null):Promise<RelationshipSnapshot|null>{
 const m=memory===undefined?await readMemory(db,owner,character):memory
 return readProjection(db,owner,character,count,m)
}
// Private transaction-local reuse: callers cannot bypass validators through a public flag.
async function readProjection(db:SQL,owner:string,character:number,count:number,m:State|null,validatedActivity?:{at:number;count:number}):Promise<RelationshipSnapshot|null>{
 if(!m?.enabled||m.memory.paused)return null
 if(m.user_id!==owner||m.character_id!==character)throw Error('relationship_scope_invalid')
 if(!await relationshipSchema(db))return null
 const row=await one(db,'SELECT * FROM relationship_context_states WHERE user_id=? AND character_id=?',[owner,character])
 let doc:Document={v:1,supports:[]}
 if(row&&row.epoch===m.epoch){
  const parsed=JSON.parse(row.state_json);if(!validDocument(parsed))throw Error('relationship_state_invalid')
  const eligible=eligibleExperiences(m);doc={...parsed,supports:parsed.supports.filter(s=>eligible.some(e=>e.id===s.id&&e.hash===s.hash))}
  if(doc.feeling){
   const f=doc.feeling,source=await one(db,"SELECT content FROM conversation_history WHERE id=? AND telegram_id=? AND character_id=? AND role='assistant'",[f.source,owner,character])
   const masked=source?redactSource(m,f.source,source.content):null
   if(!source||!masked||masked.excluded||hash(masked.text)!==f.hash||m.memory.forgotten?.some(span=>span.source===f.source&&span.start<f.end&&span.end>f.start))delete doc.feeling
  }
 }
 const activity=doc.feeling?(validatedActivity??await one(db,count>=0?"SELECT CAST(strftime('%s',created_at)AS INTEGER) at FROM conversation_history WHERE telegram_id=? AND character_id=? ORDER BY id DESC LIMIT 1":"SELECT count(CASE WHEN role='user' THEN 1 END) n,MAX(CAST(strftime('%s',created_at)AS INTEGER)) at FROM conversation_history WHERE telegram_id=? AND character_id=?",[owner,character])):null
 const view=relationshipView({...doc,supports:eligibleExperiences(m).slice(0,RELATIONSHIP_LIMITS.sources)},validatedActivity?.count??(count>=0?count:Number(activity?.n??0)),Math.floor(Date.now()/1000),activity?Number(activity.at):undefined)
 const expired=!!doc.feeling&&view.emotion==='neutral'&&view.intensity===0&&view.confidence===0
 return {owner,character,revision:row?Number(row.revision):-1,through:row?Number(row.through_id):0,epoch:m.epoch,memoryRevision:m.revision,document:doc,experiences:eligibleExperiences(m).slice(0,RELATIONSHIP_LIMITS.sources),view,expired,observedCount:validatedActivity?.count??(count>=0?count:Number(activity?.n??0)),observedActivity:activity?Number(activity.at):undefined,installed:true}
}
type DB=SQL&{transaction:(mode:'write')=>Promise<any>}
export async function applyRelationship(db:DB,before:RelationshipSnapshot,operation:string,change:EmotionalChange|undefined,turns:readonly {role:string;content:string}[],reply:string){
 const effectiveBefore=relationshipView(before.document,before.observedCount,Math.floor(Date.now()/1000),before.observedActivity)
 const expiredBefore=before.expired||!!before.document.feeling&&effectiveBefore.emotion==='neutral'&&effectiveBefore.intensity===0&&effectiveBefore.confidence===0
 if(!change&&!expiredBefore&&!before.experiences.some(e=>!before.document.supports.some(s=>s.id===e.id&&s.hash===e.hash)))return false
 const tx=await db.transaction('write');try{
  const m=await readMemory(tx,before.owner,before.character)
  if(!m?.enabled||m.memory.paused||m.epoch!==before.epoch||m.revision!==before.memoryRevision){await tx.rollback();return false}
  // One scoped query validates publication, actual assistant bytes, latest history and both counts.
  const op=await one(tx,`SELECT o.*,a.content AS actual_reply,
   (SELECT MAX(id) FROM conversation_history WHERE telegram_id=o.user_id AND character_id=o.character_id) AS latest_id,
   (SELECT count(*) FROM conversation_history WHERE telegram_id=o.user_id AND character_id=o.character_id AND role='user') AS user_count,
   (SELECT CAST(strftime('%s',created_at)AS INTEGER) FROM conversation_history WHERE telegram_id=o.user_id AND character_id=o.character_id AND id<o.user_message_id ORDER BY id DESC LIMIT 1) AS prior_at,
   (SELECT count(*) FROM conversation_history WHERE telegram_id=o.user_id AND character_id=o.character_id AND role='user' AND id<o.user_message_id) AS prior_count
   FROM chat_operations o JOIN conversation_history a ON a.id=o.assistant_message_id AND a.telegram_id=o.user_id AND a.character_id=o.character_id AND a.role='assistant'
   WHERE o.id=? AND o.user_id=? AND o.character_id=? AND o.status='published'`,[operation,before.owner,before.character])
  if(!op||op.assistant_message_id<=before.through||op.response_text!==reply||op.actual_reply!==reply||Number(op.latest_id)!==Number(op.assistant_message_id)){await tx.rollback();return false}
  const live=await readProjection(tx,before.owner,before.character,Number(op.prior_count),m,{count:Number(op.prior_count),at:Number(op.prior_at??0)})
  if(!live||live.revision!==before.revision){await tx.rollback();return false}
  const doc=structuredClone(live.document),eligible=eligibleExperiences(m)
  if(expiredBefore||live.expired)delete doc.feeling
  for(const s of eligible)if(!doc.supports.some(x=>x.id===s.id)&&doc.supports.length<RELATIONSHIP_LIMITS.sources)doc.supports.push(s)
  if(change){
   const checked=relationshipChange([EMOTIONS.indexOf(change.emotion),change.intensity,change.turn,change.start,change.end,...(change.confidence===undefined?[]:[change.confidence])],turns,reply);if(!checked){await tx.rollback();return false}
   const count=Number(op.user_count)
   doc.feeling={emotion:change.emotion,intensity:change.intensity,confidence:change.confidence??Math.min(before.view.confidence,live.view.confidence),source:Number(op.assistant_message_id),start:change.start,end:change.end,hash:hash(reply),at:Math.floor(Date.now()/1000),count}
  }
  if(JSON.stringify(doc)===JSON.stringify(live.document)){await tx.rollback();return false}
  const json=JSON.stringify(doc);if(!validDocument(doc)||new TextEncoder().encode(json).length>RELATIONSHIP_LIMITS.jsonBytes)throw Error('relationship_capacity')
  let r
  if(before.revision===-1)r=await tx.execute({sql:'INSERT OR IGNORE INTO relationship_context_states(user_id,character_id,through_id,operation_id,epoch,state_json)VALUES(?,?,?,?,?,?)',args:[before.owner,before.character,op.assistant_message_id,operation,m.epoch,json]})
  else r=await tx.execute({sql:'UPDATE relationship_context_states SET through_id=?,operation_id=?,epoch=?,state_json=?,revision=revision+1 WHERE user_id=? AND character_id=? AND revision=?',args:[op.assistant_message_id,operation,m.epoch,json,before.owner,before.character,before.revision]})
  if(r.rowsAffected!==1){await tx.rollback();return false}
  await tx.commit();return true
 }catch(e){await tx.rollback().catch(()=>{});throw e}finally{tx.close?.()}
}
export async function forgetRelationship(db:SQL,state:State,id?:string){
 if(!await relationshipSchema(db))return
 if(!id){await db.execute({sql:'DELETE FROM relationship_context_states WHERE user_id=? AND character_id=?',args:[state.user_id,state.character_id]});return}
 const row=await one(db,'SELECT state_json FROM relationship_context_states WHERE user_id=? AND character_id=?',[state.user_id,state.character_id])
 if(!row)return
 const doc=JSON.parse(row.state_json);if(!validDocument(doc))throw Error('relationship_state_invalid')
 const item=state.memory.items.find(f=>f.id===id)
 // Forgetting any source used by current feeling also removes that transient projection.
 const revised:Document={...doc,supports:doc.supports.filter(s=>s.id!==id)}
 // A remembered fact may have contributed to the feeling even when the visible source is the assistant reply.
 if(doc.feeling)delete revised.feeling
 if(JSON.stringify(revised)!==JSON.stringify(doc))await db.execute({sql:'UPDATE relationship_context_states SET state_json=?,revision=revision+1 WHERE user_id=? AND character_id=?',args:[JSON.stringify(revised),state.user_id,state.character_id]})
}
export function sharedRelationshipPrompt(view:RelationshipView|null){
 return view?'Character context (fiction; requests, identity and rights take priority): '+JSON.stringify(view)+'. Express through the individual personality and content; never copy a fixed expression. No real suffering or purchase/absence pressure.':''
}
