// One durable pending intent per account. Only versioned endpoints may move resources.
type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
type Intent={protocol:1;kind:'standard';interested_in:string|null}
type Pending={version:1;request_id:string;intent:Intent;result?:Record<string,any>;rejected?:true}
const active=new Set<string>()
export const gachaPendingKey=(owner:string)=>'bl09:spin:'+owner
export const hasPendingGacha=(storage:Store,owner:string)=>{const raw=storage.getItem(gachaPendingKey(owner));if(!raw)return false;try{const p=JSON.parse(raw);return !p.result&&!p.rejected}catch{return true}}
const unresolved=()=>Response.json({error:'gacha_operation_unconfirmed'},{status:409})
const isResult=(d:any,id:string)=>d?.success===true&&d.protocol===1&&d.request_id===id&&typeof d.reward_type==='string'&&typeof d.item_key==='string'&&Number.isSafeInteger(d.reward_quantity)&&d.reward_quantity>0&&Number.isSafeInteger(d.remaining_bonus_gems)
export async function requestGacha(input:{owner:string;intent:Intent;storage:Store;send:(url:string,init:RequestInit)=>Promise<Response>;uuid?:()=>string;recoverOnly?:boolean}):Promise<Response>{
 const key=gachaPendingKey(input.owner)
 if(active.has(key))return unresolved()
 active.add(key)
 try{
  const raw=input.storage.getItem(key)
  let p:Pending|undefined=raw?JSON.parse(raw):undefined
  if(p&&(p.version!==1||typeof p.request_id!=='string'||!p.intent))return unresolved()
  if(p?.result){if(input.recoverOnly)return Response.json(p.result);p=undefined}
  if(p?.rejected){if(input.recoverOnly)return Response.json({error:'insufficient_gems'},{status:402});p=undefined}
  const post=(url:string,body:Pending)=>input.send(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:body.request_id,intent:body.intent})})
  const finish=(d:any,operation:Pending)=>{if(!isResult(d,operation.request_id))return unresolved();input.storage.setItem(key,JSON.stringify({...operation,result:d}));return Response.json(d)}
  if(p){
   const response=await post('/api/gacha/v2/reconcile',p),data=await response.clone().json()
   if(response.ok)return finish(data,p)
   // Only this explicit authenticated not-found response permits resubmitting THE SAME ID.
   if(response.status!==404||data.error!=='gacha_operation_not_found'||data.request_id!==p.request_id||input.recoverOnly)return unresolved()
  }else{
   if(input.recoverOnly)return Response.json({error:'gacha_no_pending'},{status:404})
   const id=(input.uuid??(()=>crypto.randomUUID()))().toLowerCase()
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))return unresolved()
   p={version:1,request_id:id,intent:input.intent}
   input.storage.setItem(key,JSON.stringify(p))
  }
  const response=await post('/api/gacha/v2/spin',p),data=await response.clone().json()
  if(response.ok)return finish(data,p)
  if(response.status===402&&data.error==='insufficient_gems'&&data.retry_safe===true)input.storage.setItem(key,JSON.stringify({...p,rejected:true}))
  return response
 }catch{return unresolved()}finally{active.delete(key)}
}
