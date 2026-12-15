'use strict'
const assert=require('node:assert/strict')
const {test}=require('node:test')
const {randomUUID}=require('node:crypto')
const {fixture,loader}=require('./helpers/phase2-integrated-fixture.cjs')

const owner='e-local-owner'
function setup(t){
 const h=fixture(t)
 const load=loader({
  env:{AUDIO_LEGACY_OPERATIONS_ENABLED:'true',MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true'},
  './audio-r2':{privateAudioStorageReady:()=>false},'./ai':{assertDurableAudioProvidersReady(){}},
 })
 const audio=load('lib/audio-legacy-operations.ts'),calls={phrase:0,tts:0}
 const input={owner,characterId:1,requestId:randomUUID(),fingerprint:'audio-before-tts'}
 h.a.prepare("UPDATE users SET gems=1000,purchased_gems=1000 WHERE telegram_id=?").run(owner)
 const deps={db:h.A,ready:()=>true,
  async prepare(_tx,s){
   return {audioSnapshot:{messages:[{role:'user',content:'Hello'}],prompt:'synthetic voice note',level:s.level,lang:'en',gender:s.character.gender},
    providerConfig:{version:3},storageNamespace:'test/audio'}
  },
  async generatePhrase(){calls.phrase++;throw Error('audio_phrase_response_invalid')},
  async tts(){calls.tts++;throw Error('audio_tts_transport_failed')},
  async store(){assert.fail('No artifact should be stored')},
  async recover(){assert.fail('No artifact should be recovered')},
  async publish(){assert.fail('No publication should occur')},
 }
 return {...h,input,deps,audio,calls,load,
  run:()=>audio.handleLegacyAudioOperation(input,deps),
  retry:db=>audio.reconcileLegacyAudioOperation(input,{...deps,db}),
  operation:()=>h.a.prepare("SELECT * FROM inventory_operation_results WHERE operation_key=?").get(input.requestId),
  receipts:()=>h.a.prepare('SELECT * FROM recovery_resolutions').all(),
  user:()=>h.a.prepare('SELECT gems,purchased_gems,audio_tokens FROM users WHERE telegram_id=?').get(owner),
 }
}

function setVip(h){
 h.a.prepare("INSERT INTO subscriptions(telegram_id,plan,stars_paid,telegram_charge_id,status,expires_at) VALUES(?,'monthly',1,'test-vip','active','2099-01-01 00:00:00')").run(owner)
 h.a.prepare("UPDATE users SET audio_tokens=1,audio_last_refill_at=datetime('now') WHERE telegram_id=?").run(owner)
}
test('Wafer reasoning exhaustion still restitutes a truncated phrase before TTS without retries',async t=>{
 const h=setup(t)
 const requests=[]
 const loadProvider=require('./helpers/narrative-memory-harness.cjs').loader({
  env:{OPENROUTER_API_KEY:'synthetic'},
  fetch:async(url,init)=>{
   requests.push(JSON.parse(init.body))
   assert.match(url,/openrouter\.ai/)
   return Response.json({
    model:'deepseek/deepseek-v4-flash-0731',provider:'Wafer',
    usage:{completion_tokens:650,completion_tokens_details:{reasoning_tokens:559}},
    choices:[{finish_reason:'length',message:{content:'{"v":2,"text":"I was'}}],
   })
  },
 })
 const ai=loadProvider('lib/ai.ts')
 const voice=loadProvider('lib/audio-launch-catalog.ts').AUDIO_LAUNCH_CATALOG.find(v=>v.language==='en'&&v.gender==='female')
 const snapshot=loadProvider('lib/audio-voice-contract-v3.ts').launchVoiceSnapshot(voice)
 const prepare=h.deps.prepare
 h.deps.prepare=async(...args)=>({...await prepare(...args),providerConfig:snapshot})
 h.deps.generatePhrase=(plan,attempt,signal)=>{
  h.calls.phrase++
  const s=plan.audioSnapshot
  return ai.generateShortAudioLine(s.messages,s.prompt,s.lang,s.level,signal,{snapshot,attemptId:attempt.attemptId})
 }
 const result=await h.run()
 assert.equal(result.status,409)
 assert.equal(result.body.refunded,true)
 assert.equal((await h.retry(h.B)).body.resolution,'exact_restitution')
 assert.equal(h.receipts().length,1)
 assert.equal(h.user().purchased_gems,1000)
 assert.equal(h.a.prepare('SELECT tts_state FROM inventory_audio_details WHERE operation_id=?').get(h.operation().id).tts_state,'queued')
 assert.deepEqual(h.calls,{phrase:1,tts:0})
 assert.equal(requests.length,1)
 assert.deepEqual(requests[0].reasoning,{enabled:false})
 assert.deepEqual(requests[0].provider,{sort:'throughput',require_parameters:true,allow_fallbacks:false})
 assert.equal(requests[0].max_tokens,650)
})
for(const kind of ['gems','inventory','vip_audio'])test('failed phrase restores only its original '+kind+' once',async t=>{
 const h=setup(t)
 if(kind==='inventory')h.a.prepare("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES(?,'audio_token','exact-test-token')").run(owner)
 if(kind==='vip_audio')setVip(h)
 const result=await h.run()
 assert.equal(result.body.refunded,true,JSON.stringify(result))
 const op=h.operation()
 const [receipt]=h.receipts()
 assert.equal(receipt.actor,'system:audio_before_tts')
 assert.equal(receipt.funding_kind,kind)
 assert.equal(h.a.prepare('SELECT tts_state FROM inventory_audio_details WHERE operation_id=?').get(op.id).tts_state,'queued')
 assert.equal(h.user().purchased_gems,1000)
 assert.equal(h.user().gems,1000)
 if(kind==='gems'){
  const rows=h.a.prepare('SELECT amount,charge_id FROM gem_transactions ORDER BY id').all()
  assert.equal(rows.length,2)
  assert.equal(rows[0].amount,-receipt.units)
  assert.equal(rows[1].amount,receipt.units)
  assert.equal(rows[1].charge_id,'multimedia:v1:'+op.id+':resolution')
 }
 if(kind==='inventory'){
  const r=h.a.prepare("SELECT status,item_key FROM inventory_consumption_reservations WHERE user_id=?").get(owner)
  assert.equal(r.status,'refunded')
  assert.equal(r.item_key,'exact-test-token')
  assert.equal(h.a.prepare("SELECT count(*) n FROM user_inventory WHERE user_id=? AND item_type='audio_token' AND item_key='exact-test-token'").get(owner).n,1)
 }
 if(kind==='vip_audio')assert.equal(h.user().audio_tokens,1)
 for(const r of await Promise.all([h.run(),h.retry(h.B)]))assert.equal(r.body.resolution,'exact_restitution')
 assert.equal(h.receipts().length,1)
 assert.deepEqual(h.calls,{phrase:1,tts:0})
})

test('expired phrase executor cannot start TTS after concurrent recovery claims the lease',async t=>{
 const h=setup(t)
 let entered,resume
 const waiting=new Promise(r=>entered=r),gate=new Promise(r=>resume=r)
 h.deps.generatePhrase=async()=>{h.calls.phrase++;entered();await gate;return {text:'Hello',emotion:'neutral',exaggeration:0.5}}
 const started=h.run()
 await Promise.race([waiting,started.then(r=>assert.fail(JSON.stringify(r)))])
 try{
  const active=await h.retry(h.B)
  assert.equal(active.body.error,'operation_in_progress')
  assert.equal(h.receipts().length,0)
  h.clock.now+=301
  // Each contender may observe pending before the winner confirms. Only one receipt can be inserted.
  await Promise.allSettled([h.retry(h.A),h.retry(h.B)])
  assert.equal((await h.retry(h.B)).body.refunded,true)
 }finally{resume()}
 assert.equal((await started).body.refunded,true)
 assert.equal(h.calls.tts,0)
 assert.equal(h.receipts().length,1)
 assert.equal(h.user().purchased_gems,1000)
})

test('lost acknowledgement of the restitution commit replays its receipt',async t=>{
 const h=setup(t)
 let lost=0
 h.deps.db={execute:q=>h.A.execute(q),async transaction(mode){
  const tx=await h.A.transaction(mode)
  let resolution=false
  return {...tx,async execute(q){
   if(q.sql?.startsWith('INSERT INTO recovery_resolutions'))resolution=true
   return tx.execute(q)
  },async commit(){
   await tx.commit()
   if(resolution){lost++;throw Error('synthetic lost commit acknowledgement')}
  }}
 }}
 assert.equal((await h.run()).body.refunded,true)
 assert.equal(lost,1)
 assert.equal((await h.retry(h.B)).body.refunded,true)
 assert.equal(h.receipts().length,1)
 assert.equal(h.user().purchased_gems,1000)
 assert.equal(h.calls.tts,0)
})

test('attempt with TTS started remains in review even after lease expiry',async t=>{
 const h=setup(t)
 h.deps.generatePhrase=async()=>({text:'Hello',emotion:'neutral',exaggeration:0.5})
 assert.equal((await h.run()).body.error,'operation_under_review')
 assert.equal(h.a.prepare('SELECT tts_state FROM inventory_audio_details').get().tts_state,'started')
 h.clock.now+=301
 assert.equal((await h.retry(h.B)).body.error,'operation_under_review')
 assert.equal(h.receipts().length,0)
 assert.equal(h.calls.tts,1)
})

test('VIP restitution does not cross a refill cycle or grant a sixth unit',async t=>{
 for(const crossed of [true,false]){
  const h=setup(t)
  setVip(h)
  h.deps.generatePhrase=async()=>{
   h.a.exec(crossed?"UPDATE users SET audio_tokens=2,audio_last_refill_at=datetime('now','+1 days')":"UPDATE users SET audio_tokens=5")
   throw Error('audio_phrase_response_invalid')
  }
  assert.equal((await h.run()).body.error,'operation_under_review')
  h.clock.now+=301
  const lane=h.load('lib/operational-recovery-lanes.ts').recoveryLanes({audio:()=>assert.fail('No automatic claim for incompatible VIP')}).find(l=>l.name==='multimedia')
  await lane.run(h.A,'',Date.now()+5000)
  assert.equal(h.receipts().length,0)
  assert.equal(h.user().audio_tokens,crossed?2:5)
 }
})

test('recovery cron revisits an earlier audio incident with queued TTS',async t=>{
 const h=setup(t)
 let entered,resume
 const waiting=new Promise(r=>entered=r),gate=new Promise(r=>resume=r)
 h.deps.generatePhrase=async()=>{h.calls.phrase++;entered();await gate;throw Error('audio_phrase_response_invalid')}
 const started=h.run()
 await Promise.race([waiting,started.then(r=>assert.fail(JSON.stringify(r)))])
 try{
  const op=h.operation(),d=h.a.prepare('SELECT fence,lease_token FROM multimedia_operation_details WHERE operation_id=?').get(op.id)
  await h.m.withMultimediaLease(h.A,{operationId:op.id,fence:d.fence,token:d.lease_token},(tx,p)=>p('operation',()=>h.ops.markReview(tx,{operationId:op.id,reason:'provider_outcome_unknown'})))
  await h.lib.incident(h.A,'multimedia',String(op.id),'outcome_uncertain',d.fence)
  h.clock.now+=301
  const lane=h.load('lib/operational-recovery-lanes.ts').recoveryLanes({audio:()=>h.retry(h.B)}).find(l=>l.name==='multimedia')
  assert.equal((await lane.run(h.A,'',Date.now()+5000)).processed,1)
  assert.equal(h.receipts().length,1)
  assert.equal(h.user().purchased_gems,1000)
  assert.notEqual(h.a.prepare("SELECT resolved_at FROM recovery_incidents WHERE kind='multimedia' AND reference=?").get(String(op.id)).resolved_at,null)
  assert.equal((await lane.run(h.A,'',Date.now()+5000)).processed,0)
 }finally{resume()}
 await started
 assert.equal(h.calls.tts,0)
})

test('active audio offers omit a restituted operation and preserve other offers',async t=>{
 const h=setup(t)
 assert.equal((await h.run()).body.refunded,true)
 const tables=h.a.prepare("SELECT 1 FROM sqlite_schema WHERE name='commercial_audio_opportunities'").get()
 assert.equal(tables,undefined)
 h.a.exec('CREATE TABLE commercial_audio_opportunities(id TEXT,user_id TEXT,character_id INTEGER,revision INTEGER,status TEXT,created_at INTEGER,expires_at INTEGER,operation_id INTEGER,context_json TEXT)')
 const insert=h.a.prepare("INSERT INTO commercial_audio_opportunities VALUES(?,?,1,0,'started',?,unixepoch()+60,?,'{\"price\":15}')")
 insert.run('restituted',owner,2,h.operation().id)
 insert.run('other',owner,1,null)
 const load=loader({
  env:{AUDIO_LEGACY_OPERATIONS_ENABLED:'true',MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true'},
  './audio-r2':{privateAudioStorageReady:()=>true},'./ai':{assertDurableAudioProvidersReady(){}},
  './commercial-media':{mediaSchema:async()=>true,commercialState:async()=>({revision:0,enabled:true,state:{blocked:[]}}),
   mediaOne:async(db,sql,args)=>(await db.execute({sql,args})).rows[0]},
  './conversation-language':{resolveConversationLanguage:async()=>({installed:true,voice:
   h.load('lib/audio-launch-catalog.ts').AUDIO_LAUNCH_CATALOG[0]})},
 })
 const offer=await load('lib/commercial-audio.ts').activeCommercialAudio(h.A,owner,1)
 assert.equal(offer.id,'other')
})

test('client closes the pending pointer on a confirmed restitution from generation',async()=>{
 const {requestAudio}=loader()('lib/image-request-client.ts')
 const values=new Map()
 const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}
 const response=await requestAudio({scope:'account:1',body:{character_id:1},storage,uuid:randomUUID,
  send:async (route)=>{assert.equal(route,'/api/audio-operations/v2/generate')
   return Response.json({error:'operation_failed',refunded:true,resolution:'exact_restitution'},{status:409})}})
 assert.equal((await response.json()).refunded,true)
 assert.equal(values.size,0)
})
