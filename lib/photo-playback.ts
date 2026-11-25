import { parsePhotoReference } from '@/lib/photo-contracts'

export type PhotoSend=(url:string,init:RequestInit)=>Promise<Response>
type Send=PhotoSend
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
type Delivery={kind:'proxy';matched:boolean}|{kind:'signed';url:string}
async function delivery(reference:string,send:Send,signal:AbortSignal):Promise<Delivery>{
 const ref=parsePhotoReference(reference);if(!ref)throw Error('invalid_photo_reference')
 signal.throwIfAborted()
 const response=await send('/api/photos/delivery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({photo_id:ref.photoId,variant:ref.variant}),cache:'no-store',redirect:'error',credentials:'same-origin',signal})
 signal.throwIfAborted()
 // Historical 404 fallback remains an authenticated GET, never permission to reuse a blob.
 if(response.status===404)return {kind:'proxy',matched:false}
 if(!response.ok)throw Error('photo_unavailable')
 const data=await response.json().catch(()=>null);signal.throwIfAborted()
 if(data?.kind==='proxy'){if(data.reference!==reference)throw Error('invalid_photo_reference');return {kind:'proxy',matched:true}}
 if(data?.kind!=='signed'||!safeSignedURL(data.url,data.expires_at))throw Error('invalid_photo_delivery')
 return {kind:'signed',url:data.url}
}
/** One ephemeral descriptor per reconciliation; never persist signed transports or infer their canonical identity. */
export async function prepareAuthorizedPhoto(reference:string,send:Send,signal:AbortSignal,direct:Send=(url,init)=>globalThis.fetch(url,init)){
 let descriptor=await delivery(reference,send,signal),used=false
 return {
  canReuse:descriptor.kind==='proxy'&&descriptor.matched,
  async download():Promise<Blob>{
   if(used)throw Error('photo_delivery_consumed');used=true
   for(let attempt=0;attempt<2;attempt++){
    signal.throwIfAborted()
    if(descriptor.kind==='proxy')return imageBlob(await send(reference,{method:'GET',cache:'no-store',redirect:'error',credentials:'same-origin',signal}),signal)
    let response:Response
    try{response=await direct(descriptor.url,{method:'GET',cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal})}
    catch{signal.throwIfAborted();if(attempt===0){descriptor=await delivery(reference,send,signal);continue}throw Error('photo_unavailable')}
    if(response.status===403&&attempt===0){await response.body?.cancel().catch(()=>{});descriptor=await delivery(reference,send,signal);continue}
    return imageBlob(response,signal)
   }
   throw Error('photo_unavailable')
  }
 }
}
/** Existing callers keep their authenticated download and renewal contract. No shared cache here. */
export async function loadAuthorizedPhoto(reference:string,send:Send,signal:AbortSignal,direct:Send=(url,init)=>globalThis.fetch(url,init)):Promise<Blob>{
 return (await prepareAuthorizedPhoto(reference,send,signal,direct)).download()
}
