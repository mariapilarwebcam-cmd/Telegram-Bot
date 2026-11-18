'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),{fixture}=require('./helpers/image-operation-adapter-fixture.cjs')
function assertPublished(h,r){assert.equal(r?.status,200,JSON.stringify({r,...h.diagnostic()}));assert.equal(h.native.prepare("SELECT status FROM inventory_operation_results ORDER BY id DESC LIMIT 1").get().status,'succeeded')}
test('real adapter publishes first-free private image with rights and gate-OFF replay',async t=>{
 const h=fixture(t),i=h.input(),r=await h.api.dispatchProtectedImage(i);assertPublished(h,r);assert.equal(r.body.is_locked,false);assert.match(r.body.image_url,/^\/api\/photos\/content\?photo_id=/)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_access_grants').get().n,1);assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
 h.env.COMMERCIAL_PHOTOS_ENABLED='false';h.env.IMAGE_LEGACY_OPERATIONS_ENABLED='false';h.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED='false'
 const replay=await h.api.dispatchProtectedImage(i),reconciled=await h.api.reconcileProtectedImage(i);assert.equal(replay.body.message_id,r.body.message_id);assert.equal(reconciled.body.message_id,r.body.message_id);assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n,1)
})
test('real adapter charges gems once and publishes through existing transactional ledger',async t=>{
 const h=fixture(t);h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'before','before',1)")
 const i=h.input(),r=await h.api.dispatchProtectedImage(i);assertPublished(h,r);assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,85);assert.equal(r.body.cost,15);assert.equal(r.body.remaining_purchased_gems,85);assert.equal(r.body.remaining_gems,85)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM gem_transactions WHERE amount=-15").get().n,1);const replay=await h.api.dispatchProtectedImage(i);assert.equal(replay.body.message_id,r.body.message_id);assert.equal(h.calls.generate,1)
})
test('real adapter persists blocked original privately while public replay exposes only preview',async t=>{
 const h=fixture(t);h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'before','before',1)")
 const i=h.input({body:{photo_protocol:1,is_direct_request:false}}),r=await h.api.dispatchProtectedImage(i);assertPublished(h,r);assert.equal(r.body.is_locked,true);assert.equal(r.body.image_url,undefined);assert.match(r.body.blur_url,/variant=preview/)
 const d=JSON.parse(h.native.prepare('SELECT result_json FROM multimedia_operation_details').get().result_json);assert.match(d.image_url,/variant=original/);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_access_grants').get().n,0)
 const replay=await h.api.reconcileProtectedImage(i);assert.equal(replay.body.image_url,undefined);assert.equal(replay.body.blur_url,r.body.blur_url);assert.equal(h.calls.generate,1)
})
test('stored artifact recovers after publication SQL rollback without regeneration or second debit',async t=>{
 const h=fixture(t);h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'before','before',1);CREATE TRIGGER fixture_publish_failure BEFORE INSERT ON conversation_history BEGIN SELECT RAISE(ABORT,'synthetic publication failure');END")
 const i=h.input(),first=await h.api.dispatchProtectedImage(i);assert.equal(first.status,409,JSON.stringify({first,...h.diagnostic()}));assert.equal(h.native.prepare('SELECT stored_at FROM inventory_operation_results').get().stored_at!==null,true);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n,0)
 h.native.exec('DROP TRIGGER fixture_publish_failure');h.clock.offset=301;h.env.COMMERCIAL_PHOTOS_ENABLED='false';h.env.IMAGE_LEGACY_OPERATIONS_ENABLED='false'
 const recovered=await h.api.reconcileProtectedImage(i);assertPublished(h,recovered);assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1);assert.equal(h.calls.recover,1);assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,85)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n,1)
})

test('real adapter delivers verified pool image without provider and replays fixed selection with gates OFF',async t=>{
 const h=fixture(t,{seed:true});h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 const i=h.input({recent:['un beso lento']}),r=await h.api.dispatchProtectedImage(i);assertPublished(h,r);assert.equal(r.body.source,'pool');assert.equal(h.calls.generate,0);assert.equal(h.calls.store,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_access_grants').get().n,1);const op=h.native.prepare('SELECT image_id FROM inventory_operation_results').get();assert.equal(op.image_id,10)
 h.env.COMMERCIAL_PHOTOS_ENABLED='false';h.env.COMMERCIAL_PHOTO_POOL_ENABLED='false';h.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED='false'
 const replay=await h.api.reconcileProtectedImage(i);assert.equal(replay.status,200);assert.equal(replay.body.image_url,r.body.image_url);assert.equal(replay.body.message_id,r.body.message_id)
 assert.equal(h.calls.generate,0);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n,1)
})

for(const malformed of ['false','true',1,{value:true}])test('truthy non-boolean direct/fantasy cannot unlock unpaid content: '+JSON.stringify(malformed),async t=>{
 const h=fixture(t);h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'before','before',1);INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u','fantasy_pass',' valid-fantasy ')")
 const i=h.input({body:{photo_protocol:1,is_direct_request:malformed,is_fantasy_pass:malformed}}),r=await h.api.dispatchProtectedImage(i)
 assertPublished(h,r);assert.equal(r.body.is_locked,true);assert.equal(r.body.image_url,undefined);assert.match(r.body.blur_url,/variant=preview/);assert.equal(r.body.cost,0)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM user_inventory WHERE item_type='fantasy_pass'").get().n,1);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_access_grants').get().n,0)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100);assert.equal(h.native.prepare("SELECT COUNT(*) n FROM gem_transactions WHERE amount<0").get().n,0)
 const detail=JSON.parse(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json);assert.equal(detail.terms.plan.direct,false);assert.equal(detail.terms.plan.inventory,false)
})
test('verified pool delivery does not instantiate an unconfigured generation provider',async t=>{
 const h=fixture(t,{seed:true,providerMissing:true});h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 const r=await h.api.dispatchProtectedImage(h.input({recent:['un beso lento']}));assertPublished(h,r);assert.equal(r.body.source,'pool');assert.equal(h.calls.factory,0);assert.equal(h.calls.generate,0);assert.equal(h.calls.store,0)
})


test('protected pool opportunity binds request and publishes once within durable operation',async t=>{
 const h=fixture(t,{seed:true});h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 const character=h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()
 const messageId=Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','garden')").run().lastInsertRowid)
 const prepared=await h.opportunities.prepareCommercialOpportunity(h.db,{userId:'u',character,level:1,messageId,sequence:20,text:'quiero una foto en el jardin',contextText:'jardin',eligible:true,lang:'es',privateReady:true})
 assert.equal(prepared.opportunity.mode,'pool')
 const i=h.input({body:{photo_protocol:1,is_direct_request:false,commercial_opportunity_id:prepared.opportunity.id}})
 const r=await h.api.dispatchProtectedImage(i);assertPublished(h,r);assert.equal(r.body.source,'pool')
 const row=h.native.prepare('SELECT * FROM commercial_opportunities WHERE id=?').get(prepared.opportunity.id)
 assert.equal(row.request_id,i.requestId);assert.equal(row.status,'published');assert.equal(h.calls.generate,0)
 const retry=await h.api.reconcileProtectedImage(i);assert.equal(retry.body.message_id,r.body.message_id);assert.equal(h.calls.store,0)
})
