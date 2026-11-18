const {test}=require('node:test'),assert=require('node:assert/strict')
const {compile}=require('./helpers/audio-operations-harness.cjs')
const UUID='a08fa71c-9646-4516-a283-83242f0655bb'
const levels={getIntensityFromLevel:()=> 'NORMAL',getLevelFromMessages:()=>({level:1})}
function room(settings={}) {
 const calls=[],logs=[]
 const ai=compile('lib/ai.ts',{'./levels':levels},{
  process:{env:{OPENROUTER_API_KEY:'synthetic-line-key',DEEPINFRA_TOKEN:'synthetic-tts-key',...settings.env}},
  console:{log(...v){logs.push(v)},warn(...v){logs.push(v)},error(...v){logs.push(v)}},
  fetch:async(url,opts)=>{calls.push({url,opts,payload:JSON.parse(opts.body)});if(settings.fetch)return settings.fetch(url,opts);return Response.json(url.includes('openrouter')?{choices:[{message:{content:'*smiles* "A synthetic spoken line for you."'}}]}:{audio:'AAAA'})},
 })
 const options={attemptId:UUID,snapshot:ai.getDurableAudioProviderSnapshot(),...settings.options}
 return {ai,calls,logs,options}
}
const phrase=(h,options=h.options,signal)=>h.ai.generateShortAudioLine([{role:'user',content:'synthetic conversation'}],'Synthetic adult character','en',1,signal,options)
const tts=(h,options=h.options,signal)=>h.ai.generateAudio('A synthetic spoken line for you.','female','en',0.5,signal,options)

test('snapshot is frozen, credential-free and construction/preflight do not contact providers',()=>{
 const h=room();h.ai.assertDurableAudioProvidersReady()
 assert.equal(h.options.snapshot.version,1)
 assert.equal(h.options.snapshot.line.model,'deepseek/deepseek-v4-flash-0731')
 assert.equal(h.options.snapshot.tts.model,'ResembleAI/chatterbox-multilingual')
 assert.equal(h.options.snapshot.tts.voice,'provider_default')
 assert(Object.isFrozen(h.options.snapshot));assert(Object.isFrozen(h.options.snapshot.line));assert(Object.isFrozen(h.options.snapshot.tts))
 assert(!JSON.stringify(h.options.snapshot).includes('synthetic'))
 assert.equal(h.calls.length,0)
})

test('durable phrase is one fixed-model request with identical prompt, cleaning and parameters to legacy',async()=>{
 const h=room(),old=room()
 const expected=await old.ai.generateShortAudioLine([{role:'user',content:'synthetic conversation'}],'Synthetic adult character','en',1)
 const result=await phrase(h)
 assert.equal(result.text,'"A synthetic spoken line for you.')
 assert.equal(result.text,expected.text);assert.equal(result.emotion,expected.emotion);assert.equal(result.exaggeration,expected.exaggeration)
 assert.equal(h.calls.length,1);assert.equal(old.calls.length,1)
 assert.equal(JSON.stringify(h.calls[0].payload),JSON.stringify(old.calls[0].payload))
 assert.equal(h.calls[0].payload.model,h.options.snapshot.line.model)
 assert.equal(h.calls[0].opts.redirect,'error');assert.equal(h.calls[0].opts.cache,'no-store')
 assert.equal(h.logs.length,0)
 assert(!JSON.stringify(h.calls[0].payload).includes(UUID))
 assert.equal(h.calls[0].opts.headers['Idempotency-Key'],undefined)
})

test('durable TTS preserves the existing model, default voice and language/exaggeration payload',async()=>{
 const h=room(),old=room()
 assert.equal(await tts(h),'AAAA');assert.equal(await old.ai.generateAudio('A synthetic spoken line for you.','female','en',0.5),'AAAA')
 assert.equal(h.calls.length,1)
 assert.equal(h.calls[0].url,'https://api.deepinfra.com/v1/inference/ResembleAI/chatterbox-multilingual')
 assert.equal(JSON.stringify(h.calls[0].payload),JSON.stringify(old.calls[0].payload))
 assert.equal(JSON.stringify(h.calls[0].payload),JSON.stringify({text:'A synthetic spoken line for you.',language:'en',exaggeration:0.5}))
 assert.equal(h.logs.length,0)
 assert(!JSON.stringify(h.calls[0].payload).includes(UUID))
})

for(const phase of ['phrase','tts']) {
 const call=phase==='phrase'?phrase:tts
 test(phase+': missing credential fails with fixed nonsecret error and no HTTP',async()=>{
  const h=room({env:{[phase==='phrase'?'OPENROUTER_API_KEY':'DEEPINFRA_TOKEN']:''}})
  await assert.rejects(call(h),new RegExp('audio_'+phase+'_credentials_unavailable'))
  assert.equal(h.calls.length,0);assert.equal(h.logs.length,0)
 })
 test(phase+': malformed attempt or changed model rejects before HTTP',async()=>{
  for(const options of [{attemptId:'unknown'}, {snapshot:{version:1,line:{provider:'openrouter',model:'https://attacker.invalid'},tts:{provider:'deepinfra',model:'other',voice:'other'}}},{deadlineAt:NaN}]){
   const h=room({options});await assert.rejects(call(h),/audio_provider_(attempt_invalid|snapshot_changed)/);assert.equal(h.calls.length,0)
  }
 })
 test(phase+': pre-aborted and expired attempts cannot start external work',async()=>{
  const h=room();await assert.rejects(call(h,h.options,AbortSignal.abort()),/audio_provider_deadline_exceeded/)
  await assert.rejects(call(h,{...h.options,deadlineAt:Date.now()-1}),/audio_provider_deadline_exceeded/)
  assert.equal(h.calls.length,0)
 })
 test(phase+': ambiguous transport performs exactly one request and never exposes upstream secrets',async()=>{
  const h=room({fetch:async()=>{throw Error('upstream-secret-token')}})
  await assert.rejects(call(h),{message:'audio_'+phase+'_transport_failed'})
  assert.equal(h.calls.length,1);assert.equal(h.logs.length,0)
 })
 test(phase+': HTTP error performs exactly one request and never logs provider payload',async()=>{
  const h=room({fetch:async()=>Response.json({error:'upstream-secret-token'},{status:503})})
  await assert.rejects(call(h),{message:'audio_'+phase+'_provider_failed'})
  assert.equal(h.calls.length,1);assert.equal(h.logs.length,0)
 })
 test(phase+': in-flight deadline aborts the same request without fallback',async()=>{
  const h=room({fetch:async(url,opts)=>new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(Error('secret')),{once:true}))})
  await assert.rejects(call(h,{...h.options,deadlineAt:Date.now()+100}),/audio_provider_deadline_exceeded/)
  assert.equal(h.calls.length,1)
 })
 test(phase+': response limit applies before parsing advertised oversized bodies',async()=>{
  const h=room({fetch:async()=>new Response('sensitive',{headers:{'content-length':String(phase==='phrase'?65537:12*1024*1024+1)}})})
  await assert.rejects(call(h),/audio_provider_response_too_large/)
  assert.equal(h.calls.length,1);assert.equal(h.logs.length,0)
 })
 test(phase+': malformed JSON and error-bearing 200 responses cannot produce a result',async()=>{
  for(const response of [()=>new Response('secret-json-error'),()=>Response.json({error:'secret-provider-error',audio:'AAAA',choices:[{message:{content:'irrelevant'}}]})]){
   const h=room({fetch:async()=>response()});await assert.rejects(call(h),/audio_(provider_response_invalid|phrase_provider_failed|tts_provider_failed)/);assert.equal(h.calls.length,1);assert.equal(h.logs.length,0)
  }
 })
}

test('TTS phase needs only its own credential once the phrase is already durable',async()=>{
 const h=room({env:{OPENROUTER_API_KEY:undefined}})
 h.ai.assertDurableAudioProvidersReady('tts')
 assert.throws(()=>h.ai.assertDurableAudioProvidersReady(),/audio_phrase_credentials_unavailable/)
 assert.equal(await tts(h),'AAAA')
})

test('phrase rejects reasoning-only or empty cleaned outputs rather than trying another model',async()=>{
 for(const content of [undefined,'','*only stage directions*']){
  const h=room({fetch:async()=>Response.json({choices:[{message:{content,reasoning:'secret reasoning'}}]})})
  await assert.rejects(phrase(h),/audio_phrase_response_invalid/);assert.equal(h.calls.length,1);assert.equal(h.logs.length,0)
 }
})

test('phrase and TTS validation never send malformed backend inputs',async()=>{
 const h=room()
 await assert.rejects(h.ai.generateShortAudioLine([],'Synthetic','en',0,undefined,h.options),/audio_provider_invalid_input/)
 await assert.rejects(h.ai.generateAudio('','female','en',0.5,undefined,h.options),/audio_provider_invalid_input/)
 await assert.rejects(h.ai.generateAudio('Synthetic','female','en',2,undefined,h.options),/audio_provider_invalid_input/)
 assert.equal(h.calls.length,0)
})

test('streamed oversized phrase is bounded even without a Content-Length header',async()=>{
 const h=room({fetch:async()=>new Response('x'.repeat(65537))})
 await assert.rejects(phrase(h),/audio_provider_response_too_large/);assert.equal(h.calls.length,1)
})

for (const phase of ['phrase','tts']) test(phase+': upstream error text cannot impersonate a safe local error prefix',async()=>{
 const h=room({fetch:async()=>{throw Error('audio_upstream_secret-token')}})
 await assert.rejects((phase==='phrase'?phrase:tts)(h),{message:'audio_'+phase+'_transport_failed'})
 assert.equal(h.calls.length,1);assert.equal(h.logs.length,0)
})
