'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const phrase='Café frío, un buen libro y cero drama. Eso es todo el glamour que necesito por hoy.'
const response=()=>Response.json({choices:[{finish_reason:'stop',message:{content:phrase}}]})
const tooMany=()=>new Response(JSON.stringify({error:{message:'rate limited'}}),{status:429,headers:{'content-type':'application/json','retry-after':'0'}})
async function fixture(t,answers){
 const calls=[]
 const load=loader({env:{OPENROUTER_API_KEY:'synthetic',DEEPINFRA_TOKEN:'synthetic'},fetch:async(url,init)=>{
  calls.push({url,body:JSON.parse(init.body)})
  const next=answers.shift();if(next instanceof Error)throw next
  return next()
 }})
 const ai=load('lib/ai.ts'),{AUDIO_LAUNCH_CATALOG}=load('lib/audio-launch-catalog.ts'),{launchVoiceSnapshot}=load('lib/audio-voice-contract-v3.ts')
 const snapshot=launchVoiceSnapshot(AUDIO_LAUNCH_CATALOG.find(item=>item.id==='es_female_03'))
 const options={attemptId:randomUUID(),conversationStyle:'natural',snapshot,deadlineAt:Date.now()+40000}
 return {ai,calls,options}
}
test('one HTTP 429 transient retry reuses the same model, body and attempt budget and then succeeds',async t=>{
 const h=await fixture(t,[tooMany,response])
 const result=await h.ai.generateShortAudioLine([{role:'user',content:'¿Me guardaste la nota?'}],'Contexto sintético','es',1,undefined,h.options)
 assert.equal(result.text,phrase);assert.equal(h.calls.length,2)
 assert.equal(h.calls[0].url,h.calls[1].url);assert.equal(JSON.stringify(h.calls[1].body),JSON.stringify(h.calls[0].body))
 assert.equal(h.calls[0].body.max_tokens,650);assert.equal(h.calls[0].body.model,'deepseek/deepseek-v4-flash-0731')
 assert.equal(h.calls[0].body.provider.allow_fallbacks,false)
})
test('persistent 429 never exceeds two phrase attempts and keeps terminal provider failure',async t=>{
 const h=await fixture(t,[tooMany,tooMany])
 await assert.rejects(h.ai.generateShortAudioLine([{role:'user',content:'Hola'}],'Contexto','es',1,undefined,h.options),{message:'audio_phrase_provider_failed'})
 assert.equal(h.calls.length,2)
})
test('Retry-After beyond the phrase window or a cancelled wait is not retried',async t=>{
 const delayed=tooMany
 const h=await fixture(t,[()=>new Response('{}',{status:429,headers:{'retry-after':'30'}})])
 await assert.rejects(h.ai.generateShortAudioLine([{role:'user',content:'Hola'}],'Contexto','es',1,undefined,h.options),{message:'audio_phrase_provider_failed'})
 assert.equal(h.calls.length,1)
 const h2=await fixture(t,[()=>new Response('{}',{status:429,headers:{'retry-after':'5'}})])
 const abort=AbortSignal.timeout(20)
 await assert.rejects(h2.ai.generateShortAudioLine([{role:'user',content:'Hola'}],'Contexto','es',1,abort,h2.options),{message:'audio_provider_deadline_exceeded'})
 assert.equal(h2.calls.length,1)
})
test('an absent or invalid Retry-After keeps terminal provider failure',async t=>{
 for(const headers of [{},{'retry-after':'Jan 1 2020'}]){
  const h=await fixture(t,[()=>new Response('{}',{status:429,headers})])
  await assert.rejects(h.ai.generateShortAudioLine([{role:'user',content:'Hola'}],'Contexto','es',1,undefined,h.options),/audio_phrase_provider_failed/)
  assert.equal(h.calls.length,1)
 }
})

test('TTS is never retried after HTTP 429',async t=>{
 const h=await fixture(t,[()=>new Response('{}',{status:429,headers:{'retry-after':'0'}})])
 await assert.rejects(h.ai.generateAudio(phrase,'female','es',h.options.snapshot.tts.exaggeration,undefined,h.options),{message:'audio_tts_provider_failed'})
 assert.equal(h.calls.length,1);assert.match(h.calls[0].url,/deepinfra\.com/)
})
