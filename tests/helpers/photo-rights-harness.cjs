const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),ts=require('typescript'),{DatabaseSync}=require('node:sqlite')
const root=path.resolve(__dirname,'../..')
function compile(file,deps={},env={}){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,{exports,require:n=>{if(n==='@/lib/character-personalities')return require('./character-personalities.cjs');if(n==='@/lib/request-body')return require('./private-route-fixture.cjs');if(n==='@/lib/private-route')return require('./private-route-fixture.cjs');if(n==='@/lib/image-prompt')return require('./image-prompt.cjs').loadImagePrompt(deps);if(n==='@/lib/registration-referrals')return compile('lib/registration-referrals.ts',{'./constants':require('./character-catalog.cjs').constants});if(n==='@/lib/character-catalog'||n==='./character-catalog')return require('./character-catalog.cjs');if(n in deps)return deps[n];if(n==='@/lib/image-provider-admission')return compile('lib/image-provider-admission.ts',deps,env);if(n==='@/lib/onboarding')return require('./onboarding-harness.cjs').load(deps['@/lib/turso']?.db);if(n==='./constants')return require('./character-catalog.cjs').constants;if(n==='./onboarding-state')return compile('lib/onboarding-state.ts');if(n==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};if(n==='@/lib/photo-offer-validity')return compile('lib/photo-offer-validity.ts');if(n==='@/lib/photo-r2')return {checkPrivatePhotoAvailable:async()=> 'available'};if(n==='@/lib/commercial-activation')return compile('lib/commercial-activation.ts',{'@/lib/photo-r2':{privatePhotoStorageReady:()=>true},'@/lib/image-provider-factory':{createImageProvider:async()=>({})}},{COMMERCIAL_PHOTOS_ENABLED:'true',COMMERCIAL_PHOTO_POOL_ENABLED:'true',PHOTO_PRIVATE_DELIVERY_ENABLED:'true',NEXT_PUBLIC_ASSETS_BASE_URL:'https://assets.invalid',...env});throw Error('Unexpected dependency '+n)},process:{env},Buffer,URL,Response,Request,Error,AbortSignal,AbortController,console,setTimeout,clearTimeout});return exports}
// Existing enabled-path fixtures explicitly opt in; production defaults stay OFF.
const env={NEXT_PUBLIC_R2_PUBLIC_URL:'https://images.invalid',COMMERCIAL_PHOTOS_ENABLED:'true',COMMERCIAL_PHOTO_POOL_ENABLED:'true'}
function open(file){const c=new DatabaseSync(file);c.exec('PRAGMA busy_timeout=10000');return c}
function sqlAdapter(file){
 const run=(c,input)=>{const {sql,args=[]}=typeof input==='string'?{sql:input}:input;const s=c.prepare(sql);return s.columns().length?{rows:s.all(...args),rowsAffected:c.prepare('SELECT changes() c').get().c}:(()=>{const r=s.run(...args);return {rows:[],rowsAffected:r.changes,lastInsertRowid:r.lastInsertRowid}})()}
 return {async execute(input){const c=open(file);try{return run(c,input)}finally{c.close()}},async transaction(mode){const c=open(file);c.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=10000');c.exec(mode==='write'?'BEGIN IMMEDIATE':'BEGIN');let closed=false;const close=()=>{closed=true;c.close()};return {async execute(input){return run(c,input)},async commit(){c.exec('COMMIT');close()},async rollback(){if(!closed){c.exec('ROLLBACK');close()}},close(){if(!closed){c.exec('ROLLBACK');close()}}}}}
}
function modules(file,settings={}){const db=sqlAdapter(file),commerce=compile('lib/commercial-events.ts',{'node:crypto':require('node:crypto')}),contracts=compile('lib/photo-contracts.ts'),rights=compile('lib/photo-rights.ts',{'node:crypto':require('node:crypto'),'@/lib/photo-contracts':contracts,'@/lib/commercial-events':commerce},env),effects=[]
 const engine=compile('lib/unlock-engine.ts',{'@/lib/turso':{db},'@/lib/commercial-events':commerce,'@/lib/photo-rights':rights,'@/lib/db-queries':{updateSpendState:async()=>effects.push('spend'),rewardUserTags:async()=>effects.push('tags')}})
 const delivery=compile('lib/photo-pool-delivery.ts',{'@/lib/photo-rights':rights,'@/lib/photo-contracts':contracts,'@/lib/commercial-events':commerce},env)
 return {db,rights,engine,delivery,effects,commerce}
}
function room(t,{schema=true}={}){
 const temp=path.resolve(os.tmpdir());if(!temp.startsWith(root+path.sep))throw Error('TEMP must be isolated inside repository')
 const dir=fs.mkdtempSync(path.join(temp,'commercial-rights-')),file=path.join(dir,'test.sqlite'),native=open(file)
 native.exec(fs.readFileSync(path.join(root,'tests/fixtures/outfit-legacy-schema.sql'),'utf8'))
 for(const f of ['007_inventory_gift_ledger.sql','008_inventory_consumption_reservations.sql','009_inventory_operation_results.sql','012_audio_operation_details.sql',...(schema?['013_photo_catalog_rights.sql']:[])])native.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'))
 native.exec(`CREATE TABLE photo_offers(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT,image_id INTEGER,character_id INTEGER,price_gems INTEGER,source TEXT,state TEXT DEFAULT 'locked',paid_with TEXT,created_at INTEGER DEFAULT(unixepoch()),unlocked_at INTEGER,UNIQUE(user_id,image_id));
 CREATE TABLE content_tags(photo_id INTEGER,tag TEXT,PRIMARY KEY(photo_id,tag));
 CREATE TABLE subscriptions(id INTEGER PRIMARY KEY,telegram_id TEXT,status TEXT,expires_at TEXT);
 CREATE TABLE gem_ledger(id INTEGER PRIMARY KEY,user_id TEXT,delta INTEGER,kind TEXT,ref TEXT);
 CREATE TABLE gem_transactions(id INTEGER PRIMARY KEY,telegram_id TEXT,amount INTEGER,transaction_type TEXT,description TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE image_generations(id INTEGER PRIMARY KEY,telegram_id TEXT,character_id INTEGER,tag_key TEXT,model TEXT,level INTEGER,inventory_operation_id INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 INSERT INTO users(telegram_id,gems,purchased_gems,photo_tokens,photo_tokens_at) VALUES('u',100,100,2,unixepoch()),('other',100,100,2,unixepoch());
 INSERT INTO user_characters(id,telegram_id,gender,archetype,character_name) VALUES(1,'u','female','model','Luna'),(2,'other','female','model','Other'),(3,'u','male','actor','Actor');`)
 t.after(()=>{native.close();if(!path.resolve(dir).startsWith(root+path.sep))throw Error('Unsafe cleanup');fs.rmSync(dir,{recursive:true,force:true})})
 const m=modules(file)
 function image(id,key='orig/shared.webp',extra={}){native.prepare(`INSERT INTO generated_images(id,tag_key,gender,archetype,character_key,level_bucket,r2_key,blur_r2_key,status,prompt_used,first_user_id) VALUES(?,?,?,?,?,'sfw',?,?,'active',?,?)`).run(id,extra.tag||'tag',extra.gender||'female',extra.archetype||'model',extra.characterKey||'model_female',key,extra.preview||'blur/shared.webp',extra.prompt||'generic',extra.firstUser||null)}
 function offer(id,imageId,user='u',character=1,price=15){native.prepare('INSERT INTO photo_offers(id,user_id,image_id,character_id,price_gems,source) VALUES(?,?,?,?,?,?)').run(id,user,imageId,character,price,'pool')}
 return {...m,file,native,image,offer}
}
module.exports={room,modules,compile,env}
function route(h,options={}){
 const routeEnv={...env,...options.env}
 const db=h.db,exec=(sql,args=[])=>{if(sql.includes('INSERT INTO learned_triggers'))counts.legacyHeatWrites++;return db.execute({sql,args})},queryOne=async(sql,args=[])=>(await exec(sql,args)).rows[0]??null
 const operations=compile('lib/inventory-operations.ts',{'node:crypto':require('node:crypto')}),capacity=compile('lib/inventory-capacity.ts')
 const http=compile('lib/inventory-operations-http.ts',{'@/lib/inventory-operations':operations,'@/lib/inventory-capacity':capacity,'@/lib/turso':{db},'@/lib/photo-rights':h.rights,'@/lib/commercial-events':h.commerce},routeEnv)
 const counts={provider:0,storage:0,legacyHeatReads:0,legacyHeatWrites:0}
 const queries={ensureUser:async()=>queryOne("SELECT * FROM users WHERE telegram_id='u'"),getCharacter:async()=>queryOne("SELECT * FROM user_characters WHERE id=1 AND telegram_id='u'"),countUserMessages:async()=>options.userMessageCount??6,getSpendState:async()=>null,getActiveSubscription:async()=>options.vip?{}:null,getSeenR2Indices:async()=>new Set(options.fresh?[1,2,3,4]:[]),getUserTopTags:async()=>[],getTurboUserTopTags:async()=>[],markImageSeen:async()=>{},incrementPoolImageUse:async()=>{},saveContentTags:async()=>{},updateSpendState:async()=>{},insertGemTransaction:async(d,tx)=>(tx??db).execute({sql:'INSERT INTO gem_transactions(telegram_id,amount,transaction_type,description) VALUES(?,?,?,?)',args:[d.telegram_id,d.amount,d.transaction_type,d.description||'']}),insertImageGeneration:async(d,tx)=>(tx??db).execute({sql:'INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES(?,?,?,?,?)',args:[d.telegram_id,d.character_id,d.tag_key,d.model,d.level]})}
 const deps={
  'next/server':{NextResponse:{json:(body,init)=>Response.json(body,init)}},'@/lib/db-queries':queries,
  '@/lib/constants':{getCharacterFace:()=>'',getCharacterImageUrl:()=> 'https://images.invalid/reference.webp',VIP_LIMITS:{},MAX_GENERATIONS_PER_CONTEXT_PER_USER:5},
  '@/lib/image-provider-factory':{createImageProvider:async()=>({providerId:'runware',modelId:'synthetic',capabilities:{referenceImages:true,characterLora:false,architecture:'sdxl'},provider:{generate:async()=>{counts.provider++;if(options.providerGenerate)return options.providerGenerate();if(options.providerFailure)throw Error('synthetic provider failure');return {imageUrl:'https://provider.invalid/result'}}}})},
  '@/lib/image-generation-profile':{resolveImageGenerationProfile:()=>({mode:'reference'}),resolveCharacterImageIdentity:()=>({characterKey:'female_model',version:1,mode:'reference',referenceImageUrl:'https://images.invalid/reference.webp'}),isCharacterImageDeliveryEnabled:()=>true},
  '@/lib/runware-turbo-compositor':{},'@/lib/runware-turbo-pool':{},
  '@/lib/operation-budget':compile('lib/operation-budget.ts'), '@/lib/levels':compile('lib/levels.ts'),
  '@/lib/r2-upload':{r2Available:true,buildTagKey:()=> 'tag'},
  '@/lib/image-storage':{storeGeneratedImage:async()=>{counts.storage++;return options.storedImage??{r2Key:'orig/generated.webp',blurR2Key:'blur/generated.webp',imageUrl:'https://images.invalid/orig/generated.webp'}}},
  '@/lib/turso':{db,execute:exec,queryOne,query:async(sql,args)=>{if(sql.includes('learned_triggers')){counts.legacyHeatReads++;return options.learnedHeatRows??[]}return (await exec(sql,args)).rows}},
  '@/lib/photo-contracts':compile('lib/photo-contracts.ts'),'@/lib/photo-r2':{privatePhotoStorageReady:()=>true},'@/lib/photo-catalog':options.catalog??{requirePhotoSchema:async()=>{}},'@/lib/inventory-operations':operations,'@/lib/inventory-operations-http':http,'@/lib/photo-rights':h.rights,'@/lib/commercial-events':options.commerce??h.commerce,'@/lib/photo-pool-delivery':h.delivery,...(options.opportunities?{'@/lib/commercial-opportunities':options.opportunities}:{})
 }
 const endpoint=compile('app/api/generate-image/route.ts',deps,routeEnv)
 return {counts,http,maxDuration:endpoint.maxDuration,post:body=>endpoint.POST(new Request('https://local.invalid/api/generate-image',{method:'POST',headers:{'x-telegram-id-validated':'u'},body:JSON.stringify({character_id:1,recent_messages:[],is_direct_request:true,...body})}))}
}
module.exports.route=route