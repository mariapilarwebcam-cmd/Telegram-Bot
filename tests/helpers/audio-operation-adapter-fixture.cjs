'use strict'
// Real SQL contract + HTTP adapter/publisher/storage; only auth/provider/R2 IO is synthetic.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const base=require('./audio-legacy-fixture.cjs'),root=path.resolve(__dirname,'../..')
const {dualModeStyle}=require('./narrative-memory-harness.cjs')
function fixture(t,settings={}){
 const h=base.fixture(t);for(const file of ['018_chat_operations.sql','029_narrative_memory.sql'])h.native.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'))
 const env=h.env,raw=h.db,objects=new Map(),calls={phrase:0,tts:0,put:0,get:0,oldEconomy:0,auth:0},faults=[]
 const vocal=require('./narrative-memory-harness.cjs').loader({env}),catalog=vocal('lib/audio-voice-catalog.ts')
 env.AUDIO_VOICE_BINDINGS_JSON=JSON.stringify({version:1,voices:Object.fromEntries(Object.keys(catalog.AUDIO_VOICE_PROFILES).map(p=>[p,{voice_id:'fixture_'+p,validated:false,rights:'synthetic',evidence_sha256:'a'.repeat(64)}]))})
 if(settings.launch){h.native.exec(fs.readFileSync(path.join(root,'migrations/037_linguistic_preferences.sql'),'utf8'));h.native.prepare("UPDATE users SET language=? WHERE telegram_id='u'").run(settings.language??'es');if(settings.gender)h.native.prepare('UPDATE user_characters SET gender=?,archetype=? WHERE id=1').run(settings.gender,'actor')}
 const character=h.native.prepare('SELECT gender,archetype FROM user_characters WHERE id=1').get(),config=settings.launch?vocal('lib/audio-voice-contract-v3.ts').launchVoiceSnapshot(vocal('lib/audio-launch-catalog.ts').launchVoice(settings.language??'es',character.gender)):vocal('lib/audio-render-policy.ts').newAudioVoiceSnapshot(character.gender,character.archetype)
 const state={storageReady:true,providersReady:true,namespace:h.namespace,phraseFailure:false,ttsFailure:false,putFailure:false}
 const execute=async(tx,input)=>{const f=faults.find(f=>f.remaining>0&&f.pattern.test(input.sql));if(f){f.remaining--;throw Error('synthetic SQL failure')}return tx.execute(input)}
 const db={execute:input=>execute(raw,input),async transaction(mode){const tx=await raw.transaction(mode);return {execute:input=>execute(tx,input),commit:()=>tx.commit(),rollback:()=>tx.rollback(),close:()=>tx.close?.()}}}
 const one=(sql,args=[])=>(h.native.prepare(sql).get(...args))
 function providerOptions(options,phase){assert.match(options.attemptId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);assert.equal(JSON.stringify(options.snapshot),JSON.stringify(state.expectedProviderSnapshot??config));(state.providerSnapshots??=[]).push({phase,snapshot:JSON.parse(JSON.stringify(options.snapshot))});const detail=one('SELECT a.*,o.provider_started_at FROM inventory_audio_details a JOIN inventory_operation_results o ON o.id=a.operation_id ORDER BY o.id DESC LIMIT 1');assert.notEqual(detail.provider_started_at,null);assert.equal(detail[phase==='phrase'?'phrase_state':'tts_state'],'started');return detail}
 const ai={getDurableAudioProviderSnapshot:()=>config,assertDurableAudioProvidersReady(){if(!state.providersReady)throw Error('audio_services_unavailable')},async generateShortAudioLine(messages,prompt,lang,level,signal,options){calls.phrase++;providerOptions(options,'phrase');assert(signal instanceof AbortSignal);if(state.phraseFailure)throw Error('synthetic lost phrase response');return {text:state.phraseText??'Synthetic spoken result',emotion:'neutral',exaggeration:options.snapshot.tts.exaggeration}},async generateAudio(text,gender,lang,exaggeration,signal,options){calls.tts++;const detail=providerOptions(options,'tts');assert.equal(text,detail.phrase_text);assert.equal(detail.phrase_state,'finished');assert.equal(exaggeration,detail.exaggeration);if(state.ttsFailure)throw Error('synthetic lost TTS response');return h.bytes.toString('base64')}}
 const r2={privateAudioStorageReady:()=>state.storageReady,privateAudioNamespace:()=>state.namespace,MAX_AUDIO_BYTES:8*1024*1024,async putPrivateAudio(key,bytes,signal){calls.put++;signal.throwIfAborted();const d=one('SELECT artifact_manifest_json FROM multimedia_operation_details ORDER BY operation_id DESC LIMIT 1'),manifest=JSON.parse(d.artifact_manifest_json);assert.equal(manifest.key,key);assert.equal(manifest.sha256,h.sha(bytes));assert.equal(manifest.bytes,bytes.length);objects.set(key,Buffer.from(bytes));if(state.putFailure)throw Error('synthetic PUT acknowledgement lost')},async getPrivateAudio(key,signal){calls.get++;signal.throwIfAborted();return objects.get(key)??null}}
 const oldQueries=new Proxy({}, {get(_target,name){return async()=>{calls.oldEconomy++;throw Error('Unexpected legacy economic helper '+String(name))}}})
 const cache=new Map()
 function load(file){
  if(cache.has(file))return cache.get(file)
  const exports={};cache.set(file,exports)
  const source=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText
  vm.runInNewContext(source,{exports,process:{env},Buffer,URL,Response,Request,TextEncoder,Uint8Array,structuredClone,AbortSignal,AbortController,Date,Error,AggregateError,console:{error(){},warn(){},log(){}},setTimeout,clearTimeout,fetch(){assert.fail('Real network forbidden')},require(id){if(id==='@/lib/private-route')return require('./private-route-fixture.cjs');if(id==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};
   if(id==='node:crypto')return crypto
   if(id==='./conversation-style')return dualModeStyle
   if(id==='next/server')return {NextResponse:{json:(body,init)=>Response.json(body,init)}}
   if(id==='@/lib/telegram-auth')return {authenticateTelegramRequest:async request=>{calls.auth++;const value=request.headers.get('Authorization');return value==='synthetic-u'?{ok:true,telegramId:'u'}:value==='synthetic-other'?{ok:true,telegramId:'other'}:{ok:false,status:401,error:'unauthorized'}}}
   if(id==='@/lib/turso')return {db,queryOne:async(sql,args=[])=>(await db.execute({sql,args})).rows[0]??null,query:async(sql,args=[])=>(await db.execute({sql,args})).rows,execute:(sql,args=[])=>db.execute({sql,args})}
   if(id==='@/lib/ai')return ai
   if(id==='@/lib/audio-r2'||id==='./audio-r2')return r2
   if(id==='@/lib/constants')return {getLevelPersonality:()=> 'Synthetic character personality'}
   if(id==='@/lib/db-queries')return oldQueries
   if(id==='@/lib/character-catalog'||id==='./character-catalog')return require('./character-catalog.cjs')
   if(id==='@/lib/multimedia-operations'||id==='./multimedia-operations')return load('lib/multimedia-operations.ts')
   if(id==='@/lib/inventory-operations'||id==='./inventory-operations')return load('lib/inventory-operations.ts')
   if(id==='@/lib/audio-legacy-operations')return load('lib/audio-legacy-operations.ts')
   if(id.startsWith('@/'))return load(id.slice(2)+'.ts')
   if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(file),id+'.ts')))
   throw Error('Forbidden dependency '+id)
  }},{filename:file})
  return exports
 }
 function request(body,{auth='synthetic-u',path:route='/api/audio-operations/v2/generate',validatedHeader}={}){return new Request('https://local.invalid'+route,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:auth}:{}),...(validatedHeader?{'x-telegram-id-validated':validatedHeader}:{})},body:JSON.stringify(body)})}
 const generate=load('app/api/audio-operations/v2/generate/route.ts').POST,reconcile=load('app/api/audio-operations/v2/reconcile/route.ts').POST
 function body(extra={}){return {character_id:1,request_id:crypto.randomUUID(),recent_messages:[{role:'user',content:'Synthetic context'}],...extra}}
 function token(key=' token exact '){h.native.prepare("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u','audio_token',?)").run(key)}
 return {...h,db,ai,objects,calls,state,faults,one,load,body,token,request,generate: (body,options)=>generate(request(body,options)),reconcile:(body,options)=>reconcile(request(body,{...options,path:'/api/audio-operations/v2/reconcile'}))}
}
module.exports={fixture}
