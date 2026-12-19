import {conversationProjectionInstalled} from './conversation-projection-schema'
import {readConversationProjection} from './conversation-projection'
import {createHash} from 'node:crypto'
import {readMemory,filterRecentMemory,type SQL,type State} from '@/lib/narrative-memory'
import {NARRATIVE_MEMORY_ENABLED} from '@/lib/narrative-memory-policy'
import {VISUAL_SLOTS,renderVisual,type Components,type Slot,type VisualDelta} from './visual-context-protocol'
import {readChatMessageStyles} from './chat-mode-context'
import type {ConversationStyle} from './conversation-style'
type Field={value:Components;sources:number[]}
type Document={v:1;fields:Partial<Record<Slot,Field>>;evidence?:Record<string,string>}
export type VisualSnapshot={unified?:true;revision:number;through:number;stamp:string;document:Document;guard?:{epoch:string;revision:number;enabled:number}}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const stamp=(m:State|null)=>m?hash(m.epoch+'|'+m.revision+'|'+m.enabled+'|'+m.memory.paused):'none'
const EXPECTED_VISUAL_DDL="CREATE TABLE visual_context_states (\n user_id TEXT NOT NULL,\n character_id INTEGER NOT NULL,\n revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision)='integer' AND revision BETWEEN 0 AND 9007199254740991),\n through_id INTEGER NOT NULL DEFAULT 0 CHECK(typeof(through_id)='integer' AND through_id BETWEEN 0 AND 9007199254740991),\n operation_id TEXT,\n memory_stamp TEXT NOT NULL,\n state_json TEXT NOT NULL DEFAULT '{\"v\":1,\"fields\":{}}'\n CHECK(json_valid(state_json) AND coalesce(json_extract(state_json,'$.v')=1,0) AND length(CAST(state_json AS BLOB))<=4096),\n PRIMARY KEY(user_id,character_id),\n FOREIGN KEY(character_id) REFERENCES user_characters(id) ON DELETE CASCADE,\n FOREIGN KEY(user_id) REFERENCES users(telegram_id) ON DELETE CASCADE\n)"
export async function visualSchema(db:SQL){
 const rows=(await db.execute("SELECT sql FROM sqlite_schema WHERE type='table' AND name='visual_context_states'")).rows
 if(!rows.length)return false
 const columns=(await db.execute('PRAGMA table_info(visual_context_states)')).rows
 if(columns.map((r:any)=>r.name).join(',')!=='user_id,character_id,revision,through_id,operation_id,memory_stamp,state_json'||columns.some((r:any)=>!r.notnull&&r.name!=='operation_id'))throw Error('visual_schema_incompatible')
 const ddl=String(rows[0].sql).replace(/\s+/g,' ').trim().replace(/;$/,'').toLowerCase()
 if(ddl!==EXPECTED_VISUAL_DDL.replace(/\s+/g,' ').trim().toLowerCase())throw Error('visual_schema_incompatible')
 if((await db.execute("SELECT name FROM sqlite_schema WHERE type='trigger' AND tbl_name='visual_context_states'")).rows.length)throw Error('visual_schema_incompatible')
 for(const part of ["primary key(user_id,character_id)","length(cast(state_json as blob))<=4096","foreign key(character_id) references user_characters(id) on delete cascade","foreign key(user_id) references users(telegram_id) on delete cascade"])if(!ddl.includes(part))throw Error('visual_schema_incompatible')
 return true
}
export async function readVisualState(db:SQL,owner:string,character:number,m?:State|null):Promise<VisualSnapshot|null>{
 const unified=await conversationProjectionInstalled(db)
 if(unified){
  const current=m===undefined?(NARRATIVE_MEMORY_ENABLED?await readMemory(db,owner,character):null):m
  const view=await readConversationProjection(db,current)
  return {unified:true,revision:view.revision,through:view.sourceId,stamp:stamp(current),document:{v:1,fields:view.visual??{}}}
 }
 return readLegacyVisualState(db,owner,character,m)
}
export async function readLegacyVisualState(db:SQL,owner:string,character:number,m?:State|null,repair=true):Promise<VisualSnapshot|null>{
 if(!await visualSchema(db))return null
 const current=m===undefined?(NARRATIVE_MEMORY_ENABLED?await readMemory(db,owner,character):null):m
 const row=(await db.execute({sql:'SELECT v.* FROM visual_context_states v JOIN user_characters c ON c.id=v.character_id AND c.telegram_id=v.user_id WHERE v.user_id=? AND v.character_id=?',args:[owner,character]})).rows[0]
 if(!row)return {revision:-1,through:0,stamp:stamp(current),document:{v:1,fields:{}},guard:current?{epoch:current.epoch,revision:current.revision,enabled:current.enabled}:undefined}
 if(!Number.isSafeInteger(row.revision)||!Number.isSafeInteger(row.through_id))throw Error('visual_state_invalid')
 let document:Document={v:1,fields:{}}
 if(row.memory_stamp===stamp(current)){
  const parsed=JSON.parse(String(row.state_json))
  if(parsed.v!==1||!parsed.fields||Object.keys(parsed).some(k=>!['v','fields','evidence'].includes(k))||Object.keys(parsed.fields).some(k=>!VISUAL_SLOTS.includes(k as Slot)))throw Error('visual_state_invalid')
  const ids=[...new Set(Object.values(parsed.fields).flatMap((f:any)=>Array.isArray(f?.sources)?f.sources:[]))].filter((id:any)=>Number.isSafeInteger(id)) as number[]
  if(ids.length>70)throw Error('visual_state_invalid')
  const sourceRows=ids.length?(await db.execute({sql:'SELECT id,role,content FROM conversation_history WHERE telegram_id=? AND character_id=? AND id IN ('+ids.map(()=>'?').join(',')+')',args:[owner,character,...ids]})).rows:[]
  const permitted=current?filterRecentMemory(current,sourceRows):sourceRows
  const sources=new Map(permitted.map((r:any)=>[Number(r.id),r]))
  for(const slot of VISUAL_SLOTS){
   const field=parsed.fields[slot]
   if(!field)continue
   if(!Array.isArray(field.sources)||!field.sources.length||field.sources.length>10||!renderVisual(slot,field.value,5,'female')&&!renderVisual(slot,field.value,5,'male'))continue
   let valid=true
   for(const id of field.sources){
    const source={id,hash:parsed.evidence?.[id]}
    if(!Number.isSafeInteger(source.id)||!/^[a-f0-9]{64}$/.test(source.hash??'')){valid=false;break}
    const allowed=sources.get(source.id) as {content:string}|undefined
    if(!allowed||hash(String(allowed.content))!==source.hash){valid=false;break}
   }
   if(valid){document.fields[slot]=field;document.evidence??={};for(const id of field.sources)document.evidence[id]=parsed.evidence[id]}
  }
 }
 if(repair&&(JSON.stringify(document)!==String(row.state_json)||row.memory_stamp!==stamp(current))){
  const purged=await db.execute({sql:'UPDATE visual_context_states SET state_json=?,memory_stamp=?,revision=revision+1 WHERE user_id=? AND character_id=? AND revision=?',args:[JSON.stringify(document),stamp(current),owner,character,row.revision]})
  if(purged.rowsAffected!==1)throw Error('visual_state_conflict')
  row.revision=Number(row.revision)+1
 }
 return {revision:Number(row.revision),through:Number(row.through_id),stamp:stamp(current),document,guard:current?{epoch:current.epoch,revision:current.revision,enabled:current.enabled}:undefined}
}
export function visualSummary(s:VisualSnapshot|null){return s?Object.fromEntries(Object.entries(s.document.fields).map(([k,v])=>[k,v!.value])):{}}
export async function applyVisualDelta(db:SQL,owner:string,character:number,operation:string,before:VisualSnapshot,delta:VisualDelta,turns:readonly {id:number;role:string;content:string}[]){
 const op=(await db.execute({sql:"SELECT * FROM chat_operations WHERE id=? AND user_id=? AND character_id=? AND status='published'",args:[operation,owner,character]})).rows[0]
 if(!op)return false
 const through=Number(op.assistant_message_id)
 const current=await readVisualState(db,owner,character)
 if(!current||current.unified||current.revision!==before.revision||current.stamp!==before.stamp||through<=current.through)return false
 const latest=(await db.execute({sql:'SELECT MAX(id) n FROM conversation_history WHERE telegram_id=? AND character_id=?',args:[owner,character]})).rows[0]
 if(Number(latest?.n)!==through)return false
 const document:Document=structuredClone(current.document)
 if(turns.length>10)return false
 for(const t of turns){const row=(await db.execute({sql:'SELECT id,role,content FROM conversation_history WHERE id=? AND telegram_id=? AND character_id=?',args:[t.id,owner,character]})).rows[0];if(!row||row.role!==t.role||row.content!==t.content)return false}
 for(const change of delta.ops){
  if(!['character','both'].includes(change.subject)||change.time!=='current')continue
  if(change.negated||change.value===null){delete document.fields[change.slot];continue}
  const t=turns[change.source.turn]
  if(!t||!Number.isSafeInteger(t.id))return false
  if(JSON.stringify(document.fields[change.slot]?.value)===JSON.stringify(change.value))continue
  document.fields[change.slot]={value:change.value,sources:turns.map(t=>t.id)}
  document.evidence??={};for(const t of turns)document.evidence[t.id]=hash(t.content)
 }
 if(document.evidence){const used=new Set(Object.values(document.fields).flatMap(f=>f!.sources));for(const id of Object.keys(document.evidence))if(!used.has(Number(id)))delete document.evidence[id]}
 const json=JSON.stringify(document)
 if(new TextEncoder().encode(json).length>4096)return false
 const guard=before.guard
 const memoryCondition=NARRATIVE_MEMORY_ENABLED?(guard?' AND EXISTS(SELECT 1 FROM narrative_memories WHERE user_id=? AND character_id=? AND epoch=? AND revision=? AND enabled=?)':' AND NOT EXISTS(SELECT 1 FROM narrative_memories WHERE user_id=? AND character_id=?)'):''
 const memoryArgs=NARRATIVE_MEMORY_ENABLED?(guard?[owner,character,guard.epoch,guard.revision,guard.enabled]:[owner,character]):[]
 // Insert/update are single statements with ownership, revision and monotonic publication guards.
 const args=[before.stamp,json,through,operation,owner,character]
 if(before.revision===-1){
  const result=await db.execute({sql:"INSERT OR IGNORE INTO visual_context_states(memory_stamp,state_json,through_id,operation_id,user_id,character_id) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM user_characters WHERE telegram_id=? AND id=?) AND (SELECT MAX(id) FROM conversation_history WHERE telegram_id=? AND character_id=?)=?"+memoryCondition,args:[...args,owner,character,owner,character,through,...memoryArgs]})
  return result.rowsAffected===1
 }
 const result=await db.execute({sql:'UPDATE visual_context_states SET memory_stamp=?,state_json=?,through_id=?,operation_id=?,revision=revision+1 WHERE user_id=? AND character_id=? AND revision=? AND through_id<? AND (SELECT MAX(id) FROM conversation_history WHERE telegram_id=? AND character_id=?)=?'+memoryCondition,args:[...args,before.revision,through,owner,character,through,...memoryArgs]})
 return result.rowsAffected===1
}
export async function loadVisualPresentation(db:SQL,owner:string,character:number,level:number,gender:string,m?:State|null,style?:ConversationStyle){
 const state=await readVisualState(db,owner,character,m)
 if(!state)return {fields:{},privateScope:undefined,semantic:true}
 if(!state.unified){
  const latest=(await db.execute({sql:'SELECT MAX(id) n FROM conversation_history WHERE telegram_id=? AND character_id=?',args:[owner,character]})).rows[0]
  if(Number(latest?.n??0)>state.through)return {fields:{},privateScope:undefined,semantic:true}
 }
 const fields:Partial<Record<Slot,string>>={}
 const styles=style?await readChatMessageStyles(db,owner,character,Object.values(state.document.fields).flatMap(f=>f?.sources??[])):undefined
 for(const slot of VISUAL_SLOTS){const f=state.document.fields[slot];if(f&&(!styles||f.sources.length&&f.sources.every(source=>styles.get(source)===style))){const text=renderVisual(slot,f.value,level,gender);if(text)fields[slot]=text}}
 return {fields,semantic:true,privateScope:Object.keys(fields).length?hash('visual|'+owner+'|'+character):undefined}
}

/** Phase 2 bridge: keep conversation-derived fields across cursor/additive learning.
 * Never rebind a correction, deletion, new limit, consent change or privacy change.
 * Source documents are untouched and still revalidated by readVisualState.
 */
export async function preserveVisualAfterAdditiveLearning(db:SQL,before:State,after:State){
 if(before.user_id!==after.user_id||before.character_id!==after.character_id||before.epoch!==after.epoch||before.enabled!==1||after.enabled!==1||before.revision>=after.revision)return false
 const privacy=(s:State)=>JSON.stringify([s.memory.suppressed,s.memory.forgotten??[],s.memory.pace,s.memory.pace_source,s.memory.paused,s.memory.items.filter(f=>f.kind==='limit')])
 if(privacy(before)!==privacy(after)||before.memory.items.some(old=>!after.memory.items.some(item=>JSON.stringify(item)===JSON.stringify(old))))return false
 if(!await visualSchema(db))return false
 const result=await db.execute({sql:'UPDATE visual_context_states SET memory_stamp=?,revision=revision+1 WHERE user_id=? AND character_id=? AND memory_stamp=? AND EXISTS(SELECT 1 FROM narrative_memories WHERE user_id=? AND character_id=? AND epoch=? AND revision=? AND enabled=1)',args:[stamp(after),before.user_id,before.character_id,stamp(before),after.user_id,after.character_id,after.epoch,after.revision]})
 return result.rowsAffected===1
}
