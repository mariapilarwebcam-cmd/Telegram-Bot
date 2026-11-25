'use strict'
// Synthetic I/O only; production sources and the installed SDK are not rewritten.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{Readable}=require('node:stream')
const {compile}=require('./audio-operations-harness.cjs'),{fixture}=require('./audio-operation-adapter-fixture.cjs')
const {loader}=require('./bl23-r2-cost-fixture.cjs'),sdk=require('@aws-sdk/client-s3')
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const CONFIG={AUDIO_R2_ACCOUNT_ID:'a'.repeat(32),AUDIO_R2_ACCESS_KEY_ID:'synthetic-access',AUDIO_R2_SECRET_ACCESS_KEY:'synthetic-secret',AUDIO_R2_BUCKET_NAME:'private-audio',R2_ACCOUNT_ID:'b'.repeat(32),R2_ACCESS_KEY_ID:'synthetic-access',R2_SECRET_ACCESS_KEY:'synthetic-secret',R2_BUCKET_NAME:'legacy-images',NEXT_PUBLIC_R2_PUBLIC_URL:'https://media.invalid',PHOTO_R2_ACCOUNT_ID:'c'.repeat(32),PHOTO_R2_ACCESS_KEY_ID:'synthetic-access',PHOTO_R2_SECRET_ACCESS_KEY:'synthetic-secret',PHOTO_R2_BUCKET_NAME:'private-photos',PHOTO_R2_PRIVATE_CONFIRMED:'true',PHOTO_R2_SHARED_BUCKET_POLICY:'private-bucket-v1',PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED:'true'}
function wav(size=44){const b=Buffer.alloc(size);b.write('RIFF');b.writeUInt32LE(size-8,4);b.write('WAVE',8);return b}
function base64Probe(t){
 const original=Buffer.from,toString=Buffer.prototype.toString,counts={decodedBuffers:0,reencodes:0,base64Characters:0}
 t.mock.method(Buffer,'from',function(value,encoding,...args){
  const b=original.call(Buffer,value,encoding,...args)
  if(encoding==='base64'){
   counts.decodedBuffers++
   Object.defineProperty(b,'toString',{value:function(format,...rest){
    if(format==='base64'){counts.reencodes++;counts.base64Characters+=4*Math.ceil(this.length/3)}
    return toString.call(this,format,...rest)
   }})
  }
  return b
 })
 return counts
}
function storageRoom(){
 const bytes=wav(),objects=new Map(),order=[],counts={PUT:0,GET:0,putBytes:0,getBytes:0},namespace=CONFIG.AUDIO_R2_ACCOUNT_ID+'/'+CONFIG.AUDIO_R2_BUCKET_NAME
 const r2={privateAudioStorageReady:()=>true,privateAudioNamespace:()=>namespace,async putPrivateAudio(key,b,signal){signal.throwIfAborted();order.push('put');counts.PUT++;counts.putBytes+=b.length;objects.set(key,Buffer.from(b))},async getPrivateAudio(key,signal){signal.throwIfAborted();counts.GET++;const b=objects.get(key);counts.getBytes+=b?.length||0;return b??null}}
 return {api:compile('lib/audio-storage.ts',{'@/lib/audio-r2':r2,'node:crypto':crypto}),bytes,objects,order,counts,namespace}
}
function protectedRoom(t){
 const h=fixture(t),counts={GET:0,getBytes:0,authorizationChecks:0},access=h.load('lib/audio-access.ts')
 const content=compile('app/api/audio-operations/content/route.ts',{
  '@/lib/telegram-auth':{authenticateTelegramRequest:async request=>{counts.authorizationChecks++;const auth=request.headers.get('Authorization');return auth==='synthetic-u'?{ok:true,telegramId:'u'}:auth==='synthetic-other'?{ok:true,telegramId:'other'}:{ok:false,status:401,error:'unauthorized'}}},
  '@/lib/audio-access':access,
  '@/lib/audio-r2':{privateAudioStorageReady:()=>true,privateAudioNamespace:()=>h.namespace,async streamPrivateAudio(key,signal,manifest){
   signal.throwIfAborted();counts.GET++;const b=h.objects.get(key);if(!b)return null
   if(manifest)assert.equal(sha(b),manifest.sha256);if(manifest)assert.equal(b.length,manifest.bytes)
   counts.getBytes+=b.length;return {body:new ReadableStream({start(c){c.enqueue(new Uint8Array(b));c.close()}}),bytes:b.length}
  }}
 })
 const playback=compile('lib/audio-playback.ts',{},{Blob,atob})
 const client=compile('lib/image-request-client.ts',{},{crypto:crypto.webcrypto})
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
 function get(url,options={},auth='synthetic-u'){return content.GET(new Request('https://local.invalid'+url,{...options,headers:{...options.headers,Authorization:auth}}))}
 return {...h,counts,playback,client,storage,map,get}
}
function sdkRoom(kind,{failures=0,status=503,losePutAck=false,interruptedGet=false}={}){
 assert(['audio','photo','public'].includes(kind))
 const metrics={applicationSends:0,transportAttempts:0,sdkRetries:0,PUT:0,GET:0,HEAD:0,LIST:0,DELETE:0,applicationPutBytes:0,putWireBytes:0,acceptedPUT:0,acceptedPayloadBytes:0,getBytes:0,destroyed:0,sends:[]},objects=new Map(),clients=[],env={...CONFIG}
 let remaining=failures,lost=false
 async function bytes(body){if(body===undefined)return Buffer.alloc(0);if(typeof body==='string'||body instanceof Uint8Array)return Buffer.from(body);const chunks=[];for await(const b of body)chunks.push(Buffer.from(b));return Buffer.concat(chunks)}
 function response(code,body,headers={}){return {response:{statusCode:code,headers:{'x-amz-request-id':'synthetic-local',...headers},body:Readable.from([body])}}}
 const handler={metadata:{handlerProtocol:'http/1.1'},destroy(){},async handle(request,{abortSignal}={}){
  abortSignal?.throwIfAborted();metrics.transportAttempts++
  const op=request.method==='PUT'?'PUT':request.method==='GET'?'GET':request.method==='HEAD'?'HEAD':request.method
  assert(['PUT','GET','HEAD'].includes(op));metrics[op]++
  const key=decodeURIComponent(request.path.replace(/^\//,'')),data=await bytes(request.body)
  if(op==='PUT')metrics.putWireBytes+=data.length
  if(remaining-->0)return response(status,Buffer.from('<Error><Code>'+(status===403?'AccessDenied':'ServiceUnavailable')+'</Code><Message>synthetic failure</Message></Error>'),{'content-type':'application/xml'})
  if(op==='PUT'){
   objects.set(key,Buffer.from(data));metrics.acceptedPUT++;metrics.acceptedPayloadBytes+=data.length
   if(losePutAck&&!lost){lost=true;const e=Error('synthetic acknowledgement lost');e.name='TimeoutError';throw e}
   return response(200,Buffer.alloc(0),{etag:'"synthetic"'})
  }
  const b=objects.get(key);if(!b)return response(404,Buffer.from('<Error><Code>NoSuchKey</Code></Error>'),{'content-type':'application/xml'})
  if(op==='HEAD')return response(200,Buffer.alloc(0),{'content-type':kind==='photo'?'image/webp':'audio/wav','content-length':String(b.length)})
  const body=Readable.from((async function*(){const delivered=interruptedGet?b.subarray(0,12):b;metrics.getBytes+=delivered.length;yield delivered;if(interruptedGet)throw Error('synthetic stream interruption')})())
  return {response:{statusCode:200,headers:{'content-type':kind==='photo'?'image/webp':'audio/wav','content-length':String(b.length)},body}}
 }}
 class S3Client extends sdk.S3Client{
  constructor(config){super({...config,requestHandler:handler});clients.push(this)}
  async send(command,options){
   metrics.applicationSends++;if(command instanceof sdk.PutObjectCommand){assert(command.input.Body instanceof Uint8Array);metrics.applicationPutBytes+=command.input.Body.byteLength}const start=metrics.transportAttempts,entry={command:command.constructor.name,attempts:0};metrics.sends.push(entry)
   try{const r=await super.send(command,options);entry.reportedAttempts=r.$metadata?.attempts;return r}
   catch(e){entry.reportedAttempts=e.$metadata?.attempts;throw e}
   finally{entry.attempts=metrics.transportAttempts-start;metrics.sdkRetries+=Math.max(0,entry.attempts-1)}
  }
  destroy(){metrics.destroyed++;return super.destroy()}
 }
 const load=loader({'@aws-sdk/client-s3':{...sdk,S3Client}},env),api=load(kind==='audio'?'lib/audio-r2.ts':kind==='photo'?'lib/photo-r2.ts':'lib/r2-upload.ts')
 async function configuration(){return Promise.all(clients.map(async c=>({maxAttempts:await c.config.maxAttempts(),retryMode:typeof c.config.retryMode==='function'?await c.config.retryMode():c.config.retryMode})))}
 function close(){for(const c of clients)c.destroy()}
 return {api,load,env,metrics,objects,clients,configuration,close}
}
function record(t,scenario,details){t.diagnostic('BL23_B4 '+JSON.stringify({scenario,...details}))}
module.exports={wav,sha,base64Probe,storageRoom,protectedRoom,sdkRoom,record,CONFIG}
