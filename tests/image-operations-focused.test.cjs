'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),{fixture,identity}=require('./helpers/image-operation-fixture.cjs')
const input=()=>({...identity(),body:{isDirectRequest:true}})
test('protected provider uncertainty consumes first-free once; replay after gate OFF invokes no provider',async t=>{
 const h=fixture(t),i=input();const a=await h.coordinator.handleImageOperation(i,h.deps)
 assert.equal(a.body.error,'operation_under_review');assert.equal(h.calls.generate,1)
 h.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED='false';const b=await h.coordinator.handleImageOperation(i,h.deps)
 assert.equal(b.body.error,'operation_under_review');assert.equal(h.calls.generate,1);assert.equal(h.calls.prepare,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM image_generations').get().n,1)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
 await assert.rejects(h.coordinator.handleImageOperation({...i,fingerprint:'other'},h.deps),/operation_conflict/)
})
test('protected missing services never reserve or debit',async t=>{const h=fixture(t);h.deps.ready=()=>false;assert.equal((await h.coordinator.handleImageOperation(input(),h.deps)).status,503);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_operation_results').get().n,0)})
test('gate disabled preserves old dispatcher without new work',async t=>{const h=fixture(t);h.env.IMAGE_LEGACY_OPERATIONS_ENABLED='false';assert.equal(await h.coordinator.handleImageOperation(input(),h.deps),null);assert.equal(h.calls.prepare,0)})
test('invalid request ID rejected before reservation',async t=>{const h=fixture(t);assert.equal((await h.coordinator.handleImageOperation({...input(),requestId:'bad'},h.deps)).status,400);assert.equal(h.calls.generate,0)})
test('two distinct concurrent first photo requests get only one free reservation',async t=>{
 const h=fixture(t);await Promise.all([h.coordinator.handleImageOperation(input(),h.deps),h.coordinator.handleImageOperation(input(),h.deps)])
 const sources=h.native.prepare('SELECT funding_kind,units FROM multimedia_operation_details ORDER BY operation_id').all()
 assert.equal(sources.filter(r=>r.funding_kind==='free').length,1);assert.equal(sources.filter(r=>r.funding_kind==='gems'&&r.units===15).length,1)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,85)
})
test('invalid legacy-only inventory blocks before provider or debit; valid exact key wins',async t=>{
 const h=fixture(t);h.native.exec("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u','photo_token','   ')")
 await assert.rejects(h.coordinator.handleImageOperation(input(),h.deps),/inventory_legacy_invalid/);assert.equal(h.calls.generate,0)
 h.native.exec("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u','photo_token',' token ')")
 const r=await h.coordinator.handleImageOperation(input(),h.deps);assert.equal(r.body.error,'operation_under_review')
 assert.equal(h.native.prepare('SELECT item_key FROM inventory_consumption_reservations').get().item_key,' token ')
 assert.equal(h.native.prepare('SELECT item_key FROM user_inventory').get().item_key,'   ')
})
test('archived character blocked without any new operation',async t=>{const h=fixture(t);h.native.exec("UPDATE user_characters SET archetype='demon_girl' WHERE id=1");await assert.rejects(h.coordinator.handleImageOperation(input(),h.deps),/character_archived/);assert.equal(h.calls.generate,0);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_operation_results').get().n,0)})
test('reconciliation unknown never invokes generation or prepares a new plan',async t=>{const h=fixture(t);assert.equal((await h.coordinator.reconcileImageOperation(input(),h.deps)).body.error,'operation_unknown');assert.equal(h.calls.generate,0);assert.equal(h.calls.prepare,0)})
test('published protected result is replayed after gate OFF without another provider or debit',async t=>{
 const h=fixture(t),i=input(),p=require('./helpers/multimedia-existing-fixture.cjs');const manifest={key:p.KEY,previewKey:p.BLUR,sha256:p.sha(p.original),bytes:p.original.length,previewSha256:p.sha(p.preview),previewBytes:p.preview.length,catalog:{id:p.PHOTO}}
 const stored={imageUrl:'/api/photos/content?photo_id='+p.PHOTO+'&variant=original',r2Key:p.KEY,blurR2Key:p.BLUR,manifest}
 h.deps.generate=async()=>{h.calls.generate++;return {imageUrl:'https://provider.invalid/image'}}
 h.deps.store=async(url,plan,before)=>{h.calls.store++;await before(manifest);return stored}
 h.deps.publish=async(tx,{operation},before)=>{
  const image=await tx.execute({sql:"INSERT INTO generated_images(r2_key,tag_key,gender,archetype,character_key,level_bucket,status,prompt_used) VALUES(?,'tag','female','model','female_model','sfw','active','prompt') RETURNING id",args:[p.KEY]})
  const message=await tx.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','photo') RETURNING id",args:[]})
  const imageId=Number(image.rows[0].id),messageId=Number(message.rows[0].id)
  await before({message_id:messageId,image_url:stored.imageUrl,is_locked:false,offer_id:null,source:'generated'})
  await h.inventory.publishOperation(tx,{operationId:operation.id,image:{imageId,messageId,offerId:null,locked:false}})
 }
 const publish=h.deps.publish;h.deps.publish=async(...args)=>{try{return await publish(...args)}catch(e){h.calls.publishError=e.message;throw e}}
 const first=await h.coordinator.handleImageOperation(i,h.deps);assert.equal(first.status,200,JSON.stringify({calls:h.calls,first,op:h.native.prepare("SELECT * FROM inventory_operation_results").get(),detail:h.native.prepare("SELECT * FROM multimedia_operation_details").get()}));assert.equal(first.body.image_url,stored.imageUrl)
 h.env.IMAGE_LEGACY_OPERATIONS_ENABLED='false';const replay=await h.coordinator.handleImageOperation(i,h.deps)
 assert.equal(replay.status,200);assert.equal(replay.body.image_url,stored.imageUrl);assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n,1)
})
test('concurrent same-intent replay cannot steal a just-reserved operation or invoke a second provider',async t=>{
 const h=fixture(t),i=input();let entered,release;const waiting=new Promise(r=>entered=r),done=new Promise(r=>release=r)
 h.deps.generate=async()=>{h.calls.generate++;entered();await done;throw Error('unknown')}
 const first=h.coordinator.handleImageOperation(i,h.deps);await waiting
 const replay=await h.coordinator.handleImageOperation(i,h.deps)
 assert.equal(replay.body.error,'operation_in_progress');assert.equal(h.calls.generate,1)
 assert.equal(h.native.prepare('SELECT compensated_at FROM multimedia_operation_details').get().compensated_at,null)
 release();await first;assert.equal(h.calls.generate,1)
})
function success(h){
 const p=require('./helpers/multimedia-existing-fixture.cjs'),manifest={key:p.KEY,previewKey:p.BLUR,sha256:p.sha(p.original),bytes:p.original.length,previewSha256:p.sha(p.preview),previewBytes:p.preview.length,catalog:{id:p.PHOTO}},stored={imageUrl:'/api/photos/content?photo_id='+p.PHOTO+'&variant=original',r2Key:p.KEY,blurR2Key:p.BLUR,manifest}
 h.deps.generate=async()=>{h.calls.generate++;return {imageUrl:'https://provider.invalid/image'}}
 h.deps.store=async(url,plan,before)=>{h.calls.store++;await before(manifest);return stored}
 h.deps.recover=async m=>{h.calls.recover=(h.calls.recover||0)+1;assert.equal(m.key,manifest.key);assert.equal(m.sha256,manifest.sha256);return stored}
 h.deps.publish=async(tx,{operation},before)=>{
  h.calls.publish++
  const image=await tx.execute({sql:"INSERT INTO generated_images(r2_key,tag_key,gender,archetype,character_key,level_bucket,status,prompt_used) VALUES(?,'tag','female','model','female_model','sfw','active','prompt') RETURNING id",args:[p.KEY]})
  const message=await tx.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','photo') RETURNING id",args:[]}),imageId=Number(image.rows[0].id),messageId=Number(message.rows[0].id)
  await before({message_id:messageId,image_url:stored.imageUrl,is_locked:false,offer_id:null,source:'generated'})
  await h.inventory.publishOperation(tx,{operationId:operation.id,image:{imageId,messageId,offerId:null,locked:false}})
 }
 return {manifest,stored}
}
function priorPhoto(h){h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'before','legacy',1)")}
test('stored artifact recovers after lost publication with gates OFF, no provider or debit repeat',async t=>{
 const h=fixture(t),i=input();priorPhoto(h);success(h)
 const publish=h.deps.publish;h.deps.publish=async()=>{throw Error('SQL publication interrupted')}
 const first=await h.coordinator.handleImageOperation(i,h.deps);assert.equal(first.body.error,'operation_in_progress')
 assert.notEqual(h.native.prepare('SELECT artifact_manifest_json FROM multimedia_operation_details').get().artifact_manifest_json,null)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,85)
 h.clock.seconds=301;h.env.IMAGE_LEGACY_OPERATIONS_ENABLED='false';h.deps.publish=publish
 const restored=await h.coordinator.reconcileImageOperation(i,h.deps);assert.equal(restored.status,200);assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1);assert.equal(h.calls.recover,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n,1)
})
test('manifest retained before interrupted PUT can recover verified artifact without another generation',async t=>{
 const h=fixture(t),i=input();const {manifest}=success(h)
 h.deps.store=async(url,plan,before)=>{h.calls.store++;await before(manifest);throw Error('lost PUT response')}
 await h.coordinator.handleImageOperation(i,h.deps);assert.equal(h.native.prepare('SELECT stored_at FROM inventory_operation_results').get().stored_at,null)
 h.clock.seconds=301;assert.equal((await h.coordinator.reconcileImageOperation(i,h.deps)).status,200);assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1)
})
test('VIP last quota selection is atomic and uncertainty never refunds across cycles',async t=>{
 const h=fixture(t);priorPhoto(h);h.native.exec("INSERT INTO subscriptions(id,telegram_id,status,expires_at) VALUES(1,'u','active',datetime('now','+2 days'));UPDATE users SET photo_tokens=1,photo_tokens_at=CAST(unixepoch() AS TEXT),purchased_gems=0 WHERE telegram_id='u'")
 const a=await Promise.allSettled([h.coordinator.handleImageOperation({...input(),body:{}},h.deps),h.coordinator.handleImageOperation({...input(),body:{}},h.deps)])
 assert.equal(a.filter(r=>r.status==='fulfilled').length,1,JSON.stringify({results:a.map(x=>x.status==='rejected'?x.reason.message:x.value),user:h.native.prepare("SELECT photo_tokens,photo_tokens_at,typeof(photo_tokens_at) t,CAST(photo_tokens_at AS TEXT) marker FROM users WHERE telegram_id='u'").get()}));assert.equal(a.filter(r=>r.status==='rejected'&&r.reason.message==='insufficient_gems').length,1)
 assert.equal(h.native.prepare("SELECT photo_tokens FROM users WHERE telegram_id='u'").get().photo_tokens,0)
 assert.equal(h.native.prepare('SELECT funding_kind FROM multimedia_operation_details').get().funding_kind,'vip_photo')
 h.native.exec("UPDATE users SET photo_tokens_at=CAST(unixepoch()+86400 AS TEXT) WHERE telegram_id='u'")
 assert.equal(h.native.prepare('SELECT compensated_at FROM multimedia_operation_details').get().compensated_at,null)
})
test('last gems debit and spend thresholds are atomic; insufficient request never invokes provider',async t=>{
 const h=fixture(t);priorPhoto(h);h.native.exec("UPDATE users SET gems=15,purchased_gems=15 WHERE telegram_id='u';INSERT INTO spend_state(user_id,gems_spent_24h,level,last_updated) VALUES('u',290,'green',unixepoch())")
 const r=await Promise.allSettled([h.coordinator.handleImageOperation(input(),h.deps),h.coordinator.handleImageOperation(input(),h.deps)])
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(h.calls.generate,1)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,0)
 assert.equal(h.native.prepare("SELECT gems_spent_24h,level FROM spend_state WHERE user_id='u'").get().gems_spent_24h,305)
 assert.equal(h.native.prepare("SELECT level FROM spend_state WHERE user_id='u'").get().level,'amber')
})
test('fantasy pass fixes level 5 and consumes exact original inventory key once',async t=>{
 const h=fixture(t);h.native.exec("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u','fantasy_pass',' fantasy ')")
 const i={...input(),body:{isFantasyPass:true}};await h.coordinator.handleImageOperation(i,h.deps);await h.coordinator.handleImageOperation(i,h.deps)
 const d=h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get();assert.equal(JSON.parse(d.snapshot_json).terms.economicSelection.level,5)
 assert.equal(h.native.prepare('SELECT item_key FROM inventory_consumption_reservations').get().item_key,' fantasy ');assert.equal(h.calls.generate,1)
})
test('missing required contract object fails closed before any economic mutation',async t=>{
 const h=fixture(t);const physical=h.db.transaction.bind(h.db)
 h.db.transaction=async()=>{const tx=await physical(),execute=tx.execute.bind(tx);tx.execute=async i=>{const r=await execute(i);if(i.sql.startsWith('SELECT name FROM sqlite_master WHERE name IN'))r.rows=r.rows.filter(x=>x.name!=='multimedia_identity');return r};return tx}
 await assert.rejects(h.coordinator.handleImageOperation(input(),h.deps),/schema/)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_operation_results').get().n,0);assert.equal(h.calls.generate,0)
})
function pool(h){
 const p=require('./helpers/multimedia-existing-fixture.cjs')
 for(let j=0;j<5;j++)h.native.exec("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'user','hello')")
 h.deps.existing={choose:async()=>({verify:()=>h.api.verifyExistingPoolPhoto(h.db,{owner:'u',characterId:1,imageId:10,context:p.context},key=>h.reader(key))}),publish:(tx,c,snapshot)=>p.publication(tx,c,{locked:snapshot.selection.locked,price:snapshot.selection.price})}
 return p
}
test('real verified pool delivery fixes selection, never simulates provider, and replays gate OFF',async t=>{
 const h=fixture(t,{seed:true}),i=input();priorPhoto(h);pool(h)
 const r=await h.coordinator.handleImageOperation(i,h.deps);assert.equal(r.status,200);assert.equal(r.body.source,'pool');assert.equal(h.calls.generate,0);assert.equal(h.calls.store,0)
 const o=h.native.prepare('SELECT * FROM inventory_operation_results').get();assert.equal(o.provider_started_at,null);assert.equal(o.generated_at,null);assert.equal(o.image_id,10)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,80)
 h.env.IMAGE_LEGACY_OPERATIONS_ENABLED='false';h.deps.existing.choose=async()=>{throw Error('reselection forbidden')}
 assert.equal((await h.coordinator.handleImageOperation(i,h.deps)).status,200);assert.equal(h.calls.generate,0)
})
test('pool rights from prior protected delivery return free access under a new intention',async t=>{
 const h=fixture(t,{seed:true});priorPhoto(h);pool(h)
 assert.equal((await h.coordinator.handleImageOperation(input(),h.deps)).status,200)
 const before=h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems
 h.native.exec("UPDATE users SET purchased_gems=0,gems=0 WHERE telegram_id='u'")
 const r=await h.coordinator.handleImageOperation(input(),h.deps);assert.equal(r.status,200)
 const kinds=h.native.prepare('SELECT funding_kind,snapshot_json FROM multimedia_operation_details ORDER BY operation_id').all()
 assert.equal(kinds[1].funding_kind,'free');assert.equal(JSON.parse(kinds[1].snapshot_json).terms.economicSelection.level,2)
 assert.equal(h.calls.generate,0);assert.equal(before,80)
})
test('pool agreed lower offer price remains eligible below current level price, no debit at invitation',async t=>{
 const h=fixture(t,{seed:true});priorPhoto(h);pool(h)
 h.native.exec("INSERT INTO photo_offers(user_id,image_id,character_id,price_gems,source) VALUES('u',10,1,7,'pool');UPDATE users SET gems=7,purchased_gems=7 WHERE telegram_id='u'")
 // The existing row writer used by production reuses this offer. This callback
 // models that row reuse without another purchase or another selection.
 const p=require('./helpers/multimedia-existing-fixture.cjs')
 h.deps.existing.publish=async(tx,c,s)=>{
  assert.equal(s.selection.price,7);assert.equal(s.selection.locked,true)
  await tx.execute({sql:"INSERT INTO photo_offer_details(offer_id,photo_id,context_json) VALUES(1,?,'{}')",args:[p.PHOTO]})
  const message=await tx.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant',?) RETURNING id",args:['![Selfie](locked:1@'+c.preview+')']})
  return {messageId:Number(message.rows[0].id),offerId:1,locked:true,price:7,offerCreated:false}
 }
 const r=await h.coordinator.handleImageOperation({...input(),body:{}},h.deps)
 assert.equal(r.status,200);assert.equal(r.body.offer_price_gems,7);assert.equal(r.body.image_url,undefined)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,7)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0)
})
