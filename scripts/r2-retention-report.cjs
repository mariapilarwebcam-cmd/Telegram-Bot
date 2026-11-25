'use strict'
// Offline reports only. No delete, move, tagging or remote transport implementation.
const fs=require('node:fs'),path=require('node:path'),issuedReports=new WeakSet()
const {readObservation,limits,identity}=require('./r2-reference-reconciliation.cjs')
const {digest}=require('./backup-validation.cjs'),{existingFile,writeNew}=require('./backup-safety.cjs')
const DAY=86400000,POLICY=Object.freeze({minimumAgeMs:30*DAY,minimumEvaluationMs:7*DAY,maxObservations:16})
function createReport({current,previous=[],budget={},now=Date.now(),clock=()=>Date.now()}={}){
 const cap=limits(budget),start=clock(),reasons=new Set(),seenInputs=new Set(),seenCaptures=new Set(),seenNonces=new Set(),everReferenced=new Set(),states=new Map(),receipts=[],counts={LIST:0,HEAD:0,GET:0,PUT:0,DELETE:0,MOVE:0,databaseOpens:0,sqlQueries:0,rows:0,referenceEdges:0,inventoryObjects:0,bytesRead:0,verificationBytesRead:0}
 function tick(){if(clock()-start>=cap.maxMs)throw Error('r2_budget_exhausted')}
 let latest=null,last=null
 if(!Array.isArray(previous)||previous.length+1>POLICY.maxObservations||!current){previous=[];reasons.add('observation_set_invalid')}
 const entries=[...previous,current].filter(Boolean)
 for(const input of entries){
  if(clock()-start>=cap.maxMs){reasons.add('budget_exhausted');break}
  const remaining={...cap,maxRows:cap.maxRows-counts.rows,maxReferences:cap.maxReferences-counts.referenceEdges,maxInputBytes:Math.min(cap.maxInputBytes-counts.bytesRead,cap.maxInputBytes-counts.verificationBytesRead),maxMs:Math.max(1,cap.maxMs-(clock()-start))}
  if(['maxRows','maxReferences','maxInputBytes'].some(k=>remaining[k]<1)){reasons.add('budget_exhausted');break}
  const token=digest([input.database,input.inventory,input.receipt,input.trustedPublicKey]);if(seenInputs.has(token)){reasons.add('observation_reused');continue}seenInputs.add(token)
  const obs=readObservation({...input,now},{budget:remaining,clock});latest=obs
  for(const [k,v]of Object.entries(obs.counts))counts[k]+=v
  for(const reason of obs.reasons)reasons.add(reason)
  if(counts.bytesRead>cap.maxInputBytes||counts.verificationBytesRead>cap.maxInputBytes){reasons.add('budget_exhausted');break}
  const r=obs.receipt
  if(!r||!obs.receiptSha256||!obs.authoritySha256){reasons.add('capture_unverified');continue}
  if(seenCaptures.has(r.captureId)||seenNonces.has(r.nonce))reasons.add('observation_reused')
  seenCaptures.add(r.captureId);seenNonces.add(r.nonce)
  if(!last){if(r.sequence!==1||r.previousReceiptSha256!==null)reasons.add('history_chain_incomplete')}
  else{
   if(r.sequence!==last.receipt.sequence+1||r.previousReceiptSha256!==last.receiptSha256)reasons.add('history_chain_incomplete')
   if(r.begin<=last.receipt.end)reasons.add('observation_order_invalid')
   if(r.sourceId!==last.receipt.sourceId||r.scopeSha256!==last.receipt.scopeSha256||obs.authoritySha256!==last.authoritySha256)reasons.add('capture_lineage_mismatch')
  }
  receipts.push({captureId:r.captureId,sequence:r.sequence,receiptSha256:obs.receiptSha256,databaseSha256:r.databaseSha256,inventorySha256:r.inventorySha256,schemaSha256:r.schemaSha256,scopeSha256:r.scopeSha256,begin:r.begin,end:r.end})
  for(const id of obs.references.keys())everReferenced.add(id)
  for(const [id,o]of obs.objects){
   let state=states.get(id)
   if(!state||!o.identityProven||state.fingerprint!==o.fingerprint||state.sequence!==r.sequence-1)state={fingerprint:o.fingerprint,first:o.identityProven?r.end:null,sequence:r.sequence,reset:!!state}
   else state={...state,sequence:r.sequence}
   states.set(id,state)
   if(states.size>cap.maxObjects){reasons.add('budget_exhausted');break}
  }
  last=obs
 }
 if(entries.length<2)reasons.add('independent_observations_required')
 if(receipts.length!==entries.length)reasons.add('capture_unverified')
 if(clock()-start>=cap.maxMs)reasons.add('budget_exhausted')
 let complete=reasons.size===0
 const objects=[],totals={objectCount:0,candidateCount:0,candidateBytes:'0',protectedBytes:'0',unreferencedBytes:'0',referencedMissing:0}
 let candidateBytes=0n,protectedBytes=0n,unreferencedBytes=0n
 try{
 tick()
 if(latest)for(const [id,o]of latest.objects){
  tick()
  const ref=latest.references.get(id),state=states.get(id),tags=new Set(ref?[...ref.tags]:[]),why=[]
  let classification='protected_uncertain',candidate=false
  if(!complete)why.push('coverage_or_consistency_incomplete')
  if(!o.identityProven)why.push('identity_unproven')
  if(ref){
   if(ref.tags.has('published')||ref.tags.has('rights'))classification='published_protected'
   else if(ref.tags.has('recoverable'))classification='recoverable_protected'
   else if(ref.tags.has('pending'))classification='pending_protected'
   else classification='referenced_protected'
   if(ref.sources.size>1||ref.tags.has('shared'))tags.add('shared')
   why.push('durable_reference')
  }else if(everReferenced.has(id)){classification='historical_protected';why.push('previous_durable_reference')}
  else{
   unreferencedBytes+=BigInt(o.bytes)
   if(o.identityProven&&complete){
    classification='potential_orphan'
    const age=latest.receipt.end-o.born,evaluation=state?.first===null?0:latest.receipt.end-(state?.first??latest.receipt.end)
    if(age<POLICY.minimumAgeMs)why.push('retention_age')
    if(evaluation<POLICY.minimumEvaluationMs)why.push(state?.reset?'identity_evaluation_restarted':'evaluation_period')
    if(age>=POLICY.minimumAgeMs&&evaluation>=POLICY.minimumEvaluationMs){classification='logical_quarantine_candidate';candidate=true}
   }
  }
  if(candidate){totals.candidateCount++;candidateBytes+=BigInt(o.bytes)}else protectedBytes+=BigInt(o.bytes)
  objects.push({keySha256:id,namespaceSha256:digest(o.namespace),bytes:o.bytes,classification,tags:[...tags].sort(),reasons:why.sort(),referenceCount:ref?.sources.size??0,identitySha256:o.fingerprint,evaluationStartedAt:state?.first===null?null:state?.first??null,candidate})
 }
 if(latest)for(const id of latest.references.keys()){tick();if(!latest.objects.has(id))totals.referencedMissing++}
 objects.sort((a,b)=>{tick();return a.keySha256.localeCompare(b.keySha256)});tick()
 }catch(error){if(error.message!=='r2_budget_exhausted')throw error;reasons.add('budget_exhausted');complete=false;objects.length=0;candidateBytes=0n;protectedBytes=0n;unreferencedBytes=0n;totals.candidateCount=0;totals.referencedMissing=0}
 totals.objectCount=objects.length;totals.candidateBytes=candidateBytes.toString();totals.protectedBytes=protectedBytes.toString();totals.unreferencedBytes=unreferencedBytes.toString()
 const report={version:1,policy:'bl23-b3-local-v1',certification:'local_simulation_only',complete,candidacyEnabled:complete,reasons:[...reasons].sort(),policyLimits:{...cap,...POLICY},observations:receipts,counts,totals,objects}
 let reportSha256=digest(report)
 try{tick()}catch(error){
  if(error.message!=='r2_budget_exhausted')throw error
  reasons.add('budget_exhausted');report.complete=false;report.candidacyEnabled=false;report.reasons=[...reasons].sort();report.objects=[]
  report.totals={objectCount:0,candidateCount:0,candidateBytes:'0',protectedBytes:'0',unreferencedBytes:'0',referencedMissing:0}
  reportSha256=digest(report)
 }
 const result={...report,reportSha256};issuedReports.add(result);return result
}
function writeReport(destination,report,options){
 if(path.extname(destination)!=='.json'||!report||!issuedReports.has(report)||report.reportSha256!==digest(Object.fromEntries(Object.entries(report).filter(([k])=>k!=='reportSha256'))))throw Error('r2_report_invalid')
 writeNew(destination,JSON.stringify(report,null,2)+'\n',options)
}
module.exports={createReport,writeReport,POLICY,identity}
if(require.main===module){
 try{
  if(process.argv.length!==5)throw Error()
  const file=existingFile(process.argv[2],['.json'])
  if(fs.statSync(file).size>200000)throw Error()
  const config=JSON.parse(fs.readFileSync(file,'utf8')),report=createReport(config)
  writeReport(process.argv[3],report,{allowedRoot:process.argv[4]})
  console.log(JSON.stringify({complete:report.complete,candidates:report.totals.candidateCount,bytes:report.totals.candidateBytes,reportSha256:report.reportSha256}))
  if(!report.complete)process.exitCode=2
 }catch{console.error('r2_report_failed');process.exitCode=1}
}
