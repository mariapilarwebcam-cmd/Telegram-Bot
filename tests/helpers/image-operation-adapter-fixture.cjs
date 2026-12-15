'use strict'
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite')
const base=require('./multimedia-existing-fixture.cjs')
const {dualModeStyle}=require('./narrative-memory-harness.cjs')
function fixture(t,{seed=false,providerMissing=false,provider='runware',identityLora=false,f=false,launch=false}={}){
 const h=base.fixture(t,{seed});
 if(!h.native.prepare("SELECT name FROM sqlite_schema WHERE name='narrative_memories'").get()){if(!h.native.prepare("SELECT name FROM sqlite_schema WHERE name='chat_operations'").get())h.native.exec(fs.readFileSync(path.join(base.root,'migrations/018_chat_operations.sql'),'utf8'));h.native.exec(fs.readFileSync(path.join(base.root,'migrations/029_narrative_memory.sql'),'utf8'))}
h.native.exec("CREATE TABLE IF NOT EXISTS spend_state(user_id TEXT PRIMARY KEY,gems_spent_24h INTEGER DEFAULT 0,level TEXT,last_updated INTEGER,rest_until INTEGER)")
 const env={IMAGE_PROVIDER:provider,COMMERCIAL_PHOTOS_ENABLED:'true',COMMERCIAL_PHOTO_POOL_ENABLED:'false',PHOTO_PRIVATE_DELIVERY_ENABLED:'true',MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true',IMAGE_LEGACY_OPERATIONS_ENABLED:'true',PHOTO_R2_ACCOUNT_ID:'account',PHOTO_R2_BUCKET_NAME:'private-photos'},clock={offset:0},cache={},objects=new Map(),calls={generate:0,store:0,recover:0,factory:0}
 if(seed){objects.set(base.KEY,base.original);objects.set(base.BLUR,base.preview);h.native.exec("UPDATE generated_images SET max_level=1,tag_key='synthetic-tag' WHERE id=10")}
 const open=()=>{const c=new DatabaseSync(h.file);c.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=10000');c.function('unixepoch',()=>Math.floor(Date.now()/1000)+clock.offset);return c}
 const run=(c,input)=>{const {sql,args=[]}=typeof input==='string'?{sql:input}:input,s=c.prepare(sql);if(s.columns().length)return {rows:s.all(...args),rowsAffected:c.prepare('SELECT changes() n').get().n};const r=s.run(...args);return {rows:[],rowsAffected:r.changes,lastInsertRowid:r.lastInsertRowid}}
 const scope=new (require('node:async_hooks').AsyncLocalStorage)(),owners=new Map(),controls={factoryHook:null,afterReserve:null,startCommitHook:null,failStart:false,commitAt:0,commitBefore:false,commits:0,model:'synthetic',profile:{version:1,architecture:'z_image_turbo',model:'synthetic-turbo',identity:{model:'synthetic-identity',trigger:'syntheticchar',weight:1},steps:8,CFGScale:1,width:1024,height:1024,appearance:'synthetic adult character'}}
 let tail=Promise.resolve()
 const active=()=>owners.get(scope.getStore())||0
 const db={async execute(input){const c=open();try{return run(c,input)}finally{c.close()}},async transaction(mode='write'){
  const owner=scope.getStore(),previous=tail;let release;tail=new Promise(r=>release=r);await previous
  const c=open();c.exec(mode==='read'?'BEGIN':'BEGIN IMMEDIATE');owners.set(owner,(owners.get(owner)||0)+1)
  let closed=false,reserved=false,starting=false
  const close=()=>{if(!closed){closed=true;c.close();owners.set(owner,owners.get(owner)-1);release()}}
  return {execute:async input=>{if(typeof input==='string')input={sql:input};if(input.sql.includes('INSERT INTO multimedia_operation_details'))reserved=true;if(input.sql.includes('provider_started_at = unixepoch()'))starting=true;if(controls.failStart&&input.sql.includes('provider_started_at = unixepoch()'))throw Error('synthetic_start_failure');return run(c,input)},
   async commit(){if(starting&&controls.startCommitHook)await controls.startCommitHook();const fail=++controls.commits===controls.commitAt;if(fail&&controls.commitBefore)throw Error('synthetic_commit_failure');c.exec('COMMIT');close();if(reserved&&controls.afterReserve)await controls.afterReserve();if(fail)throw Error('synthetic_lost_commit')},
   async rollback(){if(!closed){try{c.exec('ROLLBACK')}finally{close()}}},close}
 }}
 const activation={commercialPhotosEnabled:()=>env.COMMERCIAL_PHOTOS_ENABLED==='true',commercialPhotoPoolEnabled:()=>env.COMMERCIAL_PHOTO_POOL_ENABLED==='true',commercialPhotoStorageReady:async()=>true,commercialPhotoGenerationReady:async()=>{if(active())throw Error('readiness_inside_transaction');return !providerMissing}}
 const photoR2={privatePhotoNamespace:()=>base.namespace,privatePhotoStorageReady:()=>true,getPrivatePhoto:async k=>{await controls.beforePhotoRead?.();return objects.get(k)||null},validPhotoBytes:b=>b.length>=12&&Buffer.from(b.subarray(0,4)).toString()==='RIFF'}
 const storage={async storeGeneratedImage(url,signal,context,options){calls.store++;require('node:assert/strict').equal(options?.providerId,context.metadata.provider);(calls.storageProviders??=[]).push(options.providerId);if(controls.downloadError)throw Error(controls.downloadError);const id=context.poolTicket?.generationId??crypto.randomUUID(),previewId=context.poolTicket?.previewId??crypto.randomUUID(),original=Buffer.from('RIFF0000WEBP'+id),preview=Buffer.from('RIFF0000WEBP'+previewId),key='private-photos/v1/original/'+id+'.webp',previewKey='private-photos/v1/preview/'+previewId+'.webp'
  const catalog={id,characterKey:context.characterKey,category:context.category,reason:'server_generation_provenance',originalKey:key,previewKey,sha256:base.sha(original),metadata:context.metadata,...(context.poolTicket?{poolTicket:context.poolTicket}:{})}
  const manifest={key,previewKey,sha256:base.sha(original),bytes:original.length,previewSha256:base.sha(preview),previewBytes:preview.length,catalog};await options.onPrepared(manifest);objects.set(key,original);objects.set(previewKey,preview)
  const r=await read('lib/photo-catalog.ts').registerPrivatePhoto(catalog);return {...r,manifest}
 },async recoverStoredGeneratedImage(m,s){calls.recover++;return read('lib/image-storage.ts',true).recoverStoredGeneratedImage(m,s)}}
 function read(file,actualStorage=false){const cacheKey=file+(actualStorage?':actual':'');if(cache[cacheKey])return cache[cacheKey];const exports={};cache[cacheKey]=exports;const source=fs.readFileSync(path.join(base.root,file),'utf8').replace(file==='lib/commercial-context.ts'&&f?'COMMERCIAL_INTELLIGENCE_ENABLED=false':'__NO_GATE_OVERRIDE__','COMMERCIAL_INTELLIGENCE_ENABLED=true');const instrumented=file==='lib/image-operation-adapter.ts'?source.replace('const responseError=(e:unknown)=>{','const responseError=(e:unknown)=>{ __adapterError(e);'):source;const code=ts.transpileModule(instrumented,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText
  vm.runInNewContext(code,{exports,__adapterError:e=>{calls.error=String(e?.stack??e)},TextEncoder,structuredClone,Buffer,Uint8Array,URL,Response,Request,Error,AbortSignal,AbortController,process:{env},console,setTimeout,clearTimeout,fetch(){throw Error('Network forbidden')},require(id){if(id==='@/lib/private-route')return require('./private-route-fixture.cjs');if(id==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};
   if(id==='./audio-r2')return {privateAudioStorageReady:()=>false};if(id==='./ai')return {assertDurableAudioProvidersReady(){}};
   if(id==='./conversation-style')return launch?require('./narrative-memory-harness.cjs').loader()('lib/conversation-style.ts'):dualModeStyle
   if(id==='node:crypto')return crypto;if(id==='sharp')return ()=>{throw Error('Real sharp forbidden in adapter fixture')}
   if(id==='@/lib/turso')return {db};if(id==='@/lib/commercial-activation'||id==='./commercial-activation')return activation
   if(id==='@/lib/photo-r2'||id==='./photo-r2')return photoR2
   if(id==='@/lib/image-storage')return storage
   if(id==='@/lib/r2-upload')return {buildTagKey:()=> 'synthetic-tag'}
   if(id==='@/lib/image-provider-factory')return {createImageProvider:async()=>{
    if(active())throw Error('factory_inside_transaction');calls.factory++;await controls.factoryHook?.(calls.factory)
    if(providerMissing)throw Error('synthetic provider unavailable')
    const identity=identityLora?{mode:'identity_lora',providerId:'runware',characterKey:'female_model',profile:JSON.parse(JSON.stringify(controls.profile))}:undefined
    const providerId=identity?'runware':env.IMAGE_PROVIDER,instance=calls.factory
    return {providerId,modelId:identity?identity.profile.model:controls.model,capabilities:{referenceImages:true,characterLora:!!identity,architecture:identity?'z_image_turbo':providerId==='wiro'?'seedream':'sdxl'},...(identity?{identityProfile:identity}:{}),
     provider:{...(controls.referenceContract?{referenceContract:controls.referenceContract}:{}),generate:async input=>{if(active())throw Error('provider_inside_transaction');calls.generate++;calls.usedInput=input;calls.usedInstance=instance;await input.attempt?.onReference('synthetic-task-'+calls.generate);return {imageUrl:'https://provider.invalid/synthetic'}}}}
   }}
   if(id==='@/lib/constants')return {getCharacterFace:()=> '',getCharacterImageUrl:()=> 'https://assets.invalid/avatar.webp',MAX_GENERATIONS_PER_CONTEXT_PER_USER:10}
   if(id==='@/lib/image-generation-profile')return {resolveImageGenerationProfile:()=>identityLora?{mode:'identity_lora',providerId:'runware',characterKey:'female_model',profile:JSON.parse(JSON.stringify(controls.profile))}:{mode:'legacy',providerId:env.IMAGE_PROVIDER},isCharacterImageDeliveryEnabled:()=>true,resolveCharacterImageIdentity:()=>({mode:'reference',version:1,characterKey:'female_model'})}
   if(id==='@/lib/character-catalog'||id==='./character-catalog')return require('./character-catalog.cjs')
   if(id.startsWith('@/'))return read(id.slice(2)+'.ts');if(id.startsWith('.'))return read(path.posix.normalize(path.posix.join(path.posix.dirname(file),id+'.ts')))
   throw Error('Unexpected dependency '+id)
  }},{filename:file});return exports
 }
 const api=read('lib/image-operation-adapter.ts')
 for(const key of ['dispatchProtectedImage','reconcileProtectedImage']){const original=api[key];api[key]=(...args)=>scope.run(crypto.randomUUID(),()=>original(...args))}
 function input(extra={}){return {owner:'u',characterId:1,requestId:crypto.randomUUID(),fingerprint:crypto.randomUUID(),body:{photo_protocol:1,is_direct_request:true},recent:[],userHint:'',signal:new AbortController().signal,deadlineAt:Date.now()+60000,...extra}}
 const diagnostic=()=>({operation:h.native.prepare('SELECT * FROM inventory_operation_results ORDER BY id DESC LIMIT 1').get(),detail:h.native.prepare('SELECT * FROM multimedia_operation_details ORDER BY operation_id DESC LIMIT 1').get(),calls})
 return {...h,db,env,clock,calls,objects,api,input,diagnostic,opportunities:read('lib/commercial-opportunities.ts'),events:read('lib/image-commercial-events.ts'),multimedia:read('lib/multimedia-operations.ts'),commerce:read('lib/commercial-events.ts'),inventory:read('lib/inventory-operations.ts'),controls,activeTransactions:active}
}
module.exports={fixture}
