'use strict'
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite')
const base=require('./multimedia-existing-fixture.cjs')
function fixture(t,{seed=false,providerMissing=false}={}){
 const h=base.fixture(t,{seed});h.native.exec("CREATE TABLE IF NOT EXISTS spend_state(user_id TEXT PRIMARY KEY,gems_spent_24h INTEGER DEFAULT 0,level TEXT,last_updated INTEGER,rest_until INTEGER)")
 const env={COMMERCIAL_PHOTOS_ENABLED:'true',COMMERCIAL_PHOTO_POOL_ENABLED:'false',PHOTO_PRIVATE_DELIVERY_ENABLED:'true',MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true',IMAGE_LEGACY_OPERATIONS_ENABLED:'true',PHOTO_R2_ACCOUNT_ID:'account',PHOTO_R2_BUCKET_NAME:'private-photos'},clock={offset:0},cache={},objects=new Map(),calls={generate:0,store:0,recover:0,factory:0}
 if(seed){objects.set(base.KEY,base.original);objects.set(base.BLUR,base.preview);h.native.exec("UPDATE generated_images SET max_level=1,tag_key='synthetic-tag' WHERE id=10")}
 const open=()=>{const c=new DatabaseSync(h.file);c.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=10000');c.function('unixepoch',()=>Math.floor(Date.now()/1000)+clock.offset);return c}
 const run=(c,input)=>{const {sql,args=[]}=typeof input==='string'?{sql:input}:input,s=c.prepare(sql);if(s.columns().length)return {rows:s.all(...args),rowsAffected:c.prepare('SELECT changes() n').get().n};const r=s.run(...args);return {rows:[],rowsAffected:r.changes,lastInsertRowid:r.lastInsertRowid}}
 const db={async execute(input){const c=open();try{return run(c,input)}finally{c.close()}},async transaction(){const c=open();c.exec('BEGIN IMMEDIATE');let closed=false;return {execute:async i=>run(c,i),async commit(){c.exec('COMMIT');c.close();closed=true},async rollback(){if(!closed){c.exec('ROLLBACK');c.close();closed=true}},close(){if(!closed){c.close();closed=true}}}}}
 const activation={commercialPhotosEnabled:()=>env.COMMERCIAL_PHOTOS_ENABLED==='true',commercialPhotoPoolEnabled:()=>env.COMMERCIAL_PHOTO_POOL_ENABLED==='true',commercialPhotoStorageReady:async()=>true,commercialPhotoGenerationReady:async()=>!providerMissing}
 const photoR2={privatePhotoNamespace:()=>base.namespace,privatePhotoStorageReady:()=>true,getPrivatePhoto:async k=>objects.get(k)||null,validPhotoBytes:b=>b.length>=12&&Buffer.from(b.subarray(0,4)).toString()==='RIFF'}
 const storage={async storeGeneratedImage(url,signal,context,options){calls.store++;const id=crypto.randomUUID(),previewId=crypto.randomUUID(),original=Buffer.from('RIFF0000WEBP'+id),preview=Buffer.from('RIFF0000WEBP'+previewId),key='private-photos/v1/original/'+id+'.webp',previewKey='private-photos/v1/preview/'+previewId+'.webp'
  const catalog={id,characterKey:context.characterKey,category:context.category,reason:'server_generation_provenance',originalKey:key,previewKey,sha256:base.sha(original),metadata:context.metadata,...(context.poolTicket?{poolTicket:context.poolTicket}:{})}
  const manifest={key,previewKey,sha256:base.sha(original),bytes:original.length,previewSha256:base.sha(preview),previewBytes:preview.length,catalog};await options.onPrepared(manifest);objects.set(key,original);objects.set(previewKey,preview)
  const r=await read('lib/photo-catalog.ts').registerPrivatePhoto(catalog);return {...r,manifest}
 },async recoverStoredGeneratedImage(m,s){calls.recover++;return read('lib/image-storage.ts',true).recoverStoredGeneratedImage(m,s)}}
 function read(file,actualStorage=false){const cacheKey=file+(actualStorage?':actual':'');if(cache[cacheKey])return cache[cacheKey];const exports={};cache[cacheKey]=exports;const code=ts.transpileModule(fs.readFileSync(path.join(base.root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText
  vm.runInNewContext(code,{exports,Buffer,Uint8Array,URL,Response,Request,AbortSignal,AbortController,process:{env},console,setTimeout,clearTimeout,fetch(){throw Error('Network forbidden')},require(id){if(id==='@/lib/private-route')return require('./private-route-fixture.cjs');if(id==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};
   if(id==='node:crypto')return crypto;if(id==='sharp')return ()=>{throw Error('Real sharp forbidden in adapter fixture')}
   if(id==='@/lib/turso')return {db};if(id==='@/lib/commercial-activation'||id==='./commercial-activation')return activation
   if(id==='@/lib/photo-r2'||id==='./photo-r2')return photoR2
   if(id==='@/lib/image-storage')return storage
   if(id==='@/lib/r2-upload')return {buildTagKey:()=> 'synthetic-tag'}
   if(id==='@/lib/image-provider-factory')return {createImageProvider:async()=>{calls.factory++;if(providerMissing)throw Error('synthetic provider unavailable');return ({providerId:'runware',modelId:'synthetic',provider:{generate:async input=>{calls.generate++;await input.attempt?.onReference('synthetic-task-'+calls.generate);return {imageUrl:'https://provider.invalid/synthetic'}}}})}}
   if(id==='@/lib/constants')return {getCharacterFace:()=> '',getCharacterImageUrl:()=> 'https://assets.invalid/avatar.webp',MAX_GENERATIONS_PER_CONTEXT_PER_USER:10}
   if(id==='@/lib/image-generation-profile')return {resolveImageGenerationProfile:()=>({mode:'legacy'}),isCharacterImageDeliveryEnabled:()=>true,resolveCharacterImageIdentity:()=>({mode:'reference',version:1,characterKey:'female_model'})}
   if(id==='@/lib/character-catalog'||id==='./character-catalog')return require('./character-catalog.cjs')
   if(id.startsWith('@/'))return read(id.slice(2)+'.ts');if(id.startsWith('.'))return read(path.posix.normalize(path.posix.join(path.posix.dirname(file),id+'.ts')))
   throw Error('Unexpected dependency '+id)
  }},{filename:file});return exports
 }
 const api=read('lib/image-operation-adapter.ts')
 function input(extra={}){return {owner:'u',characterId:1,requestId:crypto.randomUUID(),fingerprint:crypto.randomUUID(),body:{photo_protocol:1,is_direct_request:true},recent:[],userHint:'',signal:new AbortController().signal,deadlineAt:Date.now()+60000,...extra}}
 const diagnostic=()=>({operation:h.native.prepare('SELECT * FROM inventory_operation_results ORDER BY id DESC LIMIT 1').get(),detail:h.native.prepare('SELECT * FROM multimedia_operation_details ORDER BY operation_id DESC LIMIT 1').get(),calls})
 return {...h,db,env,clock,calls,objects,api,input,diagnostic,opportunities:read('lib/commercial-opportunities.ts'),events:read('lib/image-commercial-events.ts'),multimedia:read('lib/multimedia-operations.ts'),commerce:read('lib/commercial-events.ts'),inventory:read('lib/inventory-operations.ts')}
}
module.exports={fixture}
