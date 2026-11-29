const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),crypto=require('node:crypto'),{root,loader}=require('./helpers/narrative-memory-harness.cjs');
function fixture(t){
 const h=require('./helpers/image-operation-adapter-fixture.cjs').fixture(t,{identityLora:true});
 h.native.exec(fs.readFileSync(path.join(root,'migrations/031_visual_context.sql'),'utf8'));
 h.native.exec('CREATE TABLE commercial_media_events(id INTEGER PRIMARY KEY)');
 h.native.exec(fs.readFileSync(path.join(root,'migrations/036_pool_wardrobe.sql'),'utf8'));
 return h;
}
test('phase6 real durable adapter persists wardrobe and descriptor without changing LoRA or economic replay',async t=>{
 const h=fixture(t),input=h.input(),response=await h.api.dispatchProtectedImage(input);
 assert.equal(response.status,200,JSON.stringify(h.diagnostic()));assert.equal(h.calls.generate,1);
 const plan=JSON.parse(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json).terms.plan;
 assert(plan.poolMatch);assert(plan.wardrobe);assert.equal(plan.providerRequest.identity.profile.identity.weight,1);assert.equal(plan.providerRequest.identity.profile.steps,8);
 assert.equal(h.native.prepare('SELECT count(*) n FROM visual_wardrobe_states').get().n,1);
 await h.api.dispatchProtectedImage(input);assert.equal(h.calls.generate,1);
});
test('phase6 projection failure after publication does not refund or regenerate',async t=>{
 const h=fixture(t),input=h.input();const execute=h.db.execute;h.db.execute=async q=>{if(q.sql?.includes('sqlite_schema')&&q.args?.includes('photo_pool_match_index')&&h.native.prepare("SELECT 1 FROM inventory_operation_results WHERE status='succeeded'").get())throw Error('synthetic metadata failure');return execute(q)};
 const r=await h.api.dispatchProtectedImage(input);assert.equal(r.status,200,JSON.stringify(h.diagnostic()));await h.api.dispatchProtectedImage(input);assert.equal(h.calls.generate,1);assert.equal(h.native.prepare('SELECT refunded FROM inventory_operation_results').get().refunded,0);
});
test('phase6 historical image snapshot remains replayable when036 disappears',async t=>{
 const h=fixture(t),input=h.input();assert.equal((await h.api.dispatchProtectedImage(input)).status,200);
 h.native.exec('DROP TABLE photo_pool_match_index;DROP TABLE visual_wardrobe_states');
 assert.equal((await h.api.dispatchProtectedImage(input)).status,200);assert.equal(h.calls.generate,1);
});
test('phase6 036 rollback and previous-schema preservation on the full approved fixture',async t=>{
 const h=require('./helpers/phase2-integrated-fixture.cjs').fixture(t);
 for(const f of ['033_individual_learning.sql','034_relationship_context.sql','035_commercial_multimedia.sql'])h.a.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'));
 const before=h.a.prepare("SELECT name,type,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all(),sql=fs.readFileSync(path.join(root,'migrations/036_pool_wardrobe.sql'),'utf8');
 assert.throws(()=>h.a.exec(sql.replace('COMMIT;','SELECT missing_036();COMMIT;')));if(h.a.isTransaction)h.a.exec('ROLLBACK');
 assert.equal(h.a.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='photo_pool_match_index'").get().n,0);h.a.exec(sql);
 for(const old of before)assert.deepEqual(h.a.prepare('SELECT name,type,sql FROM sqlite_schema WHERE name=?').get(old.name),old);
 assert.equal(h.a.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(h.a.prepare('PRAGMA foreign_key_check').all().length,0);
 assert(await h.load('lib/pool-wardrobe-schema.ts').poolWardrobeSchema(h.A));await h.m.requireMultimediaCompatibility(h.A);
});
test('phase6 two independent connections cannot publish a stale wardrobe after manual change',async t=>{
 const h=require('./helpers/phase6-pool-fixture.cjs').fixture(t),{DatabaseSync}=require('node:sqlite'),other=new DatabaseSync(h.file),db=require('./helpers/narrative-memory-harness.cjs').connect(other);
 try{
 h.n.prepare("INSERT INTO gacha_outfits(id,name,prompt_tag,rarity) VALUES('outfit_school','Catalog','opaque shirt and skirt','common')").run();h.n.prepare("UPDATE user_characters SET owned_outfits='[\"outfit_school\"]' WHERE id=1").run();
 const r=await h.wardrobe.resolveWardrobe(h.db,{owner:'u',character:h.n.prepare('SELECT * FROM user_characters WHERE id=1').get(),level:2,scene:'garden',explicitClothing:false});
 const tx=await db.transaction('write');await h.wardrobe.recordManualWardrobe(tx,'u',1,'outfit_school');await tx.commit();
 await assert.rejects(h.wardrobe.publishWardrobe(h.db,'u',1,r),/conflict/);assert.equal((await h.wardrobe.readWardrobe(db,'u',1)).state.manual,'outfit_school');
 }finally{other.close()}
});

test('phase6 bounded second search adopts only a ready verified photo before any generation reservation',async t=>{
 const {fixture,identity}=require('./helpers/image-operation-fixture.cjs'),h=fixture(t,{seed:true}),p=require('./helpers/multimedia-existing-fixture.cjs');
 for(let j=0;j<5;j++)h.native.exec("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'user','hello')");
 let searches=0;
 h.deps.existing={choose:async()=>{assert.equal(h.native.prepare('SELECT count(*) n FROM inventory_operation_results').get().n,0);return ++searches===1?null:{verify:()=>h.api.verifyExistingPoolPhoto(h.db,{owner:'u',characterId:1,imageId:10,context:p.context},key=>h.reader(key))}},publish:(tx,c,s)=>p.publication(tx,c,{locked:s.selection.locked,price:s.selection.price})};
 const r=await h.coordinator.handleImageOperation({...identity(),body:{isDirectRequest:true}},h.deps);
 assert.equal(r.status,200);assert.equal(searches,2);assert.equal(h.calls.generate,0);assert.equal(h.calls.store,0);
 assert.equal(h.native.prepare('SELECT provider_started_at FROM inventory_operation_results').get().provider_started_at,null);
});

test('phase6 two misses never wait or adopt a pending inference and do not change admitted origin',async t=>{
 const {fixture,identity}=require('./helpers/image-operation-fixture.cjs'),h=fixture(t);let searches=0;
 h.deps.existing={choose:async()=>{searches++;return null},publish:()=>assert.fail('no ready candidate')};
 const i={...identity(),body:{isDirectRequest:true}};await h.coordinator.handleImageOperation(i,h.deps);
 assert.equal(searches,2);assert.equal(h.calls.generate,1);
 await h.coordinator.handleImageOperation(i,h.deps);assert.equal(searches,2);assert.equal(h.calls.generate,1);
 assert.equal(JSON.parse(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json).terms.artifactOrigin,'generated');
});

test('phase6 pending gift retains exact level1 exclusive recipient snapshot after a later manual outfit',async t=>{
 const h=require('./helpers/gift-photo-durable-fixture.cjs').fixture(t);
 h.native.exec(fs.readFileSync(path.join(root,'migrations/031_visual_context.sql'),'utf8'));h.native.exec('CREATE TABLE commercial_media_events(id INTEGER PRIMARY KEY)');for(const f of ['014_commercial_events_preferences.sql','015_commercial_opportunities.sql','016_fresh_commercial_pool.sql'])h.native.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'));h.native.exec(fs.readFileSync(path.join(root,'migrations/036_pool_wardrobe.sql'),'utf8'));
 const e=await h.actualCreate(),w=loader()('lib/visual-wardrobe.ts');
 h.native.exec("INSERT INTO gacha_outfits(id,name,prompt_tag,rarity) VALUES('outfit_school','School','opaque shirt and skirt','common');UPDATE user_characters SET owned_outfits='[\"outfit_maid_sexy\",\"outfit_school\"]' WHERE id=1");
 await w.recordManualWardrobe(h.db,'u',1,'outfit_school');
 assert.equal((await h.worker.process(h.identity(e.event.id))).kind,'ready');
 const p=JSON.parse(h.native.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json);
 assert.equal(p.context.outfitKey,'outfit_maid_sexy');assert.equal(p.generation.request.level,1);
 const a=h.native.prepare('SELECT category,metadata_json FROM photo_assets').get();assert.equal(a.category,'exclusive');
 const m=JSON.parse(a.metadata_json);assert.equal(m.recipientUserId,'u');assert.equal(m.recipientCharacterId,1);
 assert.equal(h.native.prepare('SELECT count(*) n FROM user_inventory').get().n,0);assert.equal(h.calls.generate,1);
 const before=JSON.stringify(p);await h.worker.process(h.identity(e.event.id));assert.equal(h.native.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json,before);assert.equal(h.calls.generate,1);
});

test('phase6 real adapter reuses a compatible generated asset for another user without a second provider call',async t=>{
 const h=fixture(t);h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true';
 assert.equal((await h.api.dispatchProtectedImage(h.input())).status,200);
 assert.equal(h.native.prepare('SELECT count(*) n FROM photo_pool_match_index').get().n,1);
 h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true';
 const r=await h.api.dispatchProtectedImage(h.input({owner:'other',characterId:2}));
 assert.equal(r.status,200,JSON.stringify(h.diagnostic()));assert.equal(r.body.source,'pool');assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1);
 assert.equal(h.native.prepare("SELECT count(*) n FROM photo_access_grants WHERE user_id='other'").get().n,1);
});
