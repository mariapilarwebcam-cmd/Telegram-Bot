'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {base64Probe,storageRoom,protectedRoom,record}=require('./helpers/bl23-b4-audio-r2-fixture.cjs')
test('legacy storage default still constructs and returns base64; explicit false skips construction',async t=>{
 const h=storageRoom(),input=h.bytes.toString('base64'),probe=base64Probe(t),signal=new AbortController().signal
 const old=await h.api.storeAudio(1,input,signal)
 assert.equal(old.base64,input);assert.equal(probe.reencodes,1);assert.equal(probe.base64Characters,60)
 let manifest;const current=await h.api.storeAudio(2,input,signal,{includeBase64:false,onPrepared:async m=>{h.order.push('prepared');manifest=m}})
 assert.equal(probe.decodedBuffers,2);assert.equal(probe.reencodes,1,'Protected store must not even construct the string')
 assert(!Object.hasOwn(current,'base64'));assert.equal(current.manifest,manifest);assert(Object.isFrozen(manifest));assert.deepEqual(h.order,['put','prepared','put'])
 assert.equal(h.counts.PUT,2);assert.equal(h.counts.GET,0)
 record(t,'B4-01',{legacyBase64Characters:60,protectedBase64Characters:0,reencodes:probe.reencodes,counts:h.counts})
})
test('protected real adapter, current client and private playback avoid re-encoding and duplicate transfer',async t=>{
 const h=protectedRoom(t),body=h.body(),probe=base64Probe(t);h.token()
 const response=await h.client.requestAudio({scope:'u:1:synthetic-session',body,storage:h.storage,uuid:()=>body.request_id,send:async(url,init)=>{
  assert.equal(url,'/api/audio-operations/v2/generate');return h.generate(JSON.parse(init.body))
 }})
 assert.equal(response.status,200);const data=await response.json();assert.equal(data.audio,undefined);assert.equal(data.audio_base64,undefined)
 const blob=await h.playback.loadAuthorizedAudio(data,(url,init)=>h.get(url,init))
 assert.equal(blob.size,h.bytes.length);assert.equal(probe.decodedBuffers,1);assert.equal(probe.reencodes,0)
 assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1);assert.equal(h.counts.GET,1);assert.equal(h.counts.getBytes,h.bytes.length)
 assert.equal(h.one('SELECT COUNT(*) n FROM inventory_consumption_reservations').n,1);assert.equal(h.one('SELECT COUNT(*) n FROM conversation_history').n,1)
 assert.equal(h.one('SELECT refunded FROM inventory_operation_results').refunded,0)
 record(t,'B4-02',{base64PayloadBytes:0,probe,PUT:h.calls.put,GET:h.counts.GET,getBytes:h.counts.getBytes,authorizationChecks:h.counts.authorizationChecks,tts:h.calls.tts,limitation:'v2 was already reference-only before B4; improvement is avoided server re-encoding'})
})
test('legacy B1-07 wire contract remains base64 plus URL; base64-only still performs no GET',async t=>{
 const h=await require('./helpers/audio-operations-harness.cjs').room(t);h.token()
 const response=await h.generateHistoricalAudio(),data=await response.json();assert.equal(response.status,200);assert.equal(typeof data.audio,'string');assert.equal(typeof data.audio_url,'string')
 const api=require('./helpers/audio-operations-harness.cjs').compile('lib/audio-playback.ts',{},{Blob,atob});let gets=0
 const blob=await api.loadAuthorizedAudio(data,async url=>{gets++;return h.getContent(new URL(url,'https://local.invalid').search.slice(1))})
 assert.equal(blob.size,44);assert.equal(gets,1);assert.equal(Buffer.byteLength(data.audio),60)
 assert.equal((await api.loadAuthorizedAudio({audio:data.audio},()=>assert.fail('Legacy base64-only must not fetch'))).size,44);assert.equal(gets,1)
 record(t,'B4-03',{historicalBase64Bytes:60,historicalGETBytes:44,GET:1,classification:'legacy compatibility, not a current-v2 regression'})
})
test('denied content never falls back to supplied base64 or generates another operation',async t=>{
 const h=protectedRoom(t),body=h.body(),response=await h.generate(body),data=await response.json();assert.equal(response.status,200)
 for(const auth of ['synthetic-other','invalid']){
  const before=h.counts.GET;await assert.rejects(h.playback.loadAuthorizedAudio({...data,audio:h.bytes.toString('base64')},(url,init)=>h.get(url,init,auth)))
  assert.equal(h.counts.GET,before)
 }
 for(const status of [404,503])await assert.rejects(h.playback.loadAuthorizedAudio({...data,audio:h.bytes.toString('base64')},async()=>Response.json({error:'synthetic'},{status})))
 assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1);assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,1)
})
test('concurrent same durable UUID has one generation, store and economic receipt',async t=>{
 const h=protectedRoom(t),body=h.body(),probe=base64Probe(t),responses=await Promise.all([h.generate(body),h.generate(body)])
 assert(responses.some(r=>r.status===200));assert(responses.every(r=>[200,409].includes(r.status)))
 const replay=await h.reconcile(body);assert.equal(replay.status,200);assert.equal(probe.reencodes,0)
 assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1);assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,1);assert.equal(h.one('SELECT COUNT(*) n FROM conversation_history').n,1);assert.equal(h.one('SELECT refunded FROM inventory_operation_results').refunded,0)
})
test('lost HTTP response reconciles the same UUID without new generation, upload or compensation',async t=>{
 const h=protectedRoom(t),body=h.body();let generationRequests=0,reconciles=0
 const send=async(url,init)=>{const request=JSON.parse(init.body);if(url.endsWith('/generate')){generationRequests++;const r=await h.generate(request);assert.equal(r.status,200);await r.arrayBuffer();throw Error('synthetic response lost')}assert.equal(url,'/api/audio-operations/v2/reconcile');reconciles++;return h.reconcile(request)}
 const input={scope:'u:1:session',body,storage:h.storage,send,uuid:()=>body.request_id}
 assert.equal((await h.client.requestAudio(input)).status,409);assert([...h.map.keys()].some(k=>k.startsWith('a33:pending-audio:')))
 const recovered=await h.client.requestAudio({...input,uuid:()=>assert.fail('Uncertain operation must retain its UUID')})
 assert.equal(recovered.status,200);assert.equal(generationRequests,1);assert.equal(reconciles,1);assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1)
 assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,1);assert.equal(h.one('SELECT refunded FROM inventory_operation_results').refunded,0);assert.equal(h.one('SELECT COUNT(*) n FROM conversation_history').n,1)
})
test('lost PUT acknowledgement keeps the manifest and recovers without upload, re-encoding or speculative refund',async t=>{
 const h=protectedRoom(t),body=h.body(),probe=base64Probe(t);h.state.putFailure=true
 assert.equal((await h.generate(body)).status,409);assert.equal(h.objects.size,1);assert.equal(probe.reencodes,0)
 const row=h.one('SELECT o.refunded,d.artifact_manifest_json FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id');assert.equal(row.refunded,0);assert(row.artifact_manifest_json)
 h.clock.seconds+=301;h.state.putFailure=false;h.state.providersReady=false;h.env.AUDIO_LEGACY_OPERATIONS_ENABLED='false'
 assert.equal((await h.reconcile(body)).status,200);assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1);assert.equal(h.calls.get,1);assert.equal(probe.reencodes,0);assert.equal(h.one('SELECT COUNT(*) n FROM conversation_history').n,1);assert.equal(h.one('SELECT refunded FROM inventory_operation_results').refunded,0)
 record(t,'B4-07',{providerCalls:h.calls.tts,applicationPUT:h.calls.put,applicationRecoveryGET:h.calls.get,base64Constructions:probe.reencodes,refunded:0})
})
test('protected persistence failure prevents PUT and does not construct base64',async t=>{
 const h=storageRoom(),input=h.bytes.toString('base64'),probe=base64Probe(t)
 await assert.rejects(h.api.storeAudio(1,input,new AbortController().signal,{includeBase64:false,onPrepared:async()=>{throw Error('synthetic persistence failure')}}))
 assert.equal(h.counts.PUT,0);assert.equal(probe.reencodes,0);assert.equal(h.objects.size,0)
})
