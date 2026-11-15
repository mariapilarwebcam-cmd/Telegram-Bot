const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{DatabaseSync}=require('node:sqlite'),{Worker}=require('node:worker_threads')
const {room,modules,compile,env}=require('./helpers/photo-rights-harness.cjs'),root=path.resolve(__dirname,'..')
const migration=name=>fs.readFileSync(path.join(root,'migrations',name),'utf8')
function live(t){const h=room(t);h.native.exec(migration('014_commercial_events_preferences.sql'));return h}
function photo(h,id=1,key='orig/fresh.webp',price=15,user='u',char=1){h.image(id,key);h.offer(id,id,user,char,price);h.native.prepare('INSERT INTO content_tags VALUES(?,?)').run(id,'garden')}
function observer(h){return compile('lib/commercial-observations.ts',{'@/lib/commercial-events':h.commerce})}
function unlockRoute(h,user='u'){const runtime=compile('lib/commercial-runtime.ts',{'@/lib/turso':{db:h.db},'@/lib/commercial-events':h.commerce});return compile('app/api/unlock-photo/route.ts',{'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}},'@/lib/unlock-engine':h.engine,'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:user})},'@/lib/commercial-runtime':runtime},env)}
function post(body){return new Request('https://local.invalid/api/unlock-photo',{method:'POST',body:JSON.stringify(body)})}

test('014 works on the exact supplied commercial DDL, is repeatable, and leaves gift gate compatible',async()=>{
 const n=new DatabaseSync(':memory:');try{n.exec(fs.readFileSync(path.join(root,'tests/fixtures/outfit-legacy-schema.sql'),'utf8'));n.exec(fs.readFileSync(path.join(root,'tests/fixtures/commercial-reference-schema.sql'),'utf8'))
 for(const f of ['007_inventory_gift_ledger.sql','008_inventory_consumption_reservations.sql','009_inventory_operation_results.sql','012_audio_operation_details.sql','013_image_generation_operation_link.sql','013_photo_catalog_rights.sql','014_commercial_events_preferences.sql'])n.exec(migration(f))
 n.exec(migration('013_photo_catalog_rights.sql'));n.exec(migration('014_commercial_events_preferences.sql'))
 const gift=compile('lib/gift-events.ts',{'node:crypto':require('node:crypto'),'./outfits':{}})
 assert.equal((await gift.checkGiftSchema({execute:async sql=>({rows:n.prepare(sql).all()})})).compatible,true)
 assert(n.prepare('PRAGMA table_info(image_generations)').all().some(x=>x.name==='inventory_operation_id'))
 for(const table of ['commercial_events','commercial_preferences','photo_access_grants'])assert.equal(n.prepare('SELECT COUNT(*) n FROM '+table).get().n,0)
 }finally{n.close()}
})
test('historical failed tests do not seed rights, preferences, metrics, or delete other transactions',async t=>{
 const h=room(t);photo(h);h.native.exec("UPDATE photo_offers SET state='unlocked';CREATE TABLE user_tag_scores(user_id TEXT,tag TEXT,score REAL);INSERT INTO user_tag_scores VALUES('u','garden',999);INSERT INTO gem_transactions(telegram_id,amount,transaction_type,description) VALUES('u',-999,'image','test'),('u',-2,'chat','unrelated');")
 const tx=await h.db.transaction('write'),p=await h.rights.resolveCanonicalPhoto(tx,1);await h.rights.grantPhotoRight(tx,'u',p,'legacy_test','test');await tx.commit()
 h.native.exec(migration('014_commercial_events_preferences.sql'))
 const check=await h.db.transaction('write');assert.equal(await h.rights.hasPhotoRight(check,'u',p),false);await assert.rejects(h.rights.resolveCanonicalPhoto(check,1),/commercial_test_history_excluded/);await check.rollback()
 await h.commerce.recoverCommercialPreferences(h.db)
 const m=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(m.gems_spent,0);assert.equal(m.paid_acquisitions,0);assert.equal(h.native.prepare('SELECT count(*) n FROM commercial_preferences').get().n,0)
 assert.equal(h.native.prepare('SELECT count(*) n FROM gem_transactions').get().n,2);assert.equal(h.native.prepare('SELECT count(*) n FROM photo_access_grants').get().n,1)
 assert.equal(await h.rights.readGrantedPhoto(h.db,'u',1,1),null)
})
test('paid acquisition records debit and scoped factual preferences atomically, replay is not another sale',async t=>{
 const h=live(t);photo(h);h.image(2,'https://images.invalid/orig/fresh.webp');h.offer(2,2)
 await h.engine.unlockOffer('u',1);await h.engine.unlockOffer('u',2)
 const rows=h.native.prepare('SELECT kind,payment_mode,gems_delta FROM commercial_events ORDER BY id').all()
 assert.equal(rows.filter(x=>x.kind==='economic_debit').length,1);assert.equal(rows.filter(x=>x.kind==='acquisition_confirmed').length,1)
 assert.equal(h.native.prepare("SELECT sample_count FROM commercial_preferences WHERE user_id='u' AND character_id=1 AND tag='garden' AND signal='gems'").get().sample_count,1)
 const m=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(m.gems_spent,15);assert.equal(m.paid_acquisitions,1);assert.equal(m.cash_revenue,null);assert.equal(m.estimated_profit,null);assert.equal(m.recurrence7,null)
})
test('event SQL failure rolls back gem debit, ledger, grant, and offer together',async t=>{
 const h=live(t);photo(h);const original=h.db.transaction;h.db.transaction=async mode=>{const tx=await original(mode),execute=tx.execute;tx.execute=async i=>{if(i.sql?.includes('INSERT INTO commercial_events')&&i.args[3]==='acquisition_confirmed')throw Error('event write failure');return execute(i)};return tx}
 await assert.rejects(h.engine.unlockOffer('u',1),/event write failure/)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
 for(const table of ['commercial_events','gem_ledger','photo_access_grants'])assert.equal(h.native.prepare('SELECT count(*) n FROM '+table).get().n,0)
 assert.equal(h.native.prepare('SELECT state FROM photo_offers').get().state,'locked')
})
test('commit response lost leaves durable events; preference recovery and receipt retries apply once',async t=>{
 const h=live(t);photo(h);const original=h.db.transaction;let lost=true
 h.db.transaction=async mode=>{const tx=await original(mode),commit=tx.commit;tx.commit=async()=>{await commit();if(lost){lost=false;throw Error('lost acknowledgement')}};return tx}
 await assert.rejects(h.engine.unlockOffer('u',1),/lost acknowledgement/)
 assert.equal(h.native.prepare('SELECT count(*) n FROM commercial_events').get().n,2)
 assert.equal(h.native.prepare('SELECT count(*) n FROM commercial_preferences').get().n,0)
 await h.commerce.recoverCommercialPreferences(h.db);await h.commerce.recoverCommercialPreferences(h.db);await h.engine.unlockOffer('u',1)
 assert.equal(h.native.prepare('SELECT sample_count FROM commercial_preferences').get().sample_count,1)
 assert.equal(h.native.prepare('SELECT count(*) n FROM gem_ledger').get().n,1)
})
test('preference failure rolls back its receipt and never retries the payment',async t=>{
 const h=live(t);photo(h);const original=h.db.transaction;let fail=true
 h.db.transaction=async mode=>{const tx=await original(mode),execute=tx.execute;tx.execute=async i=>{if(fail&&i.sql?.includes('INSERT INTO commercial_preferences'))throw Error('consumer failure');return execute(i)};return tx}
 await h.engine.unlockOffer('u',1);assert.equal(h.native.prepare('SELECT count(*) n FROM commercial_event_receipts').get().n,0)
 fail=false;await h.commerce.recoverCommercialPreferences(h.db);await h.commerce.recoverCommercialPreferences(h.db)
 assert.equal(h.native.prepare('SELECT sample_count FROM commercial_preferences').get().sample_count,1)
 assert.equal(h.native.prepare('SELECT count(*) n FROM gem_ledger').get().n,1)
})
for(const [mode,price] of [['free',0],['vip',15]])test(mode+' unlock is separate from paid acquisition and real revenue',async t=>{
 const h=live(t);photo(h,1,undefined,price);if(mode==='vip')h.native.exec("INSERT INTO subscriptions VALUES(1,'u','active','2099-01-01')")
 await h.engine.unlockOffer('u',1);const e=h.native.prepare("SELECT * FROM commercial_events WHERE kind='acquisition_confirmed'").get();assert.equal(e.payment_mode,mode);assert.equal(e.gems_delta,0)
 assert.equal(h.native.prepare("SELECT count(*) n FROM commercial_events WHERE kind='economic_debit'").get().n,0)
 assert.equal(h.native.prepare('SELECT signal FROM commercial_preferences').get().signal,mode)
})
test('inventory publication is not a paid sale, and new observations can recover its signals',async t=>{
 const h=live(t);h.image(1);h.native.exec("UPDATE generated_images SET max_level=2;INSERT INTO content_tags VALUES(1,'garden');INSERT INTO conversation_history(id,telegram_id,character_id,role,content) VALUES(1,'u',1,'assistant','new image')")
 const tx=await h.db.transaction('write');await h.rights.registerPublishedPhoto(tx,{imageId:1,userId:'u',characterId:1,messageId:1,unlocked:true,source:'inventory_operation',classification:'exclusive',mode:'inventory'});await tx.commit()
 await h.commerce.recoverCommercialPreferences(h.db);assert.equal(h.native.prepare('SELECT signal FROM commercial_preferences').get().signal,'inventory')
 assert.equal(h.native.prepare("SELECT count(*) n FROM commercial_events WHERE kind='economic_debit'").get().n,0)
 assert.equal(h.native.prepare("SELECT estimated_cost_microusd FROM commercial_events WHERE kind='generation_completed'").get().estimated_cost_microusd,null)
})
test('two SQLite workers buying different offers record one payment and one acquisition',async t=>{
 const h=live(t);photo(h);h.image(2,'orig/fresh.webp');h.offer(2,2);const start=new SharedArrayBuffer(4),flag=new Int32Array(start),helper=path.join(__dirname,'helpers/photo-rights-harness.cjs');let ready=0
 const workers=[1,2].map(id=>new Worker(`const {parentPort,workerData}=require('node:worker_threads');const h=require(workerData.helper).modules(workerData.file);parentPort.postMessage('ready');Atomics.wait(new Int32Array(workerData.start),0,0);h.engine.unlockOffer('u',workerData.id).then(()=>parentPort.postMessage({ok:true}),e=>parentPort.postMessage({error:e.stack}));`,{eval:true,workerData:{helper,file:h.file,start,id}}))
 await Promise.all(workers.map(w=>new Promise((resolve,reject)=>{w.on('error',reject);w.on('message',m=>{if(m==='ready'){if(++ready===2){Atomics.store(flag,0,1);Atomics.notify(flag,0)}}else m.error?reject(Error(m.error)):resolve(m)})})));await Promise.all(workers.map(w=>w.terminate()))
 assert.equal(h.native.prepare("SELECT count(*) n FROM commercial_events WHERE kind='economic_debit'").get().n,1)
 assert.equal(h.native.prepare("SELECT count(*) n FROM commercial_events WHERE kind='acquisition_confirmed'").get().n,1)
 assert.equal(h.native.prepare('SELECT sample_count FROM commercial_preferences').get().sample_count,1)
})
test('user and character scopes do not share preference counters or metric denominators',async t=>{
 const h=live(t);photo(h);photo(h,2,'orig/other.webp',15,'other',2);await h.engine.unlockOffer('u',1);await h.engine.unlockOffer('other',2)
 const rows=h.native.prepare('SELECT user_id,character_id,sample_count FROM commercial_preferences ORDER BY user_id').all();assert.equal(rows.length,2);assert(rows.every(x=>x.sample_count===1))
 assert.equal((await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:2})).paid_acquisitions,0)
})
test('014 reapplication preserves epoch, events and counters instead of rebuilding history',async t=>{
 const h=live(t),before=h.native.prepare('SELECT * FROM commercial_epoch').get();photo(h);await h.engine.unlockOffer('u',1);h.native.exec(migration('014_commercial_events_preferences.sql'))
 assert.deepEqual(h.native.prepare('SELECT * FROM commercial_epoch').get(),before);await h.commerce.recoverCommercialPreferences(h.db)
 assert.equal(h.native.prepare('SELECT sample_count FROM commercial_preferences').get().sample_count,1)
})
test('partial 014 fails closed before payment and never drops existing data',async t=>{
 const h=room(t);photo(h);h.native.exec('CREATE TABLE commercial_events(id INTEGER)');await assert.rejects(h.engine.unlockOffer('u',1),/commercial_schema_incomplete/)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
 assert.equal(h.native.prepare('SELECT count(*) n FROM photo_offers').get().n,1)
})
test('event key scope conflicts and mutation cannot corrupt existing facts',async t=>{
 const h=live(t),e={key:'same',userId:'u',characterId:1,kind:'opportunity_detected'};await h.commerce.recordCommercialStandalone(h.db,e);await h.commerce.recordCommercialStandalone(h.db,e)
 await assert.rejects(h.commerce.recordCommercialStandalone(h.db,{...e,userId:'other'}),/commercial_event_conflict/)
 assert.throws(()=>h.native.exec("UPDATE commercial_events SET user_id='other'"),/immutable/);assert.throws(()=>h.native.exec('DELETE FROM commercial_events'),/immutable/)
 assert.equal(h.native.prepare('SELECT count(*) n FROM commercial_events').get().n,1)
})
test('insufficient balance and replay are not rejections; repeated attempt identity deduplicates',async t=>{
 const h=live(t);photo(h);h.native.exec("UPDATE users SET purchased_gems=0 WHERE telegram_id='u'");const api=unlockRoute(h),body={offer_id:1,attempt_id:'11111111-1111-4111-8111-111111111111'}
 assert.equal((await api.POST(post(body))).status,402);assert.equal(h.native.prepare("SELECT count(*) n FROM commercial_events WHERE kind='explicit_rejection'").get().n,0)
 h.native.exec("UPDATE users SET purchased_gems=100 WHERE telegram_id='u'");assert.equal((await api.POST(post(body))).status,200);assert.equal((await api.POST(post(body))).status,200)
 assert.equal(h.native.prepare("SELECT count(*) n FROM commercial_events WHERE kind='unlock_attempt'").get().n,1)
 assert.equal(h.native.prepare("SELECT count(*) n FROM commercial_events WHERE kind='economic_debit'").get().n,1)
})
async function pendingPhoto(h){h.image(1);h.native.exec('UPDATE generated_images SET max_level=2');h.native.exec("INSERT INTO content_tags VALUES(1,'garden');INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'prior','r2',1)");const tx=await h.db.transaction('write'),p=await h.rights.resolveCanonicalPhoto(tx,1);await tx.execute({sql:"UPDATE photo_assets SET category='reusable' WHERE id=?",args:[p.id]});await tx.commit();return h.delivery.deliverExistingPhoto(h.db,{userId:'u',characterId:1,imageId:1,characterName:'Luna',direct:false,price:15,level:2,isVip:false,source:'pool',tagKey:'tag',imageIndex:null,poolSelection:{userId:'u',characterKey:'female_model',level:2,turbo:false,privateMode:false,outfit:null,tagKey:'tag'},consumeVipQuota:async()=>false,recordDebit:()=>assert.fail('no debit for preview'),recordGeneration:async()=>{}})}
test('shown offer and preview require published context and deduplicate reloads',async t=>{const h=live(t),p=await pendingPhoto(h),o=observer(h);for(let i=0;i<2;i++){await o.observeCommercialEvent(h.db,'u',{kind:'offer_shown',offerId:p.offer_id,messageId:p.message_id});await o.observeCommercialEvent(h.db,'u',{kind:'preview_shown',offerId:p.offer_id,messageId:p.message_id})}const m=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(m.offers_shown,1);assert.equal(m.paid_acquisitions,0);assert.equal(m.pool_reuses,1);assert.equal(m.conversion,0);await assert.rejects(o.observeCommercialEvent(h.db,'other',{kind:'offer_shown',offerId:p.offer_id,messageId:p.message_id}),/context_not_found/)})
test('delivery acknowledgement requires acquisition and is distinct from download or selection',async t=>{const h=live(t),p=await pendingPhoto(h),o=observer(h);await assert.rejects(o.observeCommercialEvent(h.db,'u',{kind:'delivery_confirmed',messageId:p.message_id}),/context_not_found/);await h.engine.unlockOffer('u',p.offer_id);for(let i=0;i<2;i++)await o.observeCommercialEvent(h.db,'u',{kind:'delivery_confirmed',messageId:p.message_id});assert.equal(h.native.prepare("SELECT count(*) n FROM commercial_events WHERE kind='delivery_confirmed'").get().n,1);assert.equal(h.native.prepare('SELECT count(*) n FROM gem_ledger').get().n,1)})
test('only explicit rejection becomes a negative signal; technical failure or silence cannot',async t=>{const h=live(t),p=await pendingPhoto(h),o=observer(h);assert.equal(h.native.prepare('SELECT count(*) n FROM commercial_preferences').get().n,0);for(let i=0;i<2;i++)await o.observeCommercialEvent(h.db,'u',{kind:'explicit_rejection',offerId:p.offer_id});assert.equal(h.native.prepare("SELECT sample_count FROM commercial_preferences WHERE signal='explicit_rejection'").get().sample_count,1);assert.equal(h.native.prepare('SELECT count(*) n FROM gem_ledger').get().n,0);assert.equal(h.native.prepare('SELECT state FROM photo_offers').get().state,'locked');await assert.rejects(o.observeCommercialEvent(h.db,'u',{kind:'reminder_shown',offerId:p.offer_id,messageId:p.message_id}),/context_not_found/)})
test('conversion uses the exact shown offer, not invented exposures',async t=>{const h=live(t),p=await pendingPhoto(h),o=observer(h);await o.observeCommercialEvent(h.db,'u',{kind:'offer_shown',offerId:p.offer_id,messageId:p.message_id});await h.engine.unlockOffer('u',p.offer_id);const m=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(m.converted_shown_offers,1);assert.equal(m.conversion,1);assert.equal(m.gems_spent,15)})
test('ack endpoint authenticates and rejects financial payloads without resource consumption',async t=>{const h=live(t),p=await pendingPhoto(h),obs=observer(h);const endpoint=compile('app/api/photos/events/route.ts',{'@/lib/turso':{db:h.db},'@/lib/commercial-observations':obs,'@/lib/commercial-events':h.commerce,'@/lib/telegram-auth':{authenticateTelegramRequest:async r=>r.headers.get('Authorization')==='test'?{ok:true,telegramId:'u'}:{ok:false,status:401,error:'No autorizado'}}});const make=(b,auth=true)=>new Request('https://local.invalid/api/photos/events',{method:'POST',headers:auth?{Authorization:'test'}:{'x-telegram-id-validated':'u'},body:JSON.stringify(b)});assert.equal((await endpoint.POST(make({kind:'offer_shown',offer_id:p.offer_id,message_id:p.message_id},false))).status,401);assert.equal((await endpoint.POST(make({kind:'economic_debit',offer_id:p.offer_id}))).status,400);assert.equal((await endpoint.POST(make({kind:'offer_shown',offer_id:p.offer_id,gems_delta:999}))).status,400);assert.equal((await endpoint.POST(make({kind:'offer_shown',offer_id:p.offer_id,message_id:p.message_id}))).status,200);assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)})
test('recovery endpoint scopes to signed user and owned character',async t=>{const h=live(t);photo(h);await h.engine.unlockOffer('u',1);const endpoint=compile('app/api/photos/events/route.ts',{'@/lib/turso':{db:h.db},'@/lib/commercial-observations':observer(h),'@/lib/commercial-events':h.commerce,'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:'other'})}});assert.equal((await endpoint.POST(new Request('https://local.invalid/api/photos/events',{method:'POST',body:JSON.stringify({kind:'recover',character_id:1})}))).status,404)})
test('new opportunity counts only its own authenticated display acknowledgement',async t=>{const h=live(t),o=observer(h);h.native.exec("INSERT INTO conversation_history(id,telegram_id,character_id,role,content) VALUES(1,'u',1,'assistant','new reply')");await h.commerce.recordCommercialStandalone(h.db,{key:'opportunity:1',userId:'u',characterId:1,messageId:1,kind:'opportunity_detected'});for(let i=0;i<2;i++)await o.observeCommercialEvent(h.db,'u',{kind:'opportunity_shown',messageId:1});assert.equal(h.native.prepare("SELECT count(*) n FROM commercial_events WHERE kind='opportunity_shown'").get().n,1);await assert.rejects(o.observeCommercialEvent(h.db,'other',{kind:'opportunity_shown',messageId:1}),/context_not_found/)})
test('new legacy generation records debit and publication without double-counting',async t=>{const h=live(t);h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'prior','r2',1)");const r=require('./helpers/photo-rights-harness.cjs').route(h,{fresh:true});const response=await r.post(),data=await response.json();assert.equal(response.status,200,JSON.stringify(data));const m=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(m.gems_spent,20);assert.equal(m.paid_acquisitions,1);assert.equal(m.new_generations,1);assert.equal(m.estimated_generation_cost_microusd,null);assert.equal(r.counts.provider,1)})
test('legacy provider failure preserves compensation with atomic debit/refund events, never rejection',async t=>{const h=live(t);h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'prior','r2',1)");const r=require('./helpers/photo-rights-harness.cjs').route(h,{fresh:true,providerFailure:true});assert.equal((await r.post()).status,500);const m=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(m.gems_spent,20);assert.equal(m.gems_refunded,20);assert.equal(m.gems_net,0);assert.equal(m.rejections,0);assert.equal(m.paid_acquisitions,0);assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)})
test('legacy VIP failure records quota use/restoration without changing quota rules',async t=>{const h=live(t);h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'prior','r2',1)");const r=require('./helpers/photo-rights-harness.cjs').route(h,{fresh:true,vip:true,providerFailure:true});assert.equal((await r.post({is_direct_request:false})).status,500);assert.equal(h.native.prepare("SELECT photo_tokens FROM users WHERE telegram_id='u'").get().photo_tokens,2);for(const kind of ['quota_consumed','quota_restored'])assert.equal(h.native.prepare('SELECT count(*) n FROM commercial_events WHERE kind=?').get(kind).n,1)})
test('reliable generation estimates remain separate from gems and unknown cash revenue',async t=>{const h=live(t);h.image(1);const e={key:'generation-quote:1',userId:'u',characterId:1,imageId:1,kind:'generation_completed',estimatedCostMicrousd:125000,estimateBasis:'synthetic-server-quote-v1'};await h.commerce.recordCommercialStandalone(h.db,e);await h.commerce.recordCommercialStandalone(h.db,e);await assert.rejects(h.commerce.recordCommercialStandalone(h.db,{...e,estimatedCostMicrousd:250000}),/commercial_event_conflict/);const m=await h.commerce.commercialMetrics(h.db,{userId:'u',characterId:1});assert.equal(m.estimated_generation_cost_microusd,125000);assert.equal(m.gems_spent,0);assert.equal(m.cash_revenue,null);assert.equal(m.estimated_profit,null)})
test('character admission errors never query commercial telemetry or expose activation state',async()=>{
 let probes=0;const route=compile('app/api/character/[id]/route.ts',{'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}},'@/lib/db-queries':{},'@/lib/turso':{db:{}},'@/lib/commercial-events':{commercialEpoch:async()=>{probes++;throw Error('no telemetry on admission')}}});
 const denied=await route.GET(new Request('https://local.invalid/api/character/1'),{params:{id:'1'}});assert.equal(denied.status,401);assert.equal('commercial_events_enabled' in await denied.json(),false);
 const invalid=await route.GET(new Request('https://local.invalid/api/character/invalid',{headers:{'x-telegram-id-validated':'u'}}),{params:{id:'invalid'}});assert.equal(invalid.status,400);assert.equal(probes,0);
})