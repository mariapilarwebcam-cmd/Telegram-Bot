'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {photoRoom,clientRoom,barrier,record,loader}=require('./helpers/bl23-r2-cost-fixture.cjs')

test('B1-01 new photo repeats previous reference downloads: measured baseline, not optimized',{timeout:30000},async t=>{
 const h=photoRoom(t),photos=[h.seed('u','female_model',1),h.seed('u','female_model',2),h.seed('u','female_model',3)],client=clientRoom(h);t.after(()=>client.close())
 client.render(photos.slice(0,2).map(p=>p.ref));await client.settle();assert.equal(Object.keys(client.state.photos).length,2);const initial=h.r2.snapshot();assert.equal(initial.GET,2)
 client.render(photos.map(p=>p.ref));await client.settle();const total=h.r2.snapshot();assert.equal(Object.keys(client.state.photos).length,3);assert.equal(total.GET-initial.GET,3);assert.equal(total.getBytes-initial.getBytes,photos.reduce((n,p)=>n+p.bytes,0));assert.equal(total.PUT,0);assert.equal(total.clientBytes,total.getBytes)
 record(t,'B1-01',{result:'PASS_CHARACTERIZATION',initial,afterAppend:total,repeatedOldGET:2,extractedSourceHash:client.extractedSourceHash})
})
test('B1-02 same-effect deduplication versus simultaneous independent consumers',{timeout:30000},async t=>{
 const h=photoRoom(t),photo=h.seed(),client=clientRoom(h);t.after(()=>client.close());client.render([photo.ref,photo.ref]);await client.settle();assert.equal(h.r2.counters.GET,1);const sameEffect=h.r2.snapshot();h.r2.reset()
 const gate=barrier(2);h.r2.controls.beforeGet=()=>gate.arrive();const both=Promise.all([h.loadPhoto(photo.ref),h.loadPhoto(photo.ref)]);await gate.entered;assert.equal(h.r2.counters.GET,2);gate.release();const blobs=await both;assert(blobs.every(b=>b.size===photo.bytes));assert.equal(h.r2.counters.getBytes,2*photo.bytes);assert.equal(h.r2.counters.clientBytes,2*photo.bytes)
 record(t,'B1-02',{result:'PASS_CHARACTERIZATION',sameEffect,independentConsumers:h.r2.snapshot()})
})
test('B1-03 owner, character and unmounted-session isolation; any leak is blocking',{timeout:30000},async t=>{
 const h=photoRoom(t),a=h.seed('u','female_model',1),b=h.seed('other','female_model',2),c=h.seed('u','male_actor',3);const economy=h.economy()
 const denyBefore=h.r2.snapshot();await assert.rejects(h.loadPhoto(a.ref,'other'));await assert.rejects(h.loadPhoto(a.ref,''));assert.equal(h.r2.counters.GET,denyBefore.GET);assert.equal(h.economy(),economy)
 for(const [oldPhoto,newPhoto,oldScope,newScope] of [[a,b,{user:'u',character:1},{user:'other',character:2}],[a,c,{user:'u',character:1},{user:'u',character:3}]]){
  const client=clientRoom(h);t.after(()=>client.close());const gate=barrier(1);let held=false;h.r2.controls.beforeGet=key=>{if(key===oldPhoto.key&&!held){held=true;return gate.arrive()}};client.render([oldPhoto.ref],oldScope);await gate.entered;client.render([newPhoto.ref],newScope);gate.release();await client.settle();assert.deepEqual(Object.keys(client.state.photos),[newPhoto.ref],'BLOCKING: stale photo crossed owner/character');assert.equal(client.resources.size,1);client.close();assert.equal(client.resources.size,0)
 }
 const oldSession=clientRoom(h),nextSession=clientRoom(h);t.after(()=>{oldSession.close();nextSession.close()});const gate=barrier(1);let held=false;h.r2.controls.beforeGet=key=>{if(key===a.key&&!held){held=true;return gate.arrive()}};oldSession.render([a.ref],{user:'u',character:1});await gate.entered;oldSession.close();nextSession.render([a.ref],{user:'u',character:1});gate.release();await Promise.all([oldSession.settle(),nextSession.settle()]);assert.deepEqual(Object.keys(oldSession.state.photos),[],'BLOCKING: unmounted session published bytes');assert.deepEqual(Object.keys(nextSession.state.photos),[a.ref]);assert.equal(oldSession.resources.size,0);assert.equal(h.economy(),economy)
 record(t,'B1-03',{result:'PASS_ISOLATION',counts:h.r2.snapshot(),unauthorizedR2GET:0,sessionModel:'unmount/remount; not real Telegram session authentication'})
})
test('B1-07 historical unextended audio core response contains base64 and URL; playback adds GET',{timeout:30000},async t=>{
 const h=await require('./helpers/audio-operations-harness.cjs').room(t),counts={PUT:0,GET:0,HEAD:0,LIST:0,DELETE:0,putBytes:0,getBytes:0,base64PayloadBytes:0,clientAudioBytes:0}
 const set=h.audioObjects.set.bind(h.audioObjects),get=h.audioObjects.get.bind(h.audioObjects);h.audioObjects.set=(key,bytes)=>{counts.PUT++;counts.putBytes+=bytes.length;return set(key,bytes)};h.audioObjects.get=key=>{counts.GET++;const bytes=get(key);counts.getBytes+=bytes?.length||0;return bytes}
 h.token();const response=await h.generateHistoricalAudio();assert.equal(response.status,200);const text=await response.text(),body=JSON.parse(text);assert.equal(typeof body.audio,'string');assert.equal(typeof body.audio_url,'string');counts.base64PayloadBytes=Buffer.byteLength(body.audio);const api=loader()('lib/audio-playback.ts');const blob=await api.loadAuthorizedAudio(body,async url=>{assert.equal(url,body.audio_url);return h.getContent(new URL(url,'https://local.invalid').search.slice(1))});counts.clientAudioBytes=blob.size
 assert.equal(counts.PUT,1);assert.equal(counts.GET,1);assert.equal(counts.putBytes,44);assert.equal(counts.getBytes,44);assert.equal(counts.base64PayloadBytes,60);assert.equal(blob.size,44);assert.equal(h.database.prepare('SELECT COUNT(*) n FROM user_inventory').get().n,0);assert.equal(h.calls.filter(c=>c==='tts').length,1)
 const legacy=await api.loadAuthorizedAudio({audio:body.audio},()=>assert.fail('Base64-only playback must not fetch'));assert.equal(legacy.size,44);assert.equal(counts.GET,1)
 record(t,'B1-07',{result:'PASS_CHARACTERIZATION',counts,jsonResponseBytes:Buffer.byteLength(text),ttsCalls:1,limitation:'R2 boundary counters use existing legacy fixture; no AWS SDK retries'})
})
