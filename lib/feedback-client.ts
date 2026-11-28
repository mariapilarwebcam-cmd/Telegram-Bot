type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
type Send=(url:string,init?:RequestInit)=>Promise<Response>
export type ReportReason='inappropriate_content'|'offensive'|'harassment'|'non_consensual'|'minor_safety'|'spam'|'other'
const reasons:ReportReason[]=['inappropriate_content','offensive','harassment','non_consensual','minor_safety','spam','other']
type ReportBody={character_id:number;message_id:number|null;reason:ReportReason;details:string|null}
export type PendingReport={version:1;owner:string;request_id:string;body:ReportBody;stage:'prepared'|'sent';rejection?:{code:string;retry_safe:boolean}}
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)
const positive=(v:any)=>Number.isSafeInteger(v)&&v>0
const key=(owner:string,character:number)=>'taboo_report_pending_v1:'+owner+':'+character
export function pendingReport(storage:Store,owner:string,character:number):PendingReport|null{
 const raw=storage.getItem(key(owner,character));if(!raw)return null
 const p=JSON.parse(raw)
 if(p?.version!==1||p.owner!==owner||!uuid(p.request_id)||p.body?.character_id!==character||!positive(character)||
 (p.body.message_id!==null&&!positive(p.body.message_id))||!reasons.includes(p.body.reason)||(p.body.details!==null&&typeof p.body.details!=='string')||!['prepared','sent'].includes(p.stage)||(p.rejection!==undefined&&(!p.rejection||typeof p.rejection.code!=='string'||typeof p.rejection.retry_safe!=='boolean')))throw Error('invalid_pending_report')
 return p
}
export function prepareReport(storage:Store,owner:string,body:ReportBody,newId=()=>crypto.randomUUID()):PendingReport{
 const old=pendingReport(storage,owner,body.character_id)
 if(old){if(JSON.stringify(old.body)!==JSON.stringify(body))throw Error('report_pending');return old}
 const p:PendingReport={version:1,owner,body,request_id:newId(),stage:'prepared'}
 if(!uuid(p.request_id))throw Error('invalid_request_id')
 storage.setItem(key(owner,body.character_id),JSON.stringify(p));return p
}
async function reportAck(data:any,p:PendingReport){const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([p.body.character_id,p.body.message_id,p.body.reason,p.body.details])));const intent=Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,'0')).join('');return data?.intent_hash===intent&& data?.ok===true&&data.version===1&&data.request_id===p.request_id&&positive(data.report_id)&&data.character_id===p.body.character_id&&data.message_id===p.body.message_id&&data.status==='pending'}
function complete(storage:Store,p:PendingReport){const current=pendingReport(storage,p.owner,p.body.character_id);if(current?.request_id===p.request_id)storage.removeItem(key(p.owner,p.body.character_id))}
export async function recoverReportClient(storage:Store,p:PendingReport,send:Send):Promise<any>{
 try{const r=await send('/api/report/status',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:p.request_id})}),data=await r.json().catch(()=>null)
  if(r.ok&&await reportAck(data,p)){complete(storage,p);return {kind:'received',receipt:data}}
  if(r.status===404&&data?.error==='report_not_found'&&data.request_id===p.request_id&&data.found===false)return {kind:'missing',pending:p}
  return {kind:'pending',pending:p,status:r.status}
 }catch{return {kind:'pending',pending:p}}
}
export async function submitReportClient(storage:Store,p:PendingReport,send:Send,retry=false):Promise<any>{
 const current=pendingReport(storage,p.owner,p.body.character_id)
 if(!current||current.request_id!==p.request_id)return {kind:'pending',pending:p}
 if(current.rejection){const recovered=await recoverReportClient(storage,current,send);return recovered.kind==='received'?recovered:{kind:'rejected',pending:current}}
 if(current.stage==='sent'){const recovered=await recoverReportClient(storage,current,send);if(recovered.kind!=='missing'||!retry)return recovered}
 const next:PendingReport={...current,stage:'sent'};storage.setItem(key(p.owner,p.body.character_id),JSON.stringify(next))
 try{const r=await send('/api/report/v2',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({...next.body,request_id:next.request_id})}),data=await r.json().catch(()=>null)
  if(r.ok&&await reportAck(data,next)){complete(storage,next);return {kind:'received',receipt:data}}
  if([400,404,409].includes(r.status)&&data?.request_id===next.request_id&&data.definitive===true&&typeof data.retry_safe==='boolean'&&['not_found','report_intent_conflict','invalid_report'].includes(data.error)){const rejected:PendingReport={...next,rejection:{code:data.error,retry_safe:data.retry_safe}};storage.setItem(key(p.owner,p.body.character_id),JSON.stringify(rejected));return {kind:'rejected',pending:rejected}}
  return {kind:'pending',pending:next,status:r.status}
 }catch{return {kind:'pending',pending:next}}
}
const reactions=[String.fromCodePoint(0x2764,0xfe0f),...[0x1f525,0x1f608,0x1f4a6,0x1f346,0x1f351,0x1f975,0x1f48b].map(c=>String.fromCodePoint(c))]
function reactionAck(data:any,id:number){return data?.ok===true&&data.version===1&&data.message_id===id&&(data.reaction===null||reactions.includes(data.reaction))&&Number.isSafeInteger(data.revision)&&data.revision>=0}
export async function recoverReactionClient(id:number,send:Send):Promise<any>{try{const r=await send('/api/react/v2?message_id='+id,{redirect:'error'}),data=await r.json().catch(()=>null);return r.ok&&reactionAck(data,id)?{kind:'confirmed',state:data}:{kind:'pending'}}catch{return {kind:'pending'}}}
export async function changeReactionClient(id:number,reaction:string|null,send:Send):Promise<any>{
 const before=await recoverReactionClient(id,send);if(before.kind!=='confirmed')return before
 try{const r=await send('/api/react/v2',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({message_id:id,reaction,expected_revision:before.state.revision})}),data=await r.json().catch(()=>null)
  if(r.ok&&reactionAck(data,id))return {kind:'confirmed',state:data}
 }catch{/* Recover the confirmed value; never repeat a possibly committed mutation. */}
 return recoverReactionClient(id,send)
}

export async function clearRejectedReport(storage:Store,p:PendingReport,send:Send):Promise<any>{
 const current=pendingReport(storage,p.owner,p.body.character_id)
 if(current?.request_id!==p.request_id||!current.rejection?.retry_safe)return {kind:'pending'}
 const recovered=await recoverReportClient(storage,current,send)
 if(recovered.kind==='received')return recovered
 if(recovered.kind==='missing'){if(pendingReport(storage,p.owner,p.body.character_id)?.request_id!==p.request_id)return {kind:'pending'};complete(storage,current);return {kind:'cleared'}}
 return {kind:'pending'}
}

function individualAck(data:any,id:number){return data?.ok===true&&data.version===2&&data.message_id===id&&[-1,0,1].includes(data.feedback)&&Number.isSafeInteger(data.revision)&&data.revision>=0}
export async function changeIndividualFeedbackClient(id:number,feedback:-1|0|1,send:Send):Promise<any>{
 const recover=async()=>{try{const r=await send('/api/react/v2?individual=1&message_id='+id,{redirect:'error'}),data=await r.json();return r.ok&&individualAck(data,id)?{kind:'confirmed',state:data}:{kind:'pending'}}catch{return {kind:'pending'}}}
 const before=await recover();if(before.kind!=='confirmed')return before
 if(before.state.feedback===feedback)return before
 try{const r=await send('/api/react/v2',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({message_id:id,feedback,expected_revision:before.state.revision})}),data=await r.json();if(r.ok&&individualAck(data,id))return {kind:'confirmed',state:data}}catch{}
 return recover() // Read-only recovery; never repeat an uncertain mutation.
}
