const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),{fixture}=require('./helpers/phase6-pool-fixture.cjs'),{root,loader}=require('./helpers/narrative-memory-harness.cjs');
test('036 atomic installation validates exact definitions and rejects unknown triggers',async t=>{
 const h=fixture(t);assert.equal(await h.schema.poolWardrobeSchema(h.db),true);assert.equal(h.n.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(h.n.prepare('PRAGMA foreign_key_check').all().length,0);
 h.n.exec('CREATE TRIGGER injected BEFORE UPDATE ON visual_wardrobe_states BEGIN SELECT 1;END');await assert.rejects(h.schema.poolWardrobeSchema(h.db),/incompatible/);
});
test('matching never relaxes identity technical contract level face or explicit fields',t=>{
 const h=fixture(t),a=h.descriptor();assert(h.matching.poolMatchCompatible(a,h.descriptor({fields:{...a.fields,pose:'seated comfortably'}})));
 for(const d of [{character:'male_actor'},{level:3},{face:3},{private:true},{outfit:'outfit_school'},{profile:{model:'different',version:1,identity:{model:'other',trigger:'other',weight:1}}},{fields:{...a.fields,scene:'beach'}}])assert(!h.matching.poolMatchCompatible(a,h.descriptor(d)));
 const explicit=h.descriptor({hard:['scene','pose']});assert(!h.matching.poolMatchCompatible(explicit,h.descriptor({fields:{...a.fields,pose:'seated comfortably'}})));
});
test('flexible lookup accepts compatible unseen photo while exact lookup misses; no grants on selection',async t=>{
 const h=fixture(t),d=h.descriptor(),candidate=h.descriptor({fields:{...d.fields,pose:'seated comfortably'}});
 await h.save(candidate,1);assert.equal(h.n.prepare('SELECT count(*) n FROM photo_pool_match_index').get().n,1,'index populated');const traces=[];const tracked={async execute(q){if(q.sql?.includes('SELECT gi.*'))traces.push(q);return h.db.execute(q)}};const rows=await h.delivery.listReusablePhotos(tracked,h.query(d));assert.equal(rows.length,1,JSON.stringify(traces)+JSON.stringify(h.n.prepare('SELECT mi.*,p.metadata_json FROM photo_pool_match_index mi JOIN photo_assets p ON p.id=mi.photo_id').all()));
 assert.equal((await h.delivery.listReusablePhotos(h.db,{...h.query(d),match:undefined})).length,0);
 assert.equal(h.n.prepare('SELECT count(*) n FROM photo_access_grants').get().n,0);
});
test('versions 8 and 9 cannot match version 10 through the index or the exact key',async t=>{
 const h=fixture(t),current=h.descriptor();
 for(const version of [8,9]){
  const historical=h.descriptor({compositorVersion:version});
  assert.notEqual(historical.contract,current.contract);assert.equal(h.matching.poolMatchCompatible(current,historical),false);
  await h.save(historical,version);
 }
 await h.save(current,10);
 const flexible=await h.delivery.listReusablePhotos(h.db,h.query(current));assert.deepEqual(flexible.map(row=>Number(row.id)),[10]);
 const key=h.load('lib/runware-turbo-pool.ts').buildTurboPoolKey,profile={model:'synthetic-z-turbo',version:1,identity:{model:'synthetic-lora',trigger:'synthetic',weight:1},steps:8,CFGScale:1,width:768,height:1024};
 const input={characterKey:current.character,profile,level:2,sceneKey:'garden',outfitSignature:'unselected',presentationSignature:'same'};
 const currentKey=key({...input,compositorVersion:10});
 for(const id of [8,9,10]){
  const tag=key({...input,compositorVersion:id});
  if(id!==10)assert.notEqual(tag,currentKey);
  h.n.prepare('UPDATE generated_images SET tag_key=? WHERE id=?').run(tag,id);
  h.n.prepare("UPDATE photo_assets SET metadata_json=json_set(metadata_json,'$.poolKey',?) WHERE id=(SELECT photo_id FROM photo_asset_aliases WHERE image_id=?)").run(tag,id);
 }
 const exact=await h.delivery.listReusablePhotos(h.db,{...h.query(current),match:undefined,tagKey:currentKey});assert.deepEqual(exact.map(row=>Number(row.id)),[10]);
});
test('mandatory filters apply before candidate LIMIT',async t=>{
 const h=fixture(t),d=h.descriptor();await h.save(d,1);
 const traced=[],db={async execute(q){traced.push(q.sql??q);return h.db.execute(q)}};
 await h.delivery.listReusablePhotos(db,h.query(d));
 const sql=traced.find(s=>s.includes('SELECT gi.*'));assert(sql.indexOf('mi.contract_hash=?')<sql.indexOf('LIMIT 100'));assert(sql.indexOf("$.fields.scene")<sql.indexOf('LIMIT 100'));assert(sql.includes('mi.face_level=?'));
});
for(const category of ['private','exclusive','unclassified'])test(category+' cannot enter flexible index or become reusable',async t=>{
 const h=fixture(t),d=h.descriptor();await h.save(d,1,category);assert.equal(h.n.prepare('SELECT count(*) n FROM photo_pool_match_index').get().n,0);assert.equal((await h.delivery.listReusablePhotos(h.db,h.query(d))).length,0);
});
test('pool excludes offers for the individual user without excluding another user',async t=>{
 const h=fixture(t),d=h.descriptor();const a=await h.save(d,1);assert.equal((await h.delivery.listReusablePhotos(h.db,h.query(d))).length,1);
 h.offer(1,1);assert.equal((await h.delivery.listReusablePhotos(h.db,h.query(d))).length,0);
 assert.equal((await h.delivery.listReusablePhotos(h.db,{...h.query(d),userId:'other'})).length,1);
});
test('photo novelty ranks a near repeat behind distinct photos and retains it as a fallback',async t=>{
 const h=fixture(t),fields={scene:'garden',clothing:'opaque top and jeans',pose:'standing',camera:'waist up',expression:'smiling',lighting:'daylight'};
 const previous=h.descriptor({fields}),recent=await h.save(previous,1,'private');
 h.n.prepare("INSERT INTO photo_access_grants(user_id,photo_id,source,source_ref) VALUES('u',?,'generated','message:1')").run(recent.id);
 const near=h.descriptor({fields:{...fields,expression:'calm',lighting:'soft light'}});
 await h.save(near,2);
 for(const query of [h.query(previous),{...h.query(previous),match:undefined,tagKey:'exact:2'}]){
  assert.deepEqual(Array.from(await h.delivery.listReusablePhotos(h.db,query),row=>row.id),[2]);
  assert.equal((await h.delivery.listReusablePhotos(h.db,{...query,includeOwned:true}))[0].id,2);
  assert.equal((await h.delivery.listReusablePhotos(h.db,{...query,userId:'other'}))[0].id,2);
 }
 await h.save(h.descriptor({fields:{...fields,clothing:'opaque dress',pose:'seated',camera:'close up',lighting:'side light'}}),3);
 assert.deepEqual(Array.from(await h.delivery.listReusablePhotos(h.db,h.query(previous)),row=>row.id),[3,2]);
});
test('Zara history follows photo rights across canonical and legacy image keys',async t=>{
 const h=fixture(t),owner='u',character='female_singer';
 const first=h.descriptor({character,level:1,face:1});
 const second=h.descriptor({...first,fields:{...first.fields,expression:'gentle smile'}});
 for(const [id,d] of [[21,first],[22,second]]){
  const photo=await h.save(d,id);
  await h.rights.grantPhotoRight(h.db,owner,await h.rights.resolveCanonicalPhoto(h.db,id),'generated','message:'+id);
  assert.equal(h.n.prepare('SELECT character_key FROM generated_images WHERE id=?').get(id).character_key,'singer_female');
  assert.equal(h.n.prepare('SELECT character_key FROM photo_assets WHERE id=?').get(photo.id).character_key,character);
 }
 const recent=await h.matching.recentPhotoPresentations(h.db,owner,character);
 assert.deepEqual(Array.from(recent,d=>d.fields.expression),['gentle smile',undefined]);
 assert.equal((await h.matching.recentPhotoPresentations(h.db,'other',character)).length,0);
 assert.equal((await h.matching.recentPhotoPresentations(h.db,owner,'female_model')).length,0);
 assert.equal((await h.delivery.listReusablePhotos(h.db,h.query(first))).length,0);
 assert.equal((await h.delivery.listReusablePhotos(h.db,{...h.query(first),userId:'other'})).length,2);
});
test('mismatching or stale index cannot override catalog metadata and privacy',async t=>{
 const h=fixture(t),d=h.descriptor();const a=await h.save(d,1);
 h.n.prepare("UPDATE photo_assets SET category='private' WHERE id=?").run(a.id);assert.equal((await h.delivery.listReusablePhotos(h.db,h.query(d))).length,0);
 h.n.prepare("UPDATE photo_assets SET category='reusable',metadata_json=json_remove(metadata_json,'$.poolMatch') WHERE id=?").run(a.id);
 assert.equal((await h.delivery.listReusablePhotos(h.db,h.query(d))).length,0);
});
async function wardrobe(h,extra={}){
 const character={...h.n.prepare('SELECT * FROM user_characters WHERE id=1').get()};
 return h.wardrobe.resolveWardrobe(h.db,{owner:'u',character,level:2,scene:'home interior',explicitClothing:false,visualRevision:0,...extra});
}
function own(h,key='outfit_school'){
 h.n.prepare("INSERT INTO gacha_outfits(id,name,prompt_tag,rarity) VALUES(?,?,?,'common')").run(key,'Approved catalog','opaque shirt and skirt');
 h.n.prepare("UPDATE user_characters SET owned_outfits=?,equipped_outfit=? WHERE id=1").run(JSON.stringify([key]),key);
}
test('manual selection has priority, later explicit clothing wins and does not consume outfit',async t=>{
 const h=fixture(t);own(h);await h.wardrobe.recordManualWardrobe(h.db,'u',1,'outfit_school');
 assert.equal((await wardrobe(h)).outfit,'outfit_school');assert.equal((await wardrobe(h,{explicitClothing:true,explicitSource:999})).outfit,null);
 assert.equal(h.n.prepare('SELECT count(*) n FROM user_inventory').get().n,0);assert.deepEqual(JSON.parse(h.n.prepare('SELECT owned_outfits FROM user_characters WHERE id=1').get().owned_outfits),['outfit_school']);
});
test('normal clothing remains available and private auto equipment is not a permanent outfit command',async t=>{
 const h=fixture(t);own(h);
 // Existing gift ledger marks the automatic equip; no new consumption or delivery.
 const character={...h.n.prepare('SELECT * FROM user_characters WHERE id=1').get()};
 const db={async execute(q){if(q.sql?.startsWith('SELECT outfit_key FROM gift_events'))return{rows:[{outfit_key:'outfit_school'}]};return h.db.execute(q)}};
 const r=await h.wardrobe.resolveWardrobe(db,{owner:'u',character,level:2,scene:'beach beside the sea',explicitClothing:false});assert.equal(r.outfit,null);assert.equal(r.state.source,'normal');
});
test('wardrobe ownership isolation, CAS and concurrent manual change invalidate stale work',async t=>{
 const h=fixture(t);own(h);const before=await wardrobe(h);
 await h.wardrobe.recordManualWardrobe(h.db,'u',1,'outfit_school');
 await assert.rejects(h.wardrobe.assertWardrobeFresh(h.db,'u',1,before),/conflict/);
 await assert.rejects(h.wardrobe.recordManualWardrobe(h.db,'other',1,'outfit_school'),/not_owned/);
});
test('normal wardrobe continuity is scoped to scene and valid visual revision',async t=>{
 const h=fixture(t);let r=await wardrobe(h,{normalClothing:'opaque casual top and jeans'});await h.wardrobe.publishWardrobe(h.db,'u',1,r);
 r=await wardrobe(h,{normalClothing:'opaque sweater and trousers'});assert.equal(r.state.normalClothing,'opaque casual top and jeans');
 r=await wardrobe(h,{normalClothing:'opaque sweater and trousers',visualRevision:1});assert.equal(r.state.normalClothing,'opaque sweater and trousers');
});
test('photo novelty rotates generated clothing without changing the wardrobe or quota snapshot',async t=>{
 const h=fixture(t),compose=h.load('lib/image-presentation-selection.ts').composeWardrobePhoto;
 const character=()=>h.n.prepare('SELECT * FROM user_characters WHERE id=1').get();
 const profile=h.load('lib/character-image-profiles.ts').CHARACTER_IMAGE_PROFILES.female_model;
 const input={characterKey:'female_model',gender:'female',profile,level:2};
 const before=await compose(h.db,'u',character(),input);
 await h.wardrobe.publishWardrobe(h.db,'u',1,before.wardrobe);
 const photo=await h.save(before.composition.poolMatch,1,'private');
 h.n.prepare("INSERT INTO photo_access_grants(user_id,photo_id,source,source_ref) VALUES('u',?,'generated','message:1')").run(photo.id);
 const rotated=await compose(h.db,'u',character(),input,true);
 assert.notEqual(rotated.composition.poolMatch.fields.clothing,before.composition.poolMatch.fields.clothing);
 assert.equal(rotated.quotaComposition.presentationSignature,before.composition.presentationSignature);
 assert.equal(rotated.wardrobe.proof,(await compose(h.db,'u',character(),input)).wardrobe.proof);
 const scene={...input,hint:'garden'};
 const sceneBaseline=await compose(h.db,'u',character(),scene);
 await h.wardrobe.publishWardrobe(h.db,'u',1,sceneBaseline.wardrobe);
 const locked=await compose(h.db,'u',character(),scene,true);
 assert.equal(locked.composition.poolMatch.fields.clothing,sceneBaseline.composition.poolMatch.fields.clothing);
 assert.ok(locked.composition.poolMatch.hard.includes('clothing'));
 const instructed=await compose(h.db,'u',character(),{...scene,hint:'garden, white t-shirt'},true);
 assert.match(instructed.composition.poolMatch.fields.clothing,/opaque white casual t-shirt/);
 own(h);
 await h.wardrobe.recordManualWardrobe(h.db,'u',1,'outfit_school');
 assert.equal((await compose(h.db,'u',character(),input,true)).composition.poolMatch.outfit,'outfit_school');
});
test('missing 036 keeps historical equipped outfit without changing access',async t=>{
 const h=fixture(t);own(h);h.n.exec('DROP TABLE photo_pool_match_index;DROP TABLE visual_wardrobe_states');
 const r=await wardrobe(h);assert.equal(r.enabled,false);assert.equal(r.outfit,'outfit_school');
});
test('036 logical state and descriptor capacities are enforced',async t=>{
 const h=fixture(t),d=h.descriptor();assert.throws(()=>h.descriptor({fields:{...d.fields,scene:'a'.repeat(3000)}}),/invalid/);
 assert.throws(()=>h.n.prepare('INSERT INTO visual_wardrobe_states(user_id,character_id,state_json) VALUES(?,?,?)').run('u',1,JSON.stringify({v:1,text:'a'.repeat(1100)})),/CHECK/);
});
test('descriptive equivalence does not claim pixel or perceptual identity',t=>{
 const h=fixture(t),d=h.descriptor();assert.equal(h.matching.poolEquivalence(d),h.matching.poolEquivalence({...d,hard:[]}));
 assert.notEqual(h.matching.poolEquivalence(d),h.matching.poolEquivalence({...d,fields:{...d.fields,pose:'seated comfortably'}}));
});

test('mandatory filtering retains a compatible item behind 101 incompatible photos',async t=>{
 const h=fixture(t),d=h.descriptor();
 for(let id=1;id<=101;id++)await h.save(h.descriptor({face:3}),id);
 await h.save(d,102);
 const rows=await h.delivery.listReusablePhotos(h.db,h.query(d));assert.equal(rows.length,1);assert.equal(rows[0].id,102);
});

test('individual grants and pending or rejected opportunities cannot be bypassed by flexible lookup',async t=>{
 const h=fixture(t),d=h.descriptor(),a=await h.save(d,1);
 h.n.prepare("INSERT INTO photo_access_grants(user_id,photo_id,source,source_ref) VALUES('u',?,'test','test')").run(a.id);
 assert.equal((await h.delivery.listReusablePhotos(h.db,h.query(d))).length,0);
 h.n.exec("DELETE FROM photo_access_grants");
 h.n.prepare("INSERT INTO commercial_opportunities(id,user_id,character_id,message_id,invitation,status,mode,image_id,context_json,expires_at) VALUES('opp','u',1,1,'test','ready','pool',1,'{}',unixepoch()+3600)").run();
 assert.equal((await h.delivery.listReusablePhotos(h.db,h.query(d))).length,0);
 h.n.exec("UPDATE commercial_opportunities SET expires_at=unixepoch()-1");
 assert.equal((await h.delivery.listReusablePhotos(h.db,h.query(d))).length,1);
 h.n.prepare("INSERT INTO commercial_events(event_key,user_id,character_id,kind,operation_ref) VALUES('test-reject','u',1,'explicit_rejection','opportunity:opp')").run();
 assert.equal((await h.delivery.listReusablePhotos(h.db,h.query(d))).length,0);
});

test('recent individual descriptive repetition ranks below a novel compatible presentation',async t=>{
 const h=fixture(t),d=h.descriptor(),b=h.descriptor({fields:{...d.fields,pose:'standing with arms relaxed'}});
 const old=await h.save(d,1);await h.save(d,2);await h.save(b,3);
 h.n.prepare("INSERT INTO photo_access_grants(user_id,photo_id,source,source_ref) VALUES('u',?,'test','old')").run(old.id);
 // Make pose flexible but neutral to both candidates: equal relevance; novelty breaks the tie.
 const request=h.descriptor({fields:{...d.fields,pose:'seated comfortably'}});
 assert.equal((await h.delivery.listReusablePhotos(h.db,h.query(request)))[0].id,3);
});

test('generic photo hint does not turn old semantic clothing into a newer manual override',async t=>{
 const h=fixture(t);own(h);
 h.n.exec("INSERT INTO conversation_history(id,telegram_id,character_id,role,content) VALUES(5,'u',1,'user','manual selection')");
 await h.wardrobe.recordManualWardrobe(h.db,'u',1,'outfit_school');
 h.n.prepare('INSERT INTO visual_context_states VALUES(?,?,?,?)').run('u',1,1,JSON.stringify({fields:{clothing:{sources:[1]}}}));
 const character=h.n.prepare('SELECT * FROM user_characters WHERE id=1').get(),select=h.load('lib/image-presentation-selection.ts');
 const r=await select.composeWardrobePhoto(h.db,'u',character,{characterKey:'female_model',profile:{model:'turbo',version:1,identity:{model:'lora',trigger:'syntheticchar',weight:1},steps:8,CFGScale:1,width:768,height:1024},gender:'female',level:2,hint:'send a photo',semantic:true,semanticFields:{clothing:'opaque casual top and jeans'}});
 assert.equal(r.wardrobe.outfit,'outfit_school');
});

test('contextual owned outfit selection respects occasion gender level and changes without consumption',async t=>{
 const h=fixture(t);own(h);h.n.exec('UPDATE user_characters SET equipped_outfit=NULL WHERE id=1');
 const r=await wardrobe(h,{scene:'library interior'});assert.equal(r.outfit,'outfit_school');assert.equal(r.state.source,'automatic');
 await h.wardrobe.publishWardrobe(h.db,'u',1,r);
 assert.equal((await wardrobe(h,{scene:'library interior'})).outfit,'outfit_school');
 assert.equal((await wardrobe(h,{scene:'tropical beach'})).outfit,null);
 assert.equal(h.n.prepare('SELECT count(*) n FROM user_inventory').get().n,0);
});
