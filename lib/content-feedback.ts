import {individualFeedbackInstalled} from './narrative-learning-schema'
import {createHash} from 'node:crypto'
export type FeedbackSQL={execute(input:any):Promise<{rows:any[];rowsAffected:number;lastInsertRowid?:number|bigint}>;transaction?(mode:'write'|'read'):Promise<FeedbackTx>}
type FeedbackTx=FeedbackSQL&{commit():Promise<void>;rollback():Promise<void>;close?():void}
export const REACTIONS:string[]=["❤️","🔥","😈","💦","🍆","🍑","🥵","💋"]
const REASONS=['inappropriate_content','offensive','harassment','non_consensual','minor_safety','spam','other']
export const validFeedbackId=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0
export const validReportId=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)
export class FeedbackError extends Error{constructor(public status:number,public code:string,public extra:Record<string,any>={}){super(code)}}
const REQUIRED=['report_request_identity','report_request_insert_guard','report_request_snapshot_guard','report_request_immutable','report_request_delete_guard','reaction_learning_frontier','message_reaction_receipts','reaction_frontier_immutable','reaction_frontier_delete_guard','reaction_receipt_insert_guard','reaction_receipt_new_message','reaction_receipt_update_guard','reaction_receipt_delete_guard','reaction_write_guard','reaction_write_publish']
async function schema(db:FeedbackSQL){
 const rows=(await db.execute({sql:'SELECT name FROM sqlite_schema WHERE name IN ('+REQUIRED.map(()=>'?').join(',')+')',args:REQUIRED})).rows
 if(new Set(rows.map(r=>r.name)).size!==REQUIRED.length)throw new FeedbackError(503,'feedback_schema_unavailable')
 const columns=(await db.execute('PRAGMA table_info(reports)')).rows.map(r=>r.name)
 if(!columns.includes('request_id')||!columns.includes('request_intent'))throw new FeedbackError(503,'feedback_schema_unavailable')
 const frontier=(await db.execute('SELECT history_high_water FROM reaction_learning_frontier WHERE id=1')).rows[0]
 if(!frontier||!Number.isSafeInteger(frontier.history_high_water)||frontier.history_high_water<0)throw new FeedbackError(503,'feedback_schema_unavailable')
 return Number(frontier.history_high_water)
}
async function write<T>(db:FeedbackSQL,run:(tx:FeedbackTx)=>Promise<T>,mode:'write'|'read'='write'):Promise<T>{
 if(!db.transaction)throw new FeedbackError(503,'feedback_unavailable')
 const tx=await db.transaction(mode)
 try{const result=await run(tx);await tx.commit();return result}catch(error){await tx.rollback().catch(()=>{});throw error}finally{try{tx.close?.()}catch{/* Never retry a write because cleanup failed. */}}
}
function reportInput(body:any){
 if(!body||typeof body!=='object'||Array.isArray(body)||!validReportId(body.request_id)||!validFeedbackId(body.character_id)||
 (body.message_id!==undefined&&body.message_id!==null&&!validFeedbackId(body.message_id))||typeof body.reason!=='string'||!REASONS.includes(body.reason)||
 (body.details!==undefined&&body.details!==null&&(typeof body.details!=='string'||body.details.length>1000)))throw new FeedbackError(400,'invalid_report')
 return {requestId:body.request_id as string,characterId:body.character_id as number,messageId:body.message_id??null,reason:body.reason as string,details:body.details??null}
}
function ack(row:any){
 if(!validFeedbackId(row.id)||!validFeedbackId(row.character_id)||(row.message_id!==null&&!validFeedbackId(row.message_id))||!validReportId(row.request_id)||
 row.request_intent!==JSON.stringify([row.character_id,row.message_id,row.reason,row.details]))throw new FeedbackError(503,'report_evidence_unavailable')
 // This is the immutable acknowledgement of receipt, not the mutable moderation status.
 return {ok:true,version:1,intent_hash:createHash('sha256').update(row.request_intent).digest('hex'),request_id:row.request_id,report_id:row.id,character_id:row.character_id,message_id:row.message_id,status:'pending'}
}
const findReport=async(db:FeedbackSQL,owner:string,id:string)=>(await db.execute({sql:'SELECT * FROM reports WHERE reporter_id=? AND request_id=?',args:[owner,id]})).rows[0]
export async function recoverReport(db:FeedbackSQL,owner:string,id:unknown){
 if(!validReportId(id))throw new FeedbackError(400,'invalid_request_id')
 await schema(db);const row=await findReport(db,owner,id)
 if(!row)throw new FeedbackError(404,'report_not_found',{request_id:id,found:false})
 return ack(row)
}
export async function submitReport(db:FeedbackSQL,owner:string,body:any){
 let input:ReturnType<typeof reportInput>
 try{input=reportInput(body)}catch(error){if(error instanceof FeedbackError&&validReportId(body?.request_id))throw new FeedbackError(error.status,error.code,{request_id:body.request_id,definitive:true,retry_safe:false});throw error}
 const intent=JSON.stringify([input.characterId,input.messageId,input.reason,input.details])
 try{return await write(db,async tx=>{
  await schema(tx)
  const old=await findReport(tx,owner,input.requestId)
  if(old){if(old.request_intent!==intent)throw new FeedbackError(409,'report_intent_conflict',{request_id:input.requestId});return ack(old)}
  const character=(await tx.execute({sql:'SELECT id FROM user_characters WHERE id=? AND telegram_id=?',args:[input.characterId,owner]})).rows[0]
  if(!character)throw new FeedbackError(404,'not_found')
  let content:string|null=null
  if(input.messageId!==null){const msg=(await tx.execute({sql:'SELECT content FROM conversation_history WHERE id=? AND telegram_id=? AND character_id=?',args:[input.messageId,owner,input.characterId]})).rows[0];if(!msg)throw new FeedbackError(404,'not_found');if(typeof msg.content!=='string')throw new FeedbackError(503,'report_evidence_unavailable');content=msg.content.slice(0,2000)}
  const quota=(await tx.execute({sql:"WITH stamps AS (\n        SELECT CASE WHEN typeof(created_at)='text' AND (\n          strftime('%Y-%m-%d %H:%M:%S',created_at)=created_at OR\n          strftime('%Y-%m-%dT%H:%M:%fZ',created_at)=created_at\n        ) THEN julianday(created_at) END AS stamp FROM reports WHERE reporter_id=?\n      ) SELECT COALESCE(SUM(CASE WHEN stamp IS NULL THEN 1 ELSE 0 END),0) AS invalid_dates,\n        COALESCE(SUM(CASE WHEN stamp>julianday('now','-1 hour') THEN 1 ELSE 0 END),0) AS c,\n        MIN(CASE WHEN stamp>julianday('now','-1 hour') THEN (stamp-2440587.5)*86400+3600 END) AS reset_at\n        FROM stamps",args:[owner]})).rows[0]
  const count=Number(quota?.c),invalid=Number(quota?.invalid_dates)
  if(!Number.isSafeInteger(count)||count<0||!Number.isSafeInteger(invalid)||invalid!==0)throw new FeedbackError(503,'report_quota_unavailable')
  if(count>=5){const reset=Number(quota.reset_at);throw new FeedbackError(429,'report_rate_limited',{retry_after:Number.isFinite(reset)?Math.max(1,Math.min(3600,Math.ceil(reset-Date.now()/1000))):3600})}
  await tx.execute({sql:`INSERT INTO reports(reporter_id,character_id,message_id,message_content,reason,details,status,request_id,request_intent) VALUES(?,?,?,?,?,?,'pending',?,?)`,args:[owner,input.characterId,input.messageId,content,input.reason,input.details,input.requestId,intent]})
  const saved=await findReport(tx,owner,input.requestId);if(!saved)throw new FeedbackError(503,'report_unconfirmed');return ack(saved)
 })}catch(error){
  if(error instanceof FeedbackError){if(error.code==='not_found'||error.code==='report_intent_conflict')throw new FeedbackError(error.status,error.code,{...error.extra,request_id:input.requestId,definitive:true,retry_safe:error.code==='not_found'});throw error}
  // A read can prove a lost COMMIT acknowledgement. It never repeats the insertion.
  try{const saved=await recoverReport(db,owner,input.requestId);const row=await findReport(db,owner,input.requestId);if(row?.request_intent===intent)return saved}catch{/* Keep the same request identity pending. */}
  throw new FeedbackError(503,'report_unconfirmed',{request_id:input.requestId})
 }
}
const STOP_WORDS=new Set(['el','la','los','las','un','una','y','o','de','en','que','es','por','para','con','no','si','me','te','se','lo','mi','tu','su','al','del','como','mas','pero'])
async function messageState(db:FeedbackSQL,owner:string,id:number,high:number){
 const message=(await db.execute({sql:'SELECT id,reaction,content FROM conversation_history WHERE id=? AND telegram_id=?',args:[id,owner]})).rows[0]
 if(!message)throw new FeedbackError(404,'not_found')
 const receipt=(await db.execute({sql:'SELECT * FROM message_reaction_receipts WHERE message_id=? AND owner_id=?',args:[id,owner]})).rows[0]
 if(receipt&&(receipt.revision!==receipt.published_revision||receipt.reaction_value!==message.reaction||!Number.isSafeInteger(receipt.revision)))throw new FeedbackError(503,'reaction_unconfirmed')
 if(!receipt&&id>high)throw new FeedbackError(503,'reaction_receipt_unavailable')
 return {message,receipt}
}
function reactionAck(message:any,receipt:any){return {ok:true,version:1,message_id:message.id,reaction:message.reaction,revision:receipt?.revision??0,learning_applied:receipt?.applied_at!=null}}
export async function readReaction(db:FeedbackSQL,owner:string,id:unknown){
 if(!validFeedbackId(id))throw new FeedbackError(400,'invalid_message_id')
 // Snapshot read is transactional: receipt and message cannot come from different revisions.
 return write(db,async tx=>{const high=await schema(tx),{message,receipt}=await messageState(tx,owner,id,high);return reactionAck(message,receipt)},'read')
}
export async function setReaction(db:FeedbackSQL,owner:string,body:any,versioned=false){
 if(!body||typeof body!=='object'||Array.isArray(body)||!validFeedbackId(body.message_id))throw new FeedbackError(400,'invalid_message_id')
 if(body.reaction!==null&&!REACTIONS.includes(body.reaction))throw new FeedbackError(400,'invalid_reaction')
 const expected=body.expected_revision
 if((versioned||expected!==undefined)&&(!Number.isSafeInteger(expected)||expected<0))throw new FeedbackError(400,'invalid_reaction_revision')
 try{return await write(db,async tx=>{
  const high=await schema(tx);let {message,receipt}=await messageState(tx,owner,body.message_id,high)
  if(expected!==undefined&&expected!==(receipt?.revision??0))throw new FeedbackError(409,'reaction_conflict',reactionAck(message,receipt))
  if(message.reaction===body.reaction)return reactionAck(message,receipt)
  if(!receipt){await tx.execute({sql:'INSERT INTO message_reaction_receipts(message_id,owner_id,reaction_value) VALUES(?,?,?)',args:[message.id,owner,message.reaction]});receipt=(await tx.execute({sql:'SELECT * FROM message_reaction_receipts WHERE message_id=? AND owner_id=?',args:[message.id,owner]})).rows[0]}
  const individual=await individualFeedbackInstalled(tx)
  const learn=!individual&&body.reaction!==null&&receipt.eligible_epoch===1&&receipt.applied_at===null
  if(learn){const words=Array.from(new Set(String(message.content).toLowerCase().replace(/[^\w\sáéíóúñ]/g,'').split(/\s+/))).filter(w=>w.length>2&&!STOP_WORDS.has(w)).slice(0,5)
   for(const word of words){const updated=await tx.execute({sql:`INSERT INTO learned_triggers(word,type,weight) VALUES(?,'heat',2) ON CONFLICT(word,type) DO UPDATE SET weight=weight+2 WHERE typeof(weight) IN ('integer','real') AND weight>=0 AND weight<=9007199254740989`,args:[word]});if(updated.rowsAffected!==1)throw new FeedbackError(503,'reaction_learning_unavailable')}
  }
  const staged=await tx.execute({sql:`UPDATE message_reaction_receipts SET reaction_value=?,revision=revision+1,applied_at=CASE WHEN ?=1 THEN datetime('now') ELSE applied_at END WHERE message_id=? AND owner_id=? AND revision=? AND published_revision=revision`,args:[body.reaction,learn?1:0,message.id,owner,receipt.revision]})
  if(staged.rowsAffected!==1)throw new FeedbackError(503,'reaction_unconfirmed')
  const updated=await tx.execute({sql:'UPDATE conversation_history SET reaction=? WHERE id=? AND telegram_id=?',args:[body.reaction,message.id,owner]})
  if(updated.rowsAffected!==1)throw new FeedbackError(503,'reaction_unconfirmed')
  const saved=await messageState(tx,owner,message.id,high);return reactionAck(saved.message,saved.receipt)
 })}catch(error){if(error instanceof FeedbackError)throw error;throw new FeedbackError(503,'reaction_unconfirmed',{message_id:body.message_id})}
}
