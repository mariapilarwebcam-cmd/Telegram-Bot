import { parsePhotoReference } from '@/lib/photo-contracts'
type Send=(url:string,init:RequestInit)=>Promise<Response>
function safeSignedURL(value:unknown,expires:unknown):value is string{
 if(typeof value!=='string'||typeof expires!=='number'||!Number.isSafeInteger(expires))return false
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&/^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(u.hostname)&&
  /^\/[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\/private-photos\/v1\/(original|preview)\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/.test(u.pathname)&&
  u.searchParams.get('X-Amz-Algorithm')==='AWS4-HMAC-SHA256'&&u.searchParams.get('X-Amz-Expires')==='120'&&/^[a-f0-9]{64}$/.test(u.searchParams.get('X-Amz-Signature')??'')
 }catch{return false}
}
async function imageBlob(response:Response,signal:AbortSignal):Promise<Blob>{
 if(!response.ok||response.headers.get('Content-Type')!=='image/webp'||!response.body)throw Error('photo_unavailable')
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0
 try{while(true){signal.throwIfAborted();const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>16*1024*1024)throw Error('photo_too_large');chunks.push(r.value)}}catch(error){signal.throwIfAborted();throw Error((error as Error)?.message==='photo_too_large'?'photo_too_large':'photo_unavailable')}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}
 if(size<12||String.fromCharCode(...bytes.slice(0,4))!=='RIFF'||String.fromCharCode(...bytes.slice(8,12))!=='WEBP')throw Error('invalid_photo')
 return new Blob([bytes],{type:'image/webp'})
}
/** Expiring transport exists only in this call; durable identity remains the canonical reference. */
export async function loadAuthorizedPhoto(reference:string,send:Send,signal:AbortSignal,direct:Send=(url,init)=>globalThis.fetch(url,init)):Promise<Blob>{
 const ref=parsePhotoReference(reference);if(!ref)throw Error('invalid_photo_reference')
 const proxy=async()=>imageBlob(await send(reference,{method:'GET',cache:'no-store',redirect:'error',credentials:'same-origin',signal}),signal)
 for(let attempt=0;attempt<2;attempt++){
  signal.throwIfAborted()
  const descriptor=await send('/api/photos/delivery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({photo_id:ref.photoId,variant:ref.variant}),cache:'no-store',redirect:'error',credentials:'same-origin',signal})
  // An older server may lack only this read endpoint. Fallback remains authenticated read-only.
  if(descriptor.status===404)return proxy()
  if(!descriptor.ok)throw Error('photo_unavailable')
  const data=await descriptor.json().catch(()=>null)
  if(data?.kind==='proxy'){if(data.reference!==reference)throw Error('invalid_photo_reference');return proxy()}
  if(data?.kind!=='signed'||!safeSignedURL(data.url,data.expires_at))throw Error('invalid_photo_delivery')
  let response:Response
  try{response=await direct(data.url,{method:'GET',cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal})}
  catch{signal.throwIfAborted();if(attempt===0)continue;throw Error('photo_unavailable')}
  if(response.status===403&&attempt===0){await response.body?.cancel().catch(()=>{});continue}
  return imageBlob(response,signal)
 }
 throw Error('photo_unavailable')
}
