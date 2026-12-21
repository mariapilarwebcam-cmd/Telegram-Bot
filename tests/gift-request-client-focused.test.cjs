const {test}=require('node:test'),assert=require('node:assert/strict'),{load}=require('./helpers/gacha-operations-fixture.cjs')
function fixture(){const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};const api=load('lib/gift-request-client.ts');return {api,data,storage,input:{owner:'u',characterId:1,outfitKey:'outfit_school',storage,uuid:()=> '11111111-1111-4111-8111-111111111111'},event:{id:1,outfitKey:'outfit_school',status:'pending'}}}
test('lost assignment response persists identity; reload queries the same key, never assigns again',async()=>{const h=fixture(),sent=[];await h.api.requestGiftAssignment({...h.input,send:async(url,init)=>{sent.push(JSON.parse(init.body).idempotency_key);throw Error('lost')}});const reloaded=load('lib/gift-request-client.ts');const result=await reloaded.requestGiftAssignment({...h.input,uuid:()=>assert.fail('new key'),send:async(url,init)=>{assert.equal(url,'/api/gifts/v2/status');assert.equal(JSON.parse(init.body).idempotency_key,sent[0]);return Response.json({success:true,gift_event:h.event})}});assert.equal(result.status,200);assert.equal(h.api.pendingGift(h.storage,'u',1,'outfit_school'),true)})
test('confirmed assignment remains pending until ready; list restores identity even without browser entry',async()=>{const h=fixture();await h.api.requestGiftAssignment({...h.input,send:async()=>Response.json({success:true,gift_result:'created',gift_event:h.event})});assert.equal(h.api.pendingGift(h.storage,'u',1,'outfit_school'),true);h.data.clear();await h.api.recoverGiftList({...h.input,send:async()=>Response.json({success:true,gift_events:[{...h.event,status:'uncertain'}]})});assert.equal(h.api.pendingGift(h.storage,'u',1,'outfit_school'),true);await h.api.recoverGiftList({...h.input,send:async()=>Response.json({success:true,gift_events:[{...h.event,status:'ready'}]})});assert.equal(h.api.pendingGift(h.storage,'u',1,'outfit_school'),false)})
test('old server 404 has no fallback, no new assignment key and no provider processing',async()=>{const h=fixture(),urls=[];const send=async url=>{urls.push(url);return new Response('old 404',{status:404})};await h.api.requestGiftAssignment({...h.input,send});await h.api.requestGiftAssignment({...h.input,send,uuid:()=>assert.fail('new UUID')});assert.deepEqual(urls,['/api/gifts/v2/assign','/api/gifts/v2/status']);assert.equal(h.api.pendingGift(h.storage,'u',1,'outfit_school'),true)})
test('server-confirmed absence permits only same-key explicit retry',async()=>{const h=fixture();await h.api.requestGiftAssignment({...h.input,send:async()=>{throw Error('lost')}});const urls=[];const r=await h.api.requestGiftAssignment({...h.input,uuid:()=>assert.fail('new key'),send:async(url,init)=>{urls.push(url);if(url.endsWith('/status'))return Response.json({error:'gift_event_not_found',not_found:true},{status:404});assert.equal(JSON.parse(init.body).idempotency_key,h.input.uuid());return Response.json({success:true,gift_result:'created',gift_event:h.event})}});assert.equal(r.status,200);assert.deepEqual(urls,['/api/gifts/v2/status','/api/gifts/v2/assign'])})
test('a stored event ID is never replaced by another assignment when lookup fails',async()=>{const h=fixture();h.storage.setItem(h.api.pendingGiftKey('u',1,'outfit_school'),JSON.stringify({version:1,eventId:1}));let calls=0;assert.equal((await h.api.requestGiftAssignment({...h.input,send:async url=>{calls++;assert.ok(url.endsWith('/status'));return Response.json({error:'gift_event_not_found',not_found:true},{status:404})}})).status,409);assert.equal(calls,1)})
test('storage failure prevents submission and concurrent clicks share one pending intention',async()=>{const h=fixture();assert.equal((await h.api.requestGiftAssignment({...h.input,storage:{...h.storage,setItem(){throw Error('quota')}},send:()=>assert.fail('network')})).status,409);let release;const wait=new Promise(r=>release=r);const first=h.api.requestGiftAssignment({...h.input,send:async()=>{await wait;return Response.json({success:true,gift_result:'created',gift_event:h.event})}});assert.equal((await h.api.requestGiftAssignment({...h.input,send:()=>assert.fail('second call')})).status,409);release();assert.equal((await first).status,200)})
test('P0 gift list overlaps share one status read per account and never assign',async()=>{
 const h=fixture(),urls=[]
 let release;const wait=new Promise(resolve=>{release=resolve})
 const recover=(owner=h.input.owner)=>h.api.recoverGiftList({...h.input,owner,send:async url=>{
  urls.push(url);await wait;return Response.json({success:true,gift_events:[]})
 }})
 const first=recover(),second=recover(),other=recover('other')
 assert.deepEqual(urls,['/api/gifts/v2/status','/api/gifts/v2/status'])
 release()
 assert.deepEqual(Array.from(await first),[]);await second;await other
})
test('P0 gift status cannot erase a different or unconfirmed local intention',async()=>{
 const h=fixture(),k=h.api.pendingGiftKey('u',1,'outfit_school')
 const read=()=>h.api.recoverGiftList({...h.input,send:async()=>Response.json({success:true,gift_events:[{...h.event,status:'ready'}]})})
 for(const p of [{version:1,eventId:99},{version:1,key:'unconfirmed'}]){
  h.storage.setItem(k,JSON.stringify(p))
  await read()
  assert.deepEqual(JSON.parse(h.storage.getItem(k)),p)
 }
})
test('P0 stale gift event clears only on authenticated missing response and does not assign on that click',async()=>{
 const h=fixture(),key=h.api.pendingGiftKey('u',1,'outfit_school')
 h.storage.setItem(key,JSON.stringify({version:1,eventId:99}))
 for(const response of [Response.json({error:'gift_schema_incompatible'},{status:503}),Response.json({error:'character_not_found'},{status:404})]){
  await h.api.requestGiftAssignment({...h.input,send:async url=>{assert.match(url,/status$/);return response}})
  assert(h.storage.getItem(key))
 }
 let calls=0
 await h.api.requestGiftAssignment({...h.input,send:async url=>{
  calls++;assert.match(url,/status$/)
  return Response.json({error:'gift_event_not_found',not_found:true},{status:404})
 }})
 assert.equal(calls,1)
 assert.equal(h.storage.getItem(key),null)
})
test('legacy pending key is retained exactly instead of inventing another one',async()=>{const h=fixture();const r=await h.api.requestGiftAssignment({...h.input,legacyKey:'older-session-key',send:async(url,init)=>{assert.equal(JSON.parse(init.body).idempotency_key,'older-session-key');return Response.json({success:true,gift_result:'created',gift_event:h.event})}});assert.equal(r.status,200)})
