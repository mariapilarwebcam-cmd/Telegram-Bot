'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawn}=require('node:child_process'),path=require('node:path')
const {fixture}=require('./helpers/image-operation-adapter-fixture.cjs'),base=require('./helpers/multimedia-existing-fixture.cjs')
const scope=i=>({owner:i.owner,characterId:i.characterId,requestId:i.requestId})
function paid(h){h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'before','before',1)")}
function money(h){return h.native.prepare("SELECT * FROM commercial_events WHERE kind IN('economic_debit','economic_refund') ORDER BY id").all()}
async function reserve(h,{funding={kind:'gems',units:15},snapshot=true}={}){
 const i=h.input(),terms=snapshot?{artifactOrigin:'generated',plan:{prompt:'fixture only'},economicSelection:{funding,level:1,source:funding.kind==='gems'?'gems':'free'}}:{}
 const r=await h.multimedia.reserveMultimedia(h.db,{...scope(i),kind:'image',fingerprint:i.fingerprint,funding,snapshot:terms})
 return {...i,id:r.operation.id}
}
const wrap=(h,i)=>h.events.imageCommercialDB(h.db,scope(i))
function worker(file,i){return new Promise((resolve,reject)=>{const child=spawn(process.execPath,[path.join(__dirname,'helpers/image-commercial-events-worker.cjs'),file,JSON.stringify(scope(i))],{cwd:base.root,env:process.env,windowsHide:true,stdio:['ignore','pipe','pipe']});let out='',error='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>error+=d);child.on('error',reject);child.on('exit',code=>code===0?resolve(out):reject(Error('worker '+code+' '+error)))})}

test('confirmed gem debit projects existing format once; paid metrics and generation remain verifiable',async t=>{
 const h=fixture(t);paid(h);const i=h.input(),r=await h.api.dispatchProtectedImage(i);assert.equal(r.status,200)
 const [e]=money(h),ledger=h.native.prepare("SELECT * FROM gem_transactions WHERE amount=-15").get(),op=h.native.prepare('SELECT id FROM inventory_operation_results').get()
 assert.equal(money(h).length,1);assert.equal(e.event_key,'gem-transaction:'+ledger.id);assert.equal(e.kind,'economic_debit');assert.equal(e.gems_delta,-15);assert.equal(e.operation_ref,'multimedia:v1:'+op.id)
 assert.deepEqual(JSON.parse(e.payload_json),{ledger:'gem_transactions',ledger_id:ledger.id});assert.equal(e.photo_id,null)
 const metrics=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(Number(metrics.gems_spent),15);assert.equal(Number(metrics.paid_acquisitions),1)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM commercial_events WHERE kind='generation_completed'").get().n,1)
 await h.api.dispatchProtectedImage(i);await h.api.reconcileProtectedImage(i);assert.equal(money(h).length,1);assert.equal(h.calls.generate,1)
 assert.doesNotMatch(JSON.stringify(e),/https?:|private-photos|fixture only|variant=|credential/i)
})

test('two independent workers repair one confirmed receipt without duplicate event or economic movement',async t=>{
 const h=fixture(t),i=await reserve(h);assert.equal(money(h).length,0)
 assert.deepEqual(await Promise.all([worker(h.file,i),worker(h.file,i)]),['ready','ready'])
 assert.equal(money(h).length,1);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,1)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,85)
})

test('confirmed compensation and its event commit together; repeated compensation emits nothing new',async t=>{
 const h=fixture(t),i=await reserve(h),db=wrap(h,i),lease=await h.multimedia.acquireMultimediaLease(db,i.id)
 assert.equal(await h.multimedia.compensateMultimedia(db,lease),'compensated');assert.deepEqual(money(h).map(e=>[e.kind,e.gems_delta]),[['economic_debit',-15],['economic_refund',15]])
 assert.equal(await h.multimedia.compensateMultimedia(db,lease),'final');assert.equal(money(h).length,2)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
 const d=h.native.prepare('SELECT compensation_ledger_id FROM multimedia_operation_details').get();assert.equal(money(h)[1].event_key,'gem-transaction:'+d.compensation_ledger_id)
})

test('provider uncertainty rejects compensation: confirmed debit only, never a fictitious refund event',async t=>{
 const h=fixture(t),i=await reserve(h),db=wrap(h,i),lease=await h.multimedia.acquireMultimediaLease(db,i.id)
 await h.multimedia.withMultimediaLease(db,lease,(tx,permit)=>permit('operation',()=>h.inventory.markProviderStarted(tx,i.id)))
 assert.equal(await h.multimedia.compensateMultimedia(db,lease),'review');assert.deepEqual(money(h).map(e=>e.kind),['economic_debit']);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,1)
})

test('free and VIP receipts never invent gem debit or refund events',async t=>{
 const h=fixture(t),i=await reserve(h,{funding:{kind:'free'}});assert.equal(await h.events.repairImageCommercialEvents(h.db,scope(i)),'ready');assert.equal(money(h).length,0)
 const vip=await reserve(h,{funding:{kind:'vip_photo'}});assert.equal(await h.events.repairImageCommercialEvents(h.db,scope(vip)),'ready');assert.equal(money(h).length,0)
})

test('event failure during reservation rolls back unconfirmed debit; later same intent has one confirmed charge',async t=>{
 const h=fixture(t);paid(h);const i=h.input();h.native.exec("CREATE TRIGGER fixture_event_failure BEFORE INSERT ON commercial_events WHEN NEW.kind='economic_debit' BEGIN SELECT RAISE(ABORT,'synthetic event failure');END")
 const a=await h.api.dispatchProtectedImage(i);assert.equal(a.status,503);assert.equal(h.calls.generate,0);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_operation_results').get().n,0)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
 h.native.exec('DROP TRIGGER fixture_event_failure');assert.equal((await h.api.dispatchProtectedImage(i)).status,200);assert.equal(money(h).length,1);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,1)
})

test('missing event from confirmed receipt is recoverable after emission failure with no second debit',async t=>{
 const h=fixture(t),i=await reserve(h);h.native.exec("CREATE TRIGGER fixture_event_failure BEFORE INSERT ON commercial_events BEGIN SELECT RAISE(ABORT,'synthetic event failure');END")
 assert.equal(await h.events.repairImageCommercialEvents(h.db,scope(i)),'pending');assert.equal(await h.events.repairImageCommercialEvents(h.db,scope(i)),'pending');assert.equal(money(h).length,0)
 h.native.exec('DROP TRIGGER fixture_event_failure');assert.equal(await h.events.repairImageCommercialEvents(h.db,scope(i)),'ready');assert.equal(money(h).length,1);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,1);assert.equal(h.calls.generate,0)
})

test('refund event failure cannot leave a confirmed compensation without event or duplicate the eventual refund',async t=>{
 const h=fixture(t),i=await reserve(h),db=wrap(h,i),lease=await h.multimedia.acquireMultimediaLease(db,i.id)
 h.native.exec("CREATE TRIGGER fixture_refund_event_failure BEFORE INSERT ON commercial_events WHEN NEW.kind='economic_refund' BEGIN SELECT RAISE(ABORT,'synthetic event failure');END")
 await assert.rejects(h.multimedia.compensateMultimedia(db,lease));assert.equal(h.native.prepare('SELECT compensation_ledger_id FROM multimedia_operation_details').get().compensation_ledger_id,null);assert.equal(h.native.prepare("SELECT COUNT(*) n FROM gem_transactions WHERE transaction_type='refund'").get().n,0)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,85)
 h.native.exec('DROP TRIGGER fixture_refund_event_failure');assert.equal(await h.multimedia.compensateMultimedia(db,lease),'compensated');assert.equal(money(h).filter(e=>e.kind==='economic_refund').length,1)
})

test('insufficient historical snapshot and wrong owner cannot create events from existing balances or requests',async t=>{
 const h=fixture(t),i=await reserve(h,{snapshot:false});assert.equal(await h.events.repairImageCommercialEvents(h.db,scope(i)),'ready');assert.equal(money(h).length,0)
 assert.equal(await h.events.repairImageCommercialEvents(h.db,{...scope(i),owner:'other'}),'ready');assert.equal(money(h).length,0)
})

test('read transaction passes through unchanged and never projects an event',async()=>{
 let reads=0;const tx={execute:async()=>{throw Error('unexpected projection')},commit:async()=>{},rollback:async()=>{}}
 const module=require('./helpers/image-commercial-events-worker.cjs');assert.equal(typeof module.run,'function')
 const fs=require('fs'),vm=require('vm'),ts=require('typescript'),exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/image-commercial-events.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,require(){return {commercialMoney(){throw Error('unexpected event')}}}})
 const db=exports.imageCommercialDB({execute:tx.execute,transaction:async mode=>{assert.equal(mode,'read');reads++;return tx}},{owner:'u',characterId:1,requestId:crypto.randomUUID()})
 assert.equal(await db.transaction('read'),tx);assert.equal(reads,1)
})

test('immutable conflicting event reference/payload is not accepted or overwritten',async t=>{
 const h=fixture(t),i=await reserve(h),ledger=h.native.prepare('SELECT id FROM gem_transactions').get()
 h.native.prepare("INSERT INTO commercial_events(event_key,user_id,character_id,kind,payment_mode,gems_delta,operation_ref,payload_json) VALUES(?,'u',1,'economic_debit','gems',-15,'foreign',?)").run('gem-transaction:'+ledger.id,JSON.stringify({ledger:'gem_transactions',ledger_id:ledger.id}))
 assert.equal(await h.events.repairImageCommercialEvents(h.db,scope(i)),'review');assert.equal(money(h).length,1);assert.equal(money(h)[0].operation_ref,'foreign');assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,1)
})

test('late verified debit is delivered but earlier acquisition remains excluded and explicitly requires review',async t=>{
 const h=fixture(t,{seed:true}),i=await reserve(h)
 h.native.prepare("INSERT INTO photo_access_grants(user_id,photo_id,source,source_ref) VALUES('u',?,'fixture','verified')").run(base.PHOTO)
 await h.commerce.appendCommercialEvent(h.db,{key:'old-acquisition',userId:'u',characterId:1,kind:'acquisition_confirmed',photoId:base.PHOTO,imageId:10,operationId:i.id,operationRef:'multimedia:v1:'+i.id,mode:'gems'})
 assert.equal(await h.events.repairImageCommercialEvents(h.db,scope(i)),'review');assert.equal(money(h).length,1)
 assert.equal(await h.events.repairImageCommercialEvents(h.db,scope(i)),'review');assert.equal(money(h).length,1)
 const metrics=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(Number(metrics.paid_acquisitions),0)
})

test('replay repair failure retains paid content and reports pending without a new generation or charge',async t=>{
 const h=fixture(t);paid(h);const i=h.input(),first=await h.api.dispatchProtectedImage(i);assert.equal(first.status,200)
 const physical=h.db.transaction.bind(h.db);h.db.transaction=async mode=>{const tx=await physical(mode),execute=tx.execute.bind(tx);return {...tx,execute:async input=>{if(input.sql.includes('SELECT * FROM commercial_events'))throw Error('synthetic projection unavailable');return execute(input)}}}
 const r=await h.api.reconcileProtectedImage(i);assert.equal(r.status,200);assert.equal(r.body.image_url,first.body.image_url);assert.equal(r.body.commercial_events_pending,true);assert.equal(h.calls.generate,1)
 h.db.transaction=physical;const replay=await h.api.reconcileProtectedImage(i);assert.equal(replay.status,200);assert.equal(replay.body.commercial_events_pending,undefined);assert.equal(money(h).length,1)
})

test('verified pool paid acquisition links the same debit event used by commercial metrics',async t=>{
 const h=fixture(t,{seed:true});paid(h);h.native.exec("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'user','un beso lento')");h.env.COMMERCIAL_PHOTO_POOL_ENABLED='true';const i=h.input({recent:['un beso lento']}),r=await h.api.dispatchProtectedImage(i)
 assert.equal(r.status,200);assert.equal(r.body.source,'pool');assert.equal(money(h).length,1);assert.equal(h.calls.generate,0)
 const metrics=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(Number(metrics.paid_acquisitions),1);assert.equal(Number(metrics.gems_spent),15)
})


test('lost debit commit acknowledgement retains both receipt and event; replay never repeats the debit',async t=>{
 const h=fixture(t);paid(h);const i=h.input(),physical=h.db.transaction.bind(h.db);let lose=true
 h.db.transaction=async mode=>{const tx=await physical(mode),execute=tx.execute.bind(tx),commit=tx.commit.bind(tx);let debit=false;return {...tx,execute:async input=>{if(input.sql.includes('INSERT INTO gem_transactions'))debit=true;return execute(input)},commit:async()=>{await commit();if(lose&&debit){lose=false;throw Error('synthetic acknowledgement lost')}}}}
 const first=await h.api.dispatchProtectedImage(i);assert.equal(first.status,503);assert.equal(money(h).length,1);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,1);assert.equal(h.calls.generate,0)
 h.clock.offset=301;const replay=await h.api.reconcileProtectedImage(i);assert.equal(replay.status,409);assert.equal(replay.body.refunded,true);assert.equal(money(h).filter(e=>e.kind==='economic_debit').length,1);assert.equal(money(h).filter(e=>e.kind==='economic_refund').length,1);assert.equal(h.calls.generate,0)
})

test('lost compensation commit acknowledgement cannot duplicate the confirmed refund or event',async t=>{
 const h=fixture(t),i=await reserve(h),db=wrap(h,i),lease=await h.multimedia.acquireMultimediaLease(db,i.id),physical=h.db.transaction.bind(h.db);let lose=true
 h.db.transaction=async mode=>{const tx=await physical(mode),execute=tx.execute.bind(tx),commit=tx.commit.bind(tx);let refund=false;return {...tx,execute:async input=>{if(input.sql.includes('INSERT INTO gem_transactions')&&input.sql.includes("'refund'"))refund=true;return execute(input)},commit:async()=>{await commit();if(lose&&refund){lose=false;throw Error('synthetic acknowledgement lost')}}}}
 await assert.rejects(h.multimedia.compensateMultimedia(db,lease));assert.equal(h.native.prepare('SELECT status FROM inventory_operation_results').get().status,'failed')
 assert.equal(await h.multimedia.compensateMultimedia(db,lease),'final');assert.equal(money(h).filter(e=>e.kind==='economic_refund').length,1);assert.equal(h.native.prepare("SELECT COUNT(*) n FROM gem_transactions WHERE transaction_type='refund'").get().n,1)
 const metrics=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(Number(metrics.gems_spent),15);assert.equal(Number(metrics.gems_refunded),15)
})

test('a paid result from an older writer is served with learning-review flag when event ordering cannot be repaired',async t=>{
 const h=fixture(t);paid(h);const i=h.input(),original=h.events.imageCommercialDB
 // Emulate an already deployed older writer, only inside this isolated fixture.
 h.events.imageCommercialDB=db=>db
 const first=await h.api.dispatchProtectedImage(i);h.events.imageCommercialDB=original
 assert.equal(first.status,200);assert.equal(first.body.commercial_learning_review_required,true);assert.equal(money(h).length,1)
 const replay=await h.api.reconcileProtectedImage(i);assert.equal(replay.status,200);assert.equal(replay.body.commercial_learning_review_required,true);assert.equal(replay.body.image_url,first.body.image_url);assert.equal(h.calls.generate,1)
 const metrics=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(Number(metrics.paid_acquisitions),0);assert.equal(Number(metrics.gems_spent),15)
})
