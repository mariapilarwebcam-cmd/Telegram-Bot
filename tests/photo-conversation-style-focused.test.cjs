'use strict'
const {test}=require('node:test')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const assert=require('node:assert/strict')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {fixture:pool}=require('./helpers/phase6-pool-fixture.cjs')
const {fixture:adapter}=require('./helpers/image-operation-adapter-fixture.cjs')
const {fixture:gift}=require('./helpers/gift-photo-durable-fixture.cjs')
const pure=loader()
const {composeTurboPrompt}=pure('lib/runware-turbo-compositor.ts')
const {buildTurboPoolKey}=pure('lib/runware-turbo-pool.ts')
const {poolMatchCompatible}=pure('lib/photo-pool-matching.ts')
const {CHARACTER_IMAGE_PROFILES}=pure('lib/character-image-profiles.ts')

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

test('natural phone framing preserves identity and all five levels across the 72 profiles',()=>{
 const profiles=Object.entries(CHARACTER_IMAGE_PROFILES)
 assert.equal(profiles.length,72)
 const captures=new Set()
 for(const [characterKey,profile] of profiles)for(const level of [1,2,3,4,5]){
  const input={characterKey,profile,gender:characterKey.split('_')[0],level}
  const previous=composeTurboPrompt(input)
  const immersive=composeTurboPrompt({...input,photoStyle:'immersive'})
  const natural=composeTurboPrompt({...input,photoStyle:'natural'})
  assert.equal(JSON.stringify(immersive),JSON.stringify(previous))
  assert.equal(natural.compositorVersion,10)
  assert.notEqual(natural.poolMatch.contract,immersive.poolMatch.contract)
  assert.equal(poolMatchCompatible(immersive.poolMatch,natural.poolMatch),false)
  assert.equal(natural.poolMatch.face,level)
  assert.equal(natural.prompt.split(profile.identity.trigger).length,2)
  assert.equal(profile.identity.weight,1)
  assert.match(natural.prompt,phone)
  assert.doesNotMatch(immersive.prompt,phone)
  assert.notEqual(buildTurboPoolKey({...input,...natural}),buildTurboPoolKey({...input,...immersive}))
  assert.match(natural.poolMatch.fields.clothing,/opaque/)
  assert.ok(['green garden with flowers','quiet terrace','green park with trees'].includes(natural.poolMatch.fields.scene))
  captures.add(natural.poolMatch.fields.camera)
 }
 assert.ok(captures.size>=3)
})

test('only natural non-selfie captures keep the photographer and device outside the frame',()=>{
 const base={characterKey:'female_singer',gender:'female',profile:CHARACTER_IMAGE_PROFILES.female_singer,level:1}
 for(const hint of ['garden','cooking','slightly elevated angle','full body','']){
  const result=composeTurboPrompt({...base,hint,photoStyle:'natural'})
  const camera=result.poolMatch.fields.camera
  if(camera.includes('selfie'))continue
  assert.match(camera,/casual handheld point of view/)
  assert.match(result.prompt,/Camera and photographer entirely outside the frame/)
  assert.match(result.prompt,/no stray hands, arms or devices/)
 }
 for(const hint of ['selfie','mirror selfie, living room']){
  const result=composeTurboPrompt({...base,hint,photoStyle:'natural'})
  assert.match(result.poolMatch.fields.camera,/smartphone.*selfie/)
  assert.doesNotMatch(result.prompt,/outside the frame/)
 }
 assert.doesNotMatch(composeTurboPrompt({...base,hint:'garden',photoStyle:'immersive'}).prompt,/outside the frame/)
})

test('natural everyday scenes coordinate action, gaze and camera without flattening the approved selfie',()=>{
 const base={characterKey:'female_singer',gender:'female',profile:CHARACTER_IMAGE_PROFILES.female_singer,level:1,photoStyle:'natural'}
 const poses=new Set(),clothes=new Set(),lights=new Set()
 for(const [hint,action] of [['garden','looking at the flowers'],['cafe','lifting a coffee cup'],['reading on the sofa','reading an open book'],['cooking','stirring ingredients'],['park','gaze following the path']]){
  const result=composeTurboPrompt({...base,hint}),fields=result.poolMatch.fields
  assert.match(fields.pose,new RegExp(action))
  assert.match(fields.camera,/from the side|from slightly above/)
  assert.match(fields.clothing,/opaque/)
  assert.match(result.prompt,/deep brown skin with a warm cast/)
  poses.add(fields.pose);clothes.add(fields.clothing);lights.add(fields.lighting)
 }
 const takingCoffee=composeTurboPrompt({...base,hint:'sentada tomando cafe'})
 assert.match(takingCoffee.poolMatch.fields.pose,/seated at a table, lifting a coffee cup/)
 assert.equal(poses.size,5)
 assert.ok(clothes.size>=3)
 assert.equal(lights.size,5)
 const mirror=composeTurboPrompt({...base,hint:'mirror selfie, living room, daylight'})
 assert.match(mirror.poolMatch.fields.camera,/mirror selfie/)
 assert.match(mirror.poolMatch.fields.pose,/looking at the phone screen/)
 assert.ok(mirror.poolMatch.hard.includes('camera'))
 const male={characterKey:'male_rapper',gender:'male',profile:CHARACTER_IMAGE_PROFILES.male_rapper,level:1,photoStyle:'natural'}
 const selfie=composeTurboPrompt({...male,hint:'balcony, white t-shirt and blue denim jeans, standing, smiling, daylight',contextTurns:[]})
 assert.equal(selfie.poolMatch.fields.camera,'casual arm-length smartphone selfie, waist-up framing')
 assert.match(selfie.poolMatch.fields.clothing,/opaque white casual t-shirt and blue denim jeans/)
})

test('natural history varies soft clothes and preserves requested clothing, scene continuity, and equipped outfits',async t=>{
 const h=pool(t),compose=h.load('lib/image-presentation-selection.ts').composeWardrobePhoto
 const readCharacter=()=>h.n.prepare('SELECT * FROM user_characters WHERE id=1').get()
 const input={characterKey:'female_model',gender:'female',profile:CHARACTER_IMAGE_PROFILES.female_model,level:2,photoStyle:'natural'}
 const initial=await compose(h.db,'u',readCharacter(),input,true)
 assert.equal(initial.composition.poolMatch.hard.includes('clothing'),false)
 await h.wardrobe.publishWardrobe(h.db,'u',1,initial.wardrobe)
 const prior=await h.save(initial.composition.poolMatch,21,'private')
 h.n.prepare("INSERT INTO photo_access_grants(user_id,photo_id,source,source_ref) VALUES('u',?,'generated','message:21')").run(prior.id)
 const varied=await compose(h.db,'u',readCharacter(),input,true)
 assert.notEqual(varied.composition.poolMatch.fields.clothing,initial.composition.poolMatch.fields.clothing)
 assert.equal(varied.composition.poolMatch.hard.includes('clothing'),false)
 const fixedScene={...input,hint:'cafe'}
 const cafe=await compose(h.db,'u',readCharacter(),fixedScene,true)
 await h.wardrobe.publishWardrobe(h.db,'u',1,cafe.wardrobe)
 const cafePhoto=await h.save(cafe.composition.poolMatch,22)
 h.n.prepare("INSERT INTO photo_access_grants(user_id,photo_id,source,source_ref) VALUES('u',?,'generated','message:22')").run(cafePhoto.id)
 const sameScene=await compose(h.db,'u',readCharacter(),fixedScene,true)
 assert.equal(sameScene.composition.poolMatch.fields.clothing,cafe.composition.poolMatch.fields.clothing)
 assert.equal(sameScene.quotaComposition.presentationSignature,cafe.quotaComposition.presentationSignature)
 const privatePhoto=await h.save({...cafe.composition.poolMatch,private:true,fields:{...cafe.composition.poolMatch.fields,clothing:'opaque red dress'}},23,'private')
 h.n.prepare("INSERT INTO photo_access_grants(user_id,photo_id,source,source_ref) VALUES('u',?,'generated','message:23')").run(privatePhoto.id)
 const publicContext=await compose(h.db,'u',readCharacter(),fixedScene,true)
 assert.equal(publicContext.composition.poolMatch.fields.clothing,cafe.composition.poolMatch.fields.clothing)
 assert.equal(publicContext.composition.poolMatch.private,false)
 assert.ok(sameScene.composition.poolMatch.hard.includes('clothing'))
 const requested={...input,hint:'cafe, white t-shirt'}
 const explicit=await compose(h.db,'u',readCharacter(),requested,true)
 assert.match(explicit.composition.poolMatch.fields.clothing,/opaque white casual t-shirt/)
 h.n.exec("INSERT INTO gacha_outfits(id,name,prompt_tag,rarity) VALUES('outfit_school','Test outfit','opaque cardigan and long skirt','rare');UPDATE user_characters SET owned_outfits='[\"outfit_school\"]',equipped_outfit='outfit_school' WHERE id=1")
 await h.wardrobe.recordManualWardrobe(h.db,'u',1,'outfit_school')
 const equipped=await compose(h.db,'u',readCharacter(),requested,true)
 assert.equal(equipped.composition.poolMatch.outfit,'outfit_school')
 assert.doesNotMatch(equipped.composition.poolMatch.fields.clothing,/opaque white casual t-shirt/)
 const gift=composeTurboPrompt({...requested,outfitKey:'outfit_school',outfitPrompt:'opaque cardigan and long skirt',isGiftPhoto:true})
 assert.equal(gift.poolMatch.outfit,'outfit_school')
})

test('phone composition respects explicit framing, scene clothing, wardrobe and the historical quota key',async t=>{
 const h=pool(t),compose=h.load('lib/image-presentation-selection.ts').composeWardrobePhoto
 const character=h.n.prepare('SELECT * FROM user_characters WHERE id=1').get()
 const input={characterKey:'female_model',gender:'female',profile:CHARACTER_IMAGE_PROFILES.female_model,level:2,hint:'garden, white t-shirt, full body'}
 const immersive=await compose(h.db,'u',character,input)
 const natural=await compose(h.db,'u',character,{...input,photoStyle:'natural'},true)
 const d=natural.composition.poolMatch
 assert.equal(natural.quotaComposition.presentationSignature,immersive.quotaComposition.presentationSignature)
 assert.equal(natural.wardrobe.proof,immersive.wardrobe.proof)
 assert.equal(d.fields.scene,immersive.composition.poolMatch.fields.scene)
 assert.match(d.fields.clothing,/opaque white casual t-shirt/)
 assert.match(d.fields.camera,/casual handheld point of view, full-length portrait from head to feet/)
 assert.ok(d.hard.includes('camera'))
})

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

test('protected paid photo freezes phone presentation after a settings change and replays once',async t=>{
 const h=adapter(t,{identityLora:true})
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
 assert.equal(plan(h).photoStyle,'natural')
 assert.equal(h.calls.usedInput.prompt,plan(h).prompt)
 assert.match(h.calls.usedInput.prompt,phone)
 assert.equal(JSON.parse(h.native.prepare('SELECT metadata_json FROM photo_assets').get().metadata_json).photoStyle,'natural')
 assert.equal((await h.api.reconcileProtectedImage(input)).body.message_id,recovered.body.message_id)
 assert.equal(h.calls.generate,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions WHERE amount=-15').get().n,1)
})

test('protected phone request admits a mirror selfie through the real visual guard',async t=>{
 const h=adapter(t,{identityLora:true})
 addStyle(h.native,'natural')
 const input=h.input({userHint:'selfie en el espejo, sala de estar, luz natural'})
 const result=await h.api.dispatchProtectedImage(input)
 assert.equal(result.status,200,JSON.stringify(h.diagnostic()))
 assert.match(h.calls.usedInput.prompt,/smartphone mirror selfie/)
 assert.equal(h.calls.generate,1)
 assert.equal(h.native.prepare('SELECT category FROM photo_assets').get().category,'private')
})

test('protected first photo reuses phone stock before any provider admission',async t=>{
 const h=adapter(t,{seed:true,providerMissing:true})
 addStyle(h.native,'natural')
 h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 marker(h.native,h.native.prepare('SELECT id FROM photo_assets').get().id,'natural')
 h.native.exec("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'user','un beso lento')")
 const result=await h.api.dispatchProtectedImage(h.input())
 assert.equal(result.status,200,JSON.stringify(h.diagnostic()))
 assert.equal(result.body.source,'pool')
 assert.equal(plan(h).photoStyle,'natural')
 assert.equal(h.calls.factory,0)
 assert.equal(h.calls.generate,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_access_grants').get().n,1)
})

test('preference change during pool verification preserves the selected style and charges only once',async t=>{
 const h=adapter(t,{seed:true,providerMissing:true})
 addStyle(h.native,'natural')
 h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 marker(h.native,h.native.prepare('SELECT id FROM photo_assets').get().id,'natural')
 h.native.exec(priorRef+";INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'user','un beso lento')")
 h.controls.beforePhotoRead=()=>setStyle(h.native,'immersive')
 const result=await h.api.dispatchProtectedImage(h.input())
 assert.equal(result.status,200,JSON.stringify(h.diagnostic()))
 assert.equal(result.body.source,'pool')
 assert.equal(plan(h).photoStyle,'natural')
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_operation_results').get().n,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions WHERE amount=-15').get().n,1)
 assert.equal(h.calls.factory,0)
})

for(const modality of ['vip','photo_token','fantasy_pass']){
 test('protected phone composition preserves funding for '+modality,async t=>{
  const h=adapter(t,{identityLora:true})
  addStyle(h.native,'natural')
  h.native.exec(priorRef)
  const vip=modality==='vip'
  if(vip)h.native.exec("INSERT INTO subscriptions(id,telegram_id,status,expires_at) VALUES(1,'u','active',datetime('now','+2 days'))")
  else h.native.prepare("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u',?,' test-item ')").run(modality)
  const input=h.input({body:{photo_protocol:1,is_direct_request:!vip,is_fantasy_pass:modality==='fantasy_pass'}})
  const result=await h.api.dispatchProtectedImage(input)
  assert.equal(result.status,200,JSON.stringify(h.diagnostic()))
  assert.equal(plan(h).photoStyle,'natural')
  assert.match(h.calls.usedInput.prompt,phone)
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
 const h=adapter(t,{seed:true,providerMissing:true})
 addStyle(h.native,'natural')
 h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 marker(h.native,h.native.prepare('SELECT id FROM photo_assets').get().id,'natural')
 const character=h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()
 const messageId=Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','garden')").run().lastInsertRowid)
 const {opportunity}=await h.opportunities.prepareCommercialOpportunity(h.db,{userId:'u',character,level:1,messageId,sequence:20,text:'quiero una foto en el jardin',contextText:'jardin',eligible:true,lang:'es',privateReady:true})
 assert.equal(opportunity.mode,'pool')
 assert.equal(JSON.parse(opportunity.context_json).photoStyle,'natural')
 setStyle(h.native,'immersive')
 const input=h.input({body:{photo_protocol:1,commercial_opportunity_id:opportunity.id}})
 const r=await h.api.dispatchProtectedImage(input)
 assert.equal(r.status,200,JSON.stringify(h.diagnostic()))
 assert.equal(plan(h).photoStyle,'natural')
 assert.equal(h.calls.generate,0)
 assert.equal((await h.api.reconcileProtectedImage(input)).body.message_id,r.body.message_id)
})

test('gift snapshots phone composition and the equipped outfit, granting once after style switch',async t=>{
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
 assert.equal(saved.photoStyle,'natural')
 assert.match(h.calls.payload.positivePrompt,phone)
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
