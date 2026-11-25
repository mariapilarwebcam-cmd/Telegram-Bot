'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {setup}=require('./helpers/bl23-r2-retention-fixture.cjs')
const {readObservation,PROFILE,identity}=require('../scripts/r2-reference-reconciliation.cjs')
const {createReport,writeReport}=require('../scripts/r2-retention-report.cjs')
function remoteZero(counts){for(const k of ['LIST','HEAD','GET','PUT','DELETE','MOVE'])assert.equal(counts[k],0)}
function pair(h){const a=h.capture(),b=h.capture();return {a,b,report:createReport({previous:[a],current:b,now:b.now})}}
test('known locally reproduced schema; read-only input hashes and sequences remain unchanged',t=>{
 const h=setup(t),c=h.capture(),files=[c.database,c.inventory,c.receipt],before=files.map(p=>h.sha(fs.readFileSync(p))),o=readObservation(c)
 assert.equal(c.schemaSha256,PROFILE);assert.equal(o.complete,true,JSON.stringify(o.reasons));assert.equal(o.references.size,2);assert.equal(o.counts.databaseOpens,1);assert(o.counts.sqlQueries>0);assert(o.counts.verificationBytesRead>0);remoteZero(o.counts)
 assert.deepEqual(files.map(p=>h.sha(fs.readFileSync(p))),before);assert(!fs.existsSync(c.database+'-wal'));assert(!fs.existsSync(c.database+'-journal'))
 t.diagnostic('BL23_B3 '+JSON.stringify({scenario:'read-only',counts:o.counts}))
})
test('published canonical history, aliases, grants and expired offer remain protected',t=>{
 const h=setup(t),image=h.image()
 h.mutate(db=>{
  db.prepare('INSERT INTO photo_asset_aliases(image_id,photo_id,evidence_json)VALUES(?,?,?)').run(image,h.photoId,'{}')
  const offer=Number(db.prepare("INSERT INTO photo_offers(user_id,image_id,character_id,price_gems,source,state)VALUES(?,?,1,4,'synthetic','locked')").run(h.owner,image).lastInsertRowid)
  db.prepare('INSERT INTO photo_offer_details(offer_id,photo_id,context_json)VALUES(?,?,?)').run(offer,h.photoId,JSON.stringify({expires_at:1}))
  db.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES(?,1,'assistant',?)").run(h.owner,'![synthetic](/api/photos/content?photo_id='+h.photoId+'&variant=original)')
 })
 const {report}=pair(h),row=report.objects.find(o=>o.keySha256===identity(h.NS,h.inventory[0].key))
 assert.equal(report.complete,true,JSON.stringify(report.reasons));assert.equal(row.classification,'published_protected');assert(row.tags.includes('shared'));assert(row.tags.includes('offer'));assert.equal(row.candidate,false);assert.equal(report.totals.candidateCount,0)
})
test('durable manifest without catalog entry retains both objects as recoverable',t=>{
 const h=setup(t),op=h.durable(),{report}=pair(h)
 assert.equal(report.complete,true,JSON.stringify(report.reasons))
 for(const key of [op.key,op.previewKey]){const row=report.objects.find(o=>o.keySha256===identity(h.NS,key));assert(row.tags.includes('recoverable'));assert.equal(row.candidate,false)}
 assert.equal(report.totals.candidateCount,0);remoteZero(report.counts)
})
test('partial original/preview upload preserves manifest and disables all candidates',t=>{
 const h=setup(t),op=h.durable({missingPreview:true});h.orphan();const {report}=pair(h)
 assert.equal(report.complete,false);assert(report.reasons.includes('referenced_object_missing'));assert.equal(report.totals.referencedMissing,1);assert.equal(report.totals.candidateCount,0)
 const row=report.objects.find(o=>o.keySha256===identity(h.NS,op.key));assert(row.tags.includes('recoverable'));assert.equal(row.candidate,false)
})
test('concurrent identical content is not merged across different object identities',t=>{
 const h=setup(t),a=h.durable(),hash=h.objects.find(o=>o.key===a.key).sha256,b=h.durable({contentSha256:hash}),{report}=pair(h)
 assert.equal(report.complete,true,JSON.stringify(report.reasons));const ids=[a.key,a.previewKey,b.key,b.previewKey].map(k=>identity(h.NS,k));assert.equal(new Set(ids).size,4);for(const id of ids)assert.equal(report.objects.find(o=>o.keySha256===id).candidate,false)
 t.diagnostic('BL23_B3 '+JSON.stringify({scenario:'concurrent-residuals',counts:report.counts,totals:report.totals}))
})
test('completed gift keeps all protection; unreviewed provider reference blocks candidacy',t=>{
 const h=setup(t),gift=h.readyGift();const {report}=pair(h)
 assert.equal(report.complete,false);assert(report.reasons.includes('coverage_incomplete'));assert.equal(report.totals.candidateCount,0);const row=report.objects.find(o=>o.keySha256===identity(h.NS,gift.key));assert(row.tags.includes('gift'));assert.equal(row.candidate,false)
})
test('canonical audio history resolves a durable manifest before final publication',t=>{
 const h=setup(t),op=h.durable({kind:'audio'})
 h.mutate(db=>db.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES(?,1,'assistant',?)").run(h.owner,'[[audio:/api/audio-operations/content?operation_id='+op.operationId+']]'))
 const {report}=pair(h);assert.equal(report.complete,true,JSON.stringify(report.reasons));const row=report.objects.find(o=>o.keySha256===identity(h.NS,op.key));assert(row.tags.includes('historical'));assert(row.tags.includes('recoverable'));assert.equal(row.candidate,false)
})
test('unknown historical origins are protected; reports never expose private text or signed URL',t=>{
 const h=setup(t);h.orphan();h.mutate(db=>db.prepare("UPDATE conversation_history SET content=?").run('private conversation https://unknown.invalid/?X-Amz-Signature=SYNTHETIC_SECRET'))
 const {report}=pair(h);assert.equal(report.complete,false);assert.equal(report.totals.candidateCount,0);const serialized=JSON.stringify(report);assert(!serialized.includes('SYNTHETIC_SECRET'));assert(!serialized.includes('private conversation'));assert(!serialized.includes('unknown.invalid'))
})
test('unknown schema and missing inventory objects fail closed',t=>{
 const h=setup(t);h.orphan();const a=h.capture(),b=h.capture({schemaChange:'CREATE TABLE unreviewed_media(id INTEGER PRIMARY KEY,object_key TEXT)'})
 const report=createReport({previous:[a],current:b,now:b.now});assert(report.reasons.includes('schema_unknown'));assert.equal(report.candidacyEnabled,false);assert.equal(report.totals.candidateCount,0)
})
test('truncated inventory, changed SQLite and invalid receipt cannot become complete',t=>{
 const h=setup(t);h.orphan();const a=h.capture(),b=h.capture();fs.appendFileSync(b.inventory,'truncated')
 const report=createReport({previous:[a],current:b,now:b.now});assert(report.reasons.includes('input_hash_mismatch'));assert.equal(report.totals.candidateCount,0)
 const c=h.capture();fs.writeFileSync(c.database,Buffer.from('truncated'));const bad=readObservation(c);assert.equal(bad.complete,false);assert(bad.reasons.includes('input_hash_mismatch'))
})
test('WAL/journal uncertainty rejects input without opening a writable SQLite connection',t=>{
 const h=setup(t),c=h.capture();fs.writeFileSync(c.database+'-wal','synthetic pending WAL');const o=readObservation(c);assert.equal(o.complete,false);assert(o.reasons.includes('database_sidecar'));assert.equal(o.counts.databaseOpens,0)
})
test('report destination must be new and private; report bytes and failures contain no secrets',t=>{
 const h=setup(t);h.orphan();const {report}=pair(h),root=process.env.BL23_B3_OUTPUT_ROOT;assert(root&&path.isAbsolute(root));const dir=fs.mkdtempSync(path.join(root,'report-')),file=path.join(dir,'retention.json')
 writeReport(file,report,{allowedRoot:dir});const bytes=fs.readFileSync(file);assert.equal(JSON.parse(bytes).reportSha256,report.reportSha256);assert.throws(()=>writeReport(file,report,{allowedRoot:dir}),/backup_destination_exists/);assert.deepEqual(fs.readFileSync(file),bytes)
 assert.throws(()=>writeReport(path.join(dir,'forged.json'),JSON.parse(JSON.stringify(report)),{allowedRoot:dir}),/r2_report_invalid/)
 assert.throws(()=>writeReport(path.join(dir,'report.sql'),report,{allowedRoot:dir}),/r2_report_invalid/)
 const failed=readObservation({...h.capture(),database:path.join(h.dir,'.env')});assert.equal(failed.complete,false);assert(!JSON.stringify(failed.reasons).includes(h.dir))
})

test('unhandled media columns in the known schema block candidates instead of silently dropping references',t=>{
 const h=setup(t);h.orphan();h.mutate(db=>db.prepare('INSERT INTO gacha_outfits(id,name,prompt_tag,image_url,rarity)VALUES(?,?,?,?,?)').run('synthetic','Synthetic','synthetic','https://unreviewed.invalid/private/object.webp','common'))
 const {report}=pair(h);assert.equal(report.complete,false);assert(report.reasons.includes('coverage_incomplete'));assert.equal(report.totals.candidateCount,0);assert(!JSON.stringify(report).includes('unreviewed.invalid'))
})

test('deadline reached in the last verification read fails closed with separately counted bytes',t=>{
 const h=setup(t),c=h.capture(),open=fs.openSync,read=fs.readSync;let elapsed=0,opens=0,target
 t.mock.method(fs,'openSync',function(p,...args){const fd=open.call(fs,p,...args);if(path.resolve(p)===path.resolve(c.receipt)&&++opens===2)target=fd;return fd})
 t.mock.method(fs,'readSync',function(fd,...args){const n=read.call(fs,fd,...args);if(fd===target)elapsed=30000;return n})
 const o=readObservation(c,{clock:()=>elapsed})
 assert.equal(opens,2);assert.equal(o.complete,false);assert(o.reasons.includes('budget_exhausted'));assert.equal(o.counts.verificationBytesRead,o.counts.bytesRead);remoteZero(o.counts)
})

for(const phase of ['initial','verification'])for(const moment of ['before','during'])test('bounded '+phase+' read rejects file growth '+moment+' reading',t=>{
 const h=setup(t),c=h.capture(),cap=[c.receipt,c.inventory,c.database].reduce((n,p)=>n+fs.statSync(p).size,0)
 const open=fs.openSync,read=fs.readSync,desired=phase==='initial'?1:2;let opens=0,target,grew=false,bytes=0
 function grow(){fs.appendFileSync(c.database,Buffer.alloc(cap+1));grew=true}
 t.mock.method(fs,'openSync',function(p,...args){
  const fd=open.call(fs,p,...args)
  if(path.resolve(p)===path.resolve(c.database)&&++opens===desired){target=fd;if(moment==='before')grow()}
  return fd
 })
 t.mock.method(fs,'readSync',function(fd,...args){
  const n=read.call(fs,fd,...args)
  if(fd===target){bytes+=n;if(moment==='during'&&!grew)grow()}
  return n
 })
 const o=readObservation(c,{budget:{maxInputBytes:cap}})
 assert.equal(grew,true);assert.equal(o.complete,false);assert(o.reasons.includes('budget_exhausted'),JSON.stringify(o.reasons))
 assert(o.counts.bytesRead<=cap);assert(o.counts.verificationBytesRead<=cap)
 if(moment==='before')assert.equal(bytes,0)
 else assert(bytes>0&&bytes<=cap)
 remoteZero(o.counts)
})
