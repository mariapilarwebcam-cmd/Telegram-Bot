const {test}=require('node:test'),assert=require('node:assert/strict')
const {room,compile}=require('./helpers/audio-operations-harness.cjs')

test('private audio: signed owner receives WAV by operation or message without new consumption',async t=>{
 const h=await room(t);h.token()
 const generated=await h.post(),data=await generated.json()
 assert.equal(data.audio_url,'/api/audio-operations/content?operation_id=1')
 assert(!JSON.stringify(data).includes('https://'))
 assert(!JSON.stringify(data).includes('private-audio/'))
 const before=h.database.prepare('SELECT gems,purchased_gems,audio_tokens FROM users').get()
 for(const query of ['operation_id=1','message_id='+data.message_id]){
  const r=await h.getContent(query)
  assert.equal(r.status,200);assert.equal(r.headers.get('Content-Type'),'audio/wav')
  assert.equal(r.headers.get('Cache-Control'),'private, no-store, max-age=0')
  assert.equal(r.headers.get('Vary'),'Authorization')
  assert.equal(r.headers.get('X-Content-Type-Options'),'nosniff')
  assert.equal(r.headers.get('Location'),null)
  const bytes=Buffer.from(await r.arrayBuffer());assert.equal(bytes.toString('ascii',0,4),'RIFF')
 }
 assert.deepEqual(h.database.prepare('SELECT gems,purchased_gems,audio_tokens FROM users').get(),before)
 assert.deepEqual(h.calls,['line','tts','storage'])
 assert.equal(h.database.prepare('SELECT COUNT(*) AS n FROM inventory_consumption_reservations').get().n,1)
 const replay=await h.reconcile();const body=await replay.json()
 assert.equal(body.audio_url,data.audio_url);assert.equal(body.cost,0)
 assert(!JSON.stringify(body).includes('https://'))
})
for(const query of ['operation_id=1','message_id=1'])test('private audio: another signed user cannot download '+query,async t=>{
 const h=await room(t);h.token();await h.post()
 assert.equal((await h.getContent(query,999)).status,404)
 assert.equal(h.downloads.length,0)
})
test('private audio: forged identity header without Telegram signature cannot reach R2',async t=>{
 const h=await room(t);h.token();await h.post()
 const r=await h.getContent('operation_id=1',123456,true)
 assert.equal(r.status,401);assert.match(r.headers.get('Cache-Control'),/no-store/)
 assert.equal(h.downloads.length,0)
})
test('private audio: object absent returns generic 404, never invokes providers again',async t=>{
 const h=await room(t,{missingObject:true});h.token();await h.post()
 const r=await h.getContent()
 assert.equal(r.status,404);assert.deepEqual(await r.json(),{error:'audio_not_found'})
 assert.deepEqual(h.calls,['line','tts','storage'])
 assert.equal(h.database.prepare('SELECT refunded FROM inventory_operation_results').get().refunded,0)
})
test('private audio: missing private configuration blocks generation before reserve/provider',async t=>{
 const h=await room(t,{storageReady:false});h.token()
 const r=await h.post()
 assert.equal(r.status,503);assert.equal((await r.json()).error,'audio_storage_unavailable')
 assert.equal(h.database.prepare('SELECT COUNT(*) AS n FROM user_inventory').get().n,1)
 assert.equal(h.database.prepare('SELECT COUNT(*) AS n FROM inventory_operation_results').get().n,0)
 assert.deepEqual(h.calls,[])
})
test('private audio: missing configuration during replay/download does not publish or fall back publicly',async t=>{
 const h=await room(t);h.token();await h.post();h.options.storageReady=false
 const replay=await h.reconcile()
 assert.equal((await replay.json()).audio_url,'/api/audio-operations/content?operation_id=1')
 const r=await h.getContent();assert.equal(r.status,503);assert.equal(h.downloads.length,0)
 assert.deepEqual(h.calls,['line','tts','storage'])
})
for(const mutate of [
 "UPDATE conversation_history SET telegram_id='999'",
 "UPDATE conversation_history SET character_id=8",
 "UPDATE user_characters SET telegram_id='999' WHERE id=7",
 "UPDATE inventory_operation_results SET audio_r2_key='private-audio/v1/operations/999.wav'",
 "UPDATE inventory_operation_results SET audio_r2_key='audio/operations/1.wav'"
])test('private audio: association/key mismatch cannot expose an object: '+mutate,async t=>{
 const h=await room(t);h.token();if(mutate.startsWith('UPDATE inventory_operation_results')){const current=await room(t);current.token();await current.post();assert.throws(()=>current.database.exec(mutate),/coordinator/);await h.generateHistoricalAudio()}else await h.post();h.database.exec(mutate)
 assert.equal((await h.getContent()).status,404);assert.equal(h.downloads.length,0)
})
test('private audio: internal storage failures never expose SDK errors, keys or secrets',async t=>{
 const h=await room(t,{downloadFailure:true});h.token();await h.post()
 const r=await h.getContent(),body=await r.text()
 assert.equal(r.status,502)
 assert.equal(body,JSON.stringify({error:'audio_download_failed'}))
 assert(!body.includes('private-audio'));assert(!body.includes('secret'))
})
for(const query of ['', 'operation_id=0','operation_id=-1','operation_id=1&operation_id=2',
 'operation_id=1&message_id=1','operation_id=999999999999999999','message_id=hello'])test('private audio: invalid selector '+query,async t=>{
 const h=await room(t)
 assert.equal((await h.getContent(query)).status,400)
 assert.equal(h.downloads.length,0);assert.deepEqual(h.calls,[])
})

const CONFIG={AUDIO_R2_ACCOUNT_ID:'a'.repeat(32),AUDIO_R2_ACCESS_KEY_ID:'synthetic-audio-access',
 AUDIO_R2_SECRET_ACCESS_KEY:'synthetic-audio-secret',AUDIO_R2_BUCKET_NAME:'dedicated-private-audio',
 R2_BUCKET_NAME:'public-images',R2_ACCESS_KEY_ID:'synthetic-image-access',R2_SECRET_ACCESS_KEY:'synthetic-image-secret'}
function storage(env=CONFIG,behavior={}){
 const requests=[],clients=[];let destroyed=0
 class Command{constructor(input){this.input=input}}
 class PutObjectCommand extends Command{}
 class GetObjectCommand extends Command{}
 class S3Client{
  constructor(options){clients.push(options)}
  async send(command,options){
   requests.push({command,options})
   if(behavior.failure)throw behavior.failure
   if(command instanceof GetObjectCommand){
    const bytes=Buffer.alloc(44);bytes.write('RIFF');bytes.write('WAVE',8)
    return {ContentType:'audio/wav',ContentLength:44,Body:(async function*(){yield bytes})()}
   }
   return {}
  }
  destroy(){destroyed++}
 }
 const api=compile('lib/audio-r2.ts',{'@aws-sdk/client-s3':{S3Client,PutObjectCommand,GetObjectCommand}},
  {process:{env}})
 return {api,requests,clients,destroyed:()=>destroyed}
}
for(const missing of Object.keys(CONFIG).filter(k=>k.startsWith('AUDIO_')))test('private R2: '+missing+' absent cannot inherit image configuration',async()=>{
 const env={...CONFIG};delete env[missing];const h=storage(env)
 assert.equal(h.api.privateAudioStorageReady(),false)
 await assert.rejects(()=>h.api.putPrivateAudio('private-audio/v1/operations/1.wav',new Uint8Array(44),AbortSignal.timeout(1000)))
 assert.equal(h.clients.length,0);assert.equal(h.requests.length,0)
})
test('private R2: public image bucket is rejected even with dedicated credentials',async()=>{
 const h=storage({...CONFIG,AUDIO_R2_BUCKET_NAME:CONFIG.R2_BUCKET_NAME})
 assert.equal(h.api.privateAudioStorageReady(),false)
 await assert.rejects(()=>h.api.putPrivateAudio('any',new Uint8Array(44),AbortSignal.timeout(1000)))
 assert.equal(h.requests.length,0)
})
test('private R2: put/get use dedicated explicit credentials and no public URL/cache/ACL',async()=>{
 const h=storage()
 const value=await h.api.putPrivateAudio('private-audio/v1/operations/1.wav',new Uint8Array(44),AbortSignal.timeout(1000))
 assert.equal(value,undefined)
 assert.equal(h.requests[0].command.input.Bucket,CONFIG.AUDIO_R2_BUCKET_NAME)
 assert.equal(h.requests[0].command.input.CacheControl,'private, no-store, max-age=0')
 assert.equal(h.requests[0].command.input.ACL,undefined)
 assert.equal(h.clients[0].credentials.accessKeyId,CONFIG.AUDIO_R2_ACCESS_KEY_ID)
 assert.notEqual(h.clients[0].credentials.accessKeyId,CONFIG.R2_ACCESS_KEY_ID)
 const bytes=await h.api.getPrivateAudio('private-audio/v1/operations/1.wav',AbortSignal.timeout(1000))
 assert.equal(bytes.length,44);assert.equal(h.destroyed(),2)
})
test('private R2: absent objects are normalized without exposing storage details',async()=>{
 const h=storage(CONFIG,{failure:{name:'NoSuchKey',message:'synthetic private internal'}})
 assert.equal(await h.api.getPrivateAudio('internal',AbortSignal.timeout(1000)),null)
 assert.equal(h.destroyed(),1)
})

test('private audio: an older public stored object is not published as a private delivered result',async t=>{
 const h=await room(t);h.token()
 h.faults.push({match:/INSERT INTO conversation_history/,remaining:2});await h.generateHistoricalAudio()
 h.database.exec("UPDATE inventory_operation_results SET audio_r2_key='audio/operations/1.wav'")
 const r=await h.reconcile()
 assert.equal(r.status,500)
 assert.equal(h.database.prepare('SELECT COUNT(*) AS n FROM conversation_history').get().n,0)
 assert.equal(h.database.prepare('SELECT status,refunded FROM inventory_operation_results').get().status,'pending')
 assert.equal(h.database.prepare('SELECT status,refunded FROM inventory_operation_results').get().refunded,0)
 assert.deepEqual(h.calls,['line','tts','storage'])
 assert.equal(h.downloads.length,0)
})
