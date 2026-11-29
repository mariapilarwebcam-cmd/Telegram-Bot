
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),{fixture}=require('./helpers/phase6-pool-fixture.cjs'),{loader,root}=require('./helpers/narrative-memory-harness.cjs');

async function manual(h){
 h.n.exec("INSERT INTO gacha_outfits(id,name,prompt_tag,rarity) VALUES('outfit_school','School','opaque shirt and skirt','common');UPDATE user_characters SET owned_outfits='[\"outfit_school\"]',equipped_outfit='outfit_school' WHERE id=1");
 await h.wardrobe.recordManualWardrobe(h.db,'u',1,'outfit_school');
 return h.wardrobe.resolveWardrobe(h.db,{owner:'u',character:h.n.prepare('SELECT * FROM user_characters WHERE id=1').get(),level:2,scene:'library interior',explicitClothing:false});
}
function watch(tx){const trace=[],execute=tx.execute.bind(tx);tx.execute=async q=>{trace.push(q.sql??q);return execute(q)};return trace}

test('ownership in one write transaction is read once while catalog schema and CAS remain validated',async t=>{
 const h=fixture(t),r=await manual(h),tx=await h.db.transaction('write'),trace=watch(tx);
 try{await h.wardrobe.assertWardrobeFresh(tx,'u',1,r);await tx.commit()}catch(e){await tx.rollback();throw e}
 assert.equal(trace.filter(q=>q.includes('owned_outfits')).length,1);
 assert(trace.some(q=>q.includes('sqlite_schema')));assert(trace.some(q=>q.includes('gacha_outfits')));assert(trace.some(q=>q.includes('visual_wardrobe_states')));assert.equal(trace.length,3);
});

test('independent transactions reread ownership and detect revocation rather than reusing prior validation',async t=>{
 const h=fixture(t),r=await manual(h);
 let tx=await h.db.transaction('write');await h.wardrobe.assertWardrobeFresh(tx,'u',1,r);await tx.commit();
 h.n.exec("UPDATE user_characters SET owned_outfits='[]' WHERE id=1");
 tx=await h.db.transaction('write');try{await assert.rejects(h.wardrobe.assertWardrobeFresh(tx,'u',1,r),/context_changed/)}finally{await tx.rollback()}
});

test('plain SQL client retains final ownership check across independent reads',async t=>{
 const h=fixture(t),r=await manual(h),trace=[],execute=h.db.execute.bind(h.db);let removed=false;
 const db={async execute(q){const result=await execute(q);trace.push(q.sql);
 if(!removed&&q.sql.startsWith('SELECT w.*')){removed=true;h.n.exec("UPDATE user_characters SET owned_outfits='[]' WHERE id=1")}return result}};
 await assert.rejects(h.wardrobe.assertWardrobeFresh(db,'u',1,r),/not_owned/);
 assert.equal(trace.filter(q=>/SELECT owned_outfits/.test(q)).length,2);
});

test('last-gift lookup is omitted only when it cannot influence normal or established wardrobe selection',async t=>{
 const h=fixture(t),character=()=>h.n.prepare('SELECT * FROM user_characters WHERE id=1').get(),trace=[];
 const db={async execute(q){trace.push(q.sql);return h.db.execute(q)}};
 await h.wardrobe.resolveWardrobe(db,{owner:'u',character:character(),level:2,scene:'garden',explicitClothing:false});
 assert(!trace.some(q=>q.startsWith('SELECT outfit_key FROM gift_events')));
 const r=await manual(h);await h.wardrobe.publishWardrobe(h.db,'u',1,r);trace.length=0;
 await h.wardrobe.resolveWardrobe(db,{owner:'u',character:character(),level:2,scene:'garden',explicitClothing:false});
 assert(!trace.some(q=>q.startsWith('SELECT outfit_key FROM gift_events')));
});

function image(t){
 const h=require('./helpers/image-operation-adapter-fixture.cjs').fixture(t,{identityLora:true});
 h.native.exec(fs.readFileSync(path.join(root,'migrations/031_visual_context.sql'),'utf8'));h.native.exec('CREATE TABLE commercial_media_events(id INTEGER PRIMARY KEY)');h.native.exec(fs.readFileSync(path.join(root,'migrations/036_pool_wardrobe.sql'),'utf8'));
 h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true';return h;
}

test('empty pool is checked twice without duplicating contextual interpretation in either search',async t=>{
 const h=image(t),queries=[],exec=h.db.execute.bind(h.db);h.db.execute=async q=>{queries.push(q.sql??q);return exec(q)};
 const r=await h.api.dispatchProtectedImage(h.input());assert.equal(r.status,200,JSON.stringify(h.diagnostic()));assert.equal(h.calls.generate,1);
 assert.equal(queries.filter(q=>q.startsWith('SELECT 1 FROM photo_assets p JOIN photo_asset_aliases')).length,2);
 // Context is still built in admission's write transaction and revalidated before provider;
 // neither empty-pool search reads it outside that transaction.
 assert.equal(queries.filter(q=>q.startsWith('SELECT h.id,h.role,h.content')).length,1);
});

test('newly available eligible asset is still found by the second search before any generation reservation',async t=>{
 const h=image(t);assert.equal((await h.api.dispatchProtectedImage(h.input())).status,200);assert.equal(h.calls.generate,1);
 h.native.exec("UPDATE photo_assets SET category='private'");
 h.controls.factoryHook=async()=>{assert.equal(h.native.prepare("SELECT count(*) n FROM inventory_operation_results WHERE user_id='other'").get().n,0);h.native.exec("UPDATE photo_assets SET category='reusable'")};
 const r=await h.api.dispatchProtectedImage(h.input({owner:'other',characterId:2}));
 assert.equal(r.status,200,JSON.stringify(h.diagnostic()));assert.equal(r.body.source,'pool');assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1);
});

test('precheck read failure is unknown and preserves full verified selection instead of treating pool as empty',async t=>{
 const h=image(t);await h.api.dispatchProtectedImage(h.input());
 const exec=h.db.execute.bind(h.db);let failures=0;h.db.execute=async q=>{if(q.sql?.startsWith('SELECT 1 FROM photo_assets p JOIN photo_asset_aliases')){failures++;throw Error('synthetic precheck failure')}return exec(q)};
 const r=await h.api.dispatchProtectedImage(h.input({owner:'other',characterId:2}));
 assert.equal(r.status,200,JSON.stringify(h.diagnostic()));assert.equal(r.body.source,'pool');assert.equal(h.calls.generate,1);assert.equal(failures,1);
});
