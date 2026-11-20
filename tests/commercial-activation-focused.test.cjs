const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto')
const {room,compile,route}=require('./helpers/photo-rights-harness.cjs')
const {moduleFor}=require('./helpers/commercial-opportunities-harness.cjs')
const active=()=>({COMMERCIAL_PHOTOS_ENABLED:'true',COMMERCIAL_PHOTO_POOL_ENABLED:'true',PHOTO_PRIVATE_DELIVERY_ENABLED:'true',NEXT_PUBLIC_ASSETS_BASE_URL:'https://assets.invalid',PHOTO_R2_ACCOUNT_ID:'a'.repeat(32),PHOTO_R2_ACCESS_KEY_ID:'SYNTHETIC',PHOTO_R2_SECRET_ACCESS_KEY:'synthetic',PHOTO_R2_BUCKET_NAME:'private-photos',PHOTO_R2_PRIVATE_CONFIRMED:'true',PHOTO_R2_SHARED_BUCKET_POLICY:'private-bucket-v1',PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED:'true'})
function activation(env={},options={}){
 let constructors=0,s3Calls=0
 const r2=compile('lib/photo-r2.ts',{'@aws-sdk/client-s3':{S3Client:class{constructor(){s3Calls++;throw Error('No R2 network allowed')}},PutObjectCommand:class{},GetObjectCommand:class{}}},env)
 const gate=compile('lib/commercial-activation.ts',{'@/lib/photo-r2':r2,'@/lib/image-provider-factory':{createImageProvider:async()=>{constructors++;if(options.providerMissing)throw Error('synthetic invalid provider configuration');return options.identity?{identityProfile:{mode:'identity_lora'}}:{provider:{}}}},'@/lib/image-generation-profile':{isCharacterImageDeliveryEnabled:()=>options.delivery!==false}},env)
 return{...gate,constructors:()=>constructors,s3Calls:()=>s3Calls}
}
function live(t,env=active(),options={}){
 const h=room(t);for(const f of ['014_commercial_events_preferences.sql','015_commercial_opportunities.sql','016_fresh_commercial_pool.sql'])h.native.exec(fs.readFileSync('migrations/'+f,'utf8'))
 const gate=activation(env,options);h.commerce=compile('lib/commercial-events.ts',{'node:crypto':crypto,'@/lib/commercial-activation':gate},env);h.op=moduleFor(h)
 return{...h,gate,gateEnv:env}
}
const character=h=>({...h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()})
function message(h){return Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','A reply')").run().lastInsertRowid)}
function prepare(h,extra={}){return h.op.prepareCommercialOpportunity(h.db,{userId:'u',character:character(h),level:1,messageId:message(h),sequence:20,text:'quiero una foto en el jardin',contextText:'garden',eligible:true,lang:'es',privateReady:true,...extra})}
const empty=h=>{for(const n of ['commercial_opportunities','commercial_reminders','photo_offers','gem_transactions','photo_pool_epochs','photo_pool_members'])assert.equal(h.native.prepare('SELECT COUNT(*) n FROM '+n).get().n,0,n)}
for(const value of [undefined,'false','TRUE','1'])test('authorization defaults OFF; schema is not authorization: '+value,async()=>{
 const g=activation({...active(),COMMERCIAL_PHOTOS_ENABLED:value})
 assert.equal(g.commercialPhotosEnabled(),false);assert.equal(g.commercialPhotoPoolEnabled(),false)
 assert.equal(await g.commercialPhotoStorageReady(),false);assert.equal(await g.commercialPhotoGenerationReady(),false)
 assert.equal(g.constructors(),0);assert.equal(g.s3Calls(),0)
})
test('pool requires its own explicit authorization in addition to the global flag',()=>{
 assert.equal(activation({...active(),COMMERCIAL_PHOTO_POOL_ENABLED:undefined}).commercialPhotoPoolEnabled(),false)
 assert.equal(activation(active()).commercialPhotoPoolEnabled(),true)
})
for(const key of ['PHOTO_PRIVATE_DELIVERY_ENABLED','PHOTO_R2_PRIVATE_CONFIRMED','PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED','PHOTO_R2_SHARED_BUCKET_POLICY','PHOTO_R2_SECRET_ACCESS_KEY'])test('missing private readiness suppresses provider construction: '+key,async()=>{
 const env=active();delete env[key];const g=activation(env)
 assert.equal(await g.commercialPhotoGenerationReady(),false);assert.equal(g.constructors(),0);assert.equal(g.s3Calls(),0)
})
for(const base of [undefined,'/','http://assets.invalid','https://user:pass@assets.invalid','https://assets.invalid/?token=x',' https://assets.invalid ','https://assets.invalid/%2f','https://assets.invalid/%5c'])test('provider requires independent absolute HTTPS public assets base: '+base,async()=>{
 const g=activation({...active(),NEXT_PUBLIC_ASSETS_BASE_URL:base});assert.equal(await g.commercialPhotoGenerationReady(),false);assert.equal(g.constructors(),0)
})
test('valid readiness constructs a provider without R2/provider HTTP; invalid provider or delivery is false',async()=>{
 const valid=activation(active());assert.equal(await valid.commercialPhotoGenerationReady(),true);assert.equal(valid.constructors(),1);assert.equal(valid.s3Calls(),0)
 assert.equal(await activation(active(),{providerMissing:true}).commercialPhotoGenerationReady(),false)
 assert.equal(await activation(active(),{identity:true,delivery:false}).commercialPhotoGenerationReady(),false)
})
test('markers13/14/15 and empty016 cannot enable invitations, controls, observations or learning with global OFF',async t=>{
 const h=live(t,{...active(),COMMERCIAL_PHOTOS_ENABLED:'false'}),epoch={...h.native.prepare('SELECT * FROM commercial_epoch').get()}
 const result=await prepare(h);assert.equal(result.enabled,false)
 assert.equal(Object.keys(await h.op.activeCommercialState(h.db,'u',1)).length,0)
 const observer=compile('lib/commercial-observations.ts',{'@/lib/commercial-events':h.commerce})
 assert.equal((await observer.observeCommercialEvent(h.db,'u',{kind:'opportunity_shown',messageId:1})).enabled,false)
 assert.equal(await h.commerce.recoverCommercialPreferences(h.db),0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM commercial_controls').get().n,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM commercial_events').get().n,0)
 assert.deepEqual({...h.native.prepare('SELECT * FROM commercial_epoch').get()},epoch)
 assert(await h.commerce.commercialEpoch(h.db));empty(h)
})
test('enabled but missing R2 or provider config creates no opportunity and never calls a provider',async t=>{
 for(const scenario of ['r2','provider']){
  const env=active();if(scenario==='r2')delete env.PHOTO_R2_SECRET_ACCESS_KEY
  const h=live(t,env,{providerMissing:scenario==='provider'})
  assert(!(await prepare(h)).opportunity);empty(h)
  assert.equal(h.native.prepare('SELECT COUNT(*) n FROM commercial_events').get().n,0)
 }
})
test('global ON and services ready can propose generation without creating a pool epoch',async t=>{
 const h=live(t,{...active(),COMMERCIAL_PHOTO_POOL_ENABLED:'false'})
 const result=await prepare(h);assert.equal(result.opportunity.mode,'generate')
 assert.match(result.opportunity.invitation,/Todavia no esta generada/)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_epochs').get().n,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_members').get().n,0)
})
test('pool activation rejects absent authorization and preserves a previously authorized epoch after disable',async t=>{
 const env=active(),h=live(t,env)
 const ticket=await h.commerce.beginPhotoPoolGeneration(h.db)
 env.COMMERCIAL_PHOTO_POOL_ENABLED='false'
 await assert.rejects(h.commerce.beginPhotoPoolGeneration(h.db),/commercial_photo_pool_disabled/)
 assert.equal(h.native.prepare('SELECT token FROM photo_pool_epochs').get().token,ticket.epochToken)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_members').get().n,0)
})
test('direct pool activation cannot bootstrap with markers and global OFF',async t=>{
 const h=live(t,{...active(),COMMERCIAL_PHOTOS_ENABLED:'false'})
 await assert.rejects(h.commerce.beginPhotoPoolGeneration(h.db),/commercial_photo_pool_disabled/);empty(h)
})
test('unavailable new requests never consume gems, passes, inventory or call generation',async t=>{
 for(const scenario of ['off','storage','provider']){
  const env=active();if(scenario==='off')env.COMMERCIAL_PHOTOS_ENABLED='false';if(scenario==='storage')delete env.PHOTO_R2_SECRET_ACCESS_KEY
  const h=live(t,env,{providerMissing:scenario==='provider'}),api=route(h,{commerce:h.commerce,env})
  h.native.exec("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u','photo_token',' exact '),('u','fantasy_pass','pass')")
  const user={...h.native.prepare("SELECT * FROM users WHERE telegram_id='u'").get()},inventory=h.native.prepare('SELECT * FROM user_inventory').all()
  for(const pass of [false,true]){const r=await api.post({request_id:crypto.randomUUID(),is_fantasy_pass:pass,photo_protocol:1});assert.equal(r.status,503)}
  assert.deepEqual({...h.native.prepare("SELECT * FROM users WHERE telegram_id='u'").get()},user)
  assert.deepEqual(h.native.prepare('SELECT * FROM user_inventory').all(),inventory)
  assert.equal(api.counts.provider,0);assert.equal(api.counts.storage,0);empty(h)
 }
})
test('published opportunity replay remains free with global and services OFF',async t=>{
 const h=live(t,{...active(),COMMERCIAL_PHOTOS_ENABLED:'false'}),id=crypto.randomUUID(),messageId=message(h),result={message_id:messageId,image_url:'/api/photos/content?photo_id=owned&variant=original',cost:0}
 h.native.prepare("INSERT INTO commercial_opportunities(id,user_id,character_id,message_id,mode,context_json,invitation,status,result_json,expires_at) VALUES(?,'u',1,?,'generate','{}','Stored','published',?,unixepoch()+60)").run(id,messageId,JSON.stringify(result))
 const api=route(h,{commerce:h.commerce,opportunities:h.op,env:h.gateEnv})
 const r=await api.post({commercial_opportunity_id:id,request_id:crypto.randomUUID(),is_direct_request:false,photo_protocol:1})
 assert.equal(r.status,200);assert.deepEqual(await r.json(),result);assert.equal(api.counts.provider,0);assert.equal(api.counts.storage,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0)
})
test('acquired private rights and unlocked replay do not depend on new-sale gates',async t=>{
 const h=live(t,{...active(),COMMERCIAL_PHOTOS_ENABLED:'false'}),id=crypto.randomUUID(),contracts=compile('lib/photo-contracts.ts')
 const catalog=compile('lib/photo-catalog.ts',{'@/lib/turso':{db:h.db},'@/lib/photo-contracts':contracts,'@/lib/photo-r2':{privatePhotoNamespace:()=> 'account/private-photos'},'@/lib/commercial-events':h.commerce})
 const stored=await catalog.registerPrivatePhoto({id,characterKey:'female_model',category:'private',reason:'generated',originalKey:'private-photos/v1/original/'+id+'.webp',previewKey:'private-photos/v1/preview/'+id+'.webp',sha256:'a'.repeat(64),metadata:{provenance:'generated'}})
 h.image(1,stored.r2Key,{preview:stored.blurR2Key,firstUser:'u'});h.offer(1,1);const m=message(h),tx=await h.db.transaction('write')
 await h.rights.registerPublishedPhoto(tx,{imageId:1,userId:'u',characterId:1,messageId:m,source:'generated',unlocked:true,mode:'free'});await tx.commit()
 const engine=compile('lib/unlock-engine.ts',{'@/lib/turso':{db:h.db},'@/lib/commercial-events':h.commerce,'@/lib/photo-rights':h.rights,'@/lib/db-queries':{updateSpendState:()=>assert.fail('no spend'),rewardUserTags:()=>assert.fail('no reward')}})
 const replay=await engine.unlockOffer('u',1);assert.equal(replay.canonical_replay,true)
 assert.equal(await catalog.authorizedPhotoKey('u',id,'original'),stored.r2Key);assert.equal(await catalog.authorizedPhotoKey('other',id,'original'),null)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0)
})
test('economic refund audit and historical boundaries are preserved with global OFF',async t=>{
 const h=live(t,{...active(),COMMERCIAL_PHOTOS_ENABLED:'false'}),tx=await h.db.transaction('write')
 const ledger=await tx.execute({sql:"INSERT INTO gem_transactions(telegram_id,amount,transaction_type) VALUES('u',5,'refund')",args:[]})
 await h.commerce.commercialMoney(tx,{userId:'u',characterId:1,ledgerId:Number(ledger.lastInsertRowid),delta:5})
 await tx.commit()
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM commercial_events WHERE kind='economic_refund'").get().n,1)
 assert(await h.commerce.commercialEpoch(h.db));assert.equal(await h.commerce.recoverCommercialPreferences(h.db),0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM commercial_event_receipts').get().n,0)
})

test('new private purchase is blocked when OFF, succeeds once when ON, and remains replayable after OFF',async t=>{
 const env={...active(),COMMERCIAL_PHOTOS_ENABLED:'false'},h=live(t,env),id=crypto.randomUUID(),contracts=compile('lib/photo-contracts.ts')
 const catalog=compile('lib/photo-catalog.ts',{'@/lib/turso':{db:h.db},'@/lib/photo-contracts':contracts,'@/lib/photo-r2':{privatePhotoNamespace:()=> 'account/private-photos'},'@/lib/commercial-events':h.commerce})
 const stored=await catalog.registerPrivatePhoto({id,characterKey:'female_model',category:'private',reason:'generated',originalKey:'private-photos/v1/original/'+id+'.webp',previewKey:'private-photos/v1/preview/'+id+'.webp',sha256:'b'.repeat(64),metadata:{provenance:'generated'}})
 h.image(1,stored.r2Key,{preview:stored.blurR2Key,firstUser:'u'});h.offer(1,1)
 const engine=compile('lib/unlock-engine.ts',{'@/lib/turso':{db:h.db},'@/lib/commercial-events':h.commerce,'@/lib/photo-rights':h.rights,'@/lib/db-queries':{updateSpendState:async()=>{},rewardUserTags:async()=>{}}})
 const before=h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems
 await assert.rejects(engine.unlockOffer('u',1),/commercial_photo_services_unavailable/)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,before)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_access_grants').get().n,0)
 env.COMMERCIAL_PHOTOS_ENABLED='true';env.COMMERCIAL_PHOTO_POOL_ENABLED='false'
 await assert.rejects(engine.unlockOffer('u',1),/commercial_photo_pool_disabled/)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,before)
 env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 await engine.unlockOffer('u',1)
 const after=h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems
 assert(after<before);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_access_grants').get().n,1)
 env.COMMERCIAL_PHOTOS_ENABLED='false'
 assert.equal((await engine.unlockOffer('u',1)).canonical_replay,true)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,after)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_epochs').get().n,0)
})
test('authorized private new-generation flow can reach provider without authorizing the pool',async t=>{
 const env={...active(),COMMERCIAL_PHOTO_POOL_ENABLED:'false'},h=live(t,env),api=route(h,{commerce:h.commerce,env,providerFailure:true})
 await api.post({request_id:crypto.randomUUID(),photo_protocol:1})
 assert.equal(api.counts.provider,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_epochs').get().n,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_members').get().n,0)
})

test('exclusive gifts keep their own gate and never initialize or join the commercial pool',async()=>{
 let provider=0,stored=0
 class GiftError extends Error{}
 const generator=compile('lib/gift-photo-generator.ts',{'@/lib/constants':{getCharacterImageUrl:()=> 'https://assets.invalid/female_model.jpg'},'@/lib/gift-events':{GiftError},'@/lib/image-storage':{storeGeneratedImage:async(_url,_signal,context)=>{stored++;assert.equal(context.category,'exclusive');assert.equal(context.poolTicket,undefined);assert.equal(context.metadata.recipientUserId,'u');assert.equal(context.metadata.recipientCharacterId,1);return {r2Key:'private-photos/v1/original/gift.webp',blurR2Key:'private-photos/v1/preview/gift.webp',imageUrl:'/api/photos/content?photo_id=gift&variant=original'}}},'@/lib/operation-budget':{},'@/lib/commercial-events':{readPhotoPool:async()=>({installed:true,epoch:null}),beginPhotoPoolGeneration:()=>assert.fail('exclusive gift must not activate pool')},'@/lib/turso':{db:{}},'@/lib/photo-r2':{privatePhotoStorageReady:()=>true},'@/lib/photo-catalog':{requirePhotoSchema:async()=>{}}},{GIFT_EVENTS_ENABLED:'true',PHOTO_PRIVATE_DELIVERY_ENABLED:'true',COMMERCIAL_PHOTOS_ENABLED:'false',COMMERCIAL_PHOTO_POOL_ENABLED:'false'})
 await generator.createGiftPhotoGenerator({generate:async()=>{provider++;return {imageUrl:'https://provider.invalid/gift.webp'}}})({eventId:1,userId:'u',characterId:1,archetype:'model',gender:'female',outfitKey:'outfit_maid_sexy',outfitPrompt:'outfit'})
 assert.equal(provider,1);assert.equal(stored,1)
})

function catalogFor(h){return compile('lib/photo-catalog.ts',{'@/lib/turso':{db:h.db},'@/lib/photo-contracts':compile('lib/photo-contracts.ts'),'@/lib/photo-r2':{privatePhotoNamespace:()=> 'account/private-photos'},'@/lib/commercial-events':h.commerce})}
function content(category,metadata,hash='c'.repeat(64)){const id=crypto.randomUUID();return {id,characterKey:'female_model',category,reason:'server_generation_provenance',originalKey:'private-photos/v1/original/'+id+'.webp',previewKey:'private-photos/v1/preview/'+id+'.webp',sha256:hash,metadata}}
test('gift collision cannot adopt a reusable photo already acquired by another recipient',async t=>{
 const h=live(t),catalog=catalogFor(h),old=content('reusable',{provenance:'generated'})
 await catalog.registerPrivatePhoto(old);h.image(1,old.originalKey,{preview:old.previewKey,firstUser:'other'})
 const m=Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('other',2,'assistant','prior')").run().lastInsertRowid),tx=await h.db.transaction('write')
 await h.rights.registerPublishedPhoto(tx,{imageId:1,userId:'other',characterId:2,messageId:m,source:'generated',unlocked:true,mode:'free'});await tx.commit()
 const gift=content('exclusive',{provenance:'gift',eventId:7,recipientUserId:'u',recipientCharacterId:1,outfit:'outfit_school'})
 await assert.rejects(catalog.reusePrivatePhoto(gift),/photo_private_generation_content_conflict/)
 assert.equal(h.native.prepare('SELECT category FROM photo_assets WHERE id=?').get(old.id).category,'reusable')
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM photo_access_grants WHERE user_id='other'").get().n,1)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM photo_access_grants WHERE user_id='u'").get().n,0)
 assert.equal(await catalog.authorizedPhotoKey('other',old.id,'original'),old.originalKey)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_assets').get().n,1)
})
test('only a proven retry of the same exclusive gift, event and recipient may reuse its bytes',async t=>{
 const h=live(t),catalog=catalogFor(h),metadata={provenance:'gift',eventId:7,recipientUserId:'u',recipientCharacterId:1,outfit:'outfit_school'}
 const first=content('exclusive',metadata);await catalog.registerPrivatePhoto(first)
 assert.equal((await catalog.reusePrivatePhoto(content('exclusive',{...metadata}))).r2Key,first.originalKey)
 for(const changed of [{eventId:8},{recipientUserId:'other'},{recipientCharacterId:2},{outfit:'outfit_bunny'}])await assert.rejects(catalog.reusePrivatePhoto(content('exclusive',{...metadata,...changed})),/photo_private_generation_content_conflict/)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_assets').get().n,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_epochs').get().n,0)
})
test('new private and exclusive generations without pool authorization reject historical duplicate bytes',async t=>{
 const h=live(t),catalog=catalogFor(h);await catalog.registerPrivatePhoto(content('reusable',{provenance:'generated'}))
 for(const category of ['private','exclusive'])await assert.rejects(catalog.reusePrivatePhoto(content(category,{provenance:'generated'})),/photo_private_generation_content_conflict/)
 assert.equal(h.native.prepare('SELECT category FROM photo_assets').get().category,'reusable')
})

test('local read fixtures wait for a brief competing SQLite writer instead of returning an unrelated500',async t=>{
 const {Worker}=require('node:worker_threads'),h=live(t)
 const worker=new Worker("const{parentPort,workerData}=require('node:worker_threads');const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(workerData);d.exec('BEGIN EXCLUSIVE');parentPort.postMessage('locked');setTimeout(()=>{d.exec('COMMIT');d.close()},150)",{eval:true,workerData:h.file})
 const exited=new Promise((resolve,reject)=>{worker.once('exit',code=>code===0?resolve():reject(Error('Writer worker failed')));worker.once('error',reject)})
 await new Promise((resolve,reject)=>{worker.once('message',resolve);worker.once('error',reject)})
 let error,result
 try{result=await h.db.execute({sql:"SELECT purchased_gems FROM users WHERE telegram_id=?",args:['u']})}catch(e){error=e}
 await exited
 assert.ifError(error)
 assert.equal(result.rows[0].purchased_gems,100)
})

test('disabled pool suppresses new and recovered reminders without deleting reminder state',async t=>{
 const env=active(),h=live(t,env)
 h.image(1);h.offer(1,1);h.native.exec("UPDATE photo_offers SET created_at=unixepoch()-46800") // 13h: past the 12h reminder minimum, inside the 24h offer lifetime.
 const id=message(h),tx=await h.db.transaction('write'),photo=await h.rights.resolveCanonicalPhoto(tx,1)
 await h.commerce.commercialPublication(tx,{userId:'u',characterId:1,photoId:photo.id,imageId:1,offerId:1,messageId:id,mode:'none',unlocked:false,source:'pool',offerCreated:true})
 await h.commerce.appendCommercialEvent(tx,{key:'shown',userId:'u',characterId:1,photoId:photo.id,imageId:1,offerId:1,messageId:id,kind:'offer_shown'});await tx.commit()
 env.COMMERCIAL_PHOTO_POOL_ENABLED='false'
 assert(!(await prepare(h,{text:'hola',eligible:false})).reminder)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM commercial_reminders').get().n,0)
 env.COMMERCIAL_PHOTO_POOL_ENABLED='true'
 assert((await prepare(h,{text:'hola',eligible:false})).reminder)
 assert.equal((await h.op.activeCommercialState(h.db,'u',1)).commercial_reminders.length,1)
 env.COMMERCIAL_PHOTO_POOL_ENABLED='false'
 assert.equal((await h.op.activeCommercialState(h.db,'u',1)).commercial_reminders.length,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM commercial_reminders').get().n,1)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
})

for(const opportunity of [false,true])test('in-flight token generation completes after gate OFF; no duplicates; opportunity='+opportunity,async t=>{
 const env={...active(),COMMERCIAL_PHOTO_POOL_ENABLED:'false'},h=live(t,env)
 h.native.exec("INSERT INTO inventory_limits_activation(id,activation_key,gacha_history_watermark) VALUES(1,'synthetic-test',0);INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u','photo_token',' exact token ')")
 const selected=opportunity?(await prepare(h,{level:2})).opportunity:null
 const before={...h.native.prepare("SELECT * FROM users WHERE telegram_id='u'").get()},id=crypto.randomUUID(),requestId=crypto.randomUUID()
 const stored=await catalogFor(h).registerPrivatePhoto({id,characterKey:'female_model',category:'exclusive',reason:'server_generation_provenance',originalKey:'private-photos/v1/original/'+id+'.webp',previewKey:'private-photos/v1/preview/'+id+'.webp',sha256:'e'.repeat(64),metadata:{provenance:'generated'}})
 let signalStarted,releaseProvider
 const started=new Promise(resolve=>{signalStarted=resolve}),released=new Promise(resolve=>{releaseProvider=resolve})
 const first=route(h,{commerce:h.commerce,opportunities:h.op,env,storedImage:stored,providerGenerate:async()=>{signalStarted();await released;return {imageUrl:'https://provider.invalid/result'}}})
 const body={request_id:requestId,photo_protocol:1,...(selected?{commercial_opportunity_id:selected.id,is_direct_request:false}:{})},pending=first.post(body)
 try{
  await Promise.race([started,pending.then(async response=>{throw Error('Generation ended before provider: '+response.status+' '+JSON.stringify(await response.clone().json()))})])
  const op=h.native.prepare('SELECT * FROM inventory_operation_results').get()
  assert.equal(op.status,'pending');assert.notEqual(op.provider_started_at,null);assert.equal(op.published_at,null)
  assert.equal(h.native.prepare('SELECT COUNT(*) n FROM user_inventory').get().n,0)
  env.COMMERCIAL_PHOTOS_ENABLED='false'
  const retry=route(h,{commerce:h.commerce,opportunities:h.op,env})
  for(let i=0;i<2;i++){
   const response=await retry.post(body);assert.equal(response.status,409);assert.equal((await response.json()).error,'operation_in_progress')
   const reconciled=await retry.http.reconcileTokenImageOperation({telegramId:'u',characterId:1,requestId});assert.equal(reconciled.status,409);assert.equal(reconciled.body.error,'operation_in_progress')
  }
  assert.equal(retry.counts.provider,0);assert.equal(first.counts.provider,1);assert.equal(first.counts.storage,0)
  releaseProvider()
  const complete=await pending;assert.equal(complete.status,200);const result=await complete.json()
  const finished=h.native.prepare('SELECT * FROM inventory_operation_results').get()
  assert.equal(finished.status,'succeeded');assert.equal(finished.refunded,0);assert.notEqual(finished.published_at,null)
  for(let i=0;i<2;i++){
   const response=await retry.post(body);assert.equal(response.status,200);const replay=await response.json();assert.equal(replay.replay,true);assert.equal(replay.message_id,result.message_id)
   const reconciled=await retry.http.reconcileTokenImageOperation({telegramId:'u',characterId:1,requestId});assert.equal(reconciled.status,200);assert.equal(reconciled.body.message_id,result.message_id)
  }
  assert.equal(first.counts.provider,1);assert.equal(first.counts.storage,1);assert.equal(retry.counts.provider,0);assert.equal(retry.counts.storage,0)
  for(const table of ['inventory_operation_results','inventory_consumption_reservations','generated_images','conversation_history'])assert.equal(h.native.prepare('SELECT COUNT(*) n FROM '+table).get().n,table==='conversation_history'&&selected?2:1,table)
  if(selected){const saved=h.native.prepare('SELECT status,result_json FROM commercial_opportunities WHERE id=?').get(selected.id);assert.equal(saved.status,'published');assert.equal(JSON.parse(saved.result_json).message_id,result.message_id)}
  assert.equal(h.native.prepare('SELECT status FROM inventory_consumption_reservations').get().status,'succeeded')
  assert.equal(h.native.prepare('SELECT COUNT(*) n FROM user_inventory').get().n,0)
  assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0)
  const after=h.native.prepare("SELECT * FROM users WHERE telegram_id='u'").get();for(const key of ['gems','purchased_gems','photo_tokens'])assert.equal(after[key],before[key],key)
  assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_pool_epochs').get().n,0);assert.equal(env.COMMERCIAL_PHOTOS_ENABLED,'false')
 }finally{releaseProvider();await pending}
})
