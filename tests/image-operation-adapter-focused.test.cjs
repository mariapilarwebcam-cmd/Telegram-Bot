'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),{fixture}=require('./helpers/image-operation-adapter-fixture.cjs')
function assertPublished(h,r){assert.equal(r?.status,200,JSON.stringify({r,...h.diagnostic()}));assert.equal(h.native.prepare("SELECT status FROM inventory_operation_results ORDER BY id DESC LIMIT 1").get().status,'succeeded')}

test('manual image HTTP generation and reconciliation deliver one durable image and one charge',async t=>{
 const fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),crypto=require('node:crypto')
 const {loader}=require('./helpers/narrative-memory-harness.cjs')
 const h=fixture(t)
 h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'prior','fixture',1)")
 const routes=['app/api/generate-image/route.ts','app/api/image-operations/reconcile/route.ts']
 // The legacy branch must stay unreachable. The protected dispatcher below is the actual adapter with SQLite.
 const imports=routes.flatMap(file=>ts.createSourceFile(file,fs.readFileSync(path.join(__dirname,'..',file),'utf8'),ts.ScriptTarget.Latest,true).statements
  .filter(ts.isImportDeclaration).map(entry=>entry.moduleSpecifier.text))
 const unreachable=new Proxy({}, {get(_target,key){if(key==='__esModule')return false;return ()=>assert.fail('unexpected legacy helper: '+String(key))}})
 const dependencies=Object.fromEntries(imports.map(name=>[name,unreachable]))
 const fingerprint=h.inventory.buildRequestFingerprint
 const load=loader({...dependencies,env:h.env,
  'next/server':{NextResponse:{json:(body,init)=>Response.json(body,init)}},
  '@/lib/private-route':{withPrivateRoute:(_name,handler)=>handler},
  '@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:'u'})},
  '@/lib/inventory-operations':{buildRequestFingerprint:fingerprint},
  '@/lib/db-queries':{getCharacter:async()=>h.native.prepare("SELECT * FROM user_characters WHERE id=1 AND telegram_id='u'").get()},
  '@/lib/inventory-operations-http':{hasExtendedImageOperation:async ({requestId})=>!!h.native.prepare('SELECT id FROM inventory_operation_results WHERE operation_key=?').get(requestId)},
  '@/lib/image-operation-adapter':h.api})
 const requestId=crypto.randomUUID()
 const call=(route,body)=>load(route).POST(new Request('https://local.invalid/generate-image',{
  method:'POST',headers:{'x-telegram-id-validated':'u'},body:JSON.stringify({character_id:1,request_id:requestId,...body}),
 }))
 const generated=await call(routes[0],{photo_protocol:1,is_direct_request:true})
 assert.equal(generated.status,200,JSON.stringify(h.diagnostic()))
 const original=await generated.json()
 assert.match(original.image_url,/^\/api\/photos\/content/)
 const replay=await call(routes[1],{})
 assert.equal(replay.status,200)
 assert.equal((await replay.json()).message_id,original.message_id)
 assert.deepEqual(h.native.prepare('SELECT amount FROM gem_transactions').all().map(row=>row.amount),[-15])
 assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1)
})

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
 const h=fixture(t,{provider:'wiro'});h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'before','before',1);CREATE TRIGGER fixture_publish_failure BEFORE INSERT ON conversation_history BEGIN SELECT RAISE(ABORT,'synthetic publication failure');END")
 const i=h.input(),first=await h.api.dispatchProtectedImage(i);assert.equal(first.status,409,JSON.stringify({first,...h.diagnostic()}));assert.equal(h.native.prepare('SELECT stored_at FROM inventory_operation_results').get().stored_at!==null,true);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n,0)
 h.native.exec('DROP TRIGGER fixture_publish_failure');h.clock.offset=301;h.env.COMMERCIAL_PHOTOS_ENABLED='false';h.env.IMAGE_LEGACY_OPERATIONS_ENABLED='false';h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true';const beforeFactory=h.calls.factory
 const recovered=await h.api.reconcileProtectedImage(i);assertPublished(h,recovered);assert.equal(h.calls.factory,beforeFactory);assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1);assert.equal(h.calls.recover,1);assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,85)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n,1)
})

test('real adapter delivers verified pool image without provider and replays fixed selection with gates OFF',async t=>{
 const h=fixture(t,{seed:true});h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true';h.native.exec("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'user','un beso lento')")
 const i=h.input({recent:['un beso lento']}),r=await h.api.dispatchProtectedImage(i);assertPublished(h,r);assert.equal(r.body.source,'pool');assert.equal(h.calls.generate,0);assert.equal(h.calls.store,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_access_grants').get().n,1);const op=h.native.prepare('SELECT image_id FROM inventory_operation_results').get();assert.equal(op.image_id,10)
 h.env.COMMERCIAL_PHOTOS_ENABLED='false';h.env.COMMERCIAL_PHOTO_POOL_ENABLED='false';h.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED='false'
 const replay=await h.api.reconcileProtectedImage(i);assert.equal(replay.status,200);assert.equal(replay.body.image_url,r.body.image_url);assert.equal(replay.body.message_id,r.body.message_id)
 assert.equal(h.calls.generate,0);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n,2)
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
 const h=fixture(t,{seed:true,providerMissing:true});h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true';h.native.exec("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'user','un beso lento')")
 const r=await h.api.dispatchProtectedImage(h.input({recent:['un beso lento']}));assertPublished(h,r);assert.equal(r.body.source,'pool');assert.equal(h.calls.factory,0);assert.equal(h.calls.generate,0);assert.equal(h.calls.store,0)
})


test('manual photo reuses compatible acquired pool original for free without provider',async t=>{
 const h=fixture(t,{seed:true,providerMissing:true})
 const {PHOTO}=require('./helpers/multimedia-existing-fixture.cjs')
 h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 await h.commerce.appendCommercialEvent(h.db,{key:'fixture-manual-acquired',userId:'u',characterId:1,kind:'acquisition_confirmed',photoId:PHOTO,imageId:10,mode:'gems'})
 const i=h.input()
 const first=await h.api.dispatchProtectedImage(i)
 assertPublished(h,first)
 assert.equal(first.body.source,'pool')
 assert.equal(first.body.cost,0)
 assert.equal(first.body.image_url,'/api/photos/content?photo_id='+PHOTO+'&variant=original')
 assert.equal(h.calls.factory,0)
 assert.equal(h.native.prepare('SELECT count(*) n FROM gem_transactions').get().n,0)
 const replay=await h.api.reconcileProtectedImage(i)
 assert.equal(replay.body.message_id,first.body.message_id)
 assert.equal(h.native.prepare('SELECT count(*) n FROM conversation_history').get().n,1)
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


// A2.2 exercises the real A1 policy with simulated provider instances and real SQL.
function paid(h){h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'before','legacy',1)")}
test('A2.2 restricted Wiro is rejected before refill, rest reset or reservation',async t=>{
 const h=fixture(t,{provider:'wiro'});paid(h);h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true'
 h.native.exec("INSERT INTO spend_state(user_id,gems_spent_24h,level,last_updated) VALUES('u',400,'amber',unixepoch()-90000);INSERT INTO subscriptions(id,telegram_id,status,expires_at) VALUES(1,'u','active',datetime('now','+2 days'));UPDATE users SET photo_tokens=0,photo_tokens_at=CAST(unixepoch()-90000 AS TEXT) WHERE telegram_id='u'")
 const before=JSON.stringify(h.native.prepare("SELECT * FROM users WHERE telegram_id='u'").get())
 assert.equal((await h.api.dispatchProtectedImage(h.input({body:{photo_protocol:1}}))).status,503)
 assert.equal(JSON.stringify(h.native.prepare("SELECT * FROM users WHERE telegram_id='u'").get()),before)
 assert.equal(h.native.prepare('SELECT gems_spent_24h FROM spend_state').get().gems_spent_24h,400)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_operation_results').get().n,0);assert.equal(h.calls.generate,0)
})

for(const config of [{provider:'runware',restricted:true},{provider:'wiro',restricted:false},{provider:'runware',restricted:true,identityLora:true}])test('A2.2 exact revalidated instance and memory-only proof: '+JSON.stringify(config),async t=>{
 const h=fixture(t,config);paid(h);h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED=String(config.restricted)
 const i=h.input();assertPublished(h,await h.api.dispatchProtectedImage(i))
 assert.equal(h.calls.factory,2);assert.equal(h.calls.usedInstance,2);assert.equal(h.calls.generate,1)
 const s=JSON.parse(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json),plan=s.terms.plan
 assert.equal(plan.providerId,config.provider);assert.equal(Object.hasOwn(plan,'proof'),false);assert.equal(Object.hasOwn(s.terms,'admission'),false)
 if(config.identityLora)assert.deepEqual(plan.providerRequest.identity.profile,h.controls.profile)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,85)
 const count=h.calls.factory;h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='invalid';h.env.IMAGE_PROVIDER='unconfigured'
 assert.equal((await h.api.dispatchProtectedImage(i)).status,200);assert.equal(h.calls.factory,count)
})

for(const change of ['provider','model','restriction','profile','gate'])test('A2.2 post-reserve '+change+' change rejects invocation with only own compensation',async t=>{
 const h=fixture(t,{provider:change==='restriction'?'wiro':'runware',identityLora:change==='profile'});paid(h)
 h.controls.afterReserve=()=>{if(change==='provider')h.env.IMAGE_PROVIDER='wiro';if(change==='model')h.controls.model='changed';if(change==='restriction')h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true';if(change==='profile')h.controls.profile.identity.weight=0.5;if(change==='gate')h.env.PHOTO_PRIVATE_DELIVERY_ENABLED='false'}
 const i=h.input();await h.api.dispatchProtectedImage(i);await h.api.dispatchProtectedImage(i)
 assert.equal(h.calls.generate,0);assert.equal(h.calls.store,0)
 const op=h.native.prepare('SELECT * FROM inventory_operation_results').get();assert.equal(op.provider_started_at,null);assert.equal(op.status,'failed')
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,2)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
})

test('A2.2 factory/readiness awaits run outside write transactions and reserve has not started',async t=>{
 const h=fixture(t),{DatabaseSync}=require('node:sqlite');paid(h)
 h.controls.factoryHook=async n=>{
  assert.equal(h.activeTransactions(),0)
  const c=new DatabaseSync(h.file);try{c.exec('BEGIN IMMEDIATE;ROLLBACK')}finally{c.close()}
  const op=h.native.prepare('SELECT * FROM inventory_operation_results').get()
  if(n===1)assert.equal(op,undefined);else {assert.equal(op.status,'pending');assert.equal(op.provider_started_at,null)}
 }
 assertPublished(h,await h.api.dispatchProtectedImage(h.input()));assert.equal(h.calls.factory,2)
})

test('A2.2 concurrent identical UUID invokes exactly one revalidated instance',async t=>{
 const h=fixture(t);paid(h);const i=h.input(),replies=await Promise.all([h.api.dispatchProtectedImage(i),h.api.dispatchProtectedImage(i)])
 assert.ok(replies.some(r=>r.status===200));assert.equal(h.calls.generate,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_operation_results').get().n,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,1)
 assert.equal((await h.api.dispatchProtectedImage(i)).status,200);assert.equal(h.calls.generate,1)
})


// Final A2.2 checks: real transaction wrapper and 016 epoch, no remote requests.
for(const outcome of ['confirmed','applied_ack_lost','not_applied'])test('A2.2 external invocation waits for provider-start commit: '+outcome,async t=>{
 const h=fixture(t);paid(h);let entered,release
 const waiting=new Promise(r=>entered=r),resume=new Promise(r=>release=r)
 h.controls.startCommitHook=async()=>{entered();await resume;if(outcome!=='confirmed'){h.controls.commitAt=h.controls.commits+1;h.controls.commitBefore=outcome==='not_applied'}}
 const pending=h.api.dispatchProtectedImage(h.input());await waiting
 assert.equal(h.calls.generate,0)
 // A separate connection cannot see the uncommitted start marker.
 assert.equal(h.native.prepare('SELECT provider_started_at FROM inventory_operation_results').get().provider_started_at,null)
 release();const result=await pending
 if(outcome==='confirmed'){assertPublished(h,result);assert.equal(h.calls.generate,1)}
 else {assert.equal(result.body.error,'image_operation_uncertain');assert.equal(h.calls.generate,0);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,1);assert.equal(h.native.prepare('SELECT compensated_at FROM multimedia_operation_details').get().compensated_at,null);assert.equal(h.native.prepare('SELECT provider_started_at FROM inventory_operation_results').get().provider_started_at!==null,outcome==='applied_ack_lost')}
})
function emptyPoolEpoch(h){
 // Reproduce an installed, not-yet-activated 016 in a disposable fixture only.
 h.native.exec("DROP TRIGGER photo_pool_epochs_no_delete;DELETE FROM photo_pool_epochs;CREATE TRIGGER photo_pool_epochs_no_delete BEFORE DELETE ON photo_pool_epochs BEGIN SELECT RAISE(ABORT,'immutable_photo_pool_epoch');END")
 h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
}
for(const reason of ['insufficient_gems','reservation_rollback','lost_reservation_commit','revalidation_rejected'])test('A2.2 no preparatory pool epoch on '+reason,async t=>{
 const h=fixture(t);paid(h);emptyPoolEpoch(h)
 if(reason==='insufficient_gems')h.native.exec("UPDATE users SET purchased_gems=0,gems=0 WHERE telegram_id='u'")
 if(reason==='reservation_rollback')h.native.exec("CREATE TRIGGER synthetic_reserve_failure BEFORE INSERT ON multimedia_operation_details BEGIN SELECT RAISE(ABORT,'synthetic reserve rejection');END")
 if(reason==='lost_reservation_commit')h.controls.commitAt=1
 if(reason==='revalidation_rejected')h.controls.afterReserve=()=>{h.controls.model='changed'}
 await h.api.dispatchProtectedImage(h.input())
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_epochs').get().n,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_members').get().n,0);assert.equal(h.calls.generate,0)
})

test('A2.2 successful generation creates epoch only after committed reserve and persists its ticket before storage',async t=>{
 const h=fixture(t,{identityLora:true});paid(h);emptyPoolEpoch(h)
 h.controls.factoryHook=async()=>{assert.equal(h.activeTransactions(),0);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_epochs').get().n,0)}
 h.controls.afterReserve=()=>{assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_operation_results').get().n,1);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_epochs').get().n,0)}
 const i=h.input();assertPublished(h,await h.api.dispatchProtectedImage(i))
 const d=h.native.prepare('SELECT snapshot_json,artifact_manifest_json FROM multimedia_operation_details').get(),manifest=JSON.parse(d.artifact_manifest_json),ticket=manifest.catalog.poolTicket
 assert.equal(Object.hasOwn(JSON.parse(d.snapshot_json).terms.plan,'poolTicket'),false)
 assert.equal(ticket.epochToken,h.native.prepare('SELECT token FROM photo_pool_epochs').get().token)
 assert.equal(manifest.catalog.id,ticket.generationId);assert.equal(manifest.key,'private-photos/v1/original/'+ticket.generationId+'.webp')
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_members').get().n,1)
 const original=d.snapshot_json;assert.equal((await h.api.dispatchProtectedImage(i)).status,200)
 assert.equal(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json,original);assert.equal(h.calls.generate,1)
})


test('A2.2 generated pool manifest recovers with gates OFF without another epoch or provider',async t=>{
 const h=fixture(t,{identityLora:true});paid(h);emptyPoolEpoch(h)
 h.native.exec("CREATE TRIGGER synthetic_pool_publish_failure BEFORE INSERT ON conversation_history BEGIN SELECT RAISE(ABORT,'synthetic publication failure');END")
 const i=h.input();assert.equal((await h.api.dispatchProtectedImage(i)).status,409)
 const before=h.native.prepare('SELECT snapshot_json,artifact_manifest_json FROM multimedia_operation_details').get(),epoch=h.native.prepare('SELECT token FROM photo_pool_epochs').get().token
 assert.equal(JSON.parse(before.artifact_manifest_json).catalog.poolTicket.epochToken,epoch)
 h.native.exec('DROP TRIGGER synthetic_pool_publish_failure');h.clock.offset=301;h.env.COMMERCIAL_PHOTOS_ENABLED='false';h.env.COMMERCIAL_PHOTO_POOL_ENABLED='false';h.env.IMAGE_LEGACY_OPERATIONS_ENABLED='false'
 h.controls.factoryHook=async()=>{throw Error('recovery must not construct a provider')}
 assertPublished(h,await h.api.reconcileProtectedImage(i));assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1);assert.equal(h.calls.recover,1)
 assert.equal(h.native.prepare('SELECT token FROM photo_pool_epochs').get().token,epoch)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_members').get().n,1)
 const after=h.native.prepare('SELECT snapshot_json,artifact_manifest_json FROM multimedia_operation_details').get()
 assert.deepEqual(after,before)
})


for(const provider of ['runware','wiro'])test('A3 BL07 passes only confirmed snapshot provenance and replay skips storage: '+provider,async t=>{
 const h=fixture(t,{provider});paid(h);const i=h.input({body:{photo_protocol:1,is_direct_request:true,providerId:provider==='runware'?'wiro':'runware'}})
 assertPublished(h,await h.api.dispatchProtectedImage(i));assert.deepEqual(h.calls.storageProviders,[provider]);const snapshot=h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json
 await h.api.dispatchProtectedImage(i);assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1);assert.deepEqual(h.calls.storageProviders,[provider])
 assert.equal(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json,snapshot)
})
for(const code of ['runware_download_dns_target_denied','runware_download_tls','runware_download_too_large','runware_download_timeout'])test('A3 BL07 '+code+' keeps one debit, one generation and no compensation',async t=>{
 const h=fixture(t);paid(h);h.controls.downloadError=code;const i=h.input()
 await h.api.dispatchProtectedImage(i);await h.api.dispatchProtectedImage(i)
 assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1);assert.deepEqual(h.calls.storageProviders,['runware'])
 const op=h.native.prepare('SELECT * FROM inventory_operation_results').get();assert.equal(op.status,'review');assert.notEqual(op.provider_started_at,null)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,1);assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,85)
 assert.equal(h.native.prepare('SELECT artifact_manifest_json FROM multimedia_operation_details').get().artifact_manifest_json,null)
})

test('img2img descriptor is persisted and published replay ignores changed live reference',async t=>{
 const h=fixture(t,{identityLora:true});paid(h);
 const referenceContract={version:1,characterKey:'female_model',sha256:'a'.repeat(64),strength:0.65};
 h.controls.referenceContract=referenceContract;
 const i=h.input();assertPublished(h,await h.api.dispatchProtectedImage(i));
 assert.deepEqual(JSON.parse(JSON.stringify(h.calls.usedInput.referenceContract)),referenceContract);
 const before=h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json;
 h.controls.referenceContract={...referenceContract,sha256:'b'.repeat(64)};
 assertPublished(h,await h.api.dispatchProtectedImage(i));
 assert.equal(h.calls.generate,1);assert.equal(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json,before);
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,1);
});
