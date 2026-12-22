'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const load=loader()
const api=load('lib/image-request-client.ts')
const {multimediaPointerStore}=load('lib/multimedia-pointer-store.ts')
const map=()=>{const data=new Map();return {data,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}}
const scope=JSON.stringify(['quality-owner',7])
const key=(audio,archive=false)=>(audio?'a33:pending-audio:':'s32:pending-image:')+scope+(archive?':previous':'')
const under=()=>Response.json({error:'operation_under_review'},{status:409})
test('reviewed archives back off progressively and keep their due time across reloads for image and audio',async t=>{
 for(const audio of [false,true]){
  let now=1_700_000_000_000;t.mock.method(Date,'now',()=>now)
  const local=map(),session=map(),storage=multimediaPointerStore(local,session),archive=key(audio,true)
  const entry={requestId:'reviewed',characterId:7,archivedAt:now-1000}
  storage.setItem(archive,JSON.stringify([entry]))
  let calls=0
  const send=async()=>{calls++;return under()}
  const run=()=>api.reconcileArchivedMedia({scope,audio,storage,send,onOutcome:()=>assert.fail('no outcome')})
  await run();let saved=JSON.parse(storage.getItem(archive))[0]
  assert.equal(calls,1);assert.equal(saved.pollFailures,1);assert.equal(saved.nextPollAt,now+30_000);assert.equal(saved.archivedAt,entry.archivedAt)
  await run();assert.equal(calls,1,'a reload before the due time must not send')
  for(const [at,delay,expectedCalls] of [[30_000,60_000,2],[90_000,120_000,3],[210_000,300_000,4],[510_000,300_000,5]]){
   now=entry.archivedAt+1000+at;await run();saved=JSON.parse(storage.getItem(archive))[0]
   assert.equal(calls,expectedCalls);assert.equal(saved.nextPollAt,now+delay);assert.ok(saved.pollFailures>=1)
  }
 }
})
test('legacy archives without dates are normalized once and operation_unknown expires safely only after 120 seconds',async t=>{
 for(const audio of [false,true]){
  let now=1_700_000_000_000;t.mock.method(Date,'now',()=>now)
  const local=map(),session=map(),storage=multimediaPointerStore(local,session),archive=key(audio,true)
  local.setItem(archive,JSON.stringify([{requestId:'legacy-review',characterId:7}]))
  const normalized=JSON.parse(storage.getItem(archive))[0]
  assert.equal(normalized.archivedAt,now)
  let calls=0
  const send=async()=>{calls++;return Response.json({error:'operation_unknown'},{status:409})}
  await api.reconcileArchivedMedia({scope,audio,storage,send,onOutcome:()=>assert.fail('no outcome')})
  let saved=JSON.parse(storage.getItem(archive))[0]
  assert.equal(calls,1);assert.equal(saved.archivedAt,now);assert.equal(saved.nextPollAt,now+30_000)
  now+=120_001
  await api.reconcileArchivedMedia({scope,audio,storage,send,onOutcome:()=>assert.fail('no outcome')})
  assert.equal(calls,2);assert.deepEqual(JSON.parse(storage.getItem(archive)),[])
 }
})
test('active pending pointers stay fast while archived ones respect their persisted delay',async t=>{
 let now=1_700_000_000_000;t.mock.method(Date,'now',()=>now)
 const local=map(),session=map(),storage=multimediaPointerStore(local,session),active=key(false),archive=key(false,true)
 storage.setItem(active,JSON.stringify({version:1,requestId:'active-now',startedAt:now-10,body:{character_id:7}}))
 storage.setItem(archive,JSON.stringify([{requestId:'archived-later',characterId:7,archivedAt:now,nextPollAt:now+300_000,pollFailures:3}]))
 const calls=[]
 const response=await api.requestImage({scope,body:{character_id:7},storage,independent:true,reconcileOnly:true,send:async(url,init)=>{calls.push(JSON.parse(init.body).request_id);return Response.json({error:'operation_failed',refunded:true},{status:409})}})
 assert.equal(response.status,409);assert.deepEqual(calls,['active-now']);assert.equal(storage.getItem(active),null)
 await api.reconcileArchivedMedia({scope,audio:false,storage,send:async()=>{assert.fail('archived-not-due')},onOutcome:()=>assert.fail('no outcome')})
})
test('published archive outcomes clear once while identity conflicts stop automatic polling',async t=>{
 let now=1_700_000_000_000;t.mock.method(Date,'now',()=>now)
 for(const audio of [false,true]){
  const local=map(),session=map(),storage=multimediaPointerStore(local,session),archive=key(audio,true)
  storage.setItem(archive,JSON.stringify([{requestId:'paid-content',characterId:7,archivedAt:now}]))
  const outcomes=[]
  await api.reconcileArchivedMedia({scope,audio,storage,onOutcome:(data,ok)=>outcomes.push([data.message_id,ok]),send:async()=>Response.json(audio?{message_id:42,audio_url:'/api/audio-operations/content?operation_id=42'}:{message_id:42,image_url:'/api/photos/content?photo_id=42&variant=original'})})
  assert.deepEqual(outcomes,[[42,true]]);assert.deepEqual(JSON.parse(storage.getItem(archive)),[])
  storage.setItem(archive,JSON.stringify([{requestId:'identity-conflict',characterId:7,archivedAt:now}]))
  let calls=0
  const send=async()=>{calls++;return Response.json({error:'operation_conflict'},{status:409})}
  await api.reconcileArchivedMedia({scope,audio,storage,send,onOutcome:()=>assert.fail('no outcome')})
  const stopped=JSON.parse(storage.getItem(archive))[0]
  assert.equal(calls,1);assert.ok(stopped.nextPollAt>now+1_000_000_000_000)
  await api.reconcileArchivedMedia({scope,audio,storage,send,onOutcome:()=>assert.fail('no outcome')})
  assert.equal(calls,1)
 }
})
test('one-hour page polling of a reviewed archive drops from 301 requests to the progressive schedule',async t=>{
 let now=1_700_000_000_000;t.mock.method(Date,'now',()=>now)
 const start=now,local=map(),session=map(),storage=multimediaPointerStore(local,session),archive=key(false,true)
 storage.setItem(archive,JSON.stringify([{requestId:'long-review',characterId:7,archivedAt:now}]))
 let calls=0
 for(let elapsed=0;elapsed<=3_600_000;elapsed+=12_000){now=start+elapsed;await api.reconcileArchivedMedia({scope,audio:false,storage,send:async()=>{calls++;return under()},onOutcome:()=>assert.fail('no outcome')})}
 assert.equal(calls,15);assert.ok(calls<=Math.ceil(301*0.05),'at least 95% fewer requests')
})

test('malformed success is deferred instead of polled again every 12 seconds',async t=>{
 const now=1_700_000_000_000
 t.mock.method(Date,'now',()=>now)
 const storage=multimediaPointerStore(map(),map()),archive=key(false,true)
 storage.setItem(archive,JSON.stringify([{requestId:'malformed-reply',characterId:7,archivedAt:now}]))
 let calls=0
 const check=()=>api.reconcileArchivedMedia({
  scope,audio:false,storage,send:async()=>{calls++;return Response.json({})},onOutcome:()=>assert.fail('no outcome'),
 })
 await check();await check()
 assert.equal(calls,1)
 assert.equal(JSON.parse(storage.getItem(archive))[0].nextPollAt,now+30_000)
})
