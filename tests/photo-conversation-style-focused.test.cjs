'use strict'
const {test}=require('node:test')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const assert=require('node:assert/strict')
const {fixture:pool}=require('./helpers/phase6-pool-fixture.cjs')
const {fixture:adapter}=require('./helpers/image-operation-adapter-fixture.cjs')
const {fixture:gift}=require('./helpers/gift-photo-durable-fixture.cjs')

const setStyle=(db,style)=>db.prepare("UPDATE users SET conversation_style=? WHERE telegram_id='u'").run(style)
function addStyle(db,style){
 db.exec("ALTER TABLE users ADD COLUMN conversation_style TEXT CHECK(conversation_style IN ('natural','immersive'))")
 setStyle(db,style)
}
const phone=/smartphone|casual handheld point of view/
const plan=h=>JSON.parse(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json).terms.plan
const marker=(db,id,style)=>db.prepare("UPDATE photo_assets SET metadata_json=json_set(metadata_json,'$.photoStyle',?) WHERE id=?").run(style,id)
const poolCapture='handheld smartphone snapshot at eye level, casual medium framing'
const priorRef="INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'prior','prior',1)"
function seedImmersiveConversation(db){
 db.exec("ALTER TABLE chat_operations ADD COLUMN conversation_style TEXT")
 db.exec("ALTER TABLE conversation_history ADD COLUMN display_bubbles_json TEXT")
 const user=Number(db.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'user','un beso lento')").run().lastInsertRowid)
 const assistant=Number(db.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','Claro.')").run().lastInsertRowid)
 db.exec("INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units,conversation_style) VALUES('synthetic-pool-turn','u','synthetic-pool-turn',1,'fixture','un beso lento',0,1,'bonus',1,'immersive'); UPDATE chat_operations SET status='provider_started' WHERE id='synthetic-pool-turn'; UPDATE chat_operations SET status='response_ready',response_text='Claro.' WHERE id='synthetic-pool-turn'")
 db.prepare("UPDATE chat_operations SET status='published',user_message_id=?,assistant_message_id=?,result_json='{}' WHERE id='synthetic-pool-turn'").run(user,assistant)
}

test('both catalog lookups select compatible phone captures and preserve prior rights across a switch',async t=>{
 const h=pool(t),immersive=h.descriptor(),natural=h.descriptor({phoneCapture:1,fields:{...immersive.fields,camera:poolCapture}})
 const old=await h.save(immersive,1)
 const phonePhoto=await h.save(natural,2)
 const otherCapture=h.descriptor({phoneCapture:1,fields:{...immersive.fields,camera:'casual arm-length smartphone selfie, waist-up framing'}})
 const selfie=await h.save(otherCapture,3)
 marker(h.n,phonePhoto.id,'natural')
 marker(h.n,selfie.id,'natural')
 const select=extra=>h.delivery.listReusablePhotos(h.db,{...h.query(natural),...extra})
 const ids=rows=>Array.from(rows,r=>Number(r.id))
 assert.deepEqual(ids(await select({match:immersive,photoStyle:'immersive'})),[1])
 assert.deepEqual(ids(await select({photoStyle:'natural'})),[2,3])
 // Exact uses the same tag in this fixture to prove metadata also gates that path.
 h.n.exec("UPDATE generated_images SET tag_key='same' WHERE id IN(1,2);UPDATE photo_assets SET metadata_json=json_set(metadata_json,'$.poolKey','same') WHERE id IN(SELECT photo_id FROM photo_asset_aliases WHERE image_id IN(1,2))")
 assert.deepEqual(ids(await select({photoStyle:'natural',match:undefined,tagKey:'same'})),[2])
 assert.deepEqual(ids(await select({match:undefined,tagKey:'same'})),[1])
 await assert.rejects(h.catalog.registerPrivatePhoto({...old.input,metadata:{...old.input.metadata,photoStyle:'natural'}}),/photo_generation_style_conflict/)
 h.n.prepare("INSERT INTO photo_access_grants(user_id,photo_id,source,source_ref) VALUES('u',?,'generated','message:1')").run(phonePhoto.id)
 assert.deepEqual(ids(await select({photoStyle:'natural'})),[3])
 assert.equal(h.n.prepare("SELECT COUNT(*) n FROM photo_access_grants WHERE user_id='u' AND photo_id=?").get(phonePhoto.id).n,1)
 assert.equal(h.n.prepare('SELECT category FROM photo_assets WHERE id=?').get(old.id).category,'reusable')
})

test('protected paid photo freezes immersive presentation after a settings change and replays once',async t=>{
 const h=adapter(t,{launch:true,identityLora:true})
 addStyle(h.native,null)
 h.native.exec(priorRef+";CREATE TRIGGER fixture_photo_publish_failure BEFORE INSERT ON conversation_history BEGIN SELECT RAISE(ABORT,'synthetic publish failure');END")
 h.controls.afterReserve=()=>setStyle(h.native,'immersive')
 const input=h.input({body:{photo_protocol:1,is_direct_request:true,photoStyle:'immersive'}})
 const first=await h.api.dispatchProtectedImage(input)
 assert.equal(first.status,409,JSON.stringify(h.diagnostic()))
 assert.notEqual(h.native.prepare('SELECT stored_at FROM inventory_operation_results').get().stored_at,null)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n,0)
 h.native.exec('DROP TRIGGER fixture_photo_publish_failure')
 h.clock.offset=301
 const recovered=await h.api.reconcileProtectedImage(input)
 assert.equal(recovered.status,200,JSON.stringify(h.diagnostic()))
 assert.equal(recovered.body.cost,15)
 assert.equal(h.calls.recover,1)
 assert.equal(plan(h).photoStyle,'immersive')
 assert.equal(h.calls.usedInput.prompt,plan(h).prompt)
 assert.doesNotMatch(h.calls.usedInput.prompt,phone)
 assert.equal(JSON.parse(h.native.prepare('SELECT metadata_json FROM photo_assets').get().metadata_json).photoStyle,'immersive')
 assert.equal((await h.api.reconcileProtectedImage(input)).body.message_id,recovered.body.message_id)
 assert.equal(h.calls.generate,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions WHERE amount=-15').get().n,1)
})

test('protected first photo reuses immersive stock before any provider admission',async t=>{
 const h=adapter(t,{launch:true,seed:true,providerMissing:true})
 addStyle(h.native,'natural')
 h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 marker(h.native,h.native.prepare('SELECT id FROM photo_assets').get().id,'immersive')
 seedImmersiveConversation(h.native)
 const result=await h.api.dispatchProtectedImage(h.input())
 assert.equal(result.status,200,JSON.stringify(h.diagnostic()))
 assert.equal(result.body.source,'pool')
 assert.equal(plan(h).photoStyle,'immersive')
 assert.equal(h.calls.factory,0)
 assert.equal(h.calls.generate,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_access_grants').get().n,1)
})

test('preference change during pool verification preserves the selected style and charges only once',async t=>{
 const h=adapter(t,{launch:true,seed:true,providerMissing:true})
 addStyle(h.native,'natural')
 h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 marker(h.native,h.native.prepare('SELECT id FROM photo_assets').get().id,'immersive')
 h.native.exec(priorRef)
 seedImmersiveConversation(h.native)
 h.controls.beforePhotoRead=()=>setStyle(h.native,'immersive')
 const result=await h.api.dispatchProtectedImage(h.input())
 assert.equal(result.status,200,JSON.stringify(h.diagnostic()))
 assert.equal(result.body.source,'pool')
 assert.equal(plan(h).photoStyle,'immersive')
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_operation_results').get().n,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions WHERE amount=-15').get().n,1)
 assert.equal(h.calls.factory,0)
})

for(const modality of ['vip','photo_token','fantasy_pass']){
 test('protected immersive composition preserves funding for '+modality,async t=>{
  const h=adapter(t,{launch:true,identityLora:true})
  addStyle(h.native,'natural')
  h.native.exec(priorRef)
  const vip=modality==='vip'
  if(vip)h.native.exec("INSERT INTO subscriptions(id,telegram_id,status,expires_at) VALUES(1,'u','active',datetime('now','+2 days'))")
  else h.native.prepare("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u',?,' test-item ')").run(modality)
  const input=h.input({body:{photo_protocol:1,is_direct_request:!vip,is_fantasy_pass:modality==='fantasy_pass'}})
  const result=await h.api.dispatchProtectedImage(input)
  assert.equal(result.status,200,JSON.stringify(h.diagnostic()))
  assert.equal(plan(h).photoStyle,'immersive')
  assert.doesNotMatch(h.calls.usedInput.prompt,phone)
  assert.equal(result.body.vip_quota,vip)
  assert.equal(result.body.photo_token_used,modality==='photo_token')
  if(modality==='fantasy_pass')assert.equal(result.body.level,5)
  if(vip)assert.equal(h.native.prepare("SELECT photo_tokens FROM users WHERE telegram_id='u'").get().photo_tokens,1)
  else {
   assert.equal(h.native.prepare('SELECT COUNT(*) n FROM user_inventory').get().n,0)
   assert.equal(h.native.prepare('SELECT category FROM photo_assets').get().category,'exclusive')
  }
  assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0)
  assert.equal((await h.api.reconcileProtectedImage(input)).body.message_id,result.body.message_id)
  assert.equal(h.calls.generate,1)
 })
}

test('commercial offer retains its admitted style when accepted after switching preferences',async t=>{
 const h=adapter(t,{launch:true,seed:true,providerMissing:true})
 addStyle(h.native,'natural')
 h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 marker(h.native,h.native.prepare('SELECT id FROM photo_assets').get().id,'immersive')
 const character=h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()
 const messageId=Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','garden')").run().lastInsertRowid)
 const {opportunity}=await h.opportunities.prepareCommercialOpportunity(h.db,{userId:'u',character,level:1,messageId,sequence:20,text:'quiero una foto en el jardin',contextText:'jardin',eligible:true,lang:'es',privateReady:true})
 assert.equal(opportunity.mode,'pool')
 assert.equal(JSON.parse(opportunity.context_json).photoStyle,'immersive')
 setStyle(h.native,'immersive')
 const input=h.input({body:{photo_protocol:1,commercial_opportunity_id:opportunity.id}})
 const r=await h.api.dispatchProtectedImage(input)
 assert.equal(r.status,200,JSON.stringify(h.diagnostic()))
 assert.equal(plan(h).photoStyle,'immersive')
 assert.equal(h.calls.generate,0)
 assert.equal((await h.api.reconcileProtectedImage(input)).body.message_id,r.body.message_id)
})

test('gift snapshots immersive composition and the equipped outfit, granting once after style switch',async t=>{
 const h=gift(t)
 const migrate=file=>h.native.exec(readFileSync(join(__dirname,'../migrations',file),'utf8'))
 migrate('037_linguistic_preferences.sql')
 migrate('038_acquired_message_entitlements.sql')
 migrate('039_chat_styles.sql')
 setStyle(h.native,'natural')
 const schema=await h.core.checkGiftSchema(h.db)
 assert.equal(schema.compatible,true,JSON.stringify(schema.issues))
 const event=await h.actualCreate()
 const input=h.identity(event.event.id)
 h.faults.factoryHook=n=>{if(n===3)setStyle(h.native,'immersive')}
 assert.equal((await h.worker.process(input)).kind,'ready')
 setStyle(h.native,'immersive')
 const before=h.native.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json
 const saved=JSON.parse(before)
 assert.equal(saved.photoStyle,'immersive')
 assert.doesNotMatch(h.calls.payload.positivePrompt,phone)
 assert.match(h.calls.payload.positivePrompt,/wearing maid outfit/)
 assert.equal(h.calls.payload.lora[0].weight,1)
 assert.equal((await h.worker.process(input)).kind,'ready')
 assert.equal(h.native.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json,before)
 assert.equal(h.calls.generate,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_access_grants').get().n,1)
 assert.equal(h.native.prepare("SELECT category FROM photo_assets").get().category,'exclusive')
 h.native.exec("DROP TRIGGER acquired_messages_consume_first;CREATE TRIGGER acquired_messages_consume_first AFTER UPDATE ON users BEGIN SELECT 1;END")
 const tampered=await h.core.checkGiftSchema(h.db)
 assert.equal(tampered.compatible,false)
 assert.ok(tampered.issues.includes('definition:acquired_messages_consume_first'))
})
