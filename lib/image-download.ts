// Isolated Node-only Runware downloader. No provider invocation, storage or economic effects.
import { Resolver } from 'node:dns/promises'
import { Agent, request, type AgentOptions, type RequestOptions } from 'node:https'
import type { ClientRequest, IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import { checkServerIdentity, type TLSSocket } from 'node:tls'
import sharp from 'sharp'

const HOST='im.runware.ai'
const MAX_BYTES=16*1024*1024,MAX_SIDE=4096,MAX_PIXELS=16_000_000,TOTAL_MS=30_000
class DownloadError extends Error { constructor(code:string){super('runware_download_'+code);this.name='ImageDownloadError'} }
const failure=(code:string)=>new DownloadError(code)
const live=(signal:AbortSignal)=>{if(signal.aborted)throw failure('cancelled')}
type Address={address:string;family:4|6}
export type DownloadedRunwareImage=Readonly<{buffer:Buffer;contentType:string;width:number;height:number}>

function ipv4(value:string):number{return value.split('.').reduce((n,x)=>n*256+Number(x),0)}
function in4(value:number,base:string,bits:number){const block=2**(32-bits);return Math.floor(value/block)===Math.floor(ipv4(base)/block)}
function ipv6(value:string):bigint{
 let expanded=value.toLowerCase()
 if(expanded.includes('.')){const i=expanded.lastIndexOf(':'),n=ipv4(expanded.slice(i+1));expanded=expanded.slice(0,i+1)+Math.floor(n/65536).toString(16)+':'+(n%65536).toString(16)}
 const halves=expanded.split('::'),left=halves[0]?halves[0].split(':'):[],right=halves[1]?halves[1].split(':'):[]
 const words=halves.length===2?[...left,...Array(8-left.length-right.length).fill('0'),...right]:left
 return words.reduce((n,x)=>(n<<BigInt(16))+BigInt(parseInt(x,16)),BigInt(0))
}
function in6(value:bigint,base:string,bits:number){const shift=BigInt(128-bits);return value>>shift===ipv6(base)>>shift}
function publicAddress(value:string,family:4|6):boolean{
 if(typeof value!=='string'||value.includes('%')||isIP(value)!==family)return false
 if(family===4){const n=ipv4(value);return !([
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],
  ['192.0.0.0',24],['192.0.2.0',24],['192.31.196.0',24],['192.52.193.0',24],['192.175.48.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],
  ['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4],['168.63.129.16',32]
 ] as const).some(([base,bits])=>in4(n,base,bits))}
 // Conservatively accept global unicast only; exclude special protocol/transition/documentation allocations.
 const n=ipv6(value)
 return in6(n,'2000::',3)&&!in6(n,'2001::',23)&&!in6(n,'2001:db8::',32)&&!in6(n,'2002::',16)&&!in6(n,'3ffe::',16)&&!in6(n,'3fff::',20)&&!in6(n,'2620:4f:8000::',48)
}
function peerKey(value:string):string{
 const family=isIP(value)
 if(family===4)return '4:'+ipv4(value)
 if(family===6&&!value.includes('%')){const n=ipv6(value);if(n>>BigInt(32)===BigInt(65535))return '4:'+Number(n&BigInt('0xffffffff'));return '6:'+n.toString(16)}
 return ''
}
function parseUrl(value:string):URL{
 if(typeof value!=='string'||!value||value.length>4096||/[\s\\]/.test(value))throw failure('invalid_url')
 let url:URL;try{url=new URL(value)}catch{throw failure('invalid_url')}
 if(url.protocol!=='https:'||url.hostname!==HOST||(url.port&&url.port!=='443')||url.username||url.password||url.hash||/^https:\/\/[^/]*@/i.test(value))throw failure('invalid_url')
 return url
}
function abortable<T>(pending:Promise<T>,signal:AbortSignal):Promise<T>{return new Promise((resolve,reject)=>{
 const abort=()=>reject(failure('cancelled'))
 if(signal.aborted){pending.catch(()=>{});abort();return}
 signal.addEventListener('abort',abort,{once:true})
 pending.then(value=>{signal.removeEventListener('abort',abort);if(signal.aborted)abort();else resolve(value)},()=>{signal.removeEventListener('abort',abort);reject(failure('unavailable'))})
})}
async function resolveAddress(signal:AbortSignal):Promise<Address>{
 live(signal);const resolver=new Resolver(),cancel=()=>resolver.cancel()
 signal.addEventListener('abort',cancel,{once:true})
 try{
  const results=await abortable(Promise.allSettled([
   Promise.resolve().then(()=>{live(signal);return resolver.resolve4(HOST)}),
   Promise.resolve().then(()=>{live(signal);return resolver.resolve6(HOST)})
  ]),signal)
  live(signal);const addresses:Address[]=[]
  for(let i=0;i<results.length;i++){
   const result=results[i],family=i===0?4:6
   if(result.status==='rejected'){if(result.reason?.code!=='ENODATA')throw failure('dns');continue}
   if(!Array.isArray(result.value))throw failure('dns')
   for(const address of result.value){if(!publicAddress(address,family))throw failure('dns_target_denied');addresses.push({address,family})}
  }
  if(!addresses.length)throw failure('dns')
  return addresses[0] // Single pinned destination. No address fallback, reconnect or DNS relookup.
 }finally{signal.removeEventListener('abort',cancel);resolver.cancel()}
}
function readPinned(url:URL,address:Address,signal:AbortSignal):Promise<Buffer>{return new Promise((resolve,reject)=>{
 // Explicit empty proxyEnv prevents environment-proxy opt-in on newer Node; older Node ignores this option.
 const options:AgentOptions&{proxyEnv:Record<string,string>}={keepAlive:false,maxSockets:1,maxCachedSessions:0,proxyEnv:{}}
 const agent=new Agent(options);let req:ClientRequest|undefined,response:IncomingMessage|undefined,settled=false,verified=false,ended=false
 const cleanup=()=>{signal.removeEventListener('abort',abort);response?.destroy();req?.destroy();agent.destroy()}
 const finish=(error?:DownloadError,buffer?:Buffer)=>{if(settled)return;settled=true;cleanup();if(error)reject(error);else resolve(buffer!)}
 const abort=()=>finish(failure('cancelled'))
 if(signal.aborted){abort();return}
 signal.addEventListener('abort',abort,{once:true})
 try{
  const requestOptions:RequestOptions={protocol:'https:',hostname:address.address,family:address.family,port:443,
   servername:HOST,rejectUnauthorized:true,minVersion:'TLSv1.2',agent,method:'GET',path:url.pathname+url.search,maxHeaderSize:16384,
   headers:{Host:HOST,Accept:'image/webp, image/png, image/jpeg','Accept-Encoding':'identity'},
   // These are literals, so Node must not perform a second lookup. Fail closed if that contract changes.
   lookup:(_host,_opts,callback)=>callback(failure('dns_relookup'),'',address.family),
   checkServerIdentity:(_hostname,cert)=>checkServerIdentity(HOST,cert)?failure('tls'):undefined}
  req=request(requestOptions,res=>{
   response=res
   res.on('error',()=>finish(failure('interrupted')))
   if(settled){res.destroy();return}
   if(!verified){finish(failure('tls'));return}
   if(res.statusCode!==200){finish(failure('http_status'));return} // Never follow redirects, including same-origin.
   const encoding=res.headers['content-encoding'];if(encoding!==undefined&&encoding!=='identity'){finish(failure('content_encoding'));return}
   const length=res.headers['content-length'];let expected:number|undefined
   if(length!==undefined){if(typeof length!=='string'||!/^\d+$/.test(length)||!Number.isSafeInteger(Number(length))){finish(failure('invalid_length'));return}expected=Number(length);if(expected>MAX_BYTES){finish(failure('too_large'));return}}
   const chunks:Buffer[]=[];let bytes=0
   res.on('aborted',()=>finish(failure('interrupted')))
   res.on('close',()=>{if(!ended)finish(failure('interrupted'))})
   res.on('data',(chunk:Buffer)=>{
    if(settled)return
    if(signal.aborted){abort();return}
    if(!Buffer.isBuffer(chunk)){finish(failure('interrupted'));return}
    bytes+=chunk.length
    if(bytes>MAX_BYTES||(expected!==undefined&&bytes>expected)){finish(failure(bytes>MAX_BYTES?'too_large':'invalid_length'));return}
    chunks.push(Buffer.from(chunk))
   })
   res.on('end',()=>{ended=true;if(settled)return;if(!res.complete||(expected!==undefined&&bytes!==expected)){finish(failure('interrupted'));return}finish(undefined,Buffer.concat(chunks,bytes))})
  })
  req.on('error',(error:NodeJS.ErrnoException)=>{if(error instanceof DownloadError)finish(error);else finish(failure(signal.aborted?'cancelled':/^(CERT_|ERR_TLS_|UNABLE_TO_VERIFY|SELF_SIGNED|DEPTH_ZERO)/.test(error.code??'')?'tls':'transport'))})
  req.on('socket',socket=>{
   const tls=socket as TLSSocket
   tls.once('secureConnect',()=>{
    if(tls.encrypted!==true||tls.authorized!==true||tls.remotePort!==443||peerKey(tls.remoteAddress??'')!==peerKey(address.address)){finish(failure('tls_peer'));return}
    verified=true
   })
  })
  req.end()
 }catch{finish(failure('transport'))}
})}
function imageFormat(bytes:Buffer):'png'|'jpeg'|'webp'{
 if(bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'png'
 if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'jpeg'
 if(bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'webp'
 throw failure('invalid_image')
}
export async function downloadRunwareImage(rawUrl:string,parentSignal?:AbortSignal):Promise<DownloadedRunwareImage>{
 const started=Date.now(),controller=new AbortController();let timedOut=false
 const abort=()=>controller.abort()
 const timer=setTimeout(()=>{timedOut=true;abort()},TOTAL_MS)
 try{
  if(parentSignal!==undefined){const getter=Object.getOwnPropertyDescriptor(AbortSignal.prototype,'aborted')!.get!;if(getter.call(parentSignal))abort();else parentSignal.addEventListener('abort',abort,{once:true})}
  live(controller.signal);const url=parseUrl(rawUrl),address=await resolveAddress(controller.signal)
  const buffer=await readPinned(url,address,controller.signal);live(controller.signal)
  const format=imageFormat(buffer),decoder=sharp(buffer,{limitInputPixels:MAX_PIXELS,failOn:'error',pages:1,sequentialRead:true})
  const stopDecoder=()=>decoder.destroy();controller.signal.addEventListener('abort',stopDecoder,{once:true})
  try{
   // Metadata only: no pixel conversion. A running native parser is not guaranteed preemptible by destroy().
   const metadata=await abortable(decoder.metadata(),controller.signal)
   if(Date.now()-started>=TOTAL_MS){timedOut=true;abort()}
   live(controller.signal)
   const {width,height}=metadata
   if(metadata.format!==format||(metadata.pages!==undefined&&metadata.pages!==1)||!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||!width||!height||width<1||height<1||width>MAX_SIDE||height>MAX_SIDE||width*height>MAX_PIXELS)throw failure('invalid_image')
   return {buffer,contentType:format==='jpeg'?'image/jpeg':format==='png'?'image/png':'image/webp',width,height}
  }finally{controller.signal.removeEventListener('abort',stopDecoder);decoder.destroy()}
 }catch(error){
  if(controller.signal.aborted)throw failure(timedOut?'timeout':'cancelled')
  if(error instanceof DownloadError)throw error
  throw failure('unavailable')
 }finally{clearTimeout(timer);try{parentSignal?.removeEventListener('abort',abort)}catch{}}
}
