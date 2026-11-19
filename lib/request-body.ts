// Server boundary: count actual bytes, not the caller's Content-Length promise.
export class HttpBodyError extends Error {
 constructor(public status:number,public code:string){super(code)}
}
export async function readBoundedBody(request:Request,maxBytes:number):Promise<Uint8Array>{
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1)throw Error('invalid_body_limit')
 const advertised=request.headers.get('content-length')
 if(advertised!==null&&/^\d+$/.test(advertised)&&Number(advertised)>maxBytes)throw new HttpBodyError(413,'request_body_too_large')
 if(!request.body)return new Uint8Array()
 const reader=request.body.getReader(),chunks:Uint8Array[]=[];let bytes=0,timer:ReturnType<typeof setTimeout>|undefined,done=false
 const deadline=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new HttpBodyError(408,'request_body_timeout')),5000)})
 try{
  while(true){
   if(request.signal.aborted)throw new HttpBodyError(408,'request_body_aborted')
   const item=await Promise.race([reader.read(),deadline])
   if(item.done){done=true;break}
   bytes+=item.value.byteLength
   if(bytes>maxBytes)throw new HttpBodyError(413,'request_body_too_large')
   chunks.push(item.value)
  }
  const body=new Uint8Array(bytes);let at=0;for(const chunk of chunks){body.set(chunk,at);at+=chunk.byteLength}return body
 }finally{if(timer!==undefined)clearTimeout(timer);if(!done)void reader.cancel().catch(()=>{});reader.releaseLock()}
}
export async function readBoundedJson(request:Request,maxBytes=16*1024):Promise<any>{
 const bytes=await readBoundedBody(request,maxBytes)
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{throw new HttpBodyError(400,'invalid_json')}
}
