import { parsePhotoReference } from '@/lib/photo-contracts'
export async function loadAuthorizedPhoto(reference:string,send:(url:string,init:RequestInit)=>Promise<Response>,signal:AbortSignal):Promise<Blob>{
 if(!parsePhotoReference(reference))throw Error('invalid_photo_reference')
 const response=await send(reference,{method:'GET',cache:'no-store',redirect:'error',credentials:'same-origin',signal})
 if(!response.ok||response.headers.get('Content-Type')!=='image/webp'||!response.body)throw Error('photo_unavailable')
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0
 try{while(true){signal.throwIfAborted();const r=await reader.read();if(r.done)break;size+=r.value.length;
   if(size>16*1024*1024)throw Error('photo_too_large');chunks.push(r.value)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}
 if(size<12||String.fromCharCode(...bytes.slice(0,4))!=='RIFF'||String.fromCharCode(...bytes.slice(8,12))!=='WEBP')throw Error('invalid_photo')
 return new Blob([bytes],{type:'image/webp'})
}