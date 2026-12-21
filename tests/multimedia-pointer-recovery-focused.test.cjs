'use strict'
const assert=require('node:assert/strict')
const {test}=require('node:test')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const load=loader()
const {multimediaPointerStore}=load('lib/multimedia-pointer-store.ts')
const api=load('lib/image-request-client.ts')
const map=()=>{const data=new Map();return {data,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}}
const scope='u:7',freshId='22345678-1234-4234-8234-123456789abc'
const key=(audio,archive=false)=>(audio?'a33:pending-audio:':'s32:pending-image:')+scope+(archive?':previous':'')
const imageResult={message_id:42,image_url:'https://images.invalid/recovered.webp',cost:15,remaining_gems:85}
const audioResult={message_id:42,audio_url:'/api/audio-operations/content?message_id=42',cost:15,remaining_gems:85}
const success=(audio,payload)=>Response.json({...payload,canonical_replay:true})

test('strict writes reject historical aliases and unsupported shapes while tolerant reads normalize only valid legacy values',()=>{
 const local=map(),session=map(),pointer=multimediaPointerStore(local,session)
 const current={version:1,requestId:'current',startedAt:Date.now(),body:{character_id:7,commercial_opportunity_id:'op'}}
 assert.deepEqual(JSON.parse(pointer.setItem('s32:pending-image:u:7',JSON.stringify(current))??local.getItem('s32:pending-image:u:7')),current)
 for(const invalid of [
  {...current,version:2},
  {requestId:'legacy',body:{character_id:7}},
  {version:1,request_id:'legacy',body:{character_id:7}},
  {version:1,requestId:'legacy',body:{character_id:0}},
  {version:1,requestId:'legacy',body:{character_id:7},startedAt:'not-a-date'},
  {version:1,requestId:'legacy',character_id:7,body:{}},
 ])assert.throws(()=>pointer.setItem('s32:pending-image:u:7',JSON.stringify(invalid)),/invalid_media_pointer/)
 assert.throws(()=>pointer.setItem('s32:pending-image:u:7:previous',JSON.stringify({requestId:'legacy',characterId:7})),/invalid_media_archive/)
 assert.throws(()=>pointer.setItem('s32:pending-image:u:7:previous',JSON.stringify([{requestId:'legacy',character_id:7}])),/invalid_media_archive/)
 local.setItem('s32:pending-image:u:7',JSON.stringify({request_id:'legacy',character_id:'7',started_at:12345,body:{prompt:'PRIVATE',character_id:'7'}}))
 assert.deepEqual(JSON.parse(pointer.getItem('s32:pending-image:u:7')),{version:1,requestId:'legacy',startedAt:12345,body:{character_id:7}})
 assert.equal(JSON.stringify([...local.data]).includes('PRIVATE'),false)
})

test('versions, identifiers, dates and conflicting aliases are rejected without letting one bad archive entry hide a valid one',()=>{
 const local=map(),session=map(),pointer=multimediaPointerStore(local,session),k='s32:pending-image:u:7'
 for(const bad of [
  {version:2,requestId:'future',body:{character_id:7}},
  {version:1,requestId:'a',request_id:'b',body:{character_id:7}},
  {version:1,requestId:'a',body:{character_id:7},character_id:8},
  {version:1,requestId:'a',body:{character_id:7},startedAt:100,started_at:200},
  {version:1,requestId:'a',body:{character_id:7},startedAt:0},
  {version:1,requestId:'a',body:{character_id:'-7'}},
 ]){
  local.setItem(k,JSON.stringify(bad))
  assert.equal(pointer.getItem(k),null)
  assert.equal(local.getItem(k),null)
 }
 local.setItem(k+':previous',JSON.stringify([
  {requestId:'valid',character_id:'7',archived_at:20},
  {requestId:'conflict',request_id:'other',characterId:7},
  {version:2,requestId:'future',characterId:7},
  {requestId:'bad-date',characterId:7,archivedAt:'today'},
  {requestId:'other-character',characterId:8},
  {requestId:'also-valid',characterId:7,opportunity:'op-2'},
 ]))
 assert.deepEqual(JSON.parse(pointer.getItem(k+':previous')),[
  {requestId:'valid',characterId:7,archivedAt:20},
  {requestId:'also-valid',characterId:7,opportunity:'op-2'},
 ])
 assert.equal(JSON.stringify([...local.data]).includes('PRIVATE'),false)
})

test('durable localStorage takes precedence over a stale session shadow and an invalid durable value yields to a valid session value',()=>{
 const local=map(),session=map(),pointer=multimediaPointerStore(local,session),k='s32:pending-image:u:7'
 local.setItem(k,JSON.stringify({version:1,requestId:'durable',startedAt:10,body:{character_id:7}}))
 session.setItem(k,JSON.stringify({version:1,requestId:'shadow',startedAt:11,body:{character_id:7}}))
 assert.equal(JSON.parse(pointer.getItem(k)).requestId,'durable')
 assert.equal(session.getItem(k),null)
 pointer.removeItem(k);assert.equal(pointer.getItem(k),null,'the old session pointer must not resurrect')
 local.setItem(k,JSON.stringify({version:2,requestId:'broken',body:{character_id:7}}))
 session.setItem(k,JSON.stringify({version:1,requestId:'session-valid',startedAt:12,body:{character_id:7,prompt:'PRIVATE'}}))
 assert.deepEqual(JSON.parse(pointer.getItem(k)),{version:1,requestId:'session-valid',startedAt:12,body:{character_id:7}})
 assert.equal(local.getItem(k)!==null,true);assert.equal(session.getItem(k),null)
 assert.equal(JSON.stringify([...local.data]).includes('PRIVATE'),false)
})

test('a pending pointer with requestId but no character_id reconciles its original operation instead of generating again',async()=>{
 for(const audio of [false,true]){
  const local=map(),session=map(),pointer=multimediaPointerStore(local,session),k=key(audio)
  local.setItem(k,JSON.stringify({version:1,requestId:'recoverable',body:{prompt:'PRIVATE'}}))
  const calls=[]
  const send=async(url,init)=>{
   calls.push([url,JSON.parse(init.body).request_id,JSON.parse(init.body).character_id])
   return url.endsWith('/reconcile')?success(audio,audio?audioResult:imageResult):Response.json({error:'unexpected_generation'},{status:500})
  }
  const response=await (audio
   ?api.requestAudio({scope,body:{character_id:7},storage:pointer,independent:true,newIntent:true,uuid:()=>freshId,send})
   :api.requestImage({scope,body:{character_id:7},storage:pointer,independent:true,uuid:()=>freshId,send}))
  assert.equal(response.status,200)
  assert.equal((await response.json()).message_id,42)
  assert.deepEqual(calls,[[audio?'/api/audio-operations/v2/reconcile':'/api/image-operations/reconcile','recoverable',7]])
  assert.equal(pointer.getItem(k),null)
  assert.equal(JSON.stringify([...local.data]).includes('PRIVATE'),false)
  if(audio){
   const replay=await api.requestAudio({scope,body:{character_id:7},storage:pointer,send:()=>assert.fail('acquired audio must replay locally')})
   assert.equal((await replay.json()).replay,true)
  }
 }
})

test('pending and previously charged successes clear the pointer once without another generation; archived paid results reconcile once',async()=>{
 for(const audio of [false,true]){
  const local=map(),session=map(),pointer=multimediaPointerStore(local,session),k=key(audio)
  local.setItem(k,JSON.stringify({version:1,requestId:'pending-success',startedAt:Date.now(),body:{character_id:7}}))
  const calls=[]
  const response=await (audio
   ?api.requestAudio({scope,body:{character_id:7},storage:pointer,independent:true,reconcileOnly:true,send:async(url,init)=>{calls.push([url,JSON.parse(init.body).request_id]);return success(true,audioResult)}})
   :api.requestImage({scope,body:{character_id:7},storage:pointer,independent:true,reconcileOnly:true,send:async(url,init)=>{calls.push([url,JSON.parse(init.body).request_id]);return success(false,imageResult)}}))
  assert.equal(response.status,200)
  assert.deepEqual(calls,[[audio?'/api/audio-operations/v2/reconcile':'/api/image-operations/reconcile','pending-success']])
  assert.equal(pointer.getItem(k),null)
  assert.equal(pointer.getItem(k+':previous'),null)
  // Previously charged archived result: one reconciliation call, no generation/debit.
  const archive=key(audio,true)
  pointer.setItem(archive,JSON.stringify([{requestId:'paid-before',characterId:7,archivedAt:1}]))
  const archiveCalls=[]
  const outcomes=[]
  await api.reconcileArchivedMedia({scope,audio,storage:pointer,signal:new AbortController().signal,
   send:async(url,init)=>{archiveCalls.push([url,JSON.parse(init.body).request_id]);return success(audio,audio?audioResult:imageResult)},
   onOutcome:(data,published)=>outcomes.push([data.message_id,published])})
  assert.deepEqual(archiveCalls,[[audio?'/api/audio-operations/v2/reconcile':'/api/image-operations/reconcile','paid-before']])
  assert.deepEqual(outcomes,[[42,true]])
  assert.deepEqual(JSON.parse(pointer.getItem(archive)),[])
 }
})

test('valid acquired audio pointers and session-only legacy audio are preserved',()=>{
 const local=map(),session=map(),key='a33:last-audio:u:7'
 const pointer=multimediaPointerStore(local,session)
 pointer.setItem(key,JSON.stringify({message_id:8,audio_url:'/api/audio-operations/content?message_id=8',audio_text:'SECRET',prompt:'PRIVATE'}))
 assert.deepEqual(JSON.parse(multimediaPointerStore(local,map()).getItem(key)),{message_id:8,audio_url:'/api/audio-operations/content?message_id=8'})
 assert.equal(JSON.stringify([...local.data]).includes('PRIVATE'),false)
 session.setItem('a33:last-audio:legacy',JSON.stringify({audio:'legacy-bytes'}))
 assert.equal(JSON.parse(multimediaPointerStore(local,session).getItem('a33:last-audio:legacy')).audio,'legacy-bytes')
 assert.equal(local.getItem('a33:last-audio:legacy'),null)
})

test('missing-character recovery is bound to storage scope across reloads and character switches, never to another request character',async()=>{
 for(const audio of [false,true]){
  const local=map(),session=map(),scope7=JSON.stringify(['u',7]),scope8=JSON.stringify(['u',8])
  const key7=key(audio).replace(scope,scope7),key8=key(audio).replace(scope,scope8)
  local.setItem(key7,JSON.stringify({version:1,requestId:'recover-seven',body:{prompt:'PRIVATE'}}))
  const calls=[]
  const send=async(url,init)=>{const body=JSON.parse(init.body);calls.push([url,body.request_id,body.character_id]);return Response.json({error:'operation_failed',refunded:true},{status:409})}
  const apiFor=()=>audio?api.requestAudio:api.requestImage
  const first=await apiFor()({scope:scope7,body:{character_id:8},storage:multimediaPointerStore(local,session),independent:true,newIntent:true,uuid:()=>assert.fail('cross-character repair must not create'),send})
  assert.equal(first.status,409);assert.deepEqual(calls,[])
  assert.equal(JSON.parse(local.getItem(key7)).requestId,'recover-seven','the unproven pointer remains for its real character')
  // Reloading the chat resolves it using the character encoded in the storage scope.
  const reloaded=multimediaPointerStore(local,session)
  const second=await apiFor()({scope:scope7,body:{character_id:7},storage:reloaded,independent:true,newIntent:true,uuid:()=>assert.fail('recovery must not create'),send})
  assert.equal(second.status,409);assert.deepEqual(calls,[[audio?'/api/audio-operations/v2/reconcile':'/api/image-operations/reconcile','recover-seven',7]])
  assert.equal(reloaded.getItem(key7),null)
  // A second character has its own scope and cannot consume the first pointer.
  local.setItem(key8,JSON.stringify({version:1,requestId:'recover-eight',body:{}}))
  const switched=await apiFor()({scope:scope8,body:{character_id:8},storage:multimediaPointerStore(local,session),independent:true,newIntent:true,uuid:()=>assert.fail('recovery must not create'),send})
  assert.equal(switched.status,409)
  assert.deepEqual(calls.at(-1),[audio?'/api/audio-operations/v2/reconcile':'/api/image-operations/reconcile','recover-eight',8])
  assert.equal(JSON.stringify([...local.data]).includes('PRIVATE'),false)
 }
})

test('a conflicting character identity under another scope is discarded without reconciling the other character and without blocking a fresh request',async()=>{
 const local=map(),session=map(),scope7=JSON.stringify(['u',7]),k='s32:pending-image:'+scope7
 local.setItem(k,JSON.stringify({version:1,requestId:'foreign-identity',startedAt:Date.now(),body:{character_id:8}}))
 local.setItem(k+':previous',JSON.stringify([{requestId:'foreign-archive',characterId:8},{requestId:'my-archive',characterId:7}]))
 const pointer=multimediaPointerStore(local,session)
 assert.equal(pointer.getItem(k),null)
 assert.deepEqual(JSON.parse(pointer.getItem(k+':previous')),[{requestId:'my-archive',characterId:7}])
 const calls=[]
 const send=async(url,init)=>{const body=JSON.parse(init.body);calls.push([url,body.request_id,body.character_id]);return Response.json({error:'operation_failed',refunded:true},{status:409})}
 const reconcile=await api.requestImage({scope:scope7,body:{character_id:7},storage:pointer,reconcileOnly:true,independent:true,send})
 assert.equal(reconcile.status,409);assert.equal((await reconcile.json()).error,'operation_unknown');assert.deepEqual(calls,[])
 const fresh=await api.requestImage({scope:scope7,body:{character_id:7},storage:pointer,independent:true,uuid:()=>freshId,send})
 assert.equal((await fresh.json()).refunded,true)
 assert.deepEqual(calls,[['/api/generate-image',freshId,7]])
 assert.equal(pointer.getItem(k),null)
})

test('recoverable archive entries from localStorage and sessionStorage are merged without duplicates or cross-character entries',()=>{
 const local=map(),session=map(),k='s32:pending-image:["u",7]:previous'
 local.setItem(k,JSON.stringify([{requestId:'durable',characterId:7},{requestId:'shared',characterId:7}]))
 session.setItem(k,JSON.stringify([{requestId:'session-only',characterId:7},{requestId:'shared',characterId:7,opportunity:'old'},{requestId:'foreign',characterId:8}]))
 const pointer=multimediaPointerStore(local,session)
 assert.deepEqual(JSON.parse(pointer.getItem(k)),[
  {requestId:'session-only',characterId:7},
  {requestId:'shared',characterId:7},
  {requestId:'durable',characterId:7},
 ])
 assert.equal(session.getItem(k),null)
 assert.deepEqual(JSON.parse(pointer.getItem(k)).map(entry=>entry.requestId),['session-only','shared','durable'])
})
