'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {memoryRoom,loader,barrier,record}=require('./helpers/bl23-r2-cost-fixture.cjs')
const ref='/api/photos/content?photo_id=11111111-1111-4111-8111-111111111111&variant=original'
const other=ref.replace('11111111-','22222222-')
function hold(h,key){const gate=barrier(1);let held=false;h.r2.controls.beforeGet=k=>{if(k===key&&!held){held=true;return gate.arrive()}};return gate}
test('B2-01 incremental 2 -> 3 photos reuses two blobs; exact SQL/GET/byte counters',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=[1,2,3].map(n=>h.seed('u','female_model',n)),cache=h.newCache(),c=cache.consume(),economy=h.economy()
 await c.reconcile(p.slice(0,2).map(x=>x.ref));const urls={...c.state.photos},initial=h.r2.snapshot()
 assert.equal(initial.GET,2);assert.equal(initial.descriptorPOST,2);assert.equal(initial.authorizationQueries,4)
 const appended=c.reconcile(p.map(x=>x.ref));assert.deepEqual(Object.keys(c.state.photos),[],'Hide retained bytes during reauthorization');await appended
 const final=h.r2.snapshot();assert.equal(final.GET,3);assert.equal(final.getBytes,69);assert.equal(final.clientBytes,69);assert.equal(final.HEAD,0);assert.equal(final.descriptorPOST,5);assert.equal(final.authorizationQueries,8)
 assert.equal(c.state.photos[p[0].ref],urls[p[0].ref]);assert.equal(c.state.photos[p[1].ref],urls[p[1].ref]);assert.equal(cache.resources.size,3);assert.equal(h.economy(),economy)
 record(t,'B2-01',{initial,final,baselineGET:5,optimizedGET:3})
})
test('B2-02 equivalent consumers share one pending GET and one descriptor; one cancellation preserves the other',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed(),cache=h.newCache(),a=cache.consume(),b=cache.consume(),gate=hold(h,p.key)
 const pa=a.reconcile([p.ref]),pb=b.reconcile([p.ref]);await gate.entered
 assert.equal(h.r2.counters.GET,1);assert.equal(h.r2.counters.descriptorPOST,1);assert.equal(cache.manager.stats().reservedBytes,16*1024*1024)
 a.close();gate.release();await Promise.all([pa,pb]);assert.deepEqual(Object.keys(a.state.photos),[]);assert.deepEqual(Object.keys(b.state.photos),[p.ref]);assert.equal(cache.resources.size,1);assert.equal(h.r2.counters.clientBytes,23)
 record(t,'B2-02',{counts:h.r2.snapshot(),baselineGET:2,optimizedGET:1})
})
test('B2-03 owner, character-manager and session-manager isolation; denied authorization never uses cached bytes',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed(),economy=h.economy(),owner=h.newCache(),a=owner.consume();await a.reconcile([p.ref]);const before=h.r2.counters.GET
 const intruder=h.newCache('other'),b=intruder.consume();await b.reconcile([p.ref]);assert.deepEqual(Object.keys(b.state.photos),[]);assert.equal(h.r2.counters.GET,before)
 const secondCharacter=h.newCache(),c=secondCharacter.consume();await c.reconcile([p.ref]);assert.equal(h.r2.counters.GET,before+1);assert.notEqual(c.state.photos[p.ref],a.state.photos[p.ref])
 owner.manager.dispose();assert.equal(owner.resources.size,0);const nextSession=h.newCache(),d=nextSession.consume();await d.reconcile([p.ref]);assert.equal(h.r2.counters.GET,before+2);assert.equal(h.economy(),economy)
 record(t,'B2-03',{counts:h.r2.snapshot(),crossContextReuse:false,unauthorizedR2GET:0})
})
test('B2-04 revoked grant hides immediately; failed revalidation releases bytes and URLs',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed(),cache=h.newCache(),c=cache.consume();await c.reconcile([p.ref]);h.native.prepare('DELETE FROM photo_access_grants WHERE photo_id=?').run(p.id)
 const before=h.r2.counters.GET,pending=c.reconcile([p.ref]);assert.deepEqual(Object.keys(c.state.photos),[]);await pending
 assert.deepEqual(Object.keys(c.state.photos),[]);assert.equal(cache.resources.size,0);assert.equal(cache.manager.stats().retainedBytes,0);assert.equal(h.r2.counters.GET,before)
})
test('B2-05 wrong reference/variant descriptor rejects reuse without downloading',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed();let corrupt=false
 const cache=h.newCache('u',{send:async(url,init)=>corrupt&&url==='/api/photos/delivery'?Response.json({kind:'proxy',reference:p.ref.replace('original','preview')}):h.send('u',url,init)}),c=cache.consume()
 await c.reconcile([p.ref]);const before=h.r2.counters.GET;corrupt=true;await c.reconcile([p.ref]);assert.deepEqual(Object.keys(c.state.photos),[]);assert.equal(cache.resources.size,0);assert.equal(h.r2.counters.GET,before)
})
test('B2-06 all consumers cancelled abort queued/in-flight work and reject late publication',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed(),cache=h.newCache(),c=cache.consume(),gate=hold(h,p.key),pending=c.reconcile([p.ref]);await gate.entered;c.close();gate.release();await pending
 assert.deepEqual(Object.keys(c.state.photos),[]);assert.equal(cache.resources.size,0);assert.equal(cache.manager.stats().objects,0);assert.equal(cache.manager.stats().retainedBytes,0);assert.equal(cache.manager.stats().reservedBytes,0)
})
test('B2-07 explicit invalidation and removed references revoke URLs; errors are retryable on a new reconciliation',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed(),cache=h.newCache(),c=cache.consume();await c.reconcile([p.ref]);cache.manager.invalidate();assert.deepEqual(Object.keys(c.state.photos),[]);assert.equal(cache.resources.size,0)
 await c.reconcile([p.ref]);assert.equal(h.r2.counters.GET,2);await c.reconcile([]);assert.equal(cache.resources.size,0)
 const object=h.r2.objects.get(p.key);h.r2.objects.delete(p.key);await c.reconcile([p.ref]);assert.deepEqual(Object.keys(c.state.photos),[]);h.r2.objects.set(p.key,object);await c.reconcile([p.ref]);assert.deepEqual(Object.keys(c.state.photos),[p.ref])
})
test('B2-08 pending reservations plus retained blobs remain <=32 MiB; no unbounded pending downloads',async t=>{
 const entered=barrier(2),resources=new Set();let calls=0
 const create=loader({'@/lib/photo-playback':{prepareAuthorizedPhoto:async()=>({canReuse:true,download:async()=>{calls++;await entered.arrive();return new Blob([new Uint8Array(16*1024*1024)])}})}})('lib/photo-memory-cache.ts').createPhotoMemoryCache
 const manager=create({send:()=>assert.fail('unit memory fixture only'),createURL:()=>{const id='blob:synthetic-'+resources.size;resources.add(id);return id},revokeURL:id=>resources.delete(id)});t.after(()=>manager.dispose())
 const changes=[],c=manager.consumer(p=>changes.push(p)),third=other.replace('22222222-','33333333-'),pending=c.reconcile([ref,other,third]);await entered.entered
 assert.equal(calls,2);assert.equal(manager.stats().reservedBytes,32*1024*1024);assert.equal(manager.stats().pending,2);entered.release();await pending
 assert.equal(calls,2,'Third download must not exceed budget');assert.equal(manager.stats().retainedBytes,32*1024*1024);assert.equal(manager.stats().reservedBytes,0);assert.equal(resources.size,2);assert.equal(Object.keys(changes.at(-1)).length,2)
 c.close();assert.equal(manager.stats().retainedBytes,0);assert.equal(resources.size,0)
})
test('B2-09 object count capped at32 including pending; duplicate references do not reserve twice',async t=>{
 let downloads=0;const create=loader({'@/lib/photo-playback':{prepareAuthorizedPhoto:async()=>({canReuse:true,download:async()=>{downloads++;return new Blob(['synthetic'])}})}})('lib/photo-memory-cache.ts').createPhotoMemoryCache
 const m=create({send:()=>assert.fail('unit budget fixture only')});t.after(()=>m.dispose());const c=m.consumer(()=>{})
 const refs=Array.from({length:33},(_,i)=>ref.replace('11111111-',(i+1).toString(16).padStart(8,'0')+'-'));await c.reconcile([...refs,refs[0]]);assert.equal(m.stats().objects,32);assert.equal(downloads,32);assert(m.stats().retainedBytes+m.stats().reservedBytes<=32*1024*1024)
})
test('B2-10 signed descriptors without exact canonical reference cannot authorize cached-byte reuse',async t=>{
 const {prepareAuthorizedPhoto}=loader()('lib/photo-playback.ts'),host='a'.repeat(32)+'.r2.cloudflarestorage.com',url='https://'+host+'/private-photos/private-photos/v1/original/11111111-1111-4111-8111-111111111111.webp?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=120&X-Amz-Signature='+'b'.repeat(64)
 let descriptors=0,downloads=0;const p=await prepareAuthorizedPhoto(ref,async()=>{descriptors++;return Response.json({kind:'signed',url,expires_at:Math.floor(Date.now()/1000)+120})},new AbortController().signal,async()=>{downloads++;return new Response('RIFF1234WEBP',{headers:{'Content-Type':'image/webp'}})})
 assert.equal(p.canReuse,false);assert.equal((await p.download()).size,12);assert.equal(descriptors,1);assert.equal(downloads,1);await assert.rejects(p.download(),/photo_delivery_consumed/)
})

for(const mode of ['retain-only','retain-reconcile','reconcile'])test('B2-C1 revoked pending authorization cannot publish after '+mode,{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed(),cache=h.newCache(),c=cache.consume(),gate=hold(h,p.key),first=c.reconcile([p.ref]);await gate.entered
 h.native.prepare('DELETE FROM photo_access_grants WHERE photo_id=?').run(p.id)
 if(mode!=='reconcile')c.retain([p.ref]);const next=mode==='retain-only'?Promise.resolve():c.reconcile([p.ref]);assert.deepEqual(Object.keys(c.state.photos),[])
 gate.release();await Promise.all([first,next]);assert.deepEqual(Object.keys(c.state.photos),[],'BLOCKING: old authorization published after logical invalidation');assert.equal(cache.resources.size,0);assert.equal(h.r2.counters.GET,1);assert.equal(h.r2.counters.clientBytes,0)
 if(mode==='retain-only'){await c.reconcile([p.ref]);assert.deepEqual(Object.keys(c.state.photos),[]);assert.equal(h.r2.counters.GET,1)}
 assert.equal(h.r2.counters.descriptorPOST,2);assert.equal(h.r2.counters.providerCalls,0)
 record(t,'B2-C1-'+mode,{counts:h.r2.snapshot(),stalePublication:false})
})

test('B2-C1 fresh authorization is mandatory after retain; payload and fresh descriptor still deduplicate',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed(),auth=barrier(1);let descriptors=0
 const cache=h.newCache('u',{send:async(url,init)=>{const r=await h.send('u',url,init);if(url==='/api/photos/delivery'&&++descriptors===2)await auth.arrive();return r}}),a=cache.consume(),b=cache.consume(),gate=hold(h,p.key)
 const first=a.reconcile([p.ref]);await gate.entered;a.retain([p.ref]);const second=a.reconcile([p.ref]),joined=b.reconcile([p.ref]);gate.release();await auth.entered
 assert.deepEqual(Object.keys(a.state.photos),[]);assert.deepEqual(Object.keys(b.state.photos),[]);assert.equal(cache.resources.size,0);assert.equal(h.r2.counters.GET,1);assert.equal(h.r2.counters.descriptorPOST,2)
 auth.release();await Promise.all([first,second,joined]);assert.equal(a.state.photos[p.ref],b.state.photos[p.ref]);assert(a.state.photos[p.ref]);assert.equal(cache.resources.size,1);assert.equal(h.r2.counters.GET,1);assert.equal(h.r2.counters.descriptorPOST,2)
 record(t,'B2-C1-fresh-shared',{counts:h.r2.snapshot(),freshAuthorizationBeforePublication:true})
})

test('B2-C2 object limit is reported and explicitly selecting the excluded photo recovers it without an automatic loop',async t=>{
 let downloads=0;const limits=[],create=loader({'@/lib/photo-playback':{prepareAuthorizedPhoto:async()=>({canReuse:true,download:async()=>{downloads++;return new Blob(['synthetic'])}})}})('lib/photo-memory-cache.ts').createPhotoMemoryCache
 const m=create({send:()=>assert.fail('unit budget fixture only'),onLimit:(reference,reason)=>limits.push({reference,reason})});t.after(()=>m.dispose());let photos={};const c=m.consumer(p=>photos=p)
 const refs=Array.from({length:33},(_,i)=>ref.replace('11111111-',(i+1).toString(16).padStart(8,'0')+'-'));await c.reconcile(refs);assert.equal(downloads,32);assert(!photos[refs[32]]);assert(limits.some(x=>x.reference===refs[32]&&x.reason==='objects'))
 await Promise.resolve();assert.equal(downloads,32);await c.reconcile([refs[32]]);assert.deepEqual(Object.keys(photos),[refs[32]]);assert.equal(downloads,33);assert.equal(m.stats().objects,1);await Promise.resolve();assert.equal(downloads,33)
})

test('B2-C2 byte limit is reported and explicit single-photo selection releases prior blobs before recovery',async t=>{
 let downloads=0;const gate=barrier(2),limits=[],create=loader({'@/lib/photo-playback':{prepareAuthorizedPhoto:async()=>({canReuse:true,download:async()=>{downloads++;if(downloads<=2)await gate.arrive();return new Blob([new Uint8Array(16*1024*1024)])}})}})('lib/photo-memory-cache.ts').createPhotoMemoryCache
 const resources=new Set(),m=create({send:()=>assert.fail('unit budget fixture only'),onLimit:(reference,reason)=>limits.push({reference,reason}),createURL:blob=>{const u=URL.createObjectURL(blob);resources.add(u);return u},revokeURL:u=>{URL.revokeObjectURL(u);resources.delete(u)}});t.after(()=>m.dispose());let photos={};const c=m.consumer(p=>photos=p),third=other.replace('22222222-','33333333-')
 const initial=c.reconcile([ref,other,third]);await gate.entered;gate.release();await initial;assert.equal(downloads,2);assert.equal(m.stats().retainedBytes,32*1024*1024);assert(limits.some(x=>x.reference===third&&x.reason==='bytes'));const old=[...resources]
 await Promise.resolve();assert.equal(downloads,2);await c.reconcile([third]);assert.deepEqual(Object.keys(photos),[third]);assert.equal(downloads,3);assert(old.every(u=>!resources.has(u)));assert.equal(m.stats().retainedBytes,16*1024*1024);assert.equal(m.stats().reservedBytes,0);assert.equal(resources.size,1)
})
