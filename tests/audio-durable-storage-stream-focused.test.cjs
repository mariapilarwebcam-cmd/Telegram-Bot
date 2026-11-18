'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),http=require('node:http')
const {compile}=require('./helpers/audio-operations-harness.cjs')
const CONFIG={AUDIO_R2_ACCOUNT_ID:'a'.repeat(32),AUDIO_R2_ACCESS_KEY_ID:'synthetic-local',AUDIO_R2_SECRET_ACCESS_KEY:'synthetic-not-real',AUDIO_R2_BUCKET_NAME:'private-audio',R2_BUCKET_NAME:'public-images'}
const KEY='private-audio/v1/operations/1.wav',namespace=CONFIG.AUDIO_R2_ACCOUNT_ID+'/'+CONFIG.AUDIO_R2_BUCKET_NAME
const wav=(size=44)=>{const b=Buffer.alloc(size);b.write('RIFF');b.writeUInt32LE(size-8,4);b.write('WAVE',8);return b},sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const proof=b=>({key:KEY,sha256:sha(b),bytes:b.length,namespace,mime:'audio/wav'})
function transport(options={}){
 const bytes=options.bytes??wav(),requests=[],effects={destroy:0,sourceDestroy:0,reads:0,returned:0}
 class Command{constructor(input){this.input=input}}class GetObjectCommand extends Command{}class PutObjectCommand extends Command{}
 class S3Client{async send(command){requests.push(command);if(options.missing)throw {name:'NoSuchKey'};if(command instanceof PutObjectCommand)return {}
  let offset=0;return {ContentType:options.mime??'audio/wav',ContentLength:options.noLength?undefined:(options.length??bytes.length),Body:{destroy(){effects.sourceDestroy++},[Symbol.asyncIterator](){return {async next(){effects.reads++;if(offset>=bytes.length)return {done:true};const value=bytes.subarray(offset,offset+(options.chunkSize??65536));offset+=value.length;return {done:false,value}},async return(){effects.returned++;return {done:true}}}}}}
 }destroy(){effects.destroy++}}
 const api=compile('lib/audio-r2.ts',{'@aws-sdk/client-s3':{S3Client,GetObjectCommand,PutObjectCommand},'node:crypto':crypto},{ReadableStream,process:{env:CONFIG}})
 return {api,requests,effects,bytes}
}
function storage(options={}){
 const bytes=wav(),order=[],objects=new Map(),r2={privateAudioStorageReady:()=>true,privateAudioNamespace:()=>namespace,putPrivateAudio:async(k,b)=>{order.push('put');objects.set(k,b)},getPrivateAudio:async k=>{order.push('get');return objects.get(k)||null}}
 const api=compile('lib/audio-storage.ts',{'@/lib/audio-r2':r2,'node:crypto':crypto})
 return {api,bytes,order,objects,signal:new AbortController().signal}
}
test('audio durable manifest is immutable, complete and persisted before PUT',async()=>{
 const h=storage();let manifest;const r=await h.api.storeAudio(1,h.bytes.toString('base64'),h.signal,{onPrepared:async m=>{h.order.push('prepared');manifest=m}})
 assert.deepEqual(h.order,['prepared','put']);assert.equal(r.manifest,manifest);assert.equal(manifest.sha256,sha(h.bytes));assert.equal(manifest.namespace,namespace);assert.equal(manifest.key,KEY);assert.equal(manifest.bytes,44);assert(Object.isFrozen(manifest));assert(!JSON.stringify(manifest).includes('synthetic-not-real'))
})
test('failed persistence prevents PUT and old calls retain original return contract',async()=>{
 const h=storage();await assert.rejects(h.api.storeAudio(1,h.bytes.toString('base64'),h.signal,{onPrepared:async()=>{throw Error('SQL unavailable')}}),/SQL unavailable/);assert.deepEqual(h.order,[])
 const r=await h.api.storeAudio(1,h.bytes.toString('base64'),h.signal);assert.deepEqual(Object.keys(r).sort(),['base64','key'])
})
test('audio recovery GET verifies exact key, namespace, byte count and SHA without PUT',async()=>{
 const h=storage();h.objects.set(KEY,h.bytes);const m=proof(h.bytes),r=await h.api.recoverStoredAudio(m,h.signal);assert.equal(r.key,KEY);assert.deepEqual(h.order,['get'])
 await assert.rejects(h.api.recoverStoredAudio({...m,namespace:'another/bucket'},h.signal),/namespace_mismatch/)
 for(const altered of [{key:'https://public.invalid/audio.wav'},{key:'private-audio/v1/operations/01.wav'},{bytes:43},{sha256:'0'.repeat(64)}])await assert.rejects(h.api.recoverStoredAudio({...m,...altered},h.signal))
 h.objects.clear();assert.equal(await h.api.recoverStoredAudio(m,h.signal),null);assert(!h.order.includes('put'))
})
test('R2 stream is backpressured, validates exact evidence and destroys resources',async()=>{
 const h=transport({bytes:wav(1024),chunkSize:16}),r=await h.api.streamPrivateAudio(KEY,new AbortController().signal,proof(h.bytes));assert.equal(h.effects.reads,65)
 assert(r.body instanceof ReadableStream);const received=Buffer.from(await new Response(r.body).arrayBuffer());assert.deepEqual(received,h.bytes);assert.equal(h.effects.destroy,1);assert.equal(h.effects.sourceDestroy,1)
})
test('R2 stream handles fragmented WAV headers before responding',async()=>{const h=transport({chunkSize:1}),r=await h.api.streamPrivateAudio(KEY,new AbortController().signal,proof(h.bytes));assert.equal(h.effects.reads,45);assert.equal((await new Response(r.body).arrayBuffer()).byteLength,44)})
test('R2 stream rejects malformed headers, MIME, metadata size and absent objects safely',async()=>{
 for(const option of [{bytes:Buffer.alloc(44)},{mime:'text/html'},{length:8*1024*1024+1},{length:0}]){const h=transport(option);await assert.rejects(h.api.streamPrivateAudio(KEY,new AbortController().signal));assert.equal(h.effects.destroy,1)}
 const h=transport({missing:true});assert.equal(await h.api.streamPrivateAudio(KEY,new AbortController().signal),null);assert.equal(h.effects.destroy,1)
})
test('hash mismatch, truncation and overflow reject BEFORE returning an audio stream',async()=>{
 for(const option of [{evidence:{...proof(wav()),sha256:'0'.repeat(64)}},{length:45},{bytes:wav(8*1024*1024+1),noLength:true}]){
  const h=transport(option);await assert.rejects(h.api.streamPrivateAudio(KEY,new AbortController().signal,option.evidence));assert.equal(h.effects.destroy,1);assert.equal(h.effects.sourceDestroy,1)
 }
})
test('reader cancellation closes the source and S3 connection explicitly',async()=>{
 const h=transport({bytes:wav(1024),chunkSize:16}),r=await h.api.streamPrivateAudio(KEY,new AbortController().signal),reader=r.body.getReader();await reader.read();await reader.cancel();assert.equal(h.effects.destroy,1);assert.equal(h.effects.sourceDestroy,1);assert.equal(h.effects.reads,65)
})
test('abort with a locked reader closes resources and rejects further reads',async()=>{
 const h=transport({bytes:wav(1024),chunkSize:16}),abort=new AbortController(),r=await h.api.streamPrivateAudio(KEY,abort.signal),reader=r.body.getReader();await reader.read();abort.abort();await assert.rejects(reader.read());await new Promise(resolve=>setImmediate(resolve));assert.equal(h.effects.destroy,1);assert.equal(h.effects.sourceDestroy,1)
})
function content(transport,options={}){
 return compile('app/api/audio-operations/content/route.ts',{'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>options.noAuth?{ok:false,error:'unauthorized',status:401}:{ok:true,telegramId:'u'}},'@/lib/audio-access':{ownedAudioArtifact:async i=>{assert.equal(i.telegramId,'u');return options.other?null:{key:KEY,manifest:{...proof(transport.bytes),...(options.badNamespace?{namespace:'other/bucket'}:{})}}}},'@/lib/audio-r2':transport.api})
}
test('content endpoint authorizes before GET and never exposes namespace, keys or public URLs',async()=>{
 for(const options of [{noAuth:true},{other:true},{badNamespace:true}]){const h=transport(),route=content(h,options),r=await route.GET(new Request('https://local.invalid/api/audio-operations/content?operation_id=1'));assert([401,404].includes(r.status));assert.equal(h.requests.length,0)}
 const h=transport(),route=content(h),r=await route.GET(new Request('https://local.invalid/api/audio-operations/content?message_id=7'));assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store, max-age=0');assert.equal(r.headers.get('location'),null);assert.equal((await r.arrayBuffer()).byteLength,44)
})
test('actual Next.js pipeToNodeResponse delivers authenticated 8 MiB WAV through local HTTP streaming',async()=>{
 const h=transport({bytes:wav(8*1024*1024),chunkSize:65536}),route=content(h),{pipeToNodeResponse}=require('next/dist/server/pipe-readable')
 let serverError;const server=http.createServer(async(req,res)=>{try{const r=await route.GET(new Request('http://127.0.0.1/api/audio-operations/content?operation_id=1'));res.statusCode=r.status;r.headers.forEach((v,k)=>res.setHeader(k,v));await pipeToNodeResponse(r.body,res)}catch(e){serverError=e;res.destroy(e)}})
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
 try{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/audio-operations/content?operation_id=1');assert.equal(response.status,200);const received=Buffer.from(await response.arrayBuffer());assert.equal(received.length,8*1024*1024);assert.equal(sha(received),sha(h.bytes));assert.equal(response.headers.get('cache-control'),'private, no-store, max-age=0');assert.equal(serverError,undefined);assert.equal(h.effects.destroy,1)}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
})

function accessFixture(t){
 const {DatabaseSync}=require('node:sqlite'),native=new DatabaseSync(':memory:');t.after(()=>native.close());native.exec("CREATE TABLE inventory_operation_results(id INTEGER PRIMARY KEY,user_id TEXT,character_id INTEGER,operation_kind TEXT,status TEXT,refunded INTEGER,published_at INTEGER,stored_at INTEGER,audio_message_id INTEGER,audio_r2_key TEXT);CREATE TABLE conversation_history(id INTEGER PRIMARY KEY,telegram_id TEXT,character_id INTEGER,role TEXT);CREATE TABLE user_characters(id INTEGER PRIMARY KEY,telegram_id TEXT);CREATE TABLE multimedia_operation_details(operation_id INTEGER PRIMARY KEY,artifact_manifest_json TEXT);INSERT INTO user_characters VALUES(7,'u');INSERT INTO conversation_history VALUES(9,'u',7,'assistant');INSERT INTO inventory_operation_results VALUES(1,'u',7,'audio','succeeded',0,1,1,9,'private-audio/v1/operations/1.wav')")
 native.prepare('INSERT INTO multimedia_operation_details VALUES(1,?)').run(JSON.stringify(proof(wav())))
 let rollbacks=0;const db={transaction:async()=>({execute:async({sql,args=[]})=>({rows:native.prepare(sql).all(...args)}),rollback:async()=>{rollbacks++}})}
 const storageApi=storage().api,api=compile('lib/audio-access.ts',{'@/lib/turso':{db},'@/lib/audio-storage':storageApi,'@/lib/audio-r2':{privateAudioNamespace:()=>namespace}})
 return {native,api,rollbacks:()=>rollbacks}
}
test('real audio access SQL binds extended artifacts to signed owner, character and assistant message',async t=>{
 const h=accessFixture(t);assert.equal((await h.api.ownedAudioArtifact({telegramId:'u',operationId:1})).manifest.sha256,sha(wav()))
 assert.equal(await h.api.ownedAudioKey({telegramId:'u',messageId:9}),KEY);assert.equal(await h.api.ownedAudioArtifact({telegramId:'other',operationId:1}),null)
 h.native.exec("UPDATE conversation_history SET character_id=8 WHERE id=9");assert.equal(await h.api.ownedAudioArtifact({telegramId:'u',operationId:1}),null);assert.equal(h.rollbacks(),4)
})
test('extended access rejects mismatched manifest key/hash format and current namespace',async t=>{
 const h=accessFixture(t)
 for(const altered of [{key:'private-audio/v1/operations/2.wav'},{sha256:'not-a-hash'}]){h.native.prepare('UPDATE multimedia_operation_details SET artifact_manifest_json=?').run(JSON.stringify({...proof(wav()),...altered}));await assert.rejects(h.api.ownedAudioArtifact({telegramId:'u',operationId:1}))}
 h.native.prepare('UPDATE multimedia_operation_details SET artifact_manifest_json=?').run(JSON.stringify({...proof(wav()),namespace:'different/private-audio'}));assert.equal(await h.api.ownedAudioKey({telegramId:'u',operationId:1}),null)
})
test('legacy published audio remains accessible without any invented manifest or data writes',async t=>{
 const h=accessFixture(t);h.native.exec('DELETE FROM multimedia_operation_details');const before=h.native.prepare('SELECT * FROM inventory_operation_results').get()
 const found=await h.api.ownedAudioArtifact({telegramId:'u',operationId:1});assert.equal(found.key,KEY);assert.equal(found.manifest,undefined);assert.deepEqual(h.native.prepare('SELECT * FROM inventory_operation_results').get(),before)
})


test('content never emits audio when the full stored hash is wrong',async()=>{
 const h=transport(),route=content(h);h.bytes[h.bytes.length-1]^=1
 // The signed ownership proof identifies different complete bytes.
 const original=h.api.streamPrivateAudio;h.api.streamPrivateAudio=(key,signal,evidence)=>original(key,signal,{...evidence,sha256:'0'.repeat(64)})
 const r=await route.GET(new Request('https://local.invalid/api/audio-operations/content?operation_id=1'))
 assert.equal(r.status,502);assert.match(r.headers.get('content-type'),/json/);assert.deepEqual(await r.json(),{error:'audio_download_failed'})
})


test('abort during R2 preload destroys the pending body and connection before any HTTP stream exists',async()=>{
 let entered,stop,reads=0,destroyed=0,closed=0;const waiting=new Promise(r=>entered=r)
 class GetObjectCommand{constructor(input){this.input=input}}class S3Client{async send(){return {ContentType:'audio/wav',ContentLength:44,Body:{destroy(){destroyed++;stop?.()},[Symbol.asyncIterator](){return {async next(){if(++reads===1)return {done:false,value:wav().subarray(0,12)};entered();return new Promise((_resolve,reject)=>{stop=()=>reject(Error('aborted fixture body'))})},async return(){return {done:true}}}}}}}destroy(){closed++}}
 const api=compile('lib/audio-r2.ts',{'@aws-sdk/client-s3':{S3Client,GetObjectCommand,PutObjectCommand:class{}},'node:crypto':crypto},{ReadableStream,process:{env:CONFIG}})
 const abort=new AbortController(),result=api.streamPrivateAudio(KEY,abort.signal);await waiting;abort.abort();await assert.rejects(result)
 assert.equal(destroyed,1);assert.equal(closed,1)
})
