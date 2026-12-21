type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
type Send=(url:string,init:RequestInit)=>Promise<Response>
type Pending={version:1;key?:string;eventId?:number}
type GiftStatus={id:number;outfitKey:string;status:string}
export const pendingGiftKey=(owner:string,char:number,outfit:string)=>'bl10:pending-gift:'+JSON.stringify([owner,char,outfit])
export const pendingGift=(storage:Store,owner:string,char:number,outfit:string)=>storage.getItem(pendingGiftKey(owner,char,outfit))!==null
const uncertain=()=>Response.json({error:'gift_request_unconfirmed'},{status:409})
const valid=(e:any,outfit?:string):e is GiftStatus=>e&&Number.isSafeInteger(e.id)&&e.id>0&&typeof e.outfitKey==='string'&&(!outfit||e.outfitKey===outfit)&&['pending','generating','failed','uncertain','ready'].includes(e.status)
const active=new Set<string>()
const statusReads=new Map<string,Promise<GiftStatus[]>>()
export async function recoverGiftList(input:{owner:string;characterId:number;storage:Store;send:Send}){
 const scope=JSON.stringify([input.owner,input.characterId])
 let read=statusReads.get(scope)
 if(!read){
  read=(async()=>{
   const response=await input.send('/api/gifts/v2/status',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({character_id:input.characterId})})
   if(!response.ok)throw Error('gift_status_unavailable')
   const data=await response.json();if(data.success!==true||!Array.isArray(data.gift_events)||!data.gift_events.every((e:any)=>valid(e)))throw Error('invalid_gift_status')
   return data.gift_events
  })().finally(()=>statusReads.delete(scope))
  statusReads.set(scope,read)
 }
 const events=await read
 for(const e of events){
  const key=pendingGiftKey(input.owner,input.characterId,e.outfitKey)
  const raw=input.storage.getItem(key)
  if(e.status==='ready'&&raw){
   let pending:Pending
   try{pending=JSON.parse(raw)}catch{continue}
   if(pending?.version===1&&pending.eventId===e.id&&input.storage.getItem(key)===raw)input.storage.removeItem(key)
  }else if(!raw&&e.status!=='ready')input.storage.setItem(key,JSON.stringify({version:1,eventId:e.id}))
 }
 return events
}
export async function requestGiftAssignment(input:{owner:string;characterId:number;outfitKey:string;storage:Store;send:Send;legacyKey?:string|null;uuid?:()=>string}){
 const k=pendingGiftKey(input.owner,input.characterId,input.outfitKey);if(active.has(k))return uncertain();active.add(k)
 const post=(url:string,body:object)=>input.send(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
 try{
  const raw=input.storage.getItem(k);let pending:Pending|undefined=raw?JSON.parse(raw):undefined
  if(pending&&(pending.version!==1||(!pending.key&&!Number.isSafeInteger(pending.eventId))))return uncertain()
  const finish=(e:any)=>{if(!valid(e,input.outfitKey))return uncertain();if(e.status==='ready')input.storage.removeItem(k);else input.storage.setItem(k,JSON.stringify({...pending,version:1,eventId:e.id}));return Response.json({success:true,gift_result:'existing',gift_event:e})}
  if(pending){const status=await post('/api/gifts/v2/status',{character_id:input.characterId,...(pending.eventId?{event_id:pending.eventId}:{idempotency_key:pending.key,outfit_key:input.outfitKey})});const data=await status.clone().json();if(status.ok)return finish(data.gift_event);
   const absent=status.status===404&&data.error==='gift_event_not_found'&&data.not_found===true
   if(absent&&pending.eventId&&input.storage.getItem(k)===raw)input.storage.removeItem(k)
   if(!absent||pending.eventId||!pending.key)return uncertain()}
  else{pending={version:1,key:input.legacyKey||((input.uuid??(()=>crypto.randomUUID()))())};input.storage.setItem(k,JSON.stringify(pending))}
  const response=await post('/api/gifts/v2/assign',{character_id:input.characterId,outfit_key:input.outfitKey,idempotency_key:pending.key});const data=await response.clone().json()
  if(response.ok&&data.success===true){if(data.gift_result==='alternated'){input.storage.removeItem(k);return response}return finish(data.gift_event)}
  // Even a failed response never invents another key or falls back to /outfits/equip.
  return response
 }catch{return uncertain()}finally{active.delete(k)}
}
