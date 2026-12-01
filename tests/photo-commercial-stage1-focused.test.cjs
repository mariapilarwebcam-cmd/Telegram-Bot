const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const {open,initialize}=require('./helpers/outfit-sqlite.cjs')
const root=path.resolve(__dirname,'..')
function compile(file,deps={},env={}){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,{exports,require:n=>{if(n==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs');if(n==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};if(n==='@/lib/image-prompt')return require('./helpers/image-prompt.cjs').loadImagePrompt(deps);if(n==='@/lib/character-catalog'||n==='./character-catalog')return require('./helpers/character-catalog.cjs');if(n in deps)return deps[n];if(n==='@/lib/commercial-events')return require('./helpers/commercial-disabled.cjs');if(['./visual-wardrobe','./commercial-flags','./operational-recovery-schema'].includes(n))return require('./helpers/narrative-memory-harness.cjs').loader({...deps,env})('lib/'+n.slice(2)+'.ts');throw Error('Unexpected dependency '+n)},process:{env},Buffer,URL,Response,Request,AbortSignal,Uint8Array,Blob,console,TextEncoder,URLSearchParams,crypto:require('node:crypto').webcrypto});return exports}
const migrate=db=>db.native.exec(fs.readFileSync(path.join(root,'migrations/013_photo_catalog_rights.sql'),'utf8'))
test('013 is additive, repeatable and leaves gift schema compatible',async()=>{const db=open(':memory:');try{initialize(db);const gift=compile('lib/gift-events.ts',{'node:crypto':require('node:crypto'),'./outfits':{}});const before=await gift.checkGiftSchema(db);migrate(db);migrate(db);assert.equal(before.compatible,true);assert.equal((await gift.checkGiftSchema(db)).compatible,true);}finally{db.close()}})
test('catalog classification uses provenance, keeps verified stock and quarantines ambiguous content',()=>{const {classifyHistoricalPhoto:c}=compile('lib/photo-contracts.ts');assert.equal(c({characterVerified:true,provenance:'curated_static',personalized:false}).category,'reusable');assert.equal(c({characterVerified:true,provenance:'generated',personalized:false,commercialVerified:true}).category,'reusable');assert.equal(c({characterVerified:true,provenance:'generated'}).category,'unclassified');assert.equal(c({characterVerified:true,exclusive:true}).category,'exclusive');assert.equal(c({characterVerified:true,personalized:true}).category,'private');assert.equal(c({characterVerified:false,provenance:'curated_static'}).category,'unclassified')})
test('canonical locator does not equate arbitrary URLs or drop unknown query parameters',()=>{const {historicalObjectIdentity:f}=compile('lib/photo-contracts.ts');assert.equal(f('female_model_1.jpg?v=8','photos','https://images.invalid'),f('https://images.invalid/female_model_1.jpg?v=8','photos','https://images.invalid'));assert.equal(f('https://other.invalid/a','photos','https://images.invalid'),null);assert.equal(f('orig/a.webp?secret=x','photos','https://images.invalid'),null);assert.notEqual(f('orig/a.webp','one'),f('orig/a.webp','two'));assert.equal(f('../a','one'),null)})
test('private reference parser accepts only internal photo references',()=>{const {parsePhotoReference:p}=compile('lib/photo-contracts.ts');assert.equal(p('https://public.invalid/orig/a'),null);assert.equal(p('/api/photos/content?photo_id=abc&variant=original'),null);const id='11111111-1111-4111-8111-111111111111';assert.equal(p('/api/photos/content?photo_id='+id+'&variant=original').photoId,id);assert.equal(p('/api/photos/content?photo_id='+id+'&variant=original&x=1'),null)})
function room(){const db=open(':memory:');initialize(db)
 for(const f of ['008_inventory_consumption_reservations.sql','009_inventory_operation_results.sql','012_audio_operation_details.sql'])db.native.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'))
 db.native.exec(`CREATE TABLE photo_offers(id INTEGER PRIMARY KEY,user_id TEXT,image_id INTEGER,character_id INTEGER,price_gems INTEGER,state TEXT);`)
 migrate(db)
 const contracts=compile('lib/photo-contracts.ts'),namespace='account/private-photos',r2={privatePhotoNamespace:()=>namespace}
 const catalog=compile('lib/photo-catalog.ts',{'@/lib/turso':{db},'@/lib/photo-contracts':contracts,'@/lib/photo-r2':r2})
 const id='11111111-1111-4111-8111-111111111111',originalKey='private-photos/v1/original/'+id+'.webp',previewKey='private-photos/v1/preview/separate.webp'
 const asset={id,characterKey:'female_model',category:'reusable',reason:'reviewed',originalKey,previewKey,sha256:'a'.repeat(64),metadata:{scene:'garden'}}
 return {db,catalog,contracts,id,asset,namespace}
}
test('schema fails closed when absent or partial; complete 007/008/009/012/013 is compatible',async()=>{
 const h=room();try{await h.catalog.requirePhotoSchema();h.db.native.exec('DROP TABLE photo_offer_details');await assert.rejects(h.catalog.requirePhotoSchema());}finally{h.db.close()}
})
test('same hash preserves canonical identity and never promotes private content',async()=>{
 const h=room();try{const first=await h.catalog.registerPrivatePhoto({...h.asset,category:'private'});const again=await h.catalog.registerPrivatePhoto({...h.asset,id:'22222222-2222-4222-8222-222222222222',category:'reusable',originalKey:'other',previewKey:'other-preview'});assert.equal(again.imageUrl,first.imageUrl);assert.equal(again.r2Key,h.asset.originalKey);assert.equal(h.db.native.prepare('SELECT category FROM photo_assets').get().category,'private');assert.equal(h.db.native.prepare('SELECT count(*) AS n FROM photo_assets').get().n,1)}finally{h.db.close()}
})
test('locked offer authorizes only preview; unlocked offer authorizes original for its owner',async()=>{
 const h=room();try{await h.catalog.registerPrivatePhoto(h.asset);h.db.native.prepare(`INSERT INTO generated_images(id,tag_key,archetype,gender,level_bucket,r2_key) VALUES(10,'tag','model','female','sfw',?)`).run(h.asset.originalKey);h.db.native.exec(`INSERT INTO photo_offers VALUES(1,'u',10,1,15,'locked')`)
 assert.equal(await h.catalog.authorizedPhotoKey('u',h.id,'preview'),h.asset.previewKey)
 assert.equal(await h.catalog.authorizedPhotoKey('u',h.id,'original'),null)
 assert.equal(await h.catalog.authorizedPhotoKey('other',h.id,'preview'),null)
 h.db.native.exec(`UPDATE photo_offers SET state='unlocked'`)
 assert.equal(await h.catalog.authorizedPhotoKey('u',h.id,'original'),h.asset.originalKey)
 assert.equal(await h.catalog.authorizedPhotoKey('other',h.id,'original'),null)
 h.db.native.exec(`UPDATE user_characters SET telegram_id='other' WHERE id=1`)
 assert.equal(await h.catalog.authorizedPhotoKey('u',h.id,'original'),null)
 }finally{h.db.close()}
})
test('explicit delivery grant allows replay, selection or injected chat markdown does not',async()=>{
 const h=room();try{await h.catalog.registerPrivatePhoto(h.asset)
 h.db.native.prepare(`INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant',?)`).run('![Selfie]('+h.contracts.photoReference(h.id)+')')
 assert.equal(await h.catalog.authorizedPhotoKey('u',h.id,'original'),null)
 await h.catalog.linkPhotoDelivery({imageId:10,photoId:h.id,userId:'u',unlocked:true})
 assert.equal(await h.catalog.authorizedPhotoKey('u',h.id,'original'),h.asset.originalKey)
 assert.equal(await h.catalog.authorizedPhotoKey('other',h.id,'original'),null)
 }finally{h.db.close()}
})
test('historical planning keeps verified static stock; generated rows need evidence, no writes',()=>{
 const {planHistoricalPhoto:p}=compile('lib/photo-contracts.ts'),row={id:1,gender:'female',archetype:'model',character_key:'model_female',r2_key:'female_model_1.jpg?v=8',prompt_used:'static_r2',tag_key:'r2_model_female_1_2'}
 assert.equal(p(row,{bucket:'public'}).category,'reusable');assert.equal(p(row,{bucket:'public'}).requiresPrivateCopy,true)
 assert.equal(p({...row,prompt_used:'user-custom'}, {bucket:'public'}).category,'unclassified')
 assert.equal(p({...row,character_key:'male_actor'},{bucket:'public'}).category,'unclassified')
})
function contentRoute(options={}){const downloads=[];const route=compile('app/api/photos/content/route.ts',{
 '@/lib/telegram-auth':{authenticateTelegramRequest:async r=>r.headers.get('Authorization')==='synthetic'?{ok:true,telegramId:'u'}:{ok:false,error:'No autorizado',status:401}},
 '@/lib/photo-contracts':compile('lib/photo-contracts.ts'),
 '@/lib/photo-catalog':{authorizedPhotoKey:async(user,id,variant)=>{if(options.sqlFailure)throw Error('secret SQL');return options.denied?null:'internal-'+variant}},
 '@/lib/photo-r2':{privatePhotoStorageReady:()=>!options.noStorage,getPrivatePhoto:async key=>{downloads.push(key);if(options.failure)throw Error('secret credentials');return options.missing?null:new Uint8Array(Buffer.from('RIFF1234WEBP'))}}})
 return {downloads,get:(query,auth=true)=>route.GET(new Request('https://local.invalid/api/photos/content?'+query,{headers:auth?{Authorization:'synthetic'}:{'x-telegram-id-validated':'u'}}))}}
const query='photo_id=11111111-1111-4111-8111-111111111111&variant=original'
test('content route authenticates before R2 and never trusts forged identity headers',async()=>{const h=contentRoute();assert.equal((await h.get(query,false)).status,401);assert.equal(h.downloads.length,0)})
for(const [name,options,status] of [['authorized',{},200],['other owner',{denied:true},404],['absent object',{missing:true},404],['no configuration',{noStorage:true},503],['SQL failure',{sqlFailure:true},503],['R2 failure',{failure:true},503]])test('private content '+name,async()=>{const h=contentRoute(options),r=await h.get(query);assert.equal(r.status,status);assert.match(r.headers.get('Cache-Control'),/private, no-store/);assert.equal(r.headers.get('Location'),null);if(status!==200){const text=await r.text();assert(!/secret|internal-|https:/.test(text))}})
test('content route rejects duplicate parameters and arbitrary keys before storage',async()=>{const h=contentRoute();for(const q of [query+'&photo_id=x',query+'&key=orig/a',query.replace('original','other')])assert.equal((await h.get(q)).status,400);assert.equal(h.downloads.length,0)})
test('offer metadata returns stored price, checks ownership and performs only SELECT',async()=>{
 const h=room();try{h.db.native.exec('ALTER TABLE photo_offers ADD COLUMN created_at INTEGER');await h.catalog.registerPrivatePhoto(h.asset);h.db.native.prepare(`INSERT INTO generated_images(id,tag_key,archetype,gender,level_bucket,r2_key) VALUES(10,'tag','model','female','sfw',?)`).run(h.asset.originalKey);h.db.native.exec(`INSERT INTO photo_offers(id,user_id,image_id,character_id,price_gems,state,created_at) VALUES(1,'u',10,1,15,'locked',unixepoch())`)
 const route=compile('app/api/photos/offers/route.ts',{'@/lib/turso':{db:h.db},'@/lib/photo-offer-validity':compile('lib/photo-offer-validity.ts'),'@/lib/photo-contracts':h.contracts,'@/lib/photo-rights':compile('lib/photo-rights.ts',{'node:crypto':require('node:crypto'),'@/lib/photo-contracts':h.contracts}),'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:'u'})}})
 const start=h.db.trace.length,r=await route.GET(new Request('https://local.invalid/api/photos/offers?offer_id=1'))
 assert.equal(r.status,200);const data=await r.json();assert.equal(data.price_gems,15);assert.equal(data.image_url,undefined);assert(!JSON.stringify(data).includes('private-photos/'))
 assert(h.db.trace.slice(start).every(c=>c.sql.trim().startsWith('SELECT')))
 h.db.native.exec(`UPDATE photo_offers SET user_id='other'`);assert.equal((await route.GET(new Request('https://local.invalid/api/photos/offers?offer_id=1'))).status,404)
 }finally{h.db.close()}
})
test('private storage has no public fallback and keeps original/preview keys separate',async()=>{
 const contracts=compile('lib/photo-contracts.ts'),calls=[],objects=[],crypto=require('node:crypto'),bytes=Buffer.from('RIFF1234WEBPdata')
 const sharp=()=>{const chain={webp:()=>chain,resize:()=>chain,blur:()=>chain,toBuffer:async()=>bytes};return chain}
 const storage=compile('lib/image-storage.ts',{'sharp':sharp,'node:crypto':crypto,'@/lib/r2-upload':{downloadImage:async()=>({buffer:bytes}),uploadToR2:()=>assert.fail('public upload forbidden')},
 '@/lib/photo-r2':{privatePhotoStorageReady:()=>true,putPrivatePhoto:async(key)=>objects.push(key)},
 '@/lib/photo-catalog':{requirePhotoSchema:async()=>calls.push('schema'),reusePrivatePhoto:async()=>null,registerPrivatePhoto:async a=>({imageUrl:contracts.photoReference(a.id),r2Key:a.originalKey,blurR2Key:a.previewKey})}}, {PHOTO_PRIVATE_DELIVERY_ENABLED:'true'})
 const data=await storage.storeGeneratedImage('https://provider.invalid',undefined,{characterKey:'female_model',category:'private',metadata:{}})
 assert.equal(objects.length,2);assert.notEqual(data.r2Key,data.blurR2Key);assert(contracts.parsePhotoReference(data.imageUrl));assert(!data.imageUrl.includes('https:'));assert.equal(calls.length,1)
})
test('real Telegram signatures gate photo content, signed other users cannot recover it',async()=>{
 const h=room();try{await h.catalog.registerPrivatePhoto(h.asset);await h.catalog.linkPhotoDelivery({imageId:10,photoId:h.id,userId:'12345',unlocked:true})
 const token='synthetic-photo-token',crypto=require('node:crypto'),validator=compile('lib/validate-telegram.ts',{}, {TELEGRAM_BOT_TOKEN:token}),auth=compile('lib/telegram-auth.ts',{'./validate-telegram':validator})
 const route=compile('app/api/photos/content/route.ts',{'@/lib/telegram-auth':auth,'@/lib/photo-catalog':h.catalog,'@/lib/photo-contracts':h.contracts,'@/lib/photo-r2':{privatePhotoStorageReady:()=>true,getPrivatePhoto:async()=>new Uint8Array(Buffer.from('RIFF1234WEBP'))}})
 function signed(user){const q=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:user,first_name:'Test'})});const text=[...q].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');const secret=crypto.createHmac('sha256','WebAppData').update(token).digest();q.set('hash',crypto.createHmac('sha256',secret).update(text).digest('hex'));return 'tma '+q}
 assert.equal((await route.GET(new Request('https://local.invalid/api/photos/content?'+query,{headers:{Authorization:signed(12345)}}))).status,200)
 assert.equal((await route.GET(new Request('https://local.invalid/api/photos/content?'+query,{headers:{Authorization:signed(999)}}))).status,404)
 assert.equal((await route.GET(new Request('https://local.invalid/api/photos/content?'+query,{headers:{'x-telegram-id-validated':'12345'}}))).status,401)
 }finally{h.db.close()}
})
for(const mode of ['old_client','missing_storage','missing_schema','replay'])test('generation admission '+mode+' never reaches economic/provider dependencies',async()=>{
 const file='app/api/generate-image/route.ts',source=fs.readFileSync(path.join(root,file),'utf8'),deps={}
 for(const m of source.matchAll(/from ['"]([^'"]+)['"]/g))deps[m[1]]={}
 const touched=[]
 deps['next/server']={NextResponse:{json:(body,init)=>Response.json(body,init)}}
 deps['@/lib/db-queries']={ensureUser:async()=>({}),getCharacter:async()=>({gender:'female',archetype:'model'})}
 deps['@/lib/inventory-operations']={buildRequestFingerprint:()=> 'fingerprint'}
 deps['@/lib/inventory-operations-http']={lookupTokenImageOperation:async()=>mode==='replay'?{status:200,body:{replay:true,image_url:'persisted'}}:null,prepareTokenImageOperation:()=>assert.fail('reserve forbidden')}
 deps['@/lib/photo-r2']={privatePhotoStorageReady:()=>{touched.push('storage');return mode!=='missing_storage'}}
 deps['@/lib/photo-catalog']={requirePhotoSchema:async()=>{touched.push('schema');throw Error('missing schema')}}
 const route=compile(file,deps,{PHOTO_PRIVATE_DELIVERY_ENABLED:'true'})
 const r=await route.POST(new Request('https://local.invalid/api/generate-image',{method:'POST',headers:{'x-telegram-id-validated':'u'},body:JSON.stringify({character_id:1,...(mode==='old_client'?{}:{photo_protocol:1})})}))
 assert.equal(r.status,mode==='old_client'?409:mode==='replay'?200:503)
 if(mode==='old_client'||mode==='replay')assert.equal(touched.length,0)
})
test('photo R2 requires dedicated configuration and operator private-bucket attestation',()=>{
 const env={PHOTO_R2_ACCOUNT_ID:'a'.repeat(32),PHOTO_R2_ACCESS_KEY_ID:'synthetic',PHOTO_R2_SECRET_ACCESS_KEY:'synthetic',PHOTO_R2_BUCKET_NAME:'private-photos',PHOTO_R2_PRIVATE_CONFIRMED:'true',PHOTO_R2_SHARED_BUCKET_POLICY:'private-bucket-v1',PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED:'true',R2_BUCKET_NAME:'public-images',AUDIO_R2_BUCKET_NAME:'private-audio'},deps={'@aws-sdk/client-s3':{}}
 assert.equal(compile('lib/photo-r2.ts',deps,env).privatePhotoStorageReady(),true)
 for(const key of ['PHOTO_R2_ACCOUNT_ID','PHOTO_R2_ACCESS_KEY_ID','PHOTO_R2_SECRET_ACCESS_KEY','PHOTO_R2_BUCKET_NAME','PHOTO_R2_PRIVATE_CONFIRMED','PHOTO_R2_SHARED_BUCKET_POLICY','PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED'])assert.equal(compile('lib/photo-r2.ts',deps,{...env,[key]:''}).privatePhotoStorageReady(),false)
 for(const bucket of ['public-images','private-audio'])assert.equal(compile('lib/photo-r2.ts',deps,{...env,PHOTO_R2_BUCKET_NAME:bucket}).privatePhotoStorageReady(),false)
})
test('private photo adapter bounds downloads, does not return URLs and never retries',async()=>{
 const calls=[],env={PHOTO_R2_ACCOUNT_ID:'a'.repeat(32),PHOTO_R2_ACCESS_KEY_ID:'synthetic',PHOTO_R2_SECRET_ACCESS_KEY:'synthetic',PHOTO_R2_BUCKET_NAME:'private-photos',PHOTO_R2_PRIVATE_CONFIRMED:'true',PHOTO_R2_SHARED_BUCKET_POLICY:'private-bucket-v1',PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED:'true'}
 let missing=false,oversize=false
 class Command{constructor(input){this.input=input}}
 class Client{constructor(config){assert.equal(config.maxAttempts,1);assert.equal(config.credentials.accessKeyId,'synthetic')}async send(command){calls.push(command.input);if(missing)throw Object.assign(Error('missing'),{name:'NoSuchKey'});return {ContentType:'image/webp',ContentLength:oversize?99999999:12,Body:(async function*(){yield Buffer.from('RIFF1234WEBP')})()}}destroy(){}}
 const r2=compile('lib/photo-r2.ts',{'@aws-sdk/client-s3':{S3Client:Client,GetObjectCommand:Command,PutObjectCommand:Command}},env)
 await r2.putPrivatePhoto('original',Buffer.from('RIFF1234WEBP'))
 assert.equal(calls[0].CacheControl,'private, no-store, max-age=0');assert(!('ACL' in calls[0]))
 assert.equal((await r2.getPrivatePhoto('original',new AbortController().signal)).length,12)
 missing=true;assert.equal(await r2.getPrivatePhoto('original',new AbortController().signal),null)
 missing=false;oversize=true;await assert.rejects(r2.getPrivatePhoto('original',new AbortController().signal),/invalid_photo_object/)
 assert.equal(calls.length,4)
})
test('Blob playback is authenticated read-only, rejects public URLs and invalid bytes',async()=>{
 const playback=compile('lib/photo-playback.ts',{'@/lib/photo-contracts':compile('lib/photo-contracts.ts')}),calls=[]
 // Blob is supplied explicitly to this VM below by compile's standard globals.
 await assert.rejects(playback.loadAuthorizedPhoto('https://public.invalid/orig/a',()=>assert.fail('no public fetch'),new AbortController().signal),/invalid_photo_reference/)
 await assert.rejects(playback.loadAuthorizedPhoto('/api/photos/content?'+query,async(url,init)=>{calls.push(init);if(init.method==='POST')return Response.json({error:'missing_endpoint'},{status:404});return new Response('not a webp',{headers:{'Content-Type':'image/webp'}})},new AbortController().signal),/invalid_photo/)
 assert.equal(calls[0].method,'POST');assert.equal(calls[1].method,'GET');assert.equal(calls[1].redirect,'error');assert.equal(calls[1].cache,'no-store')
})
test('pool readers keep legacy stock when disabled and select only private verified reusable stock when enabled',async()=>{
 const h=room();try{await h.catalog.registerPrivatePhoto(h.asset)
 h.db.native.exec(`CREATE TABLE pool_image_views(pool_image_id INTEGER,telegram_id TEXT)`)
 const insert=h.db.native.prepare(`INSERT INTO generated_images(id,tag_key,archetype,gender,level_bucket,r2_key,status,character_key,max_level) VALUES(?,'tag','model','female','sfw',?,'active','model_female',2)`)
 insert.run(10,h.asset.originalKey);insert.run(11,'orig/public.webp')
 const source=fs.readFileSync(path.join(root,'lib/db-queries.ts'),'utf8'),deps={}
 for(const m of source.matchAll(/from ['"]([^'"]+)['"]/g))deps[m[1]]={}
 deps['./turso']={queryOne:async(sql,args)=>(await h.db.execute({sql,args})).rows[0]??null}
 const legacy=compile('lib/db-queries.ts',deps),privateReader=compile('lib/db-queries.ts',deps,{PHOTO_PRIVATE_DELIVERY_ENABLED:'true',PHOTO_R2_ACCOUNT_ID:'account',PHOTO_R2_BUCKET_NAME:'private-photos'})
 assert.equal((await legacy.getAvailablePoolImage('tag','u')).id,11)
 assert.equal((await privateReader.getAvailablePoolImage('tag','u')).id,10)
 h.db.native.exec(`UPDATE photo_assets SET category='private'`);assert.equal(await privateReader.getAvailablePoolImage('tag','u'),null)
 h.db.native.exec(`UPDATE photo_assets SET category='reusable',storage_namespace='other/bucket'`);assert.equal(await privateReader.getAvailablePoolImage('tag','u'),null)
 assert.equal((await legacy.getAvailablePoolImage('tag','u')).id,11)
 }finally{h.db.close()}
})
test('acquired private Blob can be loaded repeatedly without any economic POST',async()=>{
 const {loadAuthorizedPhoto}=compile('lib/photo-playback.ts',{'@/lib/photo-contracts':compile('lib/photo-contracts.ts')});const methods=[]
 for(let i=0;i<2;i++){const blob=await loadAuthorizedPhoto('/api/photos/content?'+query,async(url,init)=>{methods.push(init.method);if(init.method==='POST')return Response.json({error:'missing_endpoint'},{status:404});return new Response(Buffer.from('RIFF1234WEBP'),{headers:{'Content-Type':'image/webp'}})},new AbortController().signal);assert.equal(blob.type,'image/webp');assert.equal(blob.size,12)}
 assert.equal(methods.join(','),'POST,GET,POST,GET')
})
test('published S32 private result authorizes only its signed owner and consistent message',async()=>{
 const h=room();try{await h.catalog.registerPrivatePhoto(h.asset)
 h.db.native.prepare(`INSERT INTO generated_images(id,tag_key,archetype,gender,level_bucket,r2_key) VALUES(10,'tag','model','female','sfw',?)`).run(h.asset.originalKey)
 h.db.native.exec(`INSERT INTO conversation_history(id,telegram_id,character_id,role,content) VALUES(100,'u',1,'assistant','photo')`)
 h.db.native.prepare(`INSERT INTO inventory_operation_results(user_id,operation_kind,operation_key,operation_source,character_id,request_fingerprint,status,published_at,r2_key,image_id,message_id,locked) VALUES('u','image','request','client',1,'fingerprint','succeeded',1,?,10,100,0)`).run(h.asset.originalKey)
 assert.equal(await h.catalog.authorizedPhotoKey('u',h.id,'original'),h.asset.originalKey)
 assert.equal(await h.catalog.authorizedPhotoKey('other',h.id,'original'),null)
 h.db.native.exec(`UPDATE conversation_history SET telegram_id='other' WHERE id=100`)
 assert.equal(await h.catalog.authorizedPhotoKey('u',h.id,'original'),null)
 }finally{h.db.close()}
})
test('conflicting alias never overwrites history or creates a new access grant',async()=>{
 const h=room();try{await h.catalog.registerPrivatePhoto(h.asset);await h.catalog.linkPhotoDelivery({imageId:10,photoId:h.id,userId:'u',unlocked:false})
 await h.catalog.registerPrivatePhoto({...h.asset,id:'22222222-2222-4222-8222-222222222222',sha256:'b'.repeat(64),originalKey:'different',previewKey:'different-preview'})
 await assert.rejects(h.catalog.linkPhotoDelivery({imageId:10,photoId:'22222222-2222-4222-8222-222222222222',userId:'u',unlocked:true}),/photo_alias_conflict/)
 assert.equal(h.db.native.prepare('SELECT count(*) AS n FROM photo_access_grants').get().n,0)
 assert.equal(h.db.native.prepare('SELECT photo_id FROM photo_asset_aliases').get().photo_id,h.id)
 }finally{h.db.close()}
})
test('private replay keeps internal references even when activation is later disabled',()=>{
 const http=compile('lib/inventory-operations-http.ts',{'@/lib/turso':{},'@/lib/inventory-capacity':{},'@/lib/inventory-operations':{}})
 const url='/api/photos/content?'+query,op={status:'succeeded',operation_kind:'image',image_url:url,r2_key:'private-photos/v1/original/hidden.webp',blur_r2_key:'unrelated-preview',message_id:1,offer_id:2,locked:0}
 assert.equal(http.replayForOperation(op).body.image_url,url)
 assert.equal(http.replayForOperation({...op,locked:1}).body.blur_url,url.replace('original','preview'))
})
test('request coordinator marks protocol, closes only certain preflight rejection, preserves ambiguous operation across rollback',async()=>{
 const {requestImage}=compile('lib/image-request-client.ts'),map=new Map(),calls=[],storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
 const base={scope:'commercial-stage1',body:{character_id:1},storage,uuid:()=> '11111111-1111-4111-8111-111111111111'}
 const r=await requestImage({...base,send:async(url,init)=>{calls.push({url,body:JSON.parse(init.body)});return Response.json({error:'photo_storage_unavailable'},{status:503})}})
 assert.equal(r.status,503);assert.equal(map.size,0);assert.equal(calls[0].body.photo_protocol,1)
 await requestImage({...base,send:async(url,init)=>{calls.push({url,body:JSON.parse(init.body)});return new Response('ambiguous',{status:502})}})
 assert.equal(map.size,1);const pending=[...map.values()][0]
 await requestImage({...base,send:async(url,init)=>{calls.push({url,body:JSON.parse(init.body)});return Response.json({error:'not_found'},{status:404})}})
 assert.equal(calls.at(-1).url,'/api/image-operations/reconcile');assert.equal([...map.values()][0],pending)
 assert.equal(calls.filter(c=>c.url==='/api/generate-image').length,2)
})
test('same content attributed to another character is quarantined rather than shared or merged',async()=>{
 const h=room();try{await h.catalog.registerPrivatePhoto(h.asset)
 await assert.rejects(h.catalog.registerPrivatePhoto({...h.asset,id:'22222222-2222-4222-8222-222222222222',characterKey:'male_actor',originalKey:'other',previewKey:'other-preview'}),/photo_identity_conflict/)
 assert.equal(h.db.native.prepare('SELECT count(*) AS n FROM photo_assets').get().n,1)
 }finally{h.db.close()}
})