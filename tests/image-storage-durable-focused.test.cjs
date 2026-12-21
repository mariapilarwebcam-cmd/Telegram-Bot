const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const {compile}=require('./helpers/photo-rights-harness.cjs')
const original=Buffer.from('RIFF0000WEBPoriginal'),preview=Buffer.from('RIFF0000WEBPpreview')
function harness(options={}){
 const calls=[],objects=new Map(),downloads=[];let manifest,row,transforms=0
 const catalog={requirePhotoSchema:async()=>{},reusePrivatePhoto:async()=>options.duplicate||null,
  registerPrivatePhoto:async c=>{calls.push('register');return {r2Key:c.originalKey,blurR2Key:c.previewKey,imageUrl:'/private/'+c.id}}}
 const api=compile('lib/image-storage.ts',{
  sharp:buffer=>{transforms++;const chain={webp:()=>chain,resize:()=>chain,blur:()=>chain,toBuffer:async()=>buffer===original?preview:original};return chain},
  'node:crypto':crypto,'@/lib/r2-upload':{downloadImage:async(url,signal)=>{downloads.push({kind:'legacy',url,signal});calls.push('download');return {buffer:Buffer.from('raw')}},uploadToR2:async()=>{throw Error('public upload forbidden')}},
  '@/lib/image-download':{downloadRunwareImage:async(url,signal)=>{downloads.push({kind:'runware',url,signal});calls.push('runware_download');if(options.secureDownload)return options.secureDownload(url,signal);if(options.secureError)throw Error(options.secureError);return {buffer:Buffer.from('raw'),contentType:'image/webp',width:64,height:64}}},
  '@/lib/photo-catalog':catalog,'@/lib/photo-r2':{privatePhotoStorageReady:()=>true,privatePhotoNamespace:()=> 'test/private',
   putPrivatePhoto:async(k,b)=>{calls.push('put');objects.set(k,b)},putMissingPrivatePhoto:async(k,b)=>{calls.push('put_if_missing');if(!objects.has(k))objects.set(k,b)},getPrivatePhoto:async k=>{calls.push('get');return objects.get(k)||null},validPhotoBytes:b=>Buffer.from(b).subarray(0,4).toString()==='RIFF'},
  '@/lib/turso':{db:{execute:async input=>({rows:input.sql.includes('WHERE content_sha256=')?(options.duplicate?[{id:'known'}]:[]):row?[row]:[]})}},'@/lib/photo-contracts':{photoReference:id=>'/private/'+id}
 },{PHOTO_PRIVATE_DELIVERY_ENABLED:options.disabled?'false':'true'})
 const context={characterKey:'female_model',category:'private',metadata:{provenance:'generated'}}
 return {api,calls,objects,context,downloads,get transforms(){return transforms},get manifest(){return manifest},prepare:async m=>{calls.push('prepared');manifest=m;if(options.prepareFailure)throw Error('persist failed')},setRow:()=>{const c=manifest.catalog;row={id:c.id,character_key:c.characterKey,category:c.category,storage_namespace:'test/private',storage_access:'private',original_key:c.originalKey,preview_key:c.previewKey,content_sha256:c.sha256,metadata_json:JSON.stringify(c.metadata)}}}
}
test('durable plan precedes both PUTs and contains immutable verified bytes',async()=>{
 const h=harness(),r=await h.api.storeGeneratedImage('https://provider.invalid',undefined,h.context,{onPrepared:h.prepare})
 assert.deepEqual(h.calls,['download','prepared','put','put','register']);assert.equal(r.manifest,h.manifest)
 assert.equal(h.manifest.bytes,original.length);assert.equal(h.manifest.sha256,crypto.createHash('sha256').update(original).digest('hex'))
 assert.equal(h.manifest.previewSha256,crypto.createHash('sha256').update(preview).digest('hex'));assert.ok(Object.isFrozen(h.manifest.catalog.metadata))
 assert.ok(!JSON.stringify(h.manifest).includes('provider.invalid'))
})
test('failed durable persistence prevents uploads and catalog writes',async()=>{const h=harness({prepareFailure:true});await assert.rejects(h.api.storeGeneratedImage('x',undefined,h.context,{onPrepared:h.prepare}),/persist failed/);assert.deepEqual(h.calls,['download','prepared'])})
test('protected storage cannot silently fall back to public delivery',async()=>{const h=harness({disabled:true});await assert.rejects(h.api.storeGeneratedImage('x',undefined,h.context,{onPrepared:h.prepare}),/configuration_required/);assert.deepEqual(h.calls,[])})
test('protected duplicate requires review; unchanged old caller can reuse canonical content',async()=>{
 const duplicate={r2Key:'canonical',blurR2Key:'preview',imageUrl:'/existing'},h=harness({duplicate})
 await assert.rejects(h.api.storeGeneratedImage('x',undefined,h.context,{onPrepared:h.prepare}),/duplicate_requires_review/)
 assert.deepEqual(h.calls,['download']);assert.deepEqual(await h.api.storeGeneratedImage('x',undefined,h.context),duplicate)
})
test('old private storage result keeps its three original fields',async()=>{const h=harness(),r=await h.api.storeGeneratedImage('x',undefined,h.context);assert.deepEqual(Object.keys(r).sort(),['blurR2Key','imageUrl','r2Key'])})
test('recovery repairs missing catalog after completed PUT without downloading or uploading',async()=>{
 const h=harness();await h.api.storeGeneratedImage('x',undefined,h.context,{onPrepared:h.prepare});h.calls.length=0
 const r=await h.api.recoverStoredGeneratedImage(h.manifest,new AbortController().signal)
 assert.equal(r.r2Key,h.manifest.key);assert.deepEqual(h.calls,['get','get','register'])
})
test('exact existing private catalog is replayed without duplicate registration',async()=>{
 const h=harness();await h.api.storeGeneratedImage('x',undefined,h.context,{onPrepared:h.prepare});h.setRow();h.calls.length=0
 const r=await h.api.recoverStoredGeneratedImage(h.manifest,new AbortController().signal)
 assert.equal(r.imageUrl,'/private/'+h.manifest.catalog.id);assert.deepEqual(h.calls,['get','get'])
})
test('missing object remains unresolved and never starts new work',async()=>{
 const h=harness();await h.api.storeGeneratedImage('x',undefined,h.context,{onPrepared:h.prepare});h.objects.delete(h.manifest.previewKey);h.calls.length=0
 assert.equal(await h.api.recoverStoredGeneratedImage(h.manifest,new AbortController().signal),null);assert.deepEqual(h.calls,['get','get'])
})
for(const missing of ['preview','original','both'])test('repair restores exact missing Runware '+missing+' once',async()=>{
 const h=harness();await h.api.storeGeneratedImage('x',undefined,h.context,{providerId:'runware',onPrepared:h.prepare})
 const m=h.manifest,manifest=JSON.stringify(m)
 if(missing!=='preview')h.objects.delete(m.key)
 if(missing!=='original')h.objects.delete(m.previewKey)
 let lookups=0,guards=0
 const repair={original:async()=>{lookups++;return 'https://im.runware.ai/existing.webp'},beforeWrite:async()=>{guards++}}
 const signal=new AbortController().signal
 const restored=await h.api.recoverStoredGeneratedImage(m,signal,repair)
 assert.equal(restored.r2Key,m.key)
 assert.equal(JSON.stringify(m),manifest)
 assert.equal(lookups,missing==='preview'?0:1)
 assert.equal(guards,missing==='both'?2:1)
 h.setRow();await h.api.recoverStoredGeneratedImage(m,signal,repair)
 assert.equal(h.calls.filter(x=>x==='put_if_missing').length,guards)
 assert.deepEqual(h.objects.get(m.key),original);assert.deepEqual(h.objects.get(m.previewKey),preview)
})

test('R2 repair sends an atomic conditional PUT and only tolerates an existing object',async()=>{
 const inputs=[]
 let failure
 const photo=compile('lib/photo-r2.ts',{'@aws-sdk/client-s3':{
  S3Client:class{async send(command){inputs.push(command.input);if(failure)throw {$metadata:{httpStatusCode:failure}}}destroy(){}},
  PutObjectCommand:class{constructor(input){this.input=input}},
 }},{
  PHOTO_R2_PRIVATE_CONFIRMED:'true',PHOTO_R2_SHARED_BUCKET_POLICY:'private-bucket-v1',
  PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED:'true',PHOTO_R2_ACCOUNT_ID:'a'.repeat(32),
  PHOTO_R2_ACCESS_KEY_ID:'synthetic',PHOTO_R2_SECRET_ACCESS_KEY:'synthetic',PHOTO_R2_BUCKET_NAME:'isolated-test',
 })
 const signal=new AbortController().signal,key='private-photos/v1/original/33333333-3333-4333-8333-333333333333.webp'
 await photo.putMissingPrivatePhoto(key,original,signal)
 failure=412;await photo.putMissingPrivatePhoto(key,original,signal)
 failure=403;await assert.rejects(photo.putMissingPrivatePhoto(key,original,signal),error=>error.$metadata.httpStatusCode===403)
 assert(inputs.every(input=>input.Key===key&&input.IfNoneMatch==='*'&&input.Body===original))
})

test('repair cannot overwrite a conflicting object or populate an unrelated namespace',async()=>{
 const h=harness();await h.api.storeGeneratedImage('x',undefined,h.context,{providerId:'runware',onPrepared:h.prepare})
 const m=h.manifest
 h.objects.delete(m.previewKey)
 const wrong=Buffer.from('RIFF0000WEBPwrong')
 const repair={original:async()=>assert.fail('verified original available'),beforeWrite:async()=>{h.objects.set(m.previewKey,wrong)}}
 const signal=new AbortController().signal
 await assert.rejects(h.api.recoverStoredGeneratedImage(m,signal,repair),/evidence_mismatch/)
 assert.equal(h.objects.get(m.previewKey),wrong)
 await assert.rejects(h.api.recoverStoredGeneratedImage({...m,storageNamespace:'other/bucket'},signal,repair),/storage_context_changed/)
})

test('corrupt stored object cannot be published',async()=>{
 const h=harness();await h.api.storeGeneratedImage('x',undefined,h.context,{onPrepared:h.prepare});h.objects.set(h.manifest.key,Buffer.from('RIFF0000WEBPwrong___'));h.calls.length=0
 await assert.rejects(h.api.recoverStoredGeneratedImage(h.manifest,new AbortController().signal),/evidence_mismatch/);assert.deepEqual(h.calls,['get','get'])
})
test('arbitrary client key or URL is rejected before GET',async()=>{
 const h=harness();await h.api.storeGeneratedImage('x',undefined,h.context,{onPrepared:h.prepare});h.calls.length=0
 await assert.rejects(h.api.recoverStoredGeneratedImage({...h.manifest,key:'https://private.invalid/?signature=secret'},new AbortController().signal),/invalid_photo_artifact_manifest/);assert.deepEqual(h.calls,[])
})

test('BL10 deterministic private identifiers persist before PUT and do not affect ordinary storage callers',async()=>{const h=harness(),originalId='33333333-3333-4333-8333-333333333333',previewId='44444444-4444-4444-8444-444444444444';const r=await h.api.storeGeneratedImage('https://provider.invalid',undefined,{...h.context,category:'exclusive',metadata:{provenance:'gift',eventId:1}},{identifiers:{originalId,previewId},onPrepared:h.prepare});assert.equal(r.r2Key,'private-photos/v1/original/'+originalId+'.webp');assert.equal(r.blurR2Key,'private-photos/v1/preview/'+previewId+'.webp');assert.deepEqual(h.calls,['download','prepared','put','put','register'])})
test('BL10 invalid deterministic identifiers and public fallback rejected before download',async()=>{for(const opts of [{identifiers:{originalId:'bad',previewId:'bad'},onPrepared:async()=>{}},{identifiers:{originalId:'33333333-3333-4333-8333-333333333333',previewId:'44444444-4444-4444-8444-444444444444'}}]){const h=harness();await assert.rejects(h.api.storeGeneratedImage('x',undefined,h.context,opts),/identifiers/);assert.deepEqual(h.calls,[])}})


// A3 phase 2: provenance selects transport, never URL or mutable catalog metadata.
test('Runware storage uses only secure downloader and preserves signal, manifest and upload order',async()=>{
 const h=harness(),signal=new AbortController().signal,metadata={...h.context.metadata,provider:'wiro'}
 const r=await h.api.storeGeneratedImage('https://im.runware.ai/synthetic.webp',signal,{...h.context,metadata},{providerId:'runware',onPrepared:h.prepare})
 assert.deepEqual(h.calls,['runware_download','prepared','put','put','register']);assert.equal(h.downloads.length,1)
 assert.equal(h.downloads[0].signal,signal);assert.equal(h.downloads[0].kind,'runware');assert.equal(r.manifest,h.manifest)
 assert.equal(Object.hasOwn(h.manifest,'providerId'),false);assert.equal(h.manifest.catalog.metadata.provider,'wiro')
})
for(const providerId of ['wiro',undefined])test('historical transport preserved for '+String(providerId)+' without inferring from URL/metadata',async()=>{
 const h=harness(),signal=new AbortController().signal
 await h.api.storeGeneratedImage('https://im.runware.ai/synthetic.webp',signal,{...h.context,metadata:{provider:'runware'}},{providerId})
 assert.equal(h.downloads.length,1);assert.equal(h.downloads[0].kind,'legacy');assert.equal(h.downloads[0].signal,signal)
})
for(const providerId of ['other','',null,false,1,{}])test('explicit unknown provider rejected before any download: '+JSON.stringify(providerId),async()=>{
 const h=harness();await assert.rejects(h.api.storeGeneratedImage('x',undefined,h.context,{providerId}),/invalid_photo_storage_provider/)
 assert.deepEqual(h.calls,[]);assert.equal(h.transforms,0);assert.equal(h.objects.size,0)
})
for(const code of ['runware_download_dns_target_denied','runware_download_tls','runware_download_too_large','runware_download_timeout'])test(code+' never falls back or converts/uploads/publishes',async()=>{
 const h=harness({secureError:code})
 await assert.rejects(h.api.storeGeneratedImage('https://im.runware.ai/synthetic.webp',new AbortController().signal,h.context,{providerId:'runware',onPrepared:h.prepare}),e=>e.message===code)
 assert.deepEqual(h.calls,['runware_download']);assert.equal(h.downloads.length,1);assert.equal(h.transforms,0);assert.equal(h.objects.size,0);assert.equal(h.manifest,undefined)
})
test('already cancelled storage does not start either downloader',async()=>{
 const c=new AbortController();c.abort();const h=harness()
 await assert.rejects(h.api.storeGeneratedImage('x',c.signal,h.context,{providerId:'runware',onPrepared:h.prepare}))
 assert.equal(h.downloads.length,0);assert.equal(h.transforms,0)
})
test('in-flight storage cancellation uses exact caller signal without extending its budget',async()=>{
 const c=new AbortController();let entered;const waiting=new Promise(r=>entered=r)
 const h=harness({secureDownload:async(url,signal)=>{assert.equal(signal,c.signal);entered();await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('runware_download_cancelled')),{once:true}));assert.fail('must stop')}})
 const pending=h.api.storeGeneratedImage('x',c.signal,h.context,{providerId:'runware',onPrepared:h.prepare});await waiting;c.abort()
 await assert.rejects(pending,/runware_download_cancelled/);assert.deepEqual(h.calls,['runware_download']);assert.equal(h.transforms,0)
})
for(const providerId of ['runware','wiro'])test('R2 recovery after '+providerId+' storage never performs another external download',async()=>{
 const h=harness();await h.api.storeGeneratedImage('x',undefined,h.context,{providerId,onPrepared:h.prepare});const n=h.downloads.length
 h.calls.length=0;await h.api.recoverStoredGeneratedImage(h.manifest,new AbortController().signal)
 assert.equal(h.downloads.length,n);assert.deepEqual(h.calls,['get','get','register'])
})
