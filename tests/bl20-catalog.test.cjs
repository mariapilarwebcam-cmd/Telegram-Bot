'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process')
const {DatabaseSync}=require('node:sqlite')
const {setup}=require('./helpers/bl20-operational-fixture.cjs')
const {capture}=require('../scripts/backup-capture.cjs')
const {saveCatalog,loadCatalog}=require('../scripts/backup-catalog.cjs')
const {sha,inspectDatabase}=require('../scripts/backup-validation.cjs')
const AAD=Buffer.from('TabooRealm/BL20/catalog/v1','utf8')
async function prepared(t){
 const h=setup(t),c=await capture({...h.options,totalTimeoutMs:60000}),key=crypto.randomBytes(32)
 assert.equal(c.status,'complete')
 const file=path.join(h.root,'recovery.bl20catalog')
 const save=extra=>saveCatalog({capture:c,file,allowedRoot:h.root,artifactRoot:h.destinationRoot,key,...extra})
 const load=extra=>loadCatalog({file,allowedRoot:h.root,artifactRoot:h.destinationRoot,key,currentReference:c.manifest,referenceConfirmed:true,...extra})
 t.after(()=>key.fill(0))
 return {h,c,key,file,save,load}
}
function editPayload(file,key,edit){
 const e=JSON.parse(fs.readFileSync(file,'utf8')),d=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(e.iv,'base64'))
 d.setAAD(AAD);d.setAuthTag(Buffer.from(e.tag,'base64'))
 const value=JSON.parse(Buffer.concat([d.update(Buffer.from(e.ciphertext,'base64')),d.final()]).toString('utf8'))
 edit(value)
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(AAD)
 const ciphertext=Buffer.concat([c.update(Buffer.from(JSON.stringify(value))),c.final()])
 fs.writeFileSync(file,JSON.stringify({version:1,algorithm:'aes-256-gcm',iv:iv.toString('base64'),tag:c.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')}))
}
const generic=fn=>assert.throws(fn,e=>e.message==='backup_catalog_invalid')
test('catalog ciphertext persists full private mapping without raw keys, paths, secrets or rows',async t=>{
 const {h,c,key,file,save,load}=await prepared(t),savedKey=Buffer.from(key),dbHash=sha(fs.readFileSync(c.databasePath))
 const result=save();assert.deepEqual(Object.keys(result).sort(),['algorithm','file','version'])
 const raw=fs.readFileSync(file,'utf8'),envelope=JSON.parse(raw)
 assert.deepEqual(Object.keys(envelope).sort(),['algorithm','ciphertext','iv','tag','version'])
 assert.equal(Buffer.from(envelope.iv,'base64').length,12);assert.equal(Buffer.from(envelope.tag,'base64').length,16)
 for(const value of [c.databasePath,h.owner,key.toString('hex'),key.toString('base64'),...c.objects.map(x=>x.key),'synthetic conversation'])assert(!raw.includes(value))
 const recovered=load();assert.equal(recovered.databasePath,c.databasePath);assert.deepEqual(recovered.objects,c.objects)
 assert.equal(sha(fs.readFileSync(c.databasePath)),dbHash);assert(key.equals(savedKey))
})
test('fresh subprocess reloads only ciphertext, root, synthetic key on stdin and current reference; rehearses without provider',async t=>{
 const {h,c,key,file,save}=await prepared(t);save();const before={...h.calls}
 const input={file,allowedRoot:h.root,artifactRoot:h.destinationRoot,destinationRoot:h.recoveryRoot,key:key.toString('base64'),currentReference:c.manifest}
 const worker=path.resolve(__dirname,'helpers/bl20-catalog-worker.cjs')
 const r=cp.spawnSync(process.execPath,[worker],{input:JSON.stringify(input),encoding:'utf8',timeout:60000,maxBuffer:100000})
 assert.equal(r.status,0,r.stderr);const out=JSON.parse(r.stdout.trim())
 assert.equal(out.status,'verified');assert.equal(out.databaseSha256,c.manifest.database.sha256);assert.equal(out.objectCount,c.objects.length)
 assert.deepEqual(h.calls,before);assert(!r.stdout.includes(key.toString('base64')));assert(!r.stdout.includes('private/'))
 const db=new DatabaseSync(path.join(h.recoveryRoot,'recovered.db'),{readOnly:true})
 try{assert.equal(db.prepare('SELECT gems FROM users').get().gems,37);assert.equal(db.prepare("SELECT count(*) n FROM star_purchases WHERE status='applied'").get().n,1);assert.equal(db.prepare('SELECT count(*) n FROM photo_access_grants').get().n,1);assert.equal(db.prepare('SELECT count(*) n FROM user_inventory').get().n,1);assert.equal(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='user_inventory'").get().seq,101)}finally{db.close()}
})
test('random IV prevents identical plaintext reusing ciphertext and existing catalog is never overwritten',async t=>{
 const {h,key,file,save}=await prepared(t);save();const before=fs.readFileSync(file),other=path.join(h.root,'other.bl20catalog');save({file:other})
 assert.notEqual(JSON.parse(before).iv,JSON.parse(fs.readFileSync(other)).iv);generic(()=>save());assert(fs.readFileSync(file).equals(before));assert.equal(key.length,32)
})
for(const mode of ['wrong key','ciphertext','tag','iv','unknown envelope field','wrong algorithm','malformed json','noncanonical base64'])test('catalog rejects '+mode+' with a generic error',async t=>{
 const {file,key,save,load}=await prepared(t);save()
 if(mode==='wrong key'){generic(()=>load({key:crypto.randomBytes(32)}));return}
 if(mode==='malformed json'){fs.writeFileSync(file,'private secret must not leak');generic(()=>load());return}
 const e=JSON.parse(fs.readFileSync(file,'utf8'))
 if(['ciphertext','tag','iv'].includes(mode)){const b=Buffer.from(e[mode],'base64');b[0]^=1;e[mode]=b.toString('base64')}
 if(mode==='unknown envelope field')e.token='not-allowed'
 if(mode==='wrong algorithm')e.algorithm='aes-256-cbc'
 if(mode==='noncanonical base64')e.ciphertext+='\n'
 fs.writeFileSync(file,JSON.stringify(e));generic(()=>load())
})
for(const mode of ['unknown payload','traversal database','absolute database','traversal object','duplicate filename','different object key'])test('authenticated but invalid mapping rejects '+mode,async t=>{
 const {file,key,save,load}=await prepared(t);save()
 editPayload(file,key,p=>{
  if(mode==='unknown payload')p.token='not-allowed'
  if(mode==='traversal database')p.databaseFile='../outside.db'
  if(mode==='absolute database')p.databaseFile='C:/outside.db'
  if(mode==='traversal object')p.objects[0].file='../outside.blob'
  if(mode==='duplicate filename')p.objects[1].file=p.objects[0].file
  if(mode==='different object key')p.objects[0].key='private/not-acquired.webp'
 });generic(()=>load())
})
test('absent confirmation, missing or old current reference cannot authorize catalog loading',async t=>{
 const {h,c,save,load}=await prepared(t);save();generic(()=>load({referenceConfirmed:false}));generic(()=>load({referenceConfirmed:'true'}));generic(()=>load({currentReference:undefined}))
 const db=new DatabaseSync(h.file);try{db.exec('UPDATE users SET gems=gems+1')}finally{db.close()}
 const current=structuredClone(c.manifest);current.database=inspectDatabase(h.file);generic(()=>load({currentReference:current}));assert.equal(fs.readdirSync(h.recoveryRoot).length,0)
})
test('missing or changed media fails reloading without provider calls or economic repair',async t=>{
 const {h,c,save,load}=await prepared(t);save();const before={...h.calls},file=c.objects[0].file,original=fs.readFileSync(file)
 fs.writeFileSync(file,Buffer.from('altered'));generic(()=>load());fs.writeFileSync(file,original);fs.unlinkSync(file);generic(()=>load());assert.deepEqual(h.calls,before)
})
test('altered SQLite snapshot is rejected on save and reload; source is never restored automatically',async t=>{
 const {c,save,load}=await prepared(t);save();const db=new DatabaseSync(c.databasePath);try{db.exec('UPDATE users SET gems=gems+1')}finally{db.close()}
 const after=sha(fs.readFileSync(c.databasePath));generic(()=>load());generic(()=>save());assert.equal(sha(fs.readFileSync(c.databasePath)),after)
})
test('root escapes, symlink ancestors, deployment roots and wrong extensions reject without output',async t=>{
 const {h,c,key,file,save,load}=await prepared(t)
 for(const name of ['.env.bl20catalog','credentials.bl20catalog','secret.bl20catalog']){const blocked=path.join(h.root,name);generic(()=>save({file:blocked}));assert(!fs.existsSync(blocked))}
 generic(()=>save({file:path.join(h.root,'wrong.json')}));generic(()=>save({artifactRoot:h.sourceDir}));assert(!fs.existsSync(file))
 const link=path.join(h.root,'link');fs.symlinkSync(h.destinationRoot,link,process.platform==='win32'?'junction':'dir');generic(()=>save({artifactRoot:link}));save();generic(()=>load({artifactRoot:link}))
 const envelopeLink=path.join(h.root,'linked-catalog');fs.symlinkSync(h.root,envelopeLink,process.platform==='win32'?'junction':'dir');generic(()=>load({file:path.join(envelopeLink,'recovery.bl20catalog')}))
 const publicRoot=path.join(h.root,'public');fs.mkdirSync(publicRoot);generic(()=>save({file:path.join(publicRoot,'blocked.bl20catalog'),allowedRoot:publicRoot}));assert.equal(fs.readdirSync(publicRoot).length,0)
 for(const badKey of [undefined,'secret',Buffer.alloc(31),Buffer.alloc(33)])generic(()=>save({key:badKey}))
 assert.equal(key.length,32);assert(c.objects.length>0)
})
test('incomplete capture, unsupported manifest version and unbounded inputs are never persisted',async t=>{
 const {h,c,key,file,save}=await prepared(t);generic(()=>save({capture:{...c,status:'incomplete'}}));generic(()=>save({capture:{...c,reasonCodes:['copy_mismatch']}}));const old=structuredClone(c.manifest);old.version=1;delete old.operation;generic(()=>save({capture:{...c,manifest:old}}));assert(!fs.existsSync(file))
 const tooMany={...c,objects:Array.from({length:1001},()=>c.objects[0])};generic(()=>save({capture:tooMany}));assert(!fs.existsSync(file));assert.equal(key.length,32)
})

// Count all filesystem content reads: rejection must precede envelope or artifact reads.
function withoutReads(fn){
 const original=fs.readFileSync;let reads=0
 fs.readFileSync=function(){reads++;throw Error('unexpected_content_read')}
 try{generic(fn);assert.equal(reads,0)}finally{fs.readFileSync=original}
}
test('catalog load requires its own authorized root; valid ciphertext outside it is rejected before reads',async t=>{
 const {h,c,save,load}=await prepared(t);save()
 const authorized=path.join(h.root,'catalog-only');fs.mkdirSync(authorized)
 withoutReads(()=>load({allowedRoot:authorized}))
 withoutReads(()=>load({allowedRoot:undefined}))
 // An absolute path is required, but does not itself authorize a location.
 withoutReads(()=>load({file:path.relative(process.cwd(),path.join(h.root,'recovery.bl20catalog'))}))
 withoutReads(()=>load({allowedRoot:authorized,file:authorized+path.sep+'..'+path.sep+'recovery.bl20catalog'}))
 assert.equal(load().databasePath,c.databasePath)
})
test('independent catalog and artifact roots are validated separately',async t=>{
 const {h,c,save,load}=await prepared(t),catalogRoot=path.join(h.root,'catalog-only');fs.mkdirSync(catalogRoot)
 const file=path.join(catalogRoot,'recovery.bl20catalog');save({file,allowedRoot:catalogRoot})
 assert.equal(load({file,allowedRoot:catalogRoot}).databasePath,c.databasePath)
 withoutReads(()=>load({file,allowedRoot:h.destinationRoot}))
 generic(()=>load({file,allowedRoot:catalogRoot,artifactRoot:catalogRoot}))
})
test('catalog load rejects repository and deployment locations before reading content',async t=>{
 const {h,save,load}=await prepared(t);save()
 const repo=path.resolve(__dirname,'..')
 withoutReads(()=>load({file:path.join(repo,'public','synthetic.bl20catalog'),allowedRoot:repo}))
 for(const name of ['public','.next','.vercel','dist','build','out']){
  const directory=path.join(h.root,name);fs.mkdirSync(directory)
  const file=path.join(directory,'recovery.bl20catalog');fs.copyFileSync(path.join(h.root,'recovery.bl20catalog'),file)
  withoutReads(()=>load({file,allowedRoot:directory}))
  withoutReads(()=>load({file,allowedRoot:h.root}))
 }
})
test('catalog load rejects linked roots, ancestor junctions and file symlinks before reading',async t=>{
 const {h,file,save,load}=await prepared(t);save()
 const link=path.join(h.root,'catalog-link');fs.symlinkSync(h.root,link,process.platform==='win32'?'junction':'dir')
 withoutReads(()=>load({file:path.join(link,'recovery.bl20catalog'),allowedRoot:link}))
 withoutReads(()=>load({file:path.join(link,'recovery.bl20catalog')}))
 // Exercise the file-link rejection on every platform without requiring symlink privileges.
 const originalLstat=fs.lstatSync
 fs.lstatSync=function(value,...rest){return value===file?{isSymbolicLink:()=>true}:originalLstat.call(this,value,...rest)}
 try{withoutReads(()=>load())}finally{fs.lstatSync=originalLstat}
 // File symlinks require developer mode or a privilege on Windows; junction coverage
 // above is mandatory there and never skipped. Other platforms also test file links.
 if(process.platform!=='win32'){
  const linkedFile=path.join(h.root,'linked.bl20catalog');fs.symlinkSync(file,linkedFile)
  withoutReads(()=>load({file:linkedFile}))
 }
})
