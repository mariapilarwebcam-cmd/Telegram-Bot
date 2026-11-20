const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const {isOfficialCharacter,constants}=require('./helpers/character-catalog.cjs')
const {room,compile,route}=require('./helpers/photo-rights-harness.cjs')
const audioHarness=require('./helpers/audio-operations-harness.cjs')
const next={'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}}
for(const gender of ['female','male'])for(const archetype of Object.keys(constants['ARCHETYPES_'+gender.toUpperCase()].es)){
 test('official exact pair '+gender+'_'+archetype,()=>assert.equal(isOfficialCharacter(gender,archetype),true))
}
const bad=[['female','demon_girl'],['female','missing'],['female','stepdad'],['male','stepmom'],['FEMALE','model'],['female','Model'],['female',' model'],['female','model '],['female','__proto__'],['female','constructor'],['female','toString'],['female',null],['female',{}],['female',1],['female',['model']],[null,'model']]
function request(body,user='u'){return new Request('https://local.invalid/select',{method:'POST',headers:user?{'x-telegram-id-validated':user}:{},body:JSON.stringify(body)})}
function select(db){return compile('app/api/select-character/route.ts',{...next,'@/lib/turso':{db},'@/lib/constants':constants}).POST}
for(const [gender,archetype]of bad)test('invalid selection has zero queries/writes: '+JSON.stringify([gender,archetype]),async()=>{
 assert.equal(isOfficialCharacter(gender,archetype),false)
 const endpoint=select({transaction:()=>assert.fail('invalid request opened a transaction'),execute:()=>assert.fail('invalid request queried database')})
 assert.equal((await endpoint(request({gender,archetype}))).status,400)
})
test('official catalog contains72 unique pairs and unchanged VIP/gacha partition',()=>{
 assert.equal(Object.keys(constants.ARCHETYPES_FEMALE.es).length,36);assert.equal(Object.keys(constants.ARCHETYPES_MALE.es).length,36)
 assert.equal(constants.VIP_ARCHETYPES.length,12);assert.equal(constants.GACHA_ARCHETYPES.length,8)
})
function active(h){return h.native.prepare("SELECT id FROM user_characters WHERE telegram_id='u' AND is_active=1 ORDER BY id").all().map(r=>r.id)}
test('selection insert/update failures roll back prior deactivation and preserve archived records',async t=>{
 const h=room(t),post=select(h.db);h.native.exec("UPDATE users SET age_verified=1,gender='female',interested_in='both',onboarding_complete=1 WHERE telegram_id='u'");h.native.exec("UPDATE user_characters SET is_active=0 WHERE telegram_id='u';UPDATE user_characters SET is_active=1 WHERE id=1;INSERT INTO user_characters(telegram_id,character_name,gender,archetype,is_active)VALUES('u','Ruby','female','demon_girl',0)")
 const ruby=h.native.prepare("SELECT * FROM user_characters WHERE archetype='demon_girl'").get()
 h.native.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON user_characters BEGIN SELECT RAISE(ABORT,'synthetic insert failure');END")
 assert.equal((await post(request({gender:'female',archetype:'nurse'}))).status,500);assert.deepEqual(active(h),[1])
 h.native.exec("DROP TRIGGER fail_insert;CREATE TRIGGER fail_activate BEFORE UPDATE OF is_active ON user_characters WHEN NEW.id=3 AND NEW.is_active=1 BEGIN SELECT RAISE(ABORT,'synthetic activation failure');END")
 assert.equal((await post(request({gender:'male',archetype:'actor'}))).status,500);assert.deepEqual(active(h),[1])
 assert.deepEqual(h.native.prepare("SELECT * FROM user_characters WHERE archetype='demon_girl'").get(),ruby)
})
test('concurrent official selections leave exactly one active character and replay reuses its row',async t=>{
 const h=room(t),post=select(h.db);h.native.exec("UPDATE users SET age_verified=1,gender='female',interested_in='both',onboarding_complete=1 WHERE telegram_id='u'");h.native.exec("UPDATE user_characters SET is_active=0 WHERE telegram_id='u';UPDATE user_characters SET is_active=1 WHERE id=1")
 const {Worker}=require('node:worker_threads'),gate=new Int32Array(new SharedArrayBuffer(4));let ready=0
 const workerSource="const{parentPort,workerData}=require('node:worker_threads');const{modules,compile}=require(workerData.harness),constants=require(workerData.catalog).constants;const h=modules(workerData.file);const endpoint=compile('app/api/select-character/route.ts',{'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}},'@/lib/turso':{db:h.db},'@/lib/constants':constants}).POST;const gate=new Int32Array(workerData.gate);parentPort.postMessage('ready');Atomics.wait(gate,0,0);endpoint(new Request('https://local.invalid/select',{method:'POST',headers:{'x-telegram-id-validated':'u'},body:JSON.stringify({gender:'female',archetype:'nurse'})})).then(r=>parentPort.postMessage({status:r.status})).catch(e=>{throw e})"
 const work=()=>new Promise((resolve,reject)=>{let result;const w=new Worker(workerSource,{eval:true,workerData:{file:h.file,gate:gate.buffer,harness:require.resolve('./helpers/photo-rights-harness.cjs'),catalog:require.resolve('./helpers/character-catalog.cjs')}});w.on('message',r=>{if(r==='ready'){if(++ready===2){Atomics.store(gate,0,1);Atomics.notify(gate,0,2)}}else result=r});w.on('error',reject);w.on('exit',c=>c?reject(Error('worker failed '+c)):resolve(result))})
 const responses=await Promise.all([work(),work()]);assert(responses.every(r=>r.status===200));assert.equal(active(h).length,1);assert.equal(h.native.prepare("SELECT COUNT(*) n FROM user_characters WHERE telegram_id='u' AND archetype='nurse'").get().n,1)
})
test('VIP/gacha access rules reject atomically then admit existing authorized evidence',async t=>{
 const h=room(t),post=select(h.db);h.native.exec("UPDATE users SET age_verified=1,gender='female',interested_in='both',onboarding_complete=1 WHERE telegram_id='u'");h.native.exec("UPDATE user_characters SET is_active=0 WHERE telegram_id='u';UPDATE user_characters SET is_active=1 WHERE id=1")
 assert.equal((await post(request({gender:'female',archetype:'witch'}))).status,403)
 assert.equal((await post(request({gender:'female',archetype:'succubus'}))).status,403);assert.deepEqual(active(h),[1])
 h.native.exec("INSERT INTO subscriptions(telegram_id,status,expires_at)VALUES('u','active',datetime('now','+1 day'));INSERT INTO user_inventory(user_id,item_type,item_key)VALUES('u','gacha_character','succubus')")
 assert.equal((await post(request({gender:'female',archetype:'witch'}))).status,200)
 assert.equal((await post(request({gender:'female',archetype:'succubus'}))).status,200)
})
function archive(h){h.native.exec("UPDATE user_characters SET archetype='demon_girl' WHERE id=1")}
test('chat rejects archived identity before user/activity/consumption/provider writes',async()=>{
 const queries=new Proxy({getCharacter:async()=>({gender:'female',archetype:'demon_girl'})},{get:(o,k)=>k in o?o[k]:()=>assert.fail('Unexpected side effect '+String(k))})
 const post=compile('app/api/chat/route.ts',{...next,'@/lib/chat-operations':compile('lib/chat-operations.ts',{'node:crypto':crypto,'./constants':constants}),'@/lib/db-queries':queries,'@/lib/turso':{},'@/lib/gender':{},'@/lib/constants':{},'@/lib/levels':{},'@/lib/ai':{}}).POST
 const r=await post(request({character_id:1,message:'hola'}));assert.equal(r.status,410);assert.equal((await r.json()).error,'character_archived')
})
test('archived chat opening only replays existing history and cannot create a new opening',async()=>{
 for(const exists of [false,true]){
  const post=compile('app/api/start-chat/route.ts',{...next,'@/lib/db-queries':{getCharacter:async()=>({gender:'female',archetype:'demon_girl'}),ensureUser:()=>assert.fail('created/charged user')},'@/lib/turso':{db:{execute:async()=>({rows:exists?[{id:4}]:[]}),transaction:()=>assert.fail('opening transaction')}},'@/lib/constants':{}}).POST
  const r=await post(request({character_id:1}));assert.equal(r.status,exists?200:410);if(exists)assert.equal((await r.json()).already_started,true)
 }
})
test('archived images reject new work before reserve/provider even with available token',async t=>{
 const h=room(t);archive(h);h.native.exec("INSERT INTO user_inventory(user_id,item_type,item_key)VALUES('u','photo_token','valid')")
 const before=h.native.prepare('SELECT * FROM user_inventory').all(),api=route(h),r=await api.post({request_id:crypto.randomUUID()})
 assert.equal(r.status,410);assert.equal(api.counts.provider,0);assert.equal(api.counts.storage,0);assert.deepEqual(h.native.prepare('SELECT * FROM user_inventory').all(),before)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_operation_results').get().n,0)
})
test('archived audio rejects new work but preserves persisted result replay and content ownership',async t=>{
 const h=await audioHarness.room(t);h.token();h.database.exec("UPDATE user_characters SET archetype='demon_girl' WHERE id=7")
 assert.equal((await h.post()).status,410);assert.equal(h.calls.length,0);assert.equal(h.database.prepare('SELECT COUNT(*) n FROM user_inventory').get().n,1)
 // A legitimately started operation keeps its original snapshot and can finish.
 const prepared=await h.audio.prepareAudio({...h.input,snapshot:h.snapshot});assert.equal(prepared.kind,'prepared')
 const result=await h.audio.executeAudio(prepared.id);assert.equal(result.status,200)
 const count=h.calls.length;const replay=await h.post();assert.equal(replay.status,200);assert.equal(h.calls.length,count)
 assert.equal((await h.getContent()).status,200);assert.equal((await h.getContent('operation_id=1',999)).status,404)
 assert.equal((await h.reconcile()).status,200)
})
test('archived photo unlock blocks new acquisition but preserves the acquired canonical right',async t=>{
 const h=room(t);archive(h);h.image(1,'orig/ruby.webp',{archetype:'demon_girl',characterKey:'female_demon_girl'});h.offer(1,1)
 const before=h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems
 await assert.rejects(h.engine.unlockOffer('u',1),/character_archived/);assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,before)
 const tx=await h.db.transaction('write'),photo=await h.rights.resolveCanonicalPhoto(tx,1)
 await h.rights.grantPhotoRight(tx,'u',photo,'historical','fixture');await tx.commit()
 assert.equal((await h.engine.unlockOffer('u',1)).canonical_replay,true)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0)
 await assert.rejects(h.engine.unlockOffer('other',1),/offer_not_found/)
})
test('archived owner retains history; other users cannot read that character',async t=>{
 const h=room(t);archive(h);h.native.exec("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'assistant','Historical')")
 const read=compile('app/api/character/[id]/route.ts',{...next,'@/lib/db-queries':{getCharacter:async(id,user)=>h.native.prepare('SELECT * FROM user_characters WHERE id=? AND telegram_id=?').get(id,user),getAllMessages:async(user,id)=>h.native.prepare('SELECT * FROM conversation_history WHERE telegram_id=? AND character_id=?').all(user,id),countUserMessages:async()=>0,getLastPurchase:async()=>null,getSeenImageCount:async()=>0,getActivePass:async()=>null,getActiveSubscription:async()=>null,countVipMessagesToday:async()=>0},'@/lib/turso':{db:h.db,queryOne:async()=>null},'@/lib/commercial-events':{commercialPhotosEnabled:()=>false},'@/lib/commercial-opportunities':{activeCommercialState:async()=>({})}}).GET
 const response=await read(request({},'u'),{params:{id:'1'}});assert.equal(response.status,200);assert.equal((await response.json()).messages[0].content,'Historical')
 assert.equal((await read(request({},'other'),{params:{id:'1'}})).status,404)
})
test('archived gifts reject new consumption but replay and completion of owed gift stay available',async t=>{
 const h=room(t),gift=compile('lib/gift-events.ts',{'node:crypto':crypto,'./outfits':compile('lib/outfits.ts'),'@/lib/photo-rights':h.rights,'@/lib/commercial-events':h.commerce})
 h.native.exec("INSERT INTO gacha_outfits(id,name,prompt_tag,rarity)VALUES('outfit_maid_sexy','Maid','maid','rare');INSERT INTO user_inventory(user_id,item_type,item_key)VALUES('u','outfit','outfit_maid_sexy')")
 const service=gift.createGiftEventService(h.db,{assertAssignmentReady:async()=>{},env:{GIFT_EVENTS_ENABLED:'true'},generate:async()=>({r2Key:'orig/gift.webp',blurR2Key:'blur/gift.webp',imageUrl:'https://images.invalid/orig/gift.webp',promptUsed:'gift',level:1})})
 const input={userId:'u',characterId:1,outfitKey:'outfit_maid_sexy',idempotencyKey:'owed'},created=await service.public.create(input)
 archive(h)
 assert.equal((await service.public.create(input)).kind,'existing')
 h.native.exec("INSERT INTO gacha_outfits(id,name,prompt_tag,rarity)VALUES('outfit_school','School','school','rare');INSERT INTO user_inventory(user_id,item_type,item_key)VALUES('u','outfit','outfit_school')")
 await assert.rejects(service.public.create({...input,outfitKey:'outfit_school',idempotencyKey:'new'}),/character_archived/)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM user_inventory WHERE item_key='outfit_school'").get().n,1)
 const claim=await service.worker.claim({userId:'u',characterId:1,eventId:created.event.id},240)
 await service.worker.generate(claim.capability);await service.worker.finalize(claim.capability)
 assert.equal(h.native.prepare('SELECT photo_status FROM gift_events').get().photo_status,'ready')
})

test('archived image operation stays pending/reconcilable, finalizes and replays without a new token or provider',async t=>{
 const h=room(t);archive(h)
 h.native.exec("INSERT INTO inventory_limits_activation(id,activation_key,gacha_history_watermark)VALUES(1,'synthetic',0);INSERT INTO user_inventory(user_id,item_type,item_key)VALUES('u','photo_token',' exact ')")
 const api=route(h),requestId=crypto.randomUUID(),fingerprint=crypto.createHash('sha256').update(JSON.stringify(['image-intent-v2',1,'',true,false,false,[]])).digest('hex')
 const input={telegramId:'u',characterId:1,requestId,fingerprint},prepared=await api.http.prepareTokenImageOperation(input)
 assert.equal(prepared.kind,'consumed');await api.http.beginProviderAttempt(prepared.operationId)
 for(let i=0;i<2;i++){assert.equal((await api.post({request_id:requestId})).status,409);assert.equal((await api.http.reconcileTokenImageOperation(input)).body.error,'operation_in_progress')}
 await api.http.recordProviderFinished(prepared.operationId);await api.http.recordGenerated(prepared.operationId)
 await api.http.recordStoredImage(prepared.operationId,{imageUrl:'https://images.invalid/orig/ruby.webp',r2Key:'orig/ruby.webp',blurR2Key:'blur/ruby.webp'})
 const publication=await api.http.publishPreparedImageOperation({operationId:prepared.operationId,telegramId:'u',characterId:1,
  image:{tagKey:'historical',archetype:'demon_girl',gender:'female',mood:'default',levelBucket:'sfw',r2Key:'orig/ruby.webp',blurR2Key:'blur/ruby.webp',characterKey:'female_demon_girl',maxLevel:1,imageUrl:'https://images.invalid/orig/ruby.webp',promptUsed:'historical',firstUserId:'u'},offer:{priceGems:0,source:'generated'},messageContent:'Historical delivery'})
 assert.equal(publication.kind,'published')
 for(let i=0;i<2;i++){const response=await api.post({request_id:requestId});assert.equal(response.status,200);assert.equal((await response.json()).message_id,publication.messageId)}
 assert.equal((await api.http.reconcileTokenImageOperation(input)).status,200);assert.equal(api.counts.provider,0);assert.equal(api.counts.storage,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM user_inventory').get().n,0);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_consumption_reservations').get().n,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n,1)
})
test('archived operation before provider start can refund exactly once under existing rules',async t=>{
 const h=room(t);archive(h);h.native.exec("INSERT INTO inventory_limits_activation(id,activation_key,gacha_history_watermark)VALUES(1,'synthetic',0);INSERT INTO user_inventory(user_id,item_type,item_key)VALUES('u','photo_token',' exact ')")
 const api=route(h),p=await api.http.prepareTokenImageOperation({telegramId:'u',characterId:1,requestId:crypto.randomUUID(),fingerprint:'past-authorized'})
 assert.equal(p.kind,'consumed');assert.equal(await api.http.resolveOperationFailure(p.operationId),'refunded');await api.http.resolveOperationFailure(p.operationId)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM user_inventory WHERE item_key=' exact '").get().n,1)
})
test('proactive cron skips archived identity before claim, writes or external delivery',async t=>{
 const h=require('./helpers/bl16-automation-fixture.cjs').setup(t)
 await h.consent()
 assert(await h.proactive.eligibleNotification(h.db,'123'),'otherwise eligible opted-in user')
 h.native.exec("UPDATE user_characters SET archetype='demon_girl' WHERE id=1")
 let runs=0
 h.options.failSql=sql=>/INSERT INTO proactive_deliveries|UPDATE users SET proactive_count/.test(sql)
 const cron=compile('app/api/cron/proactive/route.ts',{...next,'@/lib/vip-inbox':compile('lib/vip-inbox.ts',{'crypto':crypto,'./vip-payments':{}}),'@/lib/turso':{db:h.db},'@/lib/proactive-notifications':{runProactiveNotifications:async(...args)=>{runs++;return h.proactive.runProactiveNotifications(...args)}}},{PROACTIVE_NOTIFICATIONS_ENABLED:'true',TELEGRAM_BOT_TOKEN:'synthetic',MINI_APP_URL:'https://local.invalid',CRON_SECRET:'synthetic'})
 const response=await cron.GET(new Request('https://local.invalid/cron',{headers:{authorization:'Bearer synthetic'}}))
 assert.equal(response.status,200);assert.equal((await response.json()).sent,0);assert.equal(runs,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM proactive_deliveries').get().n,0)
 assert.equal(h.native.prepare("SELECT proactive_count FROM users WHERE telegram_id='123'").get().proactive_count,0)
})

test('nullable legacy display name preserves default without weakening exact catalog identity',async t=>{const h=room(t);h.native.exec("UPDATE users SET age_verified=1,gender='female',interested_in='both',onboarding_complete=1 WHERE telegram_id='u'");const response=await select(h.db)(request({gender:'female',archetype:'nurse',character_name:null}));assert.equal(response.status,200);assert.equal(h.native.prepare("SELECT character_name FROM user_characters WHERE archetype='nurse'").get().character_name,'Character')})
