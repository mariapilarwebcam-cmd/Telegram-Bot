const {test}=require('node:test'),assert=require('node:assert/strict'),{fixture,migration}=require('./helpers/gift-photo-durable-fixture.cjs')
const count=(h,table)=>h.native.prepare('SELECT count(*) n FROM '+table).get().n
const plain=x=>JSON.parse(JSON.stringify(x))
test('024 schema verified; assignment consumes one copy permanently; ready replay creates one private image and grant',async t=>{const h=fixture(t);assert.equal((await h.core.checkGiftSchema(h.db)).compatible,true);const e=await h.create();const i=h.identity(e.event.id),r=await h.api.processGiftPhoto(h.deps,i);assert.equal(r.kind,'ready');assert.equal(count(h,'user_inventory'),0);assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'generated_images'),1);assert.equal(count(h,'photo_access_grants'),1);assert.equal(h.native.prepare('SELECT category FROM photo_assets').get().category,'exclusive');assert.deepEqual(plain(await h.api.processGiftPhoto(h.deps,i)),plain(r));assert.equal(h.calls.generate,1)})
test('two competing characters cannot receive the same last copy',async t=>{const h=fixture(t);h.native.exec("INSERT INTO user_characters(id,telegram_id,character_name,gender,archetype) VALUES(4,'u','Other','female','model')");const results=await Promise.allSettled([h.create(),h.create({characterId:4,idempotencyKey:'other'})]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'user_inventory'),0)})
test('assignment replay and intention conflict do not duplicate copy or thanks',async t=>{const h=fixture(t),first=await h.create();assert.equal((await h.create()).event.id,first.event.id);await assert.rejects(h.create({characterId:3}),/idempotency_conflict/);assert.equal(count(h,'conversation_history'),1)})
test('configuration failure and assignment SQL rollback leave the copy intact',async t=>{const h=fixture(t);h.faults.ready=true;await assert.rejects(h.create(),/configuration/);assert.equal(count(h,'user_inventory'),1);h.faults.ready=false;h.faults.sql=/INSERT INTO gift_events/;await assert.rejects(h.create(),/SQL fixture/);assert.equal(count(h,'user_inventory'),1);assert.equal(count(h,'gift_events'),0)})
test('lost assignment commit response recovers same permanent gift',async t=>{const h=fixture(t);h.faults.commitAfter=true;await assert.rejects(h.create(),/commit response lost/);const r=await h.create();assert.equal(r.kind,'existing');assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'user_inventory'),0)})
test('provider timeout stays uncertain without refund, repeat generation or copy restoration',async t=>{const h=fixture(t),e=await h.create(),i=h.identity(e.event.id);h.faults.provider=true;await assert.rejects(h.api.processGiftPhoto(h.deps,i),/timeout/);const status=await h.api.readGiftPhoto(h.db,i);assert.equal(status[0].status,'uncertain');assert.equal(count(h,'user_inventory'),0);await h.api.processGiftPhoto(h.deps,i);assert.equal(h.calls.generate,1)})
test('old recoverer cannot acquire an extended event, and cannot rewrite its snapshot',async t=>{const h=fixture(t),e=await h.create();h.faults.provider=true;await assert.rejects(h.api.processGiftPhoto(h.deps,h.identity(e.event.id)));h.clock.seconds+=301;await assert.rejects(h.service?.worker?.claim?.(h.identity(e.event.id))??h.core.createGiftEventService(h.db,{env:h.env,generate:async()=>{throw Error('forbidden')}}).worker.claim(h.identity(e.event.id)),/coordinator/);assert.throws(()=>h.native.exec("UPDATE gift_photo_operation_details SET snapshot_json='{}'"),/immutable/);assert.equal(h.calls.generate,1)})
test('another owner cannot query or process the gift',async t=>{const h=fixture(t),e=await h.create();await assert.rejects(h.api.readGiftPhoto(h.db,{...h.identity(e.event.id),userId:'other'}),/not_found/);await assert.rejects(h.api.processGiftPhoto(h.deps,{...h.identity(e.event.id),userId:'other'}),/not_found/);assert.equal(h.calls.generate,0)})
test('gates OFF preserve ready and read access but forbid new external work',async t=>{const h=fixture(t),e=await h.create(),i=h.identity(e.event.id);h.env.GIFT_PHOTO_OPERATIONS_ENABLED='false';await assert.rejects(h.api.processGiftPhoto(h.deps,i),/disabled/);assert.equal(h.calls.generate,0);assert.equal((await h.api.readGiftPhoto(h.db,i))[0].status,'pending');h.env.GIFT_PHOTO_OPERATIONS_ENABLED='true';await h.api.processGiftPhoto(h.deps,i);h.env.GIFT_EVENTS_ENABLED='false';assert.equal((await h.api.processGiftPhoto(h.deps,i)).kind,'ready');assert.equal((await h.api.readGiftPhoto(h.db,i))[0].status,'ready')})
test('missing 024 refuses protected processing and preserves 007 data',async t=>{const h=fixture(t,{install:false}),e=await h.create();await assert.rejects(h.api.processGiftPhoto(h.deps,h.identity(e.event.id)),/schema/);assert.equal(h.calls.generate,0);assert.equal(count(h,'gift_events'),1)})
test('024 installation rollback and no backfill preserve historical events',async t=>{const h=fixture(t,{install:false});await h.create();h.native.exec('BEGIN IMMEDIATE');h.native.exec(migration);assert.equal(count(h,'gift_photo_operation_details'),0);h.native.exec('ROLLBACK');assert.equal(h.native.prepare("SELECT count(*) n FROM sqlite_master WHERE name='gift_photo_operation_details'").get().n,0);assert.equal(count(h,'gift_events'),1)})
test('confirmed PUT plus SQL failure recovers stored objects with gates OFF, without another provider',async t=>{const h=fixture(t),e=await h.create(),i=h.identity(e.event.id);h.faults.putSql=true;await assert.rejects(h.api.processGiftPhoto(h.deps,i),/SQL reply lost/);assert.equal(h.objects.size,2);assert.equal(count(h,'generated_images'),0);h.clock.seconds+=301;h.env.GIFT_EVENTS_ENABLED='false';h.env.GIFT_PHOTO_OPERATIONS_ENABLED='false';const result=await h.api.processGiftPhoto(h.deps,i);assert.equal(result.kind,'ready');assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1);assert.equal(h.calls.recover,1);assert.equal(count(h,'photo_access_grants'),1);assert.equal(count(h,'conversation_history'),2)})
test('missing or corrupted stored artifact remains uncertain; never re-runs provider',async t=>{const h=fixture(t),e=await h.create(),i=h.identity(e.event.id);h.faults.putSql=true;await assert.rejects(h.api.processGiftPhoto(h.deps,i));const first=[...h.objects.keys()][0];h.objects.set(first,Buffer.from('RIFF0000WEBPwrong bytes'));h.clock.seconds+=301;await assert.rejects(h.api.processGiftPhoto(h.deps,i),/evidence_mismatch/);assert.equal(h.calls.generate,1);assert.equal(count(h,'generated_images'),0);assert.equal(count(h,'user_inventory'),0)})
test('late worker cannot store or publish after lease takeover; uncertainty does not regenerate',async t=>{const h=fixture(t),e=await h.create(),i=h.identity(e.event.id);let entered,release;const enteredPromise=new Promise(r=>entered=r);h.faults.wait=new Promise(r=>release=r);const original=h.deps.generate;h.deps.generate=async(...args)=>{entered();return original(...args)};const first=h.api.processGiftPhoto(h.deps,i);await enteredPromise;h.clock.seconds+=301;const second=await h.api.processGiftPhoto(h.deps,i);assert.equal(second.kind,'uncertain');release();await assert.rejects(first,/claim_lost/);assert.equal(h.calls.generate,1);assert.equal(h.calls.store,0);assert.equal(count(h,'generated_images'),0)})
test('worker restart before external start is safe after expiry; SQL fencing prevents old claim mutation',async t=>{const h=fixture(t),e=await h.create(),i=h.identity(e.event.id);h.faults.sql=/SET provider_started_at/;await assert.rejects(h.api.processGiftPhoto(h.deps,i),/SQL fixture/);assert.equal(h.calls.generate,0);assert.equal(h.native.prepare('SELECT provider_started_at FROM gift_photo_operation_details').get().provider_started_at,null);h.clock.seconds+=301;const result=await h.api.processGiftPhoto(h.deps,i);assert.equal(result.kind,'ready');assert.equal(h.calls.generate,1)})
test('lost publication acknowledgement returns ready by durable read without duplicate image',async t=>{const h=fixture(t),e=await h.create(),i=h.identity(e.event.id);const originalStore=h.deps.store;h.deps.store=async(...args)=>{const a=await originalStore(...args);h.faults.sql=/^NEVER$/;return a};const originalDB=h.db.transaction;h.db.transaction=async mode=>{const tx=await originalDB(mode);let publication=false;return {...tx,execute:async q=>{if((typeof q==='string'?q:q.sql).includes('INSERT INTO generated_images'))publication=true;return tx.execute(q)},commit:async()=>{await tx.commit();if(publication)throw Error('publication acknowledgement lost')}}};assert.equal((await h.api.processGiftPhoto(h.deps,i)).kind,'ready');assert.equal(h.calls.generate,1);assert.equal(count(h,'generated_images'),1);assert.equal(count(h,'photo_access_grants'),1)})
test('legacy failed and generating events stay uncertain; no invented detail or rights',async t=>{const h=fixture(t,{install:false}),e=await h.create(),i=h.identity(e.event.id);h.native.exec("UPDATE gift_events SET photo_status='generating',claim_token='old',lease_until=1,attempt_count=1 WHERE id="+e.event.id);h.native.exec("UPDATE gift_events SET photo_status='failed',claim_token=NULL,lease_until=NULL WHERE id="+e.event.id);h.native.exec(migration);assert.equal((await h.api.processGiftPhoto(h.deps,i)).kind,'uncertain');assert.equal(count(h,'gift_photo_operation_details'),0);assert.equal(h.calls.generate,0);assert.equal(count(h,'photo_access_grants'),0)})
test('DDL validation rejects partial 024 and unknown triggers instead of weakening 007',async t=>{const h=fixture(t);h.native.exec('DROP TRIGGER gift_photo_parent_guard');assert.equal((await h.core.checkGiftSchema(h.db)).compatible,false);await assert.rejects(h.create(),/schema/);assert.equal(count(h,'user_inventory'),1)})
test('omitting admission dependency cannot silently consume a new outfit',async t=>{const h=fixture(t);const service=h.core.createGiftEventService(h.db,{env:h.env,generate:async()=>{throw Error('forbidden')}});await assert.rejects(service.public.create({userId:'u',characterId:1,outfitKey:'outfit_maid_sexy',idempotencyKey:'missing-readiness'}),/admission_required/);assert.equal(count(h,'user_inventory'),1);assert.equal(count(h,'gift_events'),0)})
test('real physical workers compete for one outfit copy without duplicate assignment',async t=>{const h=fixture(t);h.native.exec("INSERT INTO user_characters(id,telegram_id,character_name,gender,archetype)VALUES(4,'u','Second','female','model')");const {Worker}=require('node:worker_threads'),path=require('node:path');const run=(characterId,key)=>new Promise((resolve,reject)=>{const w=new Worker(path.join(__dirname,'helpers/gift-photo-copy-worker.cjs'),{workerData:{file:h.file,characterId,key}});let result;w.on('message',r=>result=r);w.on('error',reject);w.on('exit',code=>code===0?resolve(result):reject(Error('worker exit '+code)))});const results=await Promise.all([run(1,'first'),run(4,'second')]);assert.equal(results.filter(r=>r.ok).length,1);assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'conversation_history'),1);assert.equal(count(h,'user_inventory'),0)})
test('installed libSQL applies and rolls back 024 in a disposable subprocess',async()=>{const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bl10-sdk-'));try{const r=spawnSync(process.execPath,[path.join(__dirname,'helpers/gift-photo-libsql-worker.cjs'),path.join(dir,'test.db')],{encoding:'utf8',env:process.env,windowsHide:true,timeout:20000});assert.equal(r.error,undefined);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/BL10_LIBSQL_024_ROLLBACK_CLOSED/)}finally{await fs.promises.rm(dir,{recursive:true,force:true})}})
test('SQL rejects forged recipient manifests and terminal artifact replacement',async t=>{const h=fixture(t),e=await h.create(),i=h.identity(e.event.id),original=h.deps.store;h.deps.store=(url,plan,id,prepared)=>original(url,plan,id,m=>prepared({...m,catalog:{...m.catalog,metadata:{...m.catalog.metadata,recipientUserId:'other'}}}));await assert.rejects(h.api.processGiftPhoto(h.deps,i),/invalid private manifest/);assert.equal(count(h,'photo_access_grants'),0);assert.equal(h.objects.size,0);assert.equal(count(h,'user_inventory'),0)})
test('forged assignment evidence cannot create a processing detail or start provider',async t=>{const h=fixture(t),e=await h.create(),i=h.identity(e.event.id),prepare=h.deps.prepare;h.deps.prepare=async(...args)=>({...await prepare(...args),consumedInventoryId:999999});await assert.rejects(h.api.processGiftPhoto(h.deps,i),/demonstrated unstarted gift/);assert.equal(h.calls.generate,0);assert.equal(count(h,'gift_photo_operation_details'),0);assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'user_inventory'),0)})
test('terminal results and manifests cannot be replaced or deleted',async t=>{const h=fixture(t),e=await h.create();await h.api.processGiftPhoto(h.deps,h.identity(e.event.id));for(const sql of ["UPDATE gift_photo_operation_details SET artifact_manifest_json='{}'","UPDATE gift_photo_operation_details SET result_json='{}'",'DELETE FROM gift_photo_operation_details','INSERT OR REPLACE INTO gift_photo_operation_details SELECT * FROM gift_photo_operation_details'])assert.throws(()=>h.native.exec(sql));assert.equal(count(h,'photo_access_grants'),1);assert.equal(count(h,'generated_images'),1)})


// A2.3 integration: real A1 and gift adapter, simulated providers, disposable SQL.
test('A2.3 restricted Wiro rejects a new assignment before consuming its copy',async t=>{
 const h=fixture(t);h.env.IMAGE_PROVIDER='wiro';h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true'
 await assert.rejects(h.actualCreate(),/image_provider_new_generation_denied/)
 assert.equal(count(h,'user_inventory'),1);assert.equal(count(h,'gift_events'),0);assert.equal(count(h,'conversation_history'),0);assert.equal(h.calls.generate,0)
})
for(const provider of ['runware','wiro'])test('A2.3 '+provider+' uses the exact revalidated instance and admitted identity without another factory',async t=>{
 const h=fixture(t);h.env.IMAGE_PROVIDER=provider
 const e=await h.actualCreate(),i=h.identity(e.event.id)
 assert.equal((await h.worker.process(i)).kind,'ready');assert.equal(h.calls.generate,1);assert.equal(h.calls.factory,3);assert.equal(h.calls.usedInstance,3)
 const plan=JSON.parse(h.native.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json)
 assert.equal(plan.providerId,provider);assert.equal(plan.modelId,provider==='runware'?'runware:z-image@turbo':'fixture');assert.equal(plan.generation.request.identity.mode,provider==='runware'?'identity_lora':'reference');assert.equal(Object.hasOwn(plan,'proof'),false)
 assert.equal(count(h,'user_inventory'),0);assert.equal(count(h,'photo_access_grants'),1)
 const factories=h.calls.factory;h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true';h.env.IMAGE_PROVIDER='invalid'
 assert.equal((await h.worker.process(i)).kind,'ready');assert.equal((await h.actualCreate()).event.id,e.event.id)
 assert.equal((await h.actualCreate({idempotencyKey:'alternate'})).kind,'alternated');assert.equal(h.calls.factory,factories)
 assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'generated_images'),1)
})

test('A2.3 admission waits hold no SQLite transaction in assignment or photo processing',async t=>{
 const h=fixture(t),{DatabaseSync}=require('node:sqlite')
 h.faults.factoryHook=async()=>{assert.equal(h.activeTransactions(),0);const c=new DatabaseSync(h.file);try{c.exec('BEGIN IMMEDIATE;ROLLBACK')}finally{c.close()}}
 const e=await h.actualCreate();assert.equal((await h.worker.process(h.identity(e.event.id))).kind,'ready')
})

test('A2.3 same assignment UUID raced during admission returns original event with one copy and thanks',async t=>{
 const h=fixture(t);let entered,release;const waiting=new Promise(r=>entered=r),resume=new Promise(r=>release=r)
 h.faults.factoryHook=async n=>{if(n===1){entered();await resume}}
 const first=h.actualCreate();await waiting
 const second=await h.actualCreate();release();const original=await first
 assert.equal(original.event.id,second.event.id);assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'conversation_history'),1);assert.equal(count(h,'user_inventory'),0)
})

test('A2.3 concurrent new assignments cannot consume the same copy for different characters',async t=>{
 const h=fixture(t);h.native.exec("INSERT INTO user_characters(id,telegram_id,character_name,gender,archetype) VALUES(4,'u','Second','female','model')")
 const r=await Promise.allSettled([h.actualCreate(),h.actualCreate({characterId:4,idempotencyKey:'second'})])
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'user_inventory'),0)
})
for(const change of ['provider','gate','schema','owner','copy'])test('A2.3 assignment rechecks '+change+' in the final transaction',async t=>{
 const h=fixture(t),transaction=h.db.transaction.bind(h.db);let changed=false
 h.db.transaction=async mode=>{if(mode==='write'&&!changed){changed=true;if(change==='provider')h.env.IMAGE_PROVIDER='wiro';if(change==='gate')h.env.GIFT_EVENTS_ENABLED='false';if(change==='schema')h.native.exec('DROP TRIGGER gift_photo_parent_guard');if(change==='owner')h.native.exec("UPDATE user_characters SET telegram_id='other' WHERE id=1");if(change==='copy')h.native.exec('DELETE FROM user_inventory')}return transaction(mode)}
 await assert.rejects(h.actualCreate(),/snapshot_changed|disabled|schema|character_not_found|inventory_unavailable/)
 assert.equal(count(h,'gift_events'),0);assert.equal(count(h,'conversation_history'),0);assert.equal(h.calls.generate,0)
 assert.equal(count(h,'user_inventory'),change==='copy'?0:1)
})

test('A2.3 assignment lost commit response replays without another admission or copy',async t=>{
 const h=fixture(t);h.faults.commitAfter=true;await assert.rejects(h.actualCreate(),/commit response lost/)
 const before=h.calls.factory,e=await h.actualCreate();assert.equal(e.kind,'existing');assert.equal(h.calls.factory,before)
 assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'conversation_history'),1);assert.equal(count(h,'user_inventory'),0)
})

for(const change of ['provider','model','restriction','gate'])test('A2.3 '+change+' changes before photo start never restore the outfit or invoke',async t=>{
 const h=fixture(t);if(change==='restriction')h.env.IMAGE_PROVIDER='wiro';const e=await h.actualCreate()
 h.faults.factoryHook=async n=>{if(n===3){if(change==='provider')h.env.IMAGE_PROVIDER='wiro';if(change==='model')h.faults.model='changed';if(change==='restriction')h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true';if(change==='gate')h.env.GIFT_PHOTO_OPERATIONS_ENABLED='false'}}
 await assert.rejects(h.worker.process(h.identity(e.event.id)))
 assert.equal(h.calls.generate,0);assert.equal(count(h,'user_inventory'),0);assert.equal(count(h,'gift_events'),1)
 assert.equal(h.native.prepare('SELECT provider_started_at FROM gift_photo_operation_details').get().provider_started_at,null)
})

test('A2.3 existing unstarted Wiro snapshot is retained when restrictive policy becomes active',async t=>{
 const h=fixture(t);h.env.IMAGE_PROVIDER='wiro';const e=await h.actualCreate(),i=h.identity(e.event.id)
 h.faults.sql=/SET provider_started_at/;await assert.rejects(h.worker.process(i),/SQL fixture/);h.clock.seconds=301
 const before=plain(h.native.prepare('SELECT * FROM gift_photo_operation_details').get()),event=plain(h.native.prepare('SELECT * FROM gift_events').get())
 h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true';await assert.rejects(h.worker.process(i),/image_provider_new_generation_denied/)
 assert.deepEqual(plain(h.native.prepare('SELECT * FROM gift_photo_operation_details').get()),before);assert.deepEqual(plain(h.native.prepare('SELECT * FROM gift_events').get()),event)
 assert.equal(JSON.parse(before.snapshot_json).providerId,'wiro');assert.equal(h.calls.generate,0);assert.equal(count(h,'user_inventory'),0)
})

for(const outcome of ['confirmed','applied_ack_lost','not_applied'])test('A2.3 external call waits for committed start: '+outcome,async t=>{
 const h=fixture(t),e=await h.actualCreate(),i=h.identity(e.event.id);let entered,release;const waiting=new Promise(r=>entered=r),resume=new Promise(r=>release=r)
 h.faults.startCommit=async()=>{entered();await resume;if(outcome==='applied_ack_lost')h.faults.commitAfter=true;if(outcome==='not_applied')h.faults.commitBefore=true}
 const pending=h.worker.process(i);await waiting
 assert.equal(h.calls.generate,0);assert.equal(h.native.prepare('SELECT provider_started_at FROM gift_photo_operation_details').get().provider_started_at,null)
 release()
 if(outcome==='confirmed'){assert.equal((await pending).kind,'ready');assert.equal(h.calls.generate,1)}
 else {await assert.rejects(pending,/gift_photo_commit_uncertain/);assert.equal(h.calls.generate,0);assert.equal(h.native.prepare('SELECT provider_started_at FROM gift_photo_operation_details').get().provider_started_at!==null,outcome==='applied_ack_lost');assert.equal(h.native.prepare('SELECT photo_status FROM gift_events').get().photo_status,'generating')}
 assert.equal(count(h,'user_inventory'),0);assert.equal(count(h,'gift_events'),1)
})

test('A2.3 claim commit uncertainty stops before revalidation and provider invocation',async t=>{
 const h=fixture(t),e=await h.actualCreate();h.faults.factoryHook=async n=>{if(n===2)h.faults.commitAfter=true}
 await assert.rejects(h.worker.process(h.identity(e.event.id)),/gift_photo_commit_uncertain/)
 assert.equal(h.calls.factory,2);assert.equal(h.calls.generate,0);assert.equal(count(h,'user_inventory'),0)
 const factories=h.calls.factory;assert.equal((await h.worker.process(h.identity(e.event.id))).kind,'busy');assert.equal(h.calls.factory,factories)
})

test('A2.3 historical Wiro manifest recovers with gates OFF and restrictive policy without new admission',async t=>{
 const h=fixture(t);h.env.IMAGE_PROVIDER='wiro';const e=await h.actualCreate(),i=h.identity(e.event.id);h.faults.putSql=true
 await assert.rejects(h.worker.process(i),/PUT confirmed SQL reply lost/)
 const before=h.native.prepare('SELECT snapshot_json,artifact_manifest_json FROM gift_photo_operation_details').get(),factories=h.calls.factory
 h.clock.seconds=301;h.env.GIFT_EVENTS_ENABLED='false';h.env.GIFT_PHOTO_OPERATIONS_ENABLED='false';h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true'
 assert.equal((await h.worker.process(i)).kind,'ready');assert.equal(h.calls.factory,factories);assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1);assert.equal(h.calls.recover,1)
 assert.deepEqual(h.native.prepare('SELECT snapshot_json,artifact_manifest_json FROM gift_photo_operation_details').get(),before)
 assert.equal(count(h,'photo_access_grants'),1);assert.equal(count(h,'user_inventory'),0)
})

test('A2.3 uncertain provider result never re-admits or regenerates after restart',async t=>{
 const h=fixture(t),e=await h.actualCreate(),i=h.identity(e.event.id);h.faults.provider=true
 await assert.rejects(h.worker.process(i),/runware_transport_error/);h.clock.seconds=301;const factories=h.calls.factory
 h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true';assert.equal((await h.worker.process(i)).kind,'uncertain')
 assert.equal(h.calls.factory,factories);assert.equal(h.calls.generate,1);assert.equal(count(h,'user_inventory'),0)
})

test('A2.3 competing photo requests publish once and return busy without another provider',async t=>{
 const h=fixture(t),e=await h.actualCreate(),i=h.identity(e.event.id);let entered,release;const waiting=new Promise(r=>entered=r),resume=new Promise(r=>release=r)
 h.faults.wait=resume;h.faults.factoryHook=async n=>{if(n===3)entered()}
 const first=h.worker.process(i);await waiting;const second=await h.worker.process(i);assert.equal(second.kind,'busy');release();assert.equal((await first).kind,'ready')
 assert.equal(h.calls.generate,1);assert.equal(count(h,'generated_images'),1);assert.equal(count(h,'photo_access_grants'),1)
})

test('A2.3 lease expiry during revalidation fences the old worker before external start',async t=>{
 const h=fixture(t),e=await h.actualCreate();h.faults.factoryHook=async n=>{if(n===3)h.clock.seconds=301}
 await assert.rejects(h.worker.process(h.identity(e.event.id)),/claim_lost/)
 assert.equal(h.calls.generate,0);assert.equal(count(h,'user_inventory'),0);assert.equal(h.native.prepare('SELECT provider_started_at FROM gift_photo_operation_details').get().provider_started_at,null)
})


test('A2.3 configuration changing during assignment admission is rejected before consuming',async t=>{
 const h=fixture(t);h.faults.factoryHook=async n=>{if(n===1)h.env.IMAGE_PROVIDER='wiro'}
 await assert.rejects(h.actualCreate(),/gift_provider_snapshot_changed/)
 assert.equal(count(h,'user_inventory'),1);assert.equal(count(h,'gift_events'),0);assert.equal(h.calls.generate,0)
})


test('A2.3 local checker detects configuration changes during transactional schema validation',async t=>{
 const h=fixture(t);let checks=0;h.faults.rightsHook=async()=>{if(++checks===2)h.env.IMAGE_PROVIDER='wiro'}
 await assert.rejects(h.actualCreate(),/gift_provider_snapshot_changed/)
 assert.equal(count(h,'user_inventory'),1);assert.equal(count(h,'gift_events'),0);assert.equal(h.calls.generate,0)
})


test('A2.3 uncertain rollback during provider-start does not invoke or close the gift as failed',async t=>{
 const h=fixture(t),e=await h.actualCreate();h.faults.sql=/SET provider_started_at/;h.faults.rollback=true
 await assert.rejects(h.worker.process(h.identity(e.event.id)),/gift_photo_rollback_uncertain/)
 assert.equal(h.calls.generate,0);assert.equal(count(h,'user_inventory'),0)
 assert.equal(h.native.prepare('SELECT photo_status FROM gift_events').get().photo_status,'generating')
 assert.equal(h.native.prepare('SELECT provider_started_at FROM gift_photo_operation_details').get().provider_started_at,null)
})

test('A2.3 another owner cannot enter admission for an assigned gift',async t=>{
 const h=fixture(t),e=await h.actualCreate(),factories=h.calls.factory
 await assert.rejects(h.worker.process({...h.identity(e.event.id),userId:'other'}),/event_not_found/)
 assert.equal(h.calls.factory,factories);assert.equal(h.calls.generate,0);assert.equal(count(h,'user_inventory'),0)
})


for(const provider of ['runware','wiro'])test('A3 gift passes snapshot provenance; published replay skips storage: '+provider,async t=>{
 const h=fixture(t);h.env.IMAGE_PROVIDER=provider;const e=await h.actualCreate(),i=h.identity(e.event.id)
 assert.equal((await h.worker.process(i)).kind,'ready');assert.deepEqual(h.calls.storageProviders,[provider]);const snapshot=h.native.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json
 h.env.IMAGE_PROVIDER='invalid';assert.equal((await h.worker.process(i)).kind,'ready');assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1);assert.deepEqual(h.calls.storageProviders,[provider])
 assert.equal(h.native.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json,snapshot);assert.equal(count(h,'user_inventory'),0)
})
for(const code of ['runware_download_dns_target_denied','runware_download_tls','runware_download_too_large','runware_download_timeout'])test('A3 gift '+code+' cannot regenerate or return outfit',async t=>{
 const h=fixture(t),e=await h.actualCreate(),i=h.identity(e.event.id);h.faults.downloadError=code
 await assert.rejects(h.worker.process(i),e=>e.message===code);h.clock.seconds=301;assert.equal((await h.worker.process(i)).kind,'uncertain')
 assert.equal(h.calls.generate,1);assert.deepEqual(h.calls.storageProviders,['runware']);assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'user_inventory'),0);assert.equal(count(h,'generated_images'),0)
 const d=h.native.prepare('SELECT provider_started_at,review_reason,artifact_manifest_json FROM gift_photo_operation_details').get();assert.notEqual(d.provider_started_at,null);assert.ok(d.review_reason);assert.equal(d.artifact_manifest_json,null)
})
