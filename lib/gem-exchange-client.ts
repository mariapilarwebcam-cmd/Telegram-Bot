type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
type Input={owner:string;gems:number;storage:Store;send:(url:string,init?:RequestInit)=>Promise<Response>;uuid?:()=>string}
const active=new Set<string>()
export function hasPendingExchange(storage:Store,owner:string):boolean{try{return storage.getItem('taboo:exchange:v2:'+owner)!==null}catch{return true}}
export function pendingExchangeAmount(storage:Store,owner:string):number|null{try{const p=JSON.parse(storage.getItem('taboo:exchange:v2:'+owner)||'null');return p?.version===1&&Number.isSafeInteger(p.gems)&&p.gems>=2&&p.gems%2===0?p.gems:null}catch{return null}}
export async function requestGemExchange(i:Input):Promise<Response>{
 const key='taboo:exchange:v2:'+i.owner
 const uncertain=()=>Response.json({error:'exchange_pending',message:'Recupera la conversion pendiente; no se iniciara otra.'},{status:409})
 if(active.has(key))return uncertain()
 active.add(key)
 try{
  const text=i.storage.getItem(key)
  const p=text?JSON.parse(text):{version:1,request_id:(i.uuid??(()=>crypto.randomUUID()))(),gems:i.gems}
  if(p.version!==1||!Number.isSafeInteger(p.gems)||p.gems<2||p.gems%2!==0||!Number.isSafeInteger(p.gems/2*3)||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(p.request_id))return uncertain()
  if(!text)i.storage.setItem(key,JSON.stringify(p))
  const clear=()=>{const current=i.storage.getItem(key);if(current&&JSON.parse(current).request_id===p.request_id)i.storage.removeItem(key)}
  const send=(path:string)=>i.send('/api/exchange-gems/v2/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:p.request_id,gems:p.gems})})
  let r=await send(text?'reconcile':'convert'),data=await r.clone().json()
  // Only the versioned protocol can prove absence; reuse the SAME persisted intent.
  if(text&&r.status===404&&data.error==='exchange_operation_not_found'&&data.protocol==='exchange_v2'){r=await send('convert');data=await r.clone().json()}
  if(r.ok&&data.success===true&&data.protocol==='exchange_v2'&&data.request_id===p.request_id&&data.exchanged?.gems===p.gems&&data.exchanged?.messages===p.gems/2*3&&Number.isSafeInteger(data.remaining_gems)&&data.remaining_gems>=0&&Number.isSafeInteger(data.remaining_bonus_gems)&&data.remaining_bonus_gems>=0){clear();return r}
  if(r.status===400&&data.error==='insufficient_gems')return r // A rejection is not a durable terminal receipt; another worker may still commit.
  return uncertain()
 }catch{return uncertain()}finally{active.delete(key)}
}
