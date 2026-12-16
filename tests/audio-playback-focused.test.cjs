const {test}=require('node:test'),assert=require('node:assert/strict')
const {compile}=require('./helpers/audio-operations-harness.cjs')
const load=()=>compile('lib/audio-playback.ts',{},{Blob,atob})
function wav(){const b=Buffer.alloc(44);b.write('RIFF');b.write('WAVE',8);return b}
test('authorized playback downloads internal reference and creates a local WAV Blob',async()=>{
 const calls=[]
 const api=load()
 const blob=await api.loadAuthorizedAudio({audio_url:'/api/audio-operations/content?operation_id=7'},async(url,init)=>{
  calls.push({url,init});return new Response(wav(),{headers:{'Content-Type':'audio/wav'}})
 })
 assert.equal(blob.type,'audio/wav');assert.equal(blob.size,44)
 assert.equal(calls.length,1);assert.equal(calls[0].init.method,'GET')
 assert.equal(calls[0].init.cache,'no-store');assert.equal(calls[0].init.redirect,'error')
 assert(!calls[0].url.includes('generate'))
})
for(const url of ['https://public.invalid/audio.wav','//public.invalid/x','data:audio/wav;base64,AAAA',
 '/api/generate-audio','/api/audio-operations/content?operation_id=1&redirect=https://bad.invalid',
 '/api/audio-operations/content?operation_id=9007199254740992'])test('playback rejects non-private reference '+url,async()=>{
 const api=load();await assert.rejects(()=>api.loadAuthorizedAudio({audio_url:url},async()=>assert.fail('Network forbidden')))
})
for(const status of [401,404,503])test('playback HTTP '+status+' cannot turn into generation or base64 bypass',async()=>{
 const api=load();let calls=0
 await assert.rejects(()=>api.loadAuthorizedAudio({audio_url:'/api/audio-operations/content?message_id=7',audio:wav().toString('base64')},
  async()=>{calls++;return Response.json({error:'synthetic'},{status})}))
 assert.equal(calls,1)
})
test('legacy authenticated base64 is decoded locally without any network or economic request',async()=>{
 const api=load()
 const blob=await api.loadAuthorizedAudio({audio:wav().toString('base64')},async()=>assert.fail('No network for base64'))
 assert.equal(blob.size,44);assert.equal(Buffer.from(await blob.arrayBuffer()).toString('ascii',0,4),'RIFF')
})
test('playback rejects oversized/malformed data and does not retry automatically',async()=>{
 const api=load()
 await assert.rejects(()=>api.loadAuthorizedAudio({audio:'AAAA'},async()=>assert.fail('No network')))
 let calls=0
 await assert.rejects(()=>api.loadAuthorizedAudio({audio_url:'/api/audio-operations/content?operation_id=7'},async()=>{
  calls++;return new Response('invalid',{headers:{'Content-Type':'audio/wav','Content-Length':String(9*1024*1024)}})
 }))
 assert.equal(calls,1)
})
test('playback honors cancellation without performing another operation',async()=>{
 const api=load(),controller=new AbortController();controller.abort()
 await assert.rejects(()=>api.loadAuthorizedAudio({audio:wav().toString('base64')},async()=>assert.fail('No network'),controller.signal))
})

test('published notes add one playable message and never trust an external reference',()=>{
 const {appendAudioMessage,audioMessageReference}=load()
 const original=[{id:7,role:'user',content:'Hola'}]
 const pointer={message_id:8,audio_url:'/api/audio-operations/content?operation_id=11'}
 const messages=appendAudioMessage(original,pointer)
 assert.equal(messages.length,2)
 assert.equal(audioMessageReference(messages[1].content),pointer.audio_url)
 assert.equal(appendAudioMessage(messages,pointer),messages)
 assert.equal(appendAudioMessage(original,{...pointer,audio_url:'https://invalid.example/voice.wav'}),original)
 assert.equal(original.length,1)
})

test('a recovered audio note slots between persisted neighbors and before a pending bubble',()=>{
 const {appendAudioMessage}=load()
 const messages=[{id:5,role:'user',content:'First'},{id:15,role:'assistant',content:'Later'},{role:'user',content:'Pending'}]
 const pointer={message_id:11,audio_url:'/api/audio-operations/content?message_id=11'}
 const restored=appendAudioMessage(messages,pointer)
 assert.equal(Array.from(restored,x=>x.id).join(','),'5,11,15,')
 assert.equal(appendAudioMessage(restored,pointer),restored)
})
