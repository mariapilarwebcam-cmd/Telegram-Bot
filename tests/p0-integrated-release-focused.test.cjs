'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {randomUUID,createHash}=require('node:crypto')
const {fixture,loader:integratedLoader}=require('./helpers/phase2-integrated-fixture.cjs')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const client=loader()
const {requestAudio}=client('lib/image-request-client.ts')
const {multimediaPointerStore}=client('lib/multimedia-pointer-store.ts')
const map=()=>{const data=new Map();return {data,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}}

test('P0-01 invalid phrase -> economic resolution -> P0-02 reconciles it without another provider call or debit',async t=>{
 const h=fixture(t),owner='e-local-owner',requestId=randomUUID()
 h.a.prepare('UPDATE users SET gems=1000,purchased_gems=1000 WHERE telegram_id=?').run(owner)
 h.a.exec(require('node:fs').readFileSync(require('node:path').join(__dirname,'../migrations/037_linguistic_preferences.sql'),'utf8'))
 const calls=[]
 const storage={privateAudioStorageReady:()=>true,privateAudioNamespace:()=>'synthetic/private-audio',putPrivateAudio:()=>assert.fail('no upload'),getPrivateAudio:()=>assert.fail('no read')}
 const database={db:h.A,queryOne:async(sql,args=[])=>((await h.A.execute({sql,args})).rows[0]??null),query:async(sql,args=[])=>(await h.A.execute({sql,args})).rows,execute:(sql,args=[])=>h.A.execute({sql,args})}
 const load=integratedLoader({env:{AUDIO_LEGACY_OPERATIONS_ENABLED:'true',MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true',OPENROUTER_API_KEY:'fixture',DEEPINFRA_TOKEN:'fixture'},
  '@/lib/private-route':{withPrivateRoute:(_name,callback)=>callback},'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:owner})},
  '@/lib/turso':database,'./turso':database,'./audio-r2':storage,'@/lib/audio-r2':storage,'next/server':{NextResponse:{json:(body,init)=>Response.json(body,init)}},'@aws-sdk/client-s3':{},
  fetch:async url=>{
   if(url.includes('openrouter.ai')){calls.push('phrase');return Response.json({choices:[{finish_reason:'stop',message:{content:'{"v":2,"text":"incomplete'}}]})}
   if(url.includes('deepinfra.com')){calls.push('tts');return Response.json({audio:'synthetic'})}
   assert.fail('unexpected network destination')
  }})
 const routes=['generate','reconcile'].map(name=>load('app/api/audio-operations/v2/'+name+'/route.ts'))
 const failed=await routes[0].POST(new Request('https://local.invalid/generate',{method:'POST',body:JSON.stringify({character_id:1,request_id:requestId})}))
 const receipt=await failed.json()
 assert.equal(failed.status,409);assert.equal(receipt.error,'operation_failed');assert.equal(receipt.refunded,true)
 assert.deepEqual(calls,['phrase'])
 const local=map(),session=map(),scope=JSON.stringify([owner,1]),pointer=multimediaPointerStore(local,session)
 const key='a33:pending-audio:'+scope
 pointer.setItem(key,JSON.stringify({version:1,requestId,startedAt:Date.now(),body:{character_id:1}}))
 const replay=await requestAudio({scope,body:{character_id:1},storage:pointer,independent:true,reconcileOnly:true,newIntent:true,
  send:async(url,init)=>{assert.match(url,/\/api\/audio-operations\/v2\/reconcile$/);return routes[1].POST(new Request('https://local.invalid/reconcile',{method:'POST',headers:{'content-type':'application/json'},body:init.body}))}})
 const replayBody=await replay.json()
 assert.equal(replay.status,409);assert.equal(replayBody.error,'operation_failed');assert.equal(replayBody.status,'resolved');assert.equal(replayBody.refunded,true)
 assert.equal(pointer.getItem(key),null);assert.deepEqual(calls,['phrase'])
 assert.equal(h.a.prepare('SELECT purchased_gems FROM users WHERE telegram_id=?').get(owner).purchased_gems,1000)
 assert.deepEqual(h.a.prepare('SELECT amount FROM gem_transactions ORDER BY id').all().map(row=>row.amount),[-10,10])
 assert.equal(h.a.prepare("SELECT count(*) n FROM recovery_resolutions WHERE actor='system:media_request_failed'").get().n,1)
 assert.equal(h.a.prepare('SELECT published_at FROM inventory_operation_results').get().published_at,null)
})

test('P0-03 expiry restitution is reconciled by P0-02 after reload with the original ID and no new inference or charge',async t=>{
 const h=fixture(t),owner='e-local-owner',requestId=randomUUID()
 h.a.prepare('UPDATE users SET gems=1000,purchased_gems=1000 WHERE telegram_id=?').run(owner)
 const load=integratedLoader({env:{AUDIO_LEGACY_OPERATIONS_ENABLED:'true',MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true'},'./audio-r2':{privateAudioStorageReady:()=>false},'./ai':{assertDurableAudioProvidersReady(){}}})
 const audio=load('lib/audio-legacy-operations.ts')
 let now=Date.now();t.mock.method(Date,'now',()=>now)
 const deadlineAt=now+45_000,bytes=Buffer.from('RIFF0000WAVEintegrated-recovery')
 let phrases=0,ttsCalls=0
 const deps={db:h.A,ready:()=>true,settleFailures:true,deadlineAt,
  async prepare(_tx,s){return {audioSnapshot:{messages:[{role:'user',content:'Synthetic context.'}],prompt:'Synthetic prompt',level:s.level,lang:'en',gender:s.character.gender},providerConfig:{version:3},storageNamespace:'test/audio'}},
  async generatePhrase(){phrases++;return {text:'A complete spoken sentence.',emotion:'neutral',exaggeration:0.5}},
  async tts(){ttsCalls++;return bytes.toString('base64')},
  async store(id,_data,_plan,prepare){const key='private-audio/v1/operations/'+id+'.wav';await prepare({key,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,namespace:'test/audio'});return {key}},
  async recover(){assert.fail('unexpected recovery')},
  async publish(tx,{operation,detail},before){now=deadlineAt+1;const mid=Number((await tx.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES(?,?,'assistant',?) RETURNING id",args:[owner,1,detail.phrase_text]})).rows[0].id);await before({message_id:mid,audio_url:'/api/audio-operations/content?operation_id='+operation.id});await h.ops.publishOperation(tx,{operationId:operation.id,audio:{audioMessageId:mid,audioR2Key:operation.audio_r2_key}})}}
 const input={owner,characterId:1,requestId,fingerprint:'integrated-expiry-recovery'}
 const expired=await audio.handleLegacyAudioOperation(input,deps)
 assert.equal(expired.status,409);assert.equal(expired.body.refunded,true);assert.equal(expired.body.status,'resolved')
 const local=map(),session=map(),scope=JSON.stringify([owner,1]),pointer=multimediaPointerStore(local,session, ) // fresh store after the UI reload
 const key='a33:pending-audio:'+scope
 pointer.setItem(key,JSON.stringify({version:1,requestId,startedAt:now,body:{character_id:1}}))
 const beforeHistory=h.a.prepare('SELECT count(*) n FROM conversation_history').get().n
 const replay=await requestAudio({scope,body:{character_id:1},storage:pointer,independent:true,reconcileOnly:true,newIntent:true,
  send:async(url,init)=>{assert.match(url,/\/api\/audio-operations\/v2\/reconcile$/);assert.equal(JSON.parse(init.body).request_id,requestId);const reply=await audio.reconcileLegacyAudioOperation(input,{...deps,db:h.B});return new Response(JSON.stringify(reply.body),{status:reply.status,headers:{'content-type':'application/json'}})}})
 const replayBody=await replay.json()
 assert.equal(replay.status,409);assert.equal(replayBody.error,'operation_failed');assert.equal(replayBody.status,'resolved');assert.equal(replayBody.refunded,true)
 assert.equal(pointer.getItem(key),null);assert.equal(phrases,1);assert.equal(ttsCalls,1)
 assert.equal(h.a.prepare('SELECT count(*) n FROM conversation_history').get().n,beforeHistory)
 assert.equal(h.a.prepare('SELECT count(*) n FROM recovery_resolutions').get().n,1)
 assert.equal(h.a.prepare('SELECT purchased_gems FROM users WHERE telegram_id=?').get(owner).purchased_gems,1000)
 assert.equal(h.a.prepare('SELECT published_at FROM inventory_operation_results').get().published_at,null)
})
