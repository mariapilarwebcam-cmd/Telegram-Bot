const {test}=require('node:test'),assert=require('node:assert/strict')
const {compile}=require('./helpers/audio-operations-harness.cjs')
function setup(send){
 const api=compile('lib/image-request-client.ts',{})
 const values=new Map(),calls=[];let n=0
 const input={scope:'123456:7',body:{character_id:7,text:'original'},uuid:()=> 'a1234567-1234-4234-8234-'+String(++n).padStart(12,'0'),
  storage:{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},
  send:async(url,init)=>{calls.push({url,init,body:JSON.parse(init.body)});return send(url,init,calls.length)}}
 return{api,input,values,calls}
}
const success=()=>Response.json({audio_url:'/api/audio-operations/content?operation_id=1',message_id:42,audio_text:'Synthetic',cost:0})
test('audio: result saved and replayed free; explicit new intent creates a new ID',async()=>{
 const h=setup(async()=>success())
 assert.equal((await h.api.requestAudio(h.input)).status,200)
 assert.equal((await h.api.requestAudio(h.input)).status,200)
 assert.equal(h.calls.length,1)
 assert.equal((await h.api.requestAudio({...h.input,newIntent:true})).status,200)
 assert.notEqual(h.calls[0].body.request_id,h.calls[1].body.request_id)
})
for(const failure of ['network','html404','unknown','review','auth','redirect'])test('audio: '+failure+' retains pending ID across reload and explicit new click',async()=>{
 let consumed=0
 const h=setup(async(url,init,n)=>{
  if(url==='/api/audio-operations/v2/generate'){consumed++;throw Error('versioned server consumed then response lost')}
  assert.equal(init.redirect,'error')
  if(failure==='network'||failure==='redirect')throw Error(failure)
  if(failure==='html404')return new Response('<html>old server</html>',{status:404})
  if(failure==='auth')return Response.json({error:'Unauthorized'},{status:401})
  return Response.json({error:failure==='review'?'operation_under_review':'operation_unknown'},{status:409})
 })
 assert.equal((await h.api.requestAudio(h.input)).status,409)
 const reloaded=compile('lib/image-request-client.ts',{})
 assert.equal((await reloaded.requestAudio({...h.input,newIntent:true,body:{character_id:7,text:'different'}})).status,409)
 assert.equal(consumed,1);assert.equal(h.calls[1].url,'/api/audio-operations/v2/reconcile')
 assert.equal(h.calls[0].body.request_id,h.calls[1].body.request_id)
 assert.equal(h.values.has('a33:pending-audio:'+h.input.scope),true)
})
test('audio: lost response reconciles published message without consuming or appending twice',async()=>{
 const h=setup(async(url)=>{if(url==='/api/audio-operations/v2/generate')throw Error('response lost');return success()})
 await h.api.requestAudio(h.input)
 const r=await h.api.requestAudio(h.input);assert.equal(r.status,200)
 const data=await r.json();let messages=[{id:42,content:'existing'}]
 messages=h.api.appendUniqueMessage(messages,{id:data.message_id,content:'published'})
 assert.equal(messages.length,1)
 assert.equal(h.values.has('a33:pending-audio:'+h.input.scope),false)
 assert.equal((await h.api.requestAudio(h.input)).status,200);assert.equal(h.calls.length,2)
})
test('audio: simultaneous double click sends one economic POST',async()=>{
 let release;const gate=new Promise(r=>release=r)
 const h=setup(async()=>{await gate;return success()})
 const first=h.api.requestAudio(h.input)
 assert.equal((await h.api.requestAudio(h.input)).status,409)
 release();assert.equal((await first).status,200);assert.equal(h.calls.length,1)
})
test('audio: failing durable storage never dispatches an economic request',async()=>{
 const h=setup(async()=>{assert.fail('Should not send')})
 h.input.storage.setItem=()=>{throw Error('storage denied')}
 assert.equal((await h.api.requestAudio(h.input)).status,409)
 assert.equal(h.calls.length,0)
})
test('audio: no token rejection closes pending without a legacy fallback POST',async()=>{
 const h=setup(async()=>Response.json({error:'audio_token_unavailable'},{status:402}))
 assert.equal((await h.api.requestAudio(h.input)).status,402)
 assert.equal(h.values.size,0);assert.equal(h.calls.length,1)
})

test('audio: mount reconciliation without a pending record never generates',async()=>{
 const h=setup(async()=>{assert.fail('No operation to reconcile')})
 assert.equal((await h.api.requestAudio({...h.input,reconcileOnly:true})).status,409)
 assert.equal(h.calls.length,0)
})
test('audio: checking after another view cleared the pointer cannot consume another resource', async () => {
  const h = setup(async () => assert.fail('checking a cleared intention cannot send HTTP'))
  const response = await h.api.requestAudio({...h.input,newIntent:false,reconcileOnly:true})
  assert.equal((await response.json()).error,'operation_unknown')
  assert.equal(h.calls.length,0)
})

test('audio: only a confirmed restitution closes the pointer and displays the refund', async () => {
  const h = setup(async (_url, _init, attempt) => {
    if (attempt === 1) throw Error('lost response')
    if (attempt === 2) return Response.json({error:'operation_failed'}, {status:409})
    return Response.json({error:'operation_failed',refunded:true,resolution:'exact_restitution',message:'provider detail'}, {status:409})
  })
  await h.api.requestAudio(h.input)
  const incomplete = await h.api.requestAudio({...h.input,reconcileOnly:true})
  assert.equal((await incomplete.json()).error,'audio_request_unresolved')
  assert(h.values.has('a33:pending-audio:'+h.input.scope))
  const reply = await h.api.requestAudio({...h.input,reconcileOnly:true})
  const data = await reply.json()
  assert.match(h.api.audioRequestError(data,'es'), /Se ha devuelto/)
  assert.doesNotMatch(h.api.audioRequestError(data,'en'), /provider detail/)
  assert(!h.values.has('a33:pending-audio:'+h.input.scope))
  assert.equal(h.calls.filter(call=>call.url.endsWith('/generate')).length,1)
  assert.equal(new Set(h.calls.map(call=>call.body.request_id)).size,1)
})

test('audio: missing storage is explicit pre-consumption failure, with no automatic retry',async()=>{
 const h=setup(async()=>Response.json({error:'audio_storage_unavailable'},{status:503}))
 assert.equal((await h.api.requestAudio(h.input)).status,503)
 assert.equal(h.values.size,0);assert.equal(h.calls.length,1)
})

test('audio: old server missing versioned generation endpoint cannot ignore token-only intent',async()=>{
 let legacyCalls=0
 const h=setup(async url=>{
  if(url==='/api/generate-audio'){legacyCalls++;return success()}
  return new Response('<html>old server</html>',{status:404})
 })
 const input={...h.input,body:{character_id:7,audio_token_only:true}}
 assert.equal((await h.api.requestAudio(input)).status,409)
 assert.equal((await h.api.requestAudio({...input,newIntent:true})).status,409)
 assert.equal(legacyCalls,0)
 assert.deepEqual(h.calls.map(x=>x.url),['/api/audio-operations/v2/generate','/api/audio-operations/v2/reconcile'])
})

test('audio: stale public URL in session never plays or triggers another generation',async()=>{
 const h=setup(async()=>{assert.fail('No automatic network/economic fallback')})
 h.values.set('a33:last-audio:'+h.input.scope,JSON.stringify({audio_url:'https://public.invalid/audio/1.wav',message_id:42}))
 const r=await h.api.requestAudio(h.input)
 assert.equal(r.status,409);assert.equal((await r.json()).error,'private_audio_reference_required')
 assert.equal(h.calls.length,0)
})


test('audio BL08: server3.3 with old economic endpoint cannot consume through an absent v2 endpoint',async()=>{
 let legacy=0;const h=setup(async url=>{if(url==='/api/audio-operations/generate'||url==='/api/generate-audio'){legacy++;return success()}return new Response('not found',{status:404})})
 assert.equal((await h.api.requestAudio(h.input)).status,409)
 assert.equal((await h.api.requestAudio({...h.input,newIntent:true})).status,409)
 assert.equal(legacy,0);assert.deepEqual(h.calls.map(x=>x.url),['/api/audio-operations/v2/generate','/api/audio-operations/v2/reconcile'])
 assert.equal(h.calls[0].body.request_id,h.calls[1].body.request_id)
})
for(const error of ['audio_operations_disabled','audio_services_unavailable','audio_voice_not_configured','audio_voice_configuration_invalid'])test('audio BL08 preflight '+error+' closes only unconsumed intent without fallback',async()=>{
 const h=setup(async()=>Response.json({error},{status:503}));const r=await h.api.requestAudio(h.input)
 assert.equal(r.status,503);assert.equal(h.values.size,0);assert.equal(h.calls.length,1);assert.equal(h.calls[0].url,'/api/audio-operations/v2/generate')
})
