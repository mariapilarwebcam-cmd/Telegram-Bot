'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process')
const {scenario,PREVIOUS,uuid}=require('./helpers/bl22-operation-worker.cjs'),{fixture,sha}=require('./helpers/bl22-scenario-fixture.cjs')
for(const clientRevision of [undefined,PREVIOUS])for(const serverRevision of [undefined,PREVIOUS])test('B09 '+(clientRevision?'previous':'current')+' client / '+(serverRevision?'previous':'current')+' backend: lost response, restart and versioned recovery',{timeout:180000},async t=>{
 const s=await scenario(t),p=await s.h.stars();assert.equal((await p.apply()).status,200);const callbacks=[]
 const server=await fixture({after:fn=>callbacks.push(fn)},{attachFile:s.h.file,sourceRevision:serverRevision,observe:name=>{s.counts[name]=(s.counts[name]??0)+1}})
 try{
  // The dependency graph of either backend is loaded wholly from that revision.
  // The same installed externals are allowed only with byte-identical lockfiles.
  require('./helpers/bl22-revision-dependencies.cjs').assertVersionIsolation()
  let loseOnce=true;const urls=[]
  s.setServer(async(url,body)=>{urls.push(url);assert.ok(['/api/gacha/v2/spin','/api/gacha/v2/reconcile'].includes(url),'No silent legacy endpoint fallback');const result=await server.post('app'+url+'/route.ts',body);if(loseOnce&&url.endsWith('/spin')&&result.status===200){loseOnce=false;return {status:503,body:{error:'synthetic_response_lost'}}}return result})
  const id=uuid(),first=await s.run({action:'clientSpin',id,revision:clientRevision});assert.equal(first.status,503,JSON.stringify(first));const stored=JSON.parse(first.storage[0][1]);assert.equal(stored.request_id,id);assert.equal(stored.result,undefined)
  const b=s.h.balance(),rng=s.counts.rng,history=s.h.count('gacha_history'),ledger=s.h.count('gem_transactions'),original=JSON.parse(s.h.one('SELECT result_json FROM gacha_spin_operations').result_json)
  const again=await s.launch({action:'clientSpin',id:uuid(),revision:clientRevision,storage:first.storage,recoverOnly:true}),message=await again.finish();assert.equal(message.result.status,200);assert.equal(message.result.body.request_id,id);assert.deepEqual(message.result.body,original)
  assert.equal(s.h.balance().purchased_gems,b.purchased_gems);assert.equal(s.h.count('gacha_history'),history);assert.equal(s.h.count('gem_transactions'),ledger);assert.equal(s.counts.rng,rng);assert.equal(s.h.count('gacha_spin_operations'),1);assert.equal(b.purchased_gems,p.plan.credit_gems-50)
  assert.deepEqual(urls,['/api/gacha/v2/spin','/api/gacha/v2/reconcile']);assert.ok(message.sourceTrace.length>0);assert.ok(server.sourceTrace.length>1)
  assert.ok(message.sourceTrace.every(x=>x.release===(clientRevision??'working')));assert.ok(server.sourceTrace.every(x=>x.release===(serverRevision??'working')))
  // Check the reported hashes against exactly the selected source, not a second mixed loader.
  for(const trace of [...message.sourceTrace,...server.sourceTrace]){const bytes=trace.release==='working'?fs.readFileSync(path.resolve(__dirname,'..',trace.file)):cp.execFileSync('git',['show',PREVIOUS+':'+trace.file],{cwd:path.resolve(__dirname,'..'),env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}});assert.equal(sha(bytes.toString('utf8')),trace.sha256)}
  // An old server returning 200/invalid data is NOT acknowledged as a confirmed spin.
  s.setServer(async()=>({status:200,body:{success:true}}));const invalid=await s.run({action:'clientSpin',id,revision:clientRevision,storage:first.storage,recoverOnly:true});assert.equal(invalid.status,409);assert.equal(JSON.parse(invalid.storage[0][1]).request_id,id);assert.equal(s.h.count('gacha_spin_operations'),1)
  s.h.integrity();t.diagnostic('B09 compatibility only; '+PREVIOUS+' is NOT certified as a rollback-safe backend')
 }finally{for(const close of callbacks)await close()}
})

test('B09 rejects changed dependency attestation before versioned module loading',t=>{
 const api=require('./helpers/bl22-revision-dependencies.cjs'),saved=process.env.BL22_DEPENDENCY_ATTESTATION_SHA256
 if(!process.env.BL22_DEPENDENCY_ATTESTATION){t.skip('Explicit revision attestation required for tamper test');return}
 try{process.env.BL22_DEPENDENCY_ATTESTATION_SHA256='0'.repeat(64);assert.throws(()=>api.assertVersionIsolation(),/bl22_dependency_attestation_changed/)}
 finally{if(saved===undefined)delete process.env.BL22_DEPENDENCY_ATTESTATION_SHA256;else process.env.BL22_DEPENDENCY_ATTESTATION_SHA256=saved}
 assert.throws(()=>api.forRevision('unapproved'),/bl22_dependency_revision_invalid/)
 api.assertVersionIsolation()
 const attestation=JSON.parse(fs.readFileSync(process.env.BL22_DEPENDENCY_ATTESTATION,'utf8'))
 assert.throws(()=>api.forRevision(PREVIOUS).require(path.join(attestation.roots.working.root,'node_modules/typescript/lib/typescript.js')),/bl22_dependency_(?:root_escape|cross_revision)/)
})
