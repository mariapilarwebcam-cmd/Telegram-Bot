'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto')
const {setup}=require('./helpers/bl23-r2-retention-fixture.cjs')
const {createReport,identity,POLICY}=require('../scripts/r2-retention-report.cjs')
function report(h,a,b,options={}){return createReport({previous:[a],current:b,now:b.now,...options})}
function row(r,h,o){return r.objects.find(x=>x.keySha256===identity(h.NS,o.key))}
test('two independent signed captures qualify only logical quarantine; no remote operations',t=>{
 const h=setup(t),o=h.orphan(),a=h.capture(),b=h.capture(),r=report(h,a,b),ar=JSON.parse(fs.readFileSync(a.receipt)),br=JSON.parse(fs.readFileSync(b.receipt))
 assert.notEqual(ar.captureId,br.captureId);assert.notEqual(ar.nonce,br.nonce);assert.equal(ar.databaseSha256,br.databaseSha256,'Identical DB bytes can be captured independently');assert.equal(br.previousReceiptSha256,h.receiptHash(a.receipt))
 assert.equal(r.complete,true,JSON.stringify(r.reasons));assert.equal(row(r,h,o).classification,'logical_quarantine_candidate');assert.equal(r.totals.candidateCount,1);assert.equal(r.totals.candidateBytes,'31');for(const k of ['LIST','HEAD','GET','PUT','DELETE','MOVE'])assert.equal(r.counts[k],0)
 t.diagnostic('BL23_B3 '+JSON.stringify({scenario:'eligible-local-only',counts:r.counts,totals:r.totals}))
})
test('reprocessing a capture cannot count twice and skips the duplicate database scan',t=>{
 const h=setup(t);h.orphan();const a=h.capture(),r=report(h,a,a);assert(r.reasons.includes('observation_reused'));assert.equal(r.totals.candidateCount,0);assert.equal(r.counts.databaseOpens,1)
 const single=createReport({current:a,now:a.now+90*h.DAY});assert.equal(single.totals.candidateCount,0);assert(single.reasons.includes('independent_observations_required'))
})
test('editing capture ID or nonce without the trusted signature is rejected',t=>{
 const h=setup(t);h.orphan();const a=h.capture(),b=h.capture(),payload=JSON.parse(fs.readFileSync(b.receipt));payload.captureId=crypto.randomUUID();payload.nonce='0'.repeat(64);fs.writeFileSync(b.receipt,JSON.stringify(payload))
 const r=report(h,a,b);assert(r.reasons.includes('receipt_invalid'));assert.equal(r.totals.candidateCount,0)
})
for(const [name,override]of [['writers-active',{paused:false}],['not-drained',{drained:false}],['fence-changed',{endRevisionSha256:'0'.repeat(64)}],['inventory-outside-window',{inventoryAt:1}]]){
 test('temporal inconsistency blocks candidates: '+name,t=>{const h=setup(t);h.orphan();const a=h.capture(),b=h.capture({receipt:override}),r=report(h,a,b);assert(r.reasons.includes('temporal_unproven'));assert.equal(r.candidacyEnabled,false);assert.equal(r.totals.candidateCount,0)})
}
test('object identity change restarts evaluation; later continuous identical capture can qualify',t=>{
 const h=setup(t),o=h.orphan(),a=h.capture();o.incarnation='replacement-generation';const b=h.capture(),changed=report(h,a,b);assert.equal(changed.complete,true);assert.equal(row(changed,h,o).candidate,false);assert(row(changed,h,o).reasons.includes('identity_evaluation_restarted'))
 const c=h.capture(),stable=createReport({previous:[a,b],current:c,now:c.now});assert.equal(stable.complete,true,JSON.stringify(stable.reasons));assert.equal(row(stable,h,o).candidate,true);assert.equal(row(stable,h,o).evaluationStartedAt,JSON.parse(fs.readFileSync(b.receipt)).end)
})
test('insufficient identity remains protected even with old timestamps and two captures',t=>{
 const h=setup(t),o=h.orphan();o.identityVerified=false;const a=h.capture(),b=h.capture(),r=report(h,a,b);assert.equal(r.complete,true);assert.equal(row(r,h,o).classification,'protected_uncertain');assert.equal(row(r,h,o).candidate,false)
})
test('30-day retention and seven-day evaluation thresholds are independent',t=>{
 const h=setup(t),o=h.orphan(),at=Date.UTC(2027,3,1);o.createdAt=new Date(at-20*h.DAY).toISOString();const a=h.capture({at}),b=h.capture({at:at+8*h.DAY}),young=report(h,a,b);assert(row(young,h,o).reasons.includes('retention_age'));assert.equal(row(young,h,o).candidate,false)
 const h2=setup(t),old=h2.orphan(),x=h2.capture({at}),y=h2.capture({at:at+6*h2.DAY}),early=report(h2,x,y);assert(row(early,h2,old).reasons.includes('evaluation_period'));assert.equal(row(early,h2,old).candidate,false);assert.equal(POLICY.minimumAgeMs,30*h.DAY);assert.equal(POLICY.minimumEvaluationMs,7*h.DAY)
})
test('omitting an intermediate capture blocks candidates; an old report cannot advance evaluation',t=>{
 const h=setup(t);h.orphan();const a=h.capture();h.capture();const c=h.capture(),gap=report(h,a,c);assert(gap.reasons.includes('history_chain_incomplete'));assert.equal(gap.totals.candidateCount,0)
 const one=createReport({current:a,now:c.now});assert.equal(one.totals.candidateCount,0)
})
test('rights seen anywhere in the complete chain remain protected after rows disappear',t=>{
 const h=setup(t),a=h.capture();h.mutate(db=>db.exec('DELETE FROM photo_access_grants;DELETE FROM photo_assets;'));const b=h.capture(),c=h.capture(),r=createReport({previous:[a,b],current:c,now:c.now})
 assert.equal(r.complete,true,JSON.stringify(r.reasons));for(const o of r.objects){assert.equal(o.classification,'historical_protected');assert.equal(o.candidate,false)}assert.equal(r.totals.candidateCount,0)
})
test('incomplete inventory and exhausted deterministic budgets disable candidates',t=>{
 const h=setup(t);h.orphan();const a=h.capture(),b=h.capture({inventory:{complete:false}}),partial=report(h,a,b);assert.equal(partial.totals.candidateCount,0);assert(partial.reasons.includes('inventory_incomplete'))
 for(const budget of [{maxRows:1},{maxReferences:1},{maxObjects:1},{maxInputBytes:1}]){const r=report(h,a,b,{budget});assert.equal(r.candidacyEnabled,false);assert.equal(r.totals.candidateCount,0);assert(r.reasons.includes('budget_exhausted'),JSON.stringify(r.reasons))}
 let tick=0;const timed=report(h,a,b,{clock:()=>tick+=10000});assert.equal(timed.totals.candidateCount,0);assert(timed.reasons.includes('budget_exhausted'))
})
test('reusing the same verified inputs produces stable reports and cannot age objects by processing time',t=>{
 const h=setup(t);h.orphan();const a=h.capture(),b=h.capture(),r=report(h,a,b),again=report(h,a,b,{now:b.now+30*h.DAY});assert.equal(r.reportSha256,again.reportSha256);assert.equal(r.observations.length,2)
})

for(const [field,value]of [['schemaSha256','SYNTHETIC_RECEIPT_SECRET'],['end','https://signed.invalid/?token=SYNTHETIC_RECEIPT_SECRET']])test('invalid signed receipt metadata is rejected without leaking '+field,t=>{
 const h=setup(t);h.orphan();const a=h.capture(),b=h.capture({receipt:{[field]:value}}),r=report(h,a,b);assert.equal(r.totals.candidateCount,0);assert(r.reasons.includes('receipt_invalid'));assert(!JSON.stringify(r).includes('SYNTHETIC_RECEIPT_SECRET'));assert(!JSON.stringify(r).includes('signed.invalid'))
})

for(const stage of ['classification','sort','report-hash'])test('deadline exhausted during '+stage+' discards all candidates deterministically',t=>{
 const h=setup(t);h.orphan();const a=h.capture(),b=h.capture();let elapsed=0,reached=false
 if(stage==='sort'){
  const compare=String.prototype.localeCompare
  t.mock.method(String.prototype,'localeCompare',function(...args){reached=true;elapsed=30000;return compare.apply(this,args)})
 }else{
  const create=crypto.createHash
  t.mock.method(crypto,'createHash',function(...args){
   const hash=create.apply(crypto,args),update=hash.update
   hash.update=function(value,...rest){
    if(typeof value==='string'&&(stage==='classification'?value===JSON.stringify(h.NS):value.startsWith('{"candidacyEnabled":')&&value.includes('"policy":"bl23-b3-local-v1"'))){reached=true;elapsed=30000}
    return update.call(this,value,...rest)
   };return hash
  })
 }
 const r=report(h,a,b,{clock:()=>elapsed})
 assert.equal(reached,true);assert.equal(r.complete,false);assert.equal(r.candidacyEnabled,false);assert(r.reasons.includes('budget_exhausted'))
 assert.equal(r.totals.candidateCount,0);assert.equal(r.totals.candidateBytes,'0');assert(r.objects.every(o=>!o.candidate))
 for(const k of ['LIST','HEAD','GET','PUT','DELETE','MOVE'])assert.equal(r.counts[k],0)
})
