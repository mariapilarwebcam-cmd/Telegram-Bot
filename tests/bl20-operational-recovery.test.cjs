'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{DatabaseSync}=require('node:sqlite')
const {setup}=require('./helpers/bl20-operational-fixture.cjs')
const {preflight}=require('../scripts/backup-preflight.cjs'),{capture}=require('../scripts/backup-capture.cjs'),{rehearse}=require('../scripts/backup-recovery-rehearsal.cjs')
const manifest=require('../scripts/backup-manifest.cjs'),{inspectDatabase,sha}=require('../scripts/backup-validation.cjs')
function assertIncomplete(r){assert.equal(r.status,'incomplete');assert(Array.isArray(r.reasonCodes));assert(r.reasonCodes.length>0)}
async function candidate(h){const r=await capture(h.options);assert.equal(r.status,'complete');assert.equal(r.manifest.version,2);return r}
test('preflight only accepts simulated source with paused and drained writers',async t=>{const h=setup(t),r=await preflight({provider:h.provider,sourceId:h.sourceId});assert.equal(r.ok,true);assert.equal(h.calls.snapshot,0);assert.equal(h.calls.get,0)})
for(const state of ['paused','drained'])test('unproven '+state+' prevents complete snapshot',async t=>{const h=setup(t);h.faults[state]=false;assertIncomplete(await capture(h.options));assert.equal(h.calls.get,0)})
test('source and schema mismatch cannot certify capture',async t=>{const h=setup(t);assertIncomplete(await capture({...h.options,sourceId:'22222222-2222-4222-8222-222222222222'}));assertIncomplete(await capture({...h.options,expectedSchemaSha256:'0'.repeat(64)}))})
test('capture copies bytes and verifies original, preview and preserved economic snapshot without any economic calls',async t=>{const h=setup(t),before=fs.readFileSync(h.file),r=await candidate(h);assert.equal(r.manifest.operation.mode,'local_simulation');assert.equal(inspectDatabase(r.databasePath).sha256,sha(before));assert(fs.readFileSync(h.file).equals(before));assert.equal(r.objects.length,h.objects.size);for(const item of r.objects){const bytes=fs.readFileSync(item.file);assert.equal(bytes.length,item.bytes);assert.equal(sha(bytes),item.sha256);assert(bytes.equals(h.objects.get(item.key)))}assert.equal(h.calls.get,2);assert.equal(h.calls.snapshot,1);manifest.validate(r.manifest)})
test('paginated listing reaches final page and retains orphan without deleting it',async t=>{const h=setup(t);h.objects.set('unreferenced.webp',Buffer.from('synthetic orphan'));h.versions.set('unreferenced.webp','synthetic-version-1');const r=await candidate(h);assert(h.calls.list>=3);assert.equal(r.manifest.media.orphaned,1);assert(h.objects.has('unreferenced.webp'))})
test('capture with unknown media coverage remains incomplete',async t=>{const h=setup(t);assertIncomplete(await capture({...h.options,coverage:{...h.coverage,complete:false}}))})
test('missing object keeps rights and is incomplete, never generates or compensates',async t=>{const h=setup(t),before=sha(fs.readFileSync(h.file));h.objects.delete([...h.objects.keys()][0]);assertIncomplete(await capture(h.options));assert.equal(sha(fs.readFileSync(h.file)),before)})
test('changed source revision after snapshot invalidates stable-cut claim',async t=>{const h=setup(t);h.faults.revisionAfterSnapshot=true;assertIncomplete(await capture(h.options))})
for(const fault of ['wrongBytes','headMismatch','mutateDuringGet'])test('media '+fault+' detected by copied bytes and version checks',async t=>{const h=setup(t);h.faults[fault]=true;assertIncomplete(await capture(h.options))})
test('truncated snapshot is incomplete without exposing content',async t=>{const h=setup(t);h.faults.truncated=true;const r=await capture(h.options);assertIncomplete(r);assert(!JSON.stringify(r).includes('synthetic conversation'))})
test('pagination cycle ends incomplete under bounded work',async t=>{const h=setup(t);h.faults.cycle=true;assertIncomplete(await capture({...h.options,timeoutMs:50}));assert(h.calls.list<=101)})
for(const fault of ['observeError','snapshotError','listError','getError'])test('provider '+fault+' is minimized and never leaks arbitrary external error',async t=>{const h=setup(t);h.faults[fault]=true;const r=await capture(h.options);assertIncomplete(r);assert(!JSON.stringify(r).includes('never-log'));assert(!JSON.stringify(r).includes('private content'))})
test('provider timeout produces incomplete result without retrying',async t=>{const h=setup(t);h.faults.getTimeout=true;assertIncomplete(await capture({...h.options,timeoutMs:20}));assert(h.calls.get<=1)})
test('rehearsal preserves payment, balance, rights, inventory and high sequences in a new isolated file',async t=>{const h=setup(t),c=await candidate(h),before=sha(fs.readFileSync(c.databasePath)),r=await rehearse({capture:c,destinationRoot:h.recoveryRoot,currentReference:c.manifest,referenceConfirmed:true});assert.equal(r.status,'verified');assert.equal(sha(fs.readFileSync(c.databasePath)),before);assert.equal(inspectDatabase(r.databasePath).sha256,before);const db=new DatabaseSync(r.databasePath,{readOnly:true});try{assert.equal(db.prepare('SELECT gems FROM users').get().gems,37);assert.equal(db.prepare("SELECT count(*) n FROM star_purchases WHERE status='applied'").get().n,1);for(const table of ['gem_transactions','photo_access_grants','user_inventory'])assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,1);assert.equal(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='user_inventory'").get().seq,101)}finally{db.close()}})
test('no confirmed current reference means rehearsal blocked before writes',async t=>{const h=setup(t),c=await candidate(h),r=await rehearse({capture:c,destinationRoot:h.recoveryRoot,currentReference:c.manifest,referenceConfirmed:false});assert.equal(r.status,'blocked');assert.equal(fs.readdirSync(h.recoveryRoot).length,0)})
test('older snapshot with later balance operation is blocked, never overwrites state or reconciles automatically',async t=>{const h=setup(t),old=await candidate(h),db=new DatabaseSync(h.file);try{db.exec('UPDATE users SET gems=gems+5')}finally{db.close()}const current=structuredClone(old.manifest);current.database=inspectDatabase(h.file);const r=await rehearse({capture:old,destinationRoot:h.recoveryRoot,currentReference:current,referenceConfirmed:true});assert.equal(r.status,'blocked');assert.equal(fs.readdirSync(h.recoveryRoot).length,0)})
test('tampered copied media prevents successful recovery without provider access',async t=>{const h=setup(t),c=await candidate(h),before=h.calls.get;fs.writeFileSync(c.objects[0].file,'tampered local synthetic media');const r=await rehearse({capture:c,destinationRoot:h.recoveryRoot,currentReference:c.manifest,referenceConfirmed:true});assert.notEqual(r.status,'verified');assert.equal(h.calls.get,before)})
test('legacy v1 manifests remain readable but never establish operational v2 completeness',async t=>{const h=setup(t),legacy=manifest.create({database:h.file,sourceId:h.sourceId,commit:h.commit,references:h.coverage.references,objects:h.coverage.references}),file=path.join(h.root,'legacy.json');manifest.write(file,legacy,{allowedRoot:h.root});assert.equal(manifest.read(file).version,1);assert.equal(manifest.verify(h.file,legacy),'identical');const r=await rehearse({capture:{status:'complete',manifest:legacy,databasePath:h.file,objects:[]},destinationRoot:h.recoveryRoot,currentReference:legacy,referenceConfirmed:true});assert.notEqual(r.status,'verified')})
test('existing recovery database is never overwritten',async t=>{const h=setup(t),c=await candidate(h),target=path.join(h.recoveryRoot,'recovered.db'),sentinel=Buffer.from('existing file must survive');fs.writeFileSync(target,sentinel);const r=await rehearse({capture:c,destinationRoot:h.recoveryRoot,currentReference:c.manifest,referenceConfirmed:true});assert.notEqual(r.status,'verified');assert(fs.readFileSync(target).equals(sentinel))})
test('repeated rehearsal does not overwrite original result or repeat provider calls',async t=>{const h=setup(t),c=await candidate(h),request={capture:c,destinationRoot:h.recoveryRoot,currentReference:c.manifest,referenceConfirmed:true},first=await rehearse(request);assert.equal(first.status,'verified');const saved=fs.readFileSync(first.databasePath),calls={...h.calls};const second=await rehearse(request);assert.notEqual(second.status,'verified');assert(fs.readFileSync(first.databasePath).equals(saved));assert.deepEqual(h.calls,calls)})
test('unbranded or remote-looking provider cannot be treated as operational capture',async t=>{const h=setup(t);await assert.rejects(capture({...h.options,provider:{...h.provider,kind:'remote'}}),/backup_simulator_required/);assert.equal(h.calls.snapshot,0)})
test('explicit empty reference list cannot conceal actual DB multimedia references',async t=>{const h=setup(t);assertIncomplete(await capture({...h.options,coverage:{complete:true,references:[]}}))})
test('extra fields in source observation cannot prove verified pause or origin',async t=>{const h=setup(t),observe=h.provider.observe;h.provider.observe=async()=>({...await observe(),token:'sensitive-unexpected'});assertIncomplete(await capture(h.options));assert.equal(h.calls.snapshot,0)})
test('pre-existing recovery object blocks before any database copy and remains untouched',async t=>{const h=setup(t),c=await candidate(h),existing=path.join(h.recoveryRoot,sha(c.objects[0].key)+'.blob'),bytes=Buffer.from('existing private object');fs.writeFileSync(existing,bytes);const r=await rehearse({capture:c,destinationRoot:h.recoveryRoot,currentReference:c.manifest,referenceConfirmed:true});assert.notEqual(r.status,'verified');assert(fs.readFileSync(existing).equals(bytes));assert(!fs.existsSync(path.join(h.recoveryRoot,'recovered.db')))})
for(const fault of ['same-size corruption','different-size corruption','missing object'])test('final verification rejects '+fault+' of object A while processing object B',async t=>{
 const h=setup(t),keys=[...h.objects.keys()].sort(),firstKey=keys[0],secondKey=keys[1],get=h.provider.getObject
 assert(firstKey&&secondKey)
 let injected=false
 h.provider.getObject=async(key,version)=>{
  if(key===secondKey){
   const name=fs.readdirSync(h.destinationRoot).find(name=>name.endsWith('-'+sha(firstKey)+'.blob'))
   assert(name,'object A was stored before object B starts')
   const file=path.join(h.destinationRoot,name),original=fs.readFileSync(file)
   if(fault==='missing object')fs.unlinkSync(file)
   else if(fault==='same-size corruption'){const changed=Buffer.from(original);changed[0]^=1;fs.writeFileSync(file,changed)}
   else fs.writeFileSync(file,Buffer.concat([original,Buffer.from('changed')]))
   injected=true
  }
  return get(key,version)
 }
 const r=await capture(h.options)
 assert(injected)
 assertIncomplete(r)
 assert(r.reasonCodes.includes('copy_mismatch'))
 assert(r.manifest,'valid DB still permits an explicit incomplete manifest')
 assert.equal(r.manifest.operation.consistency,'incomplete')
 assert(r.manifest.operation.reasonCodes.includes('copy_mismatch'))
 assert.equal(h.calls.snapshot,1)
 assert.equal(h.calls.get,2)
})
