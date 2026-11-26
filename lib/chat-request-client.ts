export function newChatRequestId(generation?:string|null){const id=crypto.randomUUID();return generation&&/^[a-f0-9]{32}$/.test(generation)?'m1_'+generation+'_'+id:id}
type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
export interface PendingChat {requestId:string;body:{character_id:number;message:string;accept_penalty:boolean};stage:'prepared'|'sent'|'consent'|'rejected';replacementGeneration?:string|null}
const key=(scope:string)=>'chat:v1:pending:'+scope
export function pendingChat(storage:Store,scope:string):PendingChat|null{
 const raw=storage.getItem(key(scope));if(!raw)return null
 const p=JSON.parse(raw)
 if(typeof p.requestId!=='string'||!/^[a-zA-Z0-9_-]{16,100}$/.test(p.requestId)||
  !p.body||typeof p.body.message!=='string'||!Number.isSafeInteger(p.body.character_id)||
  !['prepared','sent','consent','rejected'].includes(p.stage))throw Error('chat_pending_invalid')
 if(p.stage==='rejected'&&!(p.replacementGeneration===null||typeof p.replacementGeneration==='string'&&/^[a-f0-9]{32}$/.test(p.replacementGeneration)))throw Error('chat_pending_invalid')
 return p
}
export function abandonChat(storage:Store,scope:string){
 const pending=pendingChat(storage,scope)
 if(pending)storage.setItem('chat:v1:archived:'+scope+':'+pending.requestId,JSON.stringify(pending))
 storage.removeItem(key(scope))
}
export function prepareChatIntent(storage:Store,scope:string,body:PendingChat['body'],generation?:string|null):PendingChat{
 let current=pendingChat(storage,scope)
 if(current?.stage==='rejected'){generation=current.replacementGeneration??null;abandonChat(storage,scope);current=null}
 if(current){
  if(current.body.character_id===body.character_id&&current.body.message===body.message)return current
  if(current.stage==='sent')throw Error('chat_other_intent_pending')
  abandonChat(storage,scope)
 }
 const value:PendingChat={requestId:newChatRequestId(generation),body,stage:'prepared'}
 storage.setItem(key(scope),JSON.stringify(value))
 return value
}
function settleChat(storage:Store,scope:string,requestId:string,data:any){
 const current=pendingChat(storage,scope)
 if(!current||current.requestId!==requestId)return
 if(typeof data.response==='string'&&typeof data.operation_id==='string'&&data.request_id===requestId&&Number.isSafeInteger(data.user_message_id)&&data.user_message_id>0&&Number.isSafeInteger(data.assistant_message_id)&&data.assistant_message_id>0){storage.removeItem(key(scope))}
 else if(data.status==='refunded'&&data.request_id===requestId&&typeof data.operation_id==='string'){abandonChat(storage,scope)}
}
export async function requestChat(input:{scope:string;body:PendingChat['body'];send:(url:string,init?:RequestInit)=>Promise<Response>;storage:Store;reconcileOnly?:boolean;generation?:string|null}){
 let p=pendingChat(input.storage,input.scope)
 if(p?.stage==='rejected')throw Error('chat_rejected_intent_requires_new_preparation')
 let create=!p||p.stage==='prepared'
 if(p){
  const same=p.body.character_id===input.body.character_id&&p.body.message===input.body.message
  if(!same){
   if(p.stage==='consent'||p.stage==='prepared'){abandonChat(input.storage,input.scope);p=null;create=true}
   else throw Error('chat_other_intent_pending')
  }else if(p.stage==='consent'&&input.body.accept_penalty){
   p={...p,body:input.body,stage:'sent'};create=true
  }else if(p.body.accept_penalty!==input.body.accept_penalty)throw Error('chat_intent_conflict')
 }
 if(!p){
  if(input.reconcileOnly)throw Error('chat_no_pending_request')
  p={requestId:newChatRequestId(input.generation),body:input.body,stage:'prepared'}
 }
 input.storage.setItem(key(input.scope),JSON.stringify(p))
 if(!create||input.reconcileOnly){
  const response=await input.send('/api/chat/operations/reconcile',{method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:p.requestId})})
  const data=await response.clone().json().catch(()=>({}))
  if(response.status===404&&data.error==='chat_operation_not_found'&&data.protocol==='chat_v1'&&!input.reconcileOnly){
   create=true
  }else{
   settleChat(input.storage,input.scope,p.requestId,data)
   return response
  }
 }
 if(input.reconcileOnly)throw Error('chat_reconciliation_unavailable')
 if(pendingChat(input.storage,input.scope)?.requestId!==p.requestId)throw Error('chat_pending_changed')
 p.stage='sent'
 input.storage.setItem(key(input.scope),JSON.stringify(p))
 const response=await input.send('/api/chat/operations/send',{method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),headers:{'Content-Type':'application/json'},body:JSON.stringify({...p.body,request_id:p.requestId})})
 const data=await response.clone().json().catch(()=>({}))
 if(response.status===409&&data.error==='onboarding_required'&&data.retry_safe===true&&data.request_id===p.requestId){
  // Proven rejection before a reservation; keep this exact intention for an explicit retry.
  if(pendingChat(input.storage,input.scope)?.requestId===p.requestId)input.storage.setItem(key(input.scope),JSON.stringify({...p,stage:'prepared'}))
  return response
 }
 if(response.status===409&&data.error==='memory_generation_stale'&&data.protocol==='chat_generation_v1'&&data.pre_reservation_rejected===true&&data.retry_safe===true&&data.request_id===p.requestId&&(data.generation===null||typeof data.generation==='string'&&/^[a-f0-9]{32}$/.test(data.generation))){if(pendingChat(input.storage,input.scope)?.requestId===p.requestId)input.storage.setItem(key(input.scope),JSON.stringify({...p,stage:'rejected',replacementGeneration:data.generation}));return response}
 if(data.requires_penalty){p.stage='consent';if(pendingChat(input.storage,input.scope)?.requestId===p.requestId)input.storage.setItem(key(input.scope),JSON.stringify(p))}
 else if(data.blocked&&pendingChat(input.storage,input.scope)?.requestId===p.requestId)input.storage.removeItem(key(input.scope)) // Proven rejection before reservation.
 else if(data.response||data.status==='refunded')settleChat(input.storage,input.scope,p.requestId,data)
 return response
}
