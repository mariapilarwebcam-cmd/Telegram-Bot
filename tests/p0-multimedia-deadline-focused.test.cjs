'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {randomUUID,createHash}=require('node:crypto')
const {fixture,loader}=require('./helpers/phase2-integrated-fixture.cjs')

const owner='e-local-owner'
const audioEnv={AUDIO_LEGACY_OPERATIONS_ENABLED:'true',MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true'}
function setup(t,windowMs){
 const h=fixture(t)
 h.a.prepare('UPDATE users SET gems=1000,purchased_gems=1000 WHERE telegram_id=?').run(owner)
 const deadlineAt=Date.now()+windowMs
 let now=deadlineAt-windowMs
 t.mock.method(Date,'now',()=>now)
 const input={owner,characterId:1,requestId:randomUUID(),fingerprint:'p0-deadline'}
 const expire=()=>{now=deadlineAt;h.clock.now=Math.floor(now/1000)}
 return {...h,deadlineAt,input,expire}
}

function audioFixture(t){
 const h=setup(t,45_000)
 const load=loader({env:audioEnv,'./audio-r2':{privateAudioStorageReady:()=>false},'./ai':{assertDurableAudioProvidersReady(){}}})
 const audio=load('lib/audio-legacy-operations.ts')
 const bytes=Buffer.from('RIFF0000WAVEisolated')
 const deps={db:h.A,ready:()=>true,settleFailures:true,deadlineAt:h.deadlineAt,
  async prepare(_tx,s){return {audioSnapshot:{messages:[{role:'user',content:'Synthetic context.'}],prompt:'Synthetic prompt',level:s.level,lang:'en',gender:s.character.gender},providerConfig:{version:3},storageNamespace:'test/audio'}},
  async generatePhrase(){return {text:'A complete spoken sentence.',emotion:'neutral',exaggeration:0.5}},
  async tts(){return bytes.toString('base64')},
  async store(id,_data,_plan,prepare){
   const key='private-audio/v1/operations/'+id+'.wav'
   await prepare({key,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,namespace:'test/audio'})
   return {key}
  },
  async recover(){assert.fail('must not recover after expiry')},
  async publish(tx,{operation,detail},before){
   const sql="INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES(?,1,'assistant',?) RETURNING id"
   const messageId=Number((await tx.execute({sql,args:[owner,detail.phrase_text]})).rows[0].id)
   await before({message_id:messageId,audio_url:'/api/audio-operations/content?operation_id='+operation.id})
   await h.ops.publishOperation(tx,{operationId:operation.id,audio:{audioMessageId:messageId,audioR2Key:operation.audio_r2_key}})
  },
 }
 return {...h,deps,audio}
}

function assertNoPublication(h){
 assert.equal(h.a.prepare('SELECT published_at FROM inventory_operation_results ORDER BY id LIMIT 1').get().published_at,null)
 assert.equal(h.a.prepare("SELECT count(*) n FROM conversation_history WHERE role='assistant'").get().n,0)
}

function assertGemReceipt(h,amount){
 const receipt=h.a.prepare('SELECT units,actor FROM recovery_resolutions').all()
 assert.equal(receipt.length,1)
 assert.equal(receipt[0].units,amount)
 assert.equal(receipt[0].actor,'system:media_deadline_elapsed')
 assert.deepEqual(h.a.prepare('SELECT amount FROM gem_transactions ORDER BY id').all().map(row=>row.amount),[-amount,amount])
 assert.equal(h.a.prepare('SELECT purchased_gems FROM users WHERE telegram_id=?').get(owner).purchased_gems,1000)
}

test('P0 audio crossing expiry inside publication rolls back the message and refunds once',async t=>{
 const h=audioFixture(t),publish=h.deps.publish
 h.deps.publish=async(...args)=>{
  h.expire()
  return publish(...args)
 }
 const response=await h.audio.handleLegacyAudioOperation(h.input,h.deps)
 assert.equal(response.status,409)
 assert.equal(response.body.refunded,true)
 assert.equal((await h.audio.reconcileLegacyAudioOperation(h.input,{...h.deps,db:h.B})).body.refunded,true)
 assertNoPublication(h)
 assertGemReceipt(h,10)
})

test('P0 audio recovery fences a late provider response while the original lease is still live',async t=>{
 const h=audioFixture(t),phrase=h.deps.generatePhrase
 let entered,release
 const ready=new Promise(resolve=>{entered=resolve}),pending=new Promise(resolve=>{release=resolve})
 h.deps.generatePhrase=async()=>{entered();await pending;return phrase()}
 h.deps.tts=()=>assert.fail('expired worker cannot invoke synthesis')
 const original=h.audio.handleLegacyAudioOperation(h.input,h.deps)
 try{
  await Promise.race([ready,original.then(()=>assert.fail('phrase never started'))])
  h.expire()
  const before=h.a.prepare('SELECT lease_until,fence FROM multimedia_operation_details').get()
  assert(before.lease_until>h.clock.now)
  const recovered=await h.audio.reconcileLegacyAudioOperation(h.input,{...h.deps,db:h.B})
  assert.equal(recovered.body.refunded,true)
  const after=h.a.prepare('SELECT fence FROM multimedia_operation_details').get()
  assert.equal(after.fence,before.fence)
 }finally{release()}
 assert.equal((await original).body.refunded,true)
 assertNoPublication(h)
 assertGemReceipt(h,10)
})

test('P0 a committed audio remains deliverable after the deadline and disconnect',async t=>{
 const h=audioFixture(t),controller=new AbortController(),publish=h.deps.publish
 h.deps.requestSignal=controller.signal
 let publicationReady=false
 h.deps.publish=async(...args)=>{await publish(...args);publicationReady=true}
 h.deps.db={execute:h.A.execute,async transaction(mode){
  const tx=await h.A.transaction(mode)
  return {...tx,async commit(){
   await tx.commit()
   if(publicationReady){h.expire();controller.abort();throw Error('lost acknowledgement after commit')}
  }}
 }}
 const response=await h.audio.handleLegacyAudioOperation(h.input,h.deps)
 assert.equal(response.status,200)
 const replay=await h.audio.reconcileLegacyAudioOperation(h.input,{...h.deps,db:h.B})
 assert.equal(response.body.message_id,replay.body.message_id)
 assert.equal(h.a.prepare('SELECT count(*) n FROM recovery_resolutions').get().n,0)
 assert.deepEqual(h.a.prepare('SELECT amount FROM gem_transactions ORDER BY id').all().map(row=>row.amount),[-10])
})

test('P0 generated image expiry during commercial projection rolls back publication and refunds',async t=>{
 const h=setup(t,50_000),p=require('./helpers/multimedia-existing-fixture.cjs')
 const env={MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true',IMAGE_LEGACY_OPERATIONS_ENABLED:'true'}
 const load=loader({env,'@/lib/turso':{db:h.A},'./turso':{db:h.A},'@aws-sdk/client-s3':{}})
 const image=load('lib/image-operations.ts'),commercial=load('lib/image-commercial-events.ts')
 h.a.exec("CREATE TABLE IF NOT EXISTS spend_state(user_id TEXT PRIMARY KEY,gems_spent_24h INTEGER DEFAULT 0,level TEXT,last_updated INTEGER,rest_until INTEGER)")
 h.a.prepare("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES(?,1,'seed','fixture',1)").run(owner)
 const input={...h.input,body:{isDirectRequest:true}}
 const manifest={key:p.KEY,previewKey:p.BLUR,sha256:p.sha(p.original),bytes:p.original.length,previewSha256:p.sha(p.preview),previewBytes:p.preview.length,catalog:{id:p.PHOTO}}
 const stored={imageUrl:'/api/photos/content?photo_id='+p.PHOTO+'&variant=original',r2Key:p.KEY,blurR2Key:p.BLUR,manifest}
 let duringProjection=false
 const db={execute:h.A.execute,async transaction(mode){
  const tx=await h.A.transaction(mode)
  return {...tx,async execute(query){
   const result=await tx.execute(query)
   if(query.sql?.startsWith('SELECT d.*,o.user_id')&&result.rows[0]?.status==='succeeded'){
    duringProjection=true
    h.expire()
   }
   return result
  }}
 }}
 const deps={db:commercial.imageCommercialDB(db,input),ready:()=>true,settleFailures:true,deadlineAt:h.deadlineAt,
  async prepare(){return {tagKey:'test',prompt:'synthetic',providerId:'runware',modelId:'runware:z-image@turbo'}},
  async admitGenerated(){return {assertContext(){},prepareInvocation:async()=>async()=>({imageUrl:'https://provider.invalid/synthetic'})}},
  async store(_url,_plan,before){await before(manifest);return stored},
  async publish(tx,{operation},before){
   const g=await tx.execute({sql:"INSERT INTO generated_images(r2_key,tag_key,gender,archetype,character_key,level_bucket,status,prompt_used) VALUES(?,'test','female','model','female_model',1,'active','fixture') RETURNING id",args:[p.KEY]})
   const m=await tx.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES(?,1,'assistant','synthetic photo') RETURNING id",args:[owner]})
   const messageId=m.rows[0].id
   await before({message_id:messageId,image_url:stored.imageUrl})
   await h.ops.publishOperation(tx,{operationId:operation.id,image:{imageId:g.rows[0].id,messageId,offerId:null,locked:false}})
  },
 }
 const response=await image.handleImageOperation(input,deps)
 assert.equal(duringProjection,true)
 assert.equal(response.status,409)
 assert.equal(response.body.refunded,true)
 assert.equal((await image.reconcileImageOperation(input,{...deps,db:h.B})).body.refunded,true)
 assertNoPublication(h)
 assertGemReceipt(h,15)
})

for(const fundingKind of ['vip_photo','inventory']){
 test('P0 cron restores expired '+fundingKind+' without blocking the next request or releasing the late writer',async t=>{
  const h=setup(t,50_000)
  h.a.prepare('UPDATE users SET photo_tokens=3,photo_tokens_at=1234567890 WHERE telegram_id=?').run(owner)
  if(fundingKind==='inventory')h.a.prepare("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES(?,'photo_token','reviewed-token')").run(owner)
  const funding=fundingKind==='inventory'?{kind:'inventory',itemType:'photo_token',itemKey:'reviewed-token'}:{kind:'vip_photo'}
  const args={...h.input,kind:'image',requireInactiveScope:true,publicationDeadlineAt:h.deadlineAt,
   snapshot:{failurePolicy:h.lib.clientFailurePolicy},funding}
  const old=await h.m.reserveMultimedia(h.A,args)
  const lease=await h.m.acquireMultimediaLease(h.A,old.operation.id,75)
  await assert.rejects(h.m.reserveMultimedia(h.B,{...args,requestId:randomUUID()}),/media_generation_active/)
  h.expire()
  h.clock.now++
  const newRequest=await h.m.reserveMultimedia(h.B,{...args,requestId:randomUUID(),publicationDeadlineAt:h.deadlineAt+50_000,funding:{kind:'free'}})
  assert.notEqual(newRequest.operation.id,old.operation.id)
  const lane=h.load('lib/operational-recovery-lanes.ts').recoveryLanes({image:()=>assert.fail('no media work can publish an expired request')})
   .find(lane=>lane.name==='multimedia')
  await lane.run(h.B,'',Date.now()+1000)
  await lane.run(h.A,'',Date.now()+1000)
  assert.equal(h.a.prepare('SELECT photo_tokens FROM users WHERE telegram_id=?').get(owner).photo_tokens,3)
  if(fundingKind==='inventory'){
   assert.equal(h.a.prepare("SELECT count(*) n FROM user_inventory WHERE user_id=? AND item_type='photo_token' AND item_key='reviewed-token'").get(owner).n,1)
  }
  const receipt=h.a.prepare('SELECT units,funding_kind FROM recovery_resolutions').all()
  assert.equal(receipt.length,1)
  assert.equal(receipt[0].units,1)
  assert.equal(receipt[0].funding_kind,fundingKind)
  await assert.rejects(h.m.withMultimediaLease(h.A,lease,()=>assert.fail('stale worker entered publication'),{}),/operation_deadline_exceeded/)
 })
}
