'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {photoRoom,barrier,record}=require('./helpers/bl23-r2-cost-fixture.cjs')

test('B1-04 partial original/preview upload preserves manifests without publication',{timeout:30000},async t=>{
 const cases=[]
 for(const missing of ['original','preview']){const h=photoRoom(t),economy=h.economy();h.r2.controls.rejectPut=key=>key.includes('/'+missing+'/');await assert.rejects(h.generate(),/synthetic_confirmed_put_rejection/);assert.equal(h.r2.counters.PUT,2);assert.equal(h.r2.counters.acceptedPUT,1);assert.equal(h.catalogCount(),0);assert.equal(h.r2.objects.size,1);const m=h.manifest();assert(m.key&&m.previewKey);const before=h.r2.snapshot(),recovered=await h.storage.recoverStoredGeneratedImage(m,new AbortController().signal);assert.equal(recovered,null);assert.equal(h.r2.counters.PUT,before.PUT);assert.equal(h.r2.counters.providerCalls,1);assert.equal(h.r2.counters.DELETE,0);assert.equal(h.catalogCount(),0);assert.equal(h.economy(),economy);cases.push({missing,counts:h.r2.snapshot(),objectsAbsentCatalog:h.catalogMissingObjects(),manifestRetained:true})}
 record(t,'B1-04',{result:'PASS_SAFETY',cases})
})
test('B1-05 equal-byte concurrent generations retain private provenance and expose residual objects',{timeout:30000},async t=>{
 const h=photoRoom(t),economy=h.economy(),gate=barrier(2);h.r2.controls.beforePut=key=>key.includes('/original/')?gate.arrive():undefined;const pending=Promise.allSettled([h.generate(),h.generate()]);await gate.entered;gate.release();const results=await pending;assert.equal(results.filter(r=>r.status==='fulfilled').length,1);const failed=results.find(r=>r.status==='rejected');assert(failed);assert.match(failed.reason.message,/photo_private_generation_content_conflict/);assert.equal(h.catalogCount(),1);assert.equal(h.r2.counters.PUT,4);assert.equal(h.r2.objects.size,4);assert.equal(h.catalogMissingObjects(),2);assert.equal(h.native.prepare('SELECT category FROM photo_assets').get().category,'private');assert.equal(h.native.prepare('SELECT COUNT(*) n FROM bl23_b1_manifests').get().n,2);assert.equal(h.economy(),economy);assert.equal(h.r2.counters.DELETE,0)
 record(t,'B1-05',{result:'PASS_CHARACTERIZATION',counts:h.r2.snapshot(),objectsAbsentCatalog:2,pendingManifests:2,notDeletionCandidates:true})
})
test('B1-06 lost PUT/catalog acknowledgements recover without application PUT retry',{timeout:30000},async t=>{
 const cases=[]
 for(const loss of ['put','catalog']){const h=photoRoom(t),economy=h.economy();if(loss==='put'){let lost=false;h.r2.controls.losePutAck=key=>{if(!lost&&key.includes('/original/')){lost=true;return true}return false}}else h.control.loseCatalogAck=true
  await assert.rejects(h.generate(),loss==='put'?/synthetic_put_acknowledgement_lost/:/synthetic_catalog_commit_ack_lost/);assert.equal(h.r2.counters.PUT,2);assert.equal(h.r2.counters.acceptedPUT,2);const m=h.manifest(),before=h.r2.snapshot();const recovered=await h.storage.recoverStoredGeneratedImage(m,new AbortController().signal);assert(recovered);assert.equal(recovered.r2Key,m.key);assert.equal(recovered.blurR2Key,m.previewKey);assert.equal(h.catalogCount(),1);assert.equal(h.r2.counters.PUT,before.PUT);assert.equal(h.r2.counters.GET-before.GET,2);assert.equal(h.r2.counters.providerCalls,1)
  const second=await h.storage.recoverStoredGeneratedImage(m,new AbortController().signal);assert.equal(second.r2Key,m.key);assert.equal(h.r2.counters.PUT,before.PUT);assert.equal(h.r2.counters.GET-before.GET,4);assert.equal(h.catalogCount(),1);assert.equal(h.economy(),economy)
  cases.push({loss,counts:h.r2.snapshot(),applicationRecoveryCalls:2,applicationPUTRetries:0,sdkRetries:0,limitation:'S3Client simulated; private maxAttempts=1 asserted, SDK retry engine not executed'})
 }
 record(t,'B1-06',{result:'PASS_RECOVERY',cases})
})
