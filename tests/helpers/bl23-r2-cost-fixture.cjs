'use strict'
// Synthetic transport accounting; production modules are compiled without rewriting their logic.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto'),ts=require('typescript')
const root=path.resolve(__dirname,'../..'),{room}=require('./photo-rights-harness.cjs')
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
function barrier(count){const entered=deferred(),released=deferred();let arrivals=0;return {entered:entered.promise,release:released.resolve,async arrive(){arrivals++;assert(arrivals<=count);if(arrivals===count)entered.resolve();await released.promise}}}
function transport(){
 const objects=new Map(),controls={},counters={};
 function reset(){for(const k of Object.keys(counters))delete counters[k];Object.assign(counters,{PUT:0,GET:0,HEAD:0,LIST:0,DELETE:0,acceptedPUT:0,acceptedGET:0,confirmedPUT:0,putBytesAttempted:0,putBytesAccepted:0,getBytes:0,authorizationQueries:0,sqlQueries:0,descriptorPOST:0,clientBytes:0,providerCalls:0,providerDownloadBytes:0,sdkRetries:0})}reset()
 async function send(op,input,signal){
  assert(['PUT','GET','HEAD'].includes(op),'Unexpected remote operation');counters[op]++;signal?.throwIfAborted()
  if(op==='PUT'){
   const data=Buffer.from(input.Body);counters.putBytesAttempted+=data.length
   await controls.beforePut?.(input.Key)
   signal?.throwIfAborted()
   if(controls.rejectPut?.(input.Key))throw Error('synthetic_confirmed_put_rejection')
   objects.set(input.Key,{data:Buffer.from(data),type:input.ContentType});counters.acceptedPUT++;counters.putBytesAccepted+=data.length
   if(controls.losePutAck?.(input.Key))throw Error('synthetic_put_acknowledgement_lost')
   counters.confirmedPUT++;return {}
  }
  await controls.beforeGet?.(input.Key);signal?.throwIfAborted()
  const object=objects.get(input.Key);if(!object){const e=Error('synthetic_missing');e.name='NoSuchKey';e.$metadata={httpStatusCode:404};throw e}
  if(op==='HEAD')return {ContentType:object.type,ContentLength:object.data.length}
  counters.acceptedGET++
  const data=Buffer.from(object.data)
  const body={async *[Symbol.asyncIterator](){signal?.throwIfAborted();counters.getBytes+=data.length;yield data},destroy(){}}
  return {Body:body,ContentType:object.type,ContentLength:data.length}
 }
 class S3Client{constructor(config){assert.equal(config.maxAttempts,1,'Private transport must retain bounded SDK attempts')}send(command,options={}){return send(command.op,command.input,options.abortSignal)}destroy(){}}
 const command=op=>class{constructor(input){this.input=input;this.op=op}}
 return {objects,controls,counters,reset,send,aws:{S3Client,PutObjectCommand:command('PUT'),GetObjectCommand:command('GET'),HeadObjectCommand:command('HEAD')},snapshot(){return {...counters,storedObjects:objects.size,storedBytes:[...objects.values()].reduce((n,o)=>n+o.data.length,0)}}}
}
function loader(overrides={},environment={}){
 const cache=new Map()
 function load(file){if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports)
  const code=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText
  vm.runInNewContext(code,{exports,process:{env:environment},Buffer,Uint8Array,ArrayBuffer,URL,URLSearchParams,Request,Response,Headers,Blob,TextEncoder,TextDecoder,ReadableStream,AbortSignal,AbortController,Error,Date,Map,Set,WeakMap,crypto:crypto.webcrypto,setTimeout,clearTimeout,atob,console:{log(){},warn(){},error(){}},fetch(){assert.fail('External network forbidden')},require(id){
   if(Object.hasOwn(overrides,id))return overrides[id]
   if(id==='node:crypto')return crypto
   if(id==='@smithy/signature-v4')return require('@smithy/signature-v4')
   if(id==='@/lib/private-route')return require('./private-route-fixture.cjs')
   if(id==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})}
   if(id==='next/server')return {NextResponse:{json:(b,i)=>Response.json(b,i)}}
   if(id.startsWith('@/'))return load(id.slice(2)+'.ts')
   if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(file),id+'.ts')))
   throw Error('Unexpected fixture dependency '+id)
  }},{filename:file});return exports
 }return load
}
function photoRoom(t){
 const h=room(t),r2=transport(),control={};let tail=Promise.resolve()
 // Serialize real SQLite writes; barriers are outside DB transactions.
 const countQuery=i=>{r2.counters.sqlQueries++;const sql=typeof i==='string'?i:i.sql;if(/SELECT a\.original_key,a\.preview_key FROM photo_assets a/.test(sql))r2.counters.authorizationQueries++};
 const db={execute:i=>{countQuery(i);return h.db.execute(i)},async transaction(mode){const prior=tail;let release;tail=new Promise(r=>release=r);await prior;let tx;try{tx=await h.db.transaction(mode)}catch(e){release();throw e}let done=false,registration=false;const finish=()=>{if(!done){done=true;release()}};return {async execute(i){countQuery(i);if(typeof i==='object'&&i.sql.includes('INSERT INTO photo_assets'))registration=true;return tx.execute(i)},async commit(){await tx.commit();finish();if(registration&&control.loseCatalogAck){control.loseCatalogAck=false;throw Error('synthetic_catalog_commit_ack_lost')}},async rollback(){try{await tx.rollback()}finally{finish()}}}}}
 h.native.exec('CREATE TABLE bl23_b1_manifests(id INTEGER PRIMARY KEY AUTOINCREMENT,body TEXT NOT NULL)')
 const env={PHOTO_PRIVATE_DELIVERY_ENABLED:'true',PHOTO_R2_PRIVATE_CONFIRMED:'true',PHOTO_R2_SHARED_BUCKET_POLICY:'private-bucket-v1',PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED:'true',PHOTO_R2_ACCOUNT_ID:'a'.repeat(32),PHOTO_R2_ACCESS_KEY_ID:'synthetic',PHOTO_R2_SECRET_ACCESS_KEY:'synthetic',PHOTO_R2_BUCKET_NAME:'synthetic-private'}
 let raw
 const load=loader({'@/lib/turso':{db},'@aws-sdk/client-s3':r2.aws,sharp:require('sharp'),'@/lib/image-download':{downloadRunwareImage:async()=>{r2.counters.providerDownloadBytes+=raw.length;return {buffer:raw}}},'@/lib/telegram-auth':{authenticateTelegramRequest:async request=>{const id=request.headers.get('Authorization');return id?{ok:true,telegramId:id}:{ok:false,status:401,error:'unauthorized'}}}},env)
 const storage=load('lib/image-storage.ts'),catalog=load('lib/photo-catalog.ts'),contracts=load('lib/photo-contracts.ts'),playback=load('lib/photo-playback.ts')
 const prepare=async manifest=>{h.native.prepare('INSERT INTO bl23_b1_manifests(body)VALUES(?)').run(JSON.stringify(manifest))}
 const context={characterKey:'female_model',category:'private',metadata:{provenance:'generated'}}
 const economy=()=>JSON.stringify({users:h.native.prepare('SELECT telegram_id,gems,purchased_gems FROM users ORDER BY telegram_id').all(),inventory:h.native.prepare('SELECT * FROM user_inventory').all(),ledger:h.native.prepare('SELECT * FROM gem_transactions').all(),grants:h.native.prepare('SELECT * FROM photo_access_grants').all(),history:h.native.prepare('SELECT * FROM conversation_history').all()})
 async function generate(){if(!raw)raw=await require('sharp')({create:{width:48,height:64,channels:3,background:'#7799bb'}}).png().toBuffer();r2.counters.providerCalls++;return storage.storeGeneratedImage('https://im.runware.ai/synthetic.webp',new AbortController().signal,context,{providerId:'runware',onPrepared:prepare})}
 const manifest=()=>JSON.parse(h.native.prepare('SELECT body FROM bl23_b1_manifests ORDER BY id DESC LIMIT 1').get().body)
 function seed(user='u',characterKey='female_model',index=1){const id=crypto.randomUUID(),previewId=crypto.randomUUID(),key='private-photos/v1/original/'+id+'.webp',preview='private-photos/v1/preview/'+previewId+'.webp',data=Buffer.from('RIFF0000WEBPsynthetic-'+index)
  r2.objects.set(key,{data,type:'image/webp'});r2.objects.set(preview,{data:Buffer.from(data),type:'image/webp'})
  h.native.prepare("INSERT INTO photo_assets(id,character_key,category,classification_reason,storage_namespace,original_key,preview_key,storage_access,content_sha256,metadata_json)VALUES(?,?,'private','synthetic_fixture',?,?,?,'private',?,'{}')").run(id,characterKey,load('lib/photo-r2.ts').privatePhotoNamespace(),key,preview,hash(data))
  h.native.prepare("INSERT INTO photo_access_grants(user_id,photo_id,source,source_ref)VALUES(?,?,'synthetic_fixture',?)").run(user,id,'seed:'+index)
  return {id,key,preview,ref:contracts.photoReference(id),bytes:data.length}
 }
 async function send(owner,url,init={}){assert(url.startsWith('/api/photos/'));if(url.startsWith('/api/photos/delivery')){r2.counters.descriptorPOST++};const endpoint=url.startsWith('/api/photos/delivery')?'app/api/photos/delivery/route.ts':'app/api/photos/content/route.ts',method=init.method||'GET';return load(endpoint)[method](new Request('https://local.invalid'+url,{...init,headers:{...init.headers,...(owner?{Authorization:owner}:{})}}))}
 async function loadPhoto(ref,owner='u',signal=new AbortController().signal){const blob=await playback.loadAuthorizedPhoto(ref,(u,i)=>send(owner,u,i),signal,()=>{assert.fail('Unexpected signed/public delivery in private fixture')});r2.counters.clientBytes+=blob.size;return blob}
 return {...h,r2,control,db,load,catalog,storage,contracts,context,generate,manifest,seed,send,loadPhoto,economy,catalogCount:()=>Number(h.native.prepare('SELECT COUNT(*) n FROM photo_assets').get().n),catalogMissingObjects:()=>{const linked=new Set(h.native.prepare('SELECT original_key,preview_key FROM photo_assets').all().flatMap(r=>[r.original_key,r.preview_key]));return [...r2.objects.keys()].filter(k=>!linked.has(k)).length}}
}
function clientRoom(h){
 const baseline=require('./bl23-b1-photo-effect-baseline.cjs')
 assert.equal(baseline.commit,'ea4870da447f8251cb12f156185ab55bd16ee4a3')
 assert.equal(baseline.fileSHA256,'5199ae6b4c33c0314954584dcbf5d5a37b9af28393e15f75e471189e2087487c')
 assert.equal(hash(Buffer.from(baseline.signature+'\n'+baseline.effect)),'69ec722a6e099b50f4ef9a1b1e9ca337ea3f5e117a72533e8913e13aed9a638e')
 const filename=baseline.file+':historical-B1',signature=baseline.signature,effects=[baseline.effect]
 const jobs=new Set(),resources=new Set(),state={photos:{},metadata:{}},requests=[];let scope={user:'u',character:1},cleanup,last,closed=false
 const context={exports:{},messages:[],photoReload:0,user:{telegram_id:'u'},characterId:1,AbortController,Map,Set,Promise,URL:{createObjectURL(blob){const url=URL.createObjectURL(blob);resources.add(url);return url},revokeObjectURL(url){URL.revokeObjectURL(url);resources.delete(url)}},parsePhotoReference:h.contracts.parsePhotoReference,setPhotoBlobs(value){state.photos=typeof value==='function'?value(state.photos):value},setOfferMetadata(value){state.metadata=typeof value==='function'?value(state.metadata):value},tgFetch:(url,init)=>{const owner=scope.user;requests.push({owner,url});return h.send(owner,url,init)},loadAuthorizedPhoto(ref,send,signal){const p=h.load('lib/photo-playback.ts').loadAuthorizedPhoto(ref,send,signal,()=>assert.fail('Unexpected signed URL')).then(blob=>{h.r2.counters.clientBytes+=blob.size;return blob});jobs.add(p);p.then(()=>jobs.delete(p),()=>jobs.delete(p));return p}}
 vm.runInNewContext(ts.transpileModule('exports.signature=()=>('+signature+');exports.effect='+effects[0],{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context,{filename:filename+':actual-photo-effect'})
 return {state,requests,resources,render(refs,nextScope=scope){assert(!closed);scope=nextScope;context.messages=refs.map(ref=>({content:'![synthetic]('+ref+')'}));context.user={telegram_id:scope.user};context.characterId=scope.character;const deps=JSON.stringify([context.exports.signature(),context.photoReload,scope.user,scope.character]);if(deps!==last){cleanup?.();last=deps;cleanup=context.exports.effect()}},async settle(){while(jobs.size)await Promise.allSettled([...jobs]);await Promise.resolve();await Promise.resolve()},close(){cleanup?.();closed=true},extractedSourceHash:hash(Buffer.from(signature+'\n'+effects[0]))}
}
function memoryRoom(t){
 const h=photoRoom(t)
 return {...h,newCache(owner='u',options={}){
  const resources=new Set(),changes=[];const actualSend=(url,init)=>h.send(owner,url,init)
  const manager=h.load('lib/photo-memory-cache.ts').createPhotoMemoryCache({...options,send:options.send??actualSend,createURL:blob=>{h.r2.counters.clientBytes+=blob.size;const url=URL.createObjectURL(blob);resources.add(url);return url},revokeURL:url=>{URL.revokeObjectURL(url);resources.delete(url)}})
  t.after(()=>manager.dispose())
  return {manager,resources,changes,consume(){const state={photos:{}};const consumer=manager.consumer(photos=>{state.photos=photos;changes.push(Object.keys(photos))});return {state,...consumer}}}
 }}
}
function record(t,id,data){t.diagnostic('BL23_B1 '+JSON.stringify({id,...data}))}
module.exports={transport,loader,photoRoom,clientRoom,barrier,record,hash,memoryRoom}
