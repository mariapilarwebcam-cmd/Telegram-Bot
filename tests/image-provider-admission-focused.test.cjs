'use strict'
// Compile real policy/factory/profile modules in memory, using synthetic env only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const {test}=require('node:test'),ts=require('typescript')
const root=path.resolve(__dirname,'..'),POLICY='@/lib/image-provider-admission'
const MODEL='runware:z-image@turbo',KEY='female_best_friends_gf',CHARACTER={gender:'female',archetype:'best_friends_gf'}
const plain=x=>JSON.parse(JSON.stringify(x))
const allowed=new Set([POLICY,'@/lib/image-provider-factory','@/lib/image-provider','@/lib/image-generation-profile',
  '@/lib/character-image-profiles','@/lib/runware-image-provider','@/lib/runware-turbo-image-provider','@/lib/runware','@/lib/operation-budget','@/lib/character-image-composition','@/lib/content-policy'])
// Compile once outside VM execution budgets; module evaluation remains bounded at 1000 ms.
const compiled=new Map([...allowed].map(name=>{
 const result=ts.transpileModule(fs.readFileSync(path.join(root,name.slice(2)+'.ts'),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},reportDiagnostics:true})
 assert.equal((result.diagnostics||[]).filter(x=>x.category===ts.DiagnosticCategory.Error).length,0)
 return [name,result.outputText]
}))
function harness(overrides={},options={}){
 const env={RUNWARE_API_KEY:'synthetic-key',RUNWARE_MODEL:MODEL,
  NEXT_PUBLIC_ASSETS_BASE_URL:'https://assets.example.invalid/characters',WIRO_API_KEY:'synthetic-wiro-key',CHARACTER_IMAGE_PROFILES_ENABLED:overrides.IMAGE_PROVIDER==='wiro'?'false':'true',CHARACTER_IMAGE_PROFILE_ALLOWLIST:'female_best_friends_gf,female_model',...overrides}
 const cache=new Map(),imports=[],selections=[],factoryCalls=[],external=[]
 const wiro={async generate(){external.push('wiro');assert.fail('External Wiro call forbidden')}}
 let registry
 function load(name){
  if(name==='@/lib/constants')return require('./helpers/character-catalog.cjs').constants;

  imports.push(name)
  if(name==='node:crypto')return require('node:crypto')
  if(name==='@/lib/wiro-image-provider')return {wiroImageProvider:wiro,createWiroImageProvider:()=>wiro}
  assert(allowed.has(name),'Unexpected import '+name)
  if(cache.has(name))return cache.get(name)
  const exports={};cache.set(name,exports)
  vm.runInNewContext(compiled.get(name),{exports,require:load,process:{env},URL,Buffer,Error,AbortController,AbortSignal,
   Date,setTimeout,clearTimeout,...(options.browser?{window:{}}:{}),
   fetch(){external.push('fetch');assert.fail('External HTTP forbidden')},
   console:{log(){assert.fail('Logging forbidden')},warn(){assert.fail('Logging forbidden')},error(){assert.fail('Logging forbidden')}}
  },{filename:name,timeout:1000})
  if(name==='@/lib/character-image-profiles'){
   exports.CHARACTER_IMAGE_PROFILES=plain(exports.CHARACTER_IMAGE_PROFILES)
   exports.CHARACTER_IMAGE_DELIVERY=plain(exports.CHARACTER_IMAGE_DELIVERY)
   registry=exports
   if(typeof options.delivery==='boolean')exports.CHARACTER_IMAGE_DELIVERY[KEY].deliveryEnabled=options.delivery
  }
  if(name==='@/lib/image-provider-factory'){
   const original=exports.createImageProvider
   exports.createImageProvider=async(...args)=>{
    factoryCalls.push({options:args[0],character:args[1]&&plain(args[1])})
    if(options.factoryError)throw Error(options.factoryError)
    let selected=await original(...args)
    if(options.transform)selected=await options.transform(selected)
    selections.push(selected);return selected
   }
  }
  return exports
 }
 const api=load(POLICY)
 return {api,env,imports,selections,factoryCalls,external,wiro,get registry(){return registry}}
}
const rejects=(promise,code)=>assert.rejects(promise,e=>e.message===code)

test('valid default Runware admission is frozen and revalidation returns the exact checked selection',async()=>{
 const h=harness(),token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER})
 assert.deepEqual(plain(token),{providerId:'runware',modelId:MODEL});assert(Object.isFrozen(token))
 const signal=new AbortController().signal,options={deadlineAt:Date.now()+10000,signal}
 const selected=await h.api.revalidateNewImageGenerationAdmission(token,options)
 assert.equal(selected,h.selections.at(-1));assert(Object.isFrozen(selected));assert.equal(typeof selected.provider.generate,'function')
 assert.equal(h.factoryCalls.at(-1).options.deadlineAt,options.deadlineAt);assert.equal(h.factoryCalls.at(-1).options.signal,signal);assert.deepEqual(h.external,[])
})
for(const flag of [undefined,'false'])test('OFF preserves explicit Wiro selection, flag='+String(flag),async()=>{
 const h=harness({IMAGE_PROVIDER:'wiro',IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED:flag})
 const token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER}),selected=await h.api.revalidateNewImageGenerationAdmission(token)
 assert.equal(token.providerId,'wiro');assert.equal(selected.provider,h.wiro)
 assert(!h.imports.includes('@/lib/runware-image-provider'));assert.deepEqual(h.external,[])
})
test('restrictive ON rejects Wiro without switching to Runware or starting a provider',async()=>{
 const h=harness({IMAGE_PROVIDER:'wiro',IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED:'true'})
 await rejects(h.api.prepareNewImageGenerationAdmission({character:CHARACTER}),'image_provider_new_generation_denied')
 assert.equal(h.selections.length,1);assert(!h.imports.includes('@/lib/runware-image-provider'));assert.deepEqual(h.external,[])
})
test('restrictive ON permits correctly configured Runware',async()=>{
 const h=harness({IMAGE_PROVIDER:'runware',IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED:'true'})
 const token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER});assert.equal((await h.api.revalidateNewImageGenerationAdmission(token)).providerId,'runware')
 assert.deepEqual(h.external,[])
})
for(const flag of ['', 'TRUE',' true ','1','0',true,null])test('ambiguous policy flag rejects safely: '+JSON.stringify(flag),async()=>{
 const h=harness({IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED:flag})
 await rejects(h.api.prepareNewImageGenerationAdmission({character:CHARACTER}),'image_provider_admission_configuration_invalid');assert.equal(h.factoryCalls.length,0)
})
test('client-like provider, flag, env and operation bypass arguments are rejected',async()=>{
 const h=harness({IMAGE_PROVIDER:'wiro',IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED:'true'})
 for(const context of [{providerId:'runware'},{env:{IMAGE_PROVIDER:'runware'}},{restrictive:false},{existing:true},{recovery:true},{snapshot:{}},{request_id:'synthetic'},null,[]]){
  await rejects(h.api.prepareNewImageGenerationAdmission(context),'image_provider_admission_input_invalid')
 }
 assert.equal(h.factoryCalls.length,0)
 await rejects(h.api.prepareNewImageGenerationAdmission({character:{gender:'female',archetype:'model',providerId:'runware'}}),'image_provider_new_generation_denied')
 assert.equal(h.selections[0].providerId,'wiro');assert.deepEqual(h.external,[])
})
test('character context is validated without asking the provider',async()=>{
 const h=harness()
 for(const character of [null,[],{}, {gender:'Female',archetype:'model'},{gender:'female',archetype:'../model'}]){
  await rejects(h.api.prepareNewImageGenerationAdmission({character}),'image_provider_admission_input_invalid')
 }
 assert.equal(h.factoryCalls.length,0)
})
for(const config of [{RUNWARE_API_KEY:''},{IMAGE_PROVIDER:'unknown'},{IMAGE_PROVIDER:'wiro',WIRO_API_KEY:''}])test('existing invalid configuration stays rejected: '+JSON.stringify(config),async()=>{
 const h=harness(config);await rejects(h.api.prepareNewImageGenerationAdmission({character:CHARACTER}),'image_provider_admission_configuration_invalid');assert.deepEqual(h.external,[])
})
test('factory errors never expose private messages and never trigger another provider',async()=>{
 const secret='synthetic private prompt and signed URL token=do-not-log',h=harness({}, {factoryError:secret})
 await rejects(h.api.prepareNewImageGenerationAdmission({character:CHARACTER}),'image_provider_admission_configuration_invalid')
 assert.equal(h.factoryCalls.length,1);assert.deepEqual(h.external,[])
})
test('revalidation rejects Wiro when the server turns restriction ON',async()=>{
 const h=harness({IMAGE_PROVIDER:'wiro'}),token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER}),before=JSON.stringify(token)
 h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true'
 await rejects(h.api.revalidateNewImageGenerationAdmission(token),'image_provider_new_generation_denied')
 assert.equal(JSON.stringify(token),before);assert.deepEqual(h.external,[])
})
test('policy is read again after asynchronous factory construction',async()=>{
 let h;h=harness({IMAGE_PROVIDER:'wiro'},{transform:selected=>{h.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true';return selected}})
 await rejects(h.api.prepareNewImageGenerationAdmission({character:CHARACTER}),'image_provider_new_generation_denied');assert.deepEqual(h.external,[])
})
test('provider change rejects instead of silently changing an admitted intention',async()=>{
 const h=harness({IMAGE_PROVIDER:'wiro'}),token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER})
 h.env.IMAGE_PROVIDER='runware';h.env.CHARACTER_IMAGE_PROFILES_ENABLED='true'
 await rejects(h.api.revalidateNewImageGenerationAdmission(token),'image_provider_admission_changed')
 assert.equal(token.providerId,'wiro');assert.deepEqual(h.external,[])
})
test('changed factory model metadata is detected at revalidation',async()=>{
 let changed=false;const h=harness({}, {transform:s=>changed?{...s,modelId:'synthetic:model-v2'}:s})
 const token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER});changed=true
 await rejects(h.api.revalidateNewImageGenerationAdmission(token),'image_provider_admission_changed');assert.deepEqual(h.external,[])
})
test('actual Turbo selection follows server profiles, not the legacy IMAGE_PROVIDER hint',async()=>{
 const h=harness({IMAGE_PROVIDER:'wiro',IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED:'true',CHARACTER_IMAGE_PROFILES_ENABLED:'true',CHARACTER_IMAGE_PROFILE_ALLOWLIST:KEY},{delivery:true})
 const token=await h.api.prepareNewImageGenerationAdmission({character:{gender:'female',archetype:'best_friends_gf'}})
 assert.equal(token.providerId,'runware');assert.equal(token.modelId,'runware:z-image@turbo')
 const selected=await h.api.revalidateNewImageGenerationAdmission(token);assert.equal(selected.identityProfile.profile.identity.weight,1)
 assert(!h.imports.includes('@/lib/wiro-image-provider'));assert.deepEqual(h.external,[])
})
test('existing per-character delivery restriction is not bypassed',async()=>{
 const h=harness({CHARACTER_IMAGE_PROFILES_ENABLED:'true',CHARACTER_IMAGE_PROFILE_ALLOWLIST:KEY},{delivery:false})
 await rejects(h.api.prepareNewImageGenerationAdmission({character:{gender:'female',archetype:'best_friends_gf'}}),'image_provider_admission_configuration_invalid')
 assert.deepEqual(h.external,[])
})
test('full identity profile changes invalidate the token without mutating its original selection',async()=>{
 const h=harness({CHARACTER_IMAGE_PROFILES_ENABLED:'true',CHARACTER_IMAGE_PROFILE_ALLOWLIST:KEY},{delivery:true})
 const token=await h.api.prepareNewImageGenerationAdmission({character:{gender:'female',archetype:'best_friends_gf'}})
 const original=h.selections[0].identityProfile.profile.appearance
 h.registry.CHARACTER_IMAGE_PROFILES[KEY].appearance+=' additional synthetic trait'
 await rejects(h.api.revalidateNewImageGenerationAdmission(token),'image_provider_admission_changed')
 assert.equal(h.selections[0].identityProfile.profile.appearance,original);assert.deepEqual(h.external,[])
})
test('later mutation of caller character data cannot change the admitted identity',async()=>{
 const h=harness(),character={gender:'female',archetype:'model'}
 const token=await h.api.prepareNewImageGenerationAdmission({character});character.archetype='neighbor'
 await h.api.revalidateNewImageGenerationAdmission(token)
 assert.deepEqual(h.factoryCalls.at(-1).character,{gender:'female',archetype:'model'});assert.deepEqual(h.external,[])
})
test('forged, cloned, serialized and cross-instance tokens cannot authorize new work',async()=>{
 const h=harness(),token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER}),other=harness()
 for(const value of [null,undefined,{},plain(token),Object.freeze({...token})])await rejects(h.api.revalidateNewImageGenerationAdmission(value),'image_provider_admission_invalid')
 await rejects(other.api.revalidateNewImageGenerationAdmission(token),'image_provider_admission_invalid')
 assert.throws(()=>{token.providerId='wiro'});assert.deepEqual(h.external,[])
})
test('existing durable snapshots stay unchanged and are never treated as new-admission proofs',async()=>{
 const h=harness({IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED:'true'})
 const snapshot=Object.freeze({providerId:'wiro',modelId:'legacy-model',operationId:71,result:Object.freeze({stored:true})}),before=JSON.stringify(snapshot)
 await rejects(h.api.prepareNewImageGenerationAdmission({snapshot}),'image_provider_admission_input_invalid')
 await rejects(h.api.revalidateNewImageGenerationAdmission(snapshot),'image_provider_admission_invalid')
 assert.equal(JSON.stringify(snapshot),before);assert.equal(h.factoryCalls.length,0);assert.deepEqual(h.external,[])
})
test('revalidation does not accept provider override options',async()=>{
 const h=harness(),token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER})
 await rejects(h.api.revalidateNewImageGenerationAdmission(token,{providerId:'wiro'}),'image_provider_admission_input_invalid')
 assert.deepEqual(h.external,[])
})
test('client runtime cannot load the server-only policy',()=>assert.throws(()=>harness({}, {browser:true}),/image_provider_admission_server_only/))


test('successful revalidation consumes the proof permanently without another factory call',async()=>{
 const h=harness(),token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER})
 await h.api.revalidateNewImageGenerationAdmission(token)
 const calls=h.factoryCalls.length
 await rejects(h.api.revalidateNewImageGenerationAdmission(token),'image_provider_admission_invalid')
 assert.equal(h.factoryCalls.length,calls);assert.deepEqual(h.external,[])
})

test('concurrent revalidations claim one proof before asynchronous construction',async()=>{
 let release,entered,hold=false
 const started=new Promise(resolve=>{entered=resolve}),gate=new Promise(resolve=>{release=resolve})
 const h=harness({}, {transform:async selected=>{if(hold){entered();await gate}return selected}})
 const token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER});hold=true
 const first=h.api.revalidateNewImageGenerationAdmission(token)
 await started
 await rejects(h.api.revalidateNewImageGenerationAdmission(token),'image_provider_admission_in_use')
 assert.equal(h.factoryCalls.length,2)
 release();assert.equal((await first).providerId,'runware')
 await rejects(h.api.revalidateNewImageGenerationAdmission(token),'image_provider_admission_invalid')
 assert.equal(h.factoryCalls.length,2);assert.deepEqual(h.external,[])
})

test('failed local revalidation releases the claim without starting external work',async()=>{
 const h=harness(),token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER})
 h.env.RUNWARE_API_KEY=''
 await rejects(h.api.revalidateNewImageGenerationAdmission(token),'image_provider_admission_configuration_invalid')
 h.env.RUNWARE_API_KEY='synthetic-key'
 await h.api.revalidateNewImageGenerationAdmission(token)
 await rejects(h.api.revalidateNewImageGenerationAdmission(token),'image_provider_admission_invalid')
 assert.deepEqual(h.external,[])
})

for(const options of [null,false,0,'',[],{deadlineAt:null},{deadlineAt:'123'},{deadlineAt:NaN},
 {deadlineAt:Infinity},{deadlineAt:-Infinity},{signal:null},{signal:{}},{signal:new AbortController()},
 {signal:{aborted:false,addEventListener(){},removeEventListener(){}}},{[Symbol('override')]:true}]){
 test('invalid operation options are rejected before construction: '+String(options),async()=>{
  const h=harness(),token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER})
  await rejects(h.api.revalidateNewImageGenerationAdmission(token,options),'image_provider_admission_input_invalid')
  assert.equal(h.factoryCalls.length,1)
  await h.api.revalidateNewImageGenerationAdmission(token)
  assert.deepEqual(h.external,[])
 })
}

test('throwing option accessors yield a safe error and release the claim',async()=>{
 const h=harness(),token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER})
 await rejects(h.api.revalidateNewImageGenerationAdmission(token,{get signal(){throw Error('synthetic-private-data')}}),'image_provider_admission_input_invalid')
 assert.equal(h.factoryCalls.length,1);await h.api.revalidateNewImageGenerationAdmission(token)
})

test('options are read once and copied without changing cancellation or deadline semantics',async()=>{
 const h=harness(),token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER}),controller=new AbortController()
 controller.abort();let deadlineReads=0,signalReads=0
 await h.api.revalidateNewImageGenerationAdmission(token,{
  get deadlineAt(){deadlineReads++;return 0},get signal(){signalReads++;return controller.signal}
 })
 const checked=h.factoryCalls.at(-1).options
 assert.equal(deadlineReads,1);assert.equal(signalReads,1);assert.equal(checked.deadlineAt,0)
 assert.equal(checked.signal,controller.signal);assert(Object.isFrozen(checked));assert.deepEqual(h.external,[])
})

test('retired RUNWARE_MODEL cannot replace the owner-approved character Turbo model',async()=>{const h=harness({RUNWARE_MODEL:'not-reviewed'}),token=await h.api.prepareNewImageGenerationAdmission({character:CHARACTER});assert.equal(token.modelId,MODEL);assert.equal(h.selections[0].identityProfile.profile.model,MODEL);assert.deepEqual(h.external,[])})
