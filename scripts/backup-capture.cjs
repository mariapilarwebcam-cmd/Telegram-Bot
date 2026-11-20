'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {simulator,bounded,preflight,sameObservation}=require('./backup-preflight.cjs')
const {writeNew}=require('./backup-safety.cjs')
const {sha,digest,inspectDatabase,multimedia}=require('./backup-validation.cjs')
const manifests=require('./backup-manifest.cjs')
const {extractReferences}=require('./backup-media-references.cjs')
const metadata=x=>x&&typeof x.key==='string'&&x.key.length>0&&x.key.length<2048&&!/^[a-z]+:|[?\x00-\x1f]/i.test(x.key)&&Number.isSafeInteger(x.bytes)&&x.bytes>=0&&x.bytes<=32*1024*1024&&typeof x.sha256==='string'&&/^[a-f0-9]{64}$/.test(x.sha256)&&typeof x.version==='string'&&x.version.length>0&&x.version.length<128
const sameMeta=(a,b)=>metadata(a)&&metadata(b)&&['key','bytes','sha256','version'].every(k=>a[k]===b[k])
async function inventory(provider,timeoutMs,deadline=Date.now()+15000){const objects=[],seenKeys=new Set(),cursors=new Set();let cursor=null;for(let page=0;page<100;page++){const result=await bounded(()=>provider.listObjects(cursor),Math.min(timeoutMs,deadline-Date.now()));if(!result||!Array.isArray(result.objects)||!Object.hasOwn(result,'nextCursor'))throw Error('backup_inventory_invalid');for(const obj of result.objects){if(!metadata(obj)||seenKeys.has(obj.key)||objects.length>=1000)throw Error('backup_inventory_invalid');seenKeys.add(obj.key);objects.push(obj)}if(result.nextCursor===null)return objects;if(typeof result.nextCursor!=='string'||!result.nextCursor||result.nextCursor.length>1024||cursors.has(result.nextCursor))throw Error('backup_inventory_invalid');cursors.add(result.nextCursor);cursor=result.nextCursor}throw Error('backup_inventory_invalid')}
async function capture({provider,destinationRoot,sourceId,commit,expectedSchemaSha256,coverage,timeoutMs=2000,totalTimeoutMs=15000}){
 simulator(provider);if(!Number.isSafeInteger(totalTimeoutMs)||totalTimeoutMs<1||totalTimeoutMs>60000)throw Error('backup_budget_invalid');const deadline=Date.now()+totalTimeoutMs,remaining=()=>Math.min(timeoutMs,deadline-Date.now()),io=work=>bounded(work,remaining());const result={status:'incomplete',manifest:null,databasePath:null,objects:[],reasonCodes:[]};const reason=code=>{if(!result.reasonCodes.includes(code))result.reasonCodes.push(code)}
 try{
  const first=await preflight({provider,sourceId,timeoutMs:remaining()});if(!first.ok){reason('pause_unproven');return result}
  if(typeof expectedSchemaSha256!=='string'||expectedSchemaSha256!==first.observation.schemaSha256){reason('schema_unproven');return result}
  const bytes=await io(()=>provider.snapshot());if(!Buffer.isBuffer(bytes)||bytes.length>256*1024*1024)throw Error('backup_snapshot_invalid')
  const id=crypto.randomUUID(),databasePath=path.join(destinationRoot,id+'.db');writeNew(databasePath,bytes,{allowedRoot:destinationRoot});result.databasePath=databasePath
  const database=inspectDatabase(databasePath);if(database.sha256!==sha(bytes)||database.schemaSha256!==expectedSchemaSha256){reason('snapshot_mismatch');return result}
  const listed=await inventory(provider,timeoutMs,deadline)
  let copiedBytes=0
  for(const obj of listed){const before=await io(()=>provider.headObject(obj.key));if(!sameMeta(obj,before)){reason('object_changed');continue}
   const data=await io(()=>provider.getObject(obj.key,obj.version));if(!Buffer.isBuffer(data)||data.length!==obj.bytes||sha(data)!==obj.sha256){reason('object_changed');continue}
   copiedBytes+=data.length;if(copiedBytes>256*1024*1024)throw Error('backup_copy_budget')
   const file=path.join(destinationRoot,id+'-'+sha(obj.key)+'.blob');writeNew(file,data,{allowedRoot:destinationRoot});if(sha(fs.readFileSync(file))!==obj.sha256){reason('copy_mismatch');continue}
   result.objects.push({key:obj.key,bytes:data.length,sha256:sha(data),file})
   const after=await io(()=>provider.headObject(obj.key));if(!sameMeta(obj,after))reason('object_changed')
  }
  const finalListed=await inventory(provider,timeoutMs,deadline);const sorted=a=>a.map(x=>({key:x.key,bytes:x.bytes,sha256:x.sha256,version:x.version})).sort((a,b)=>a.key.localeCompare(b.key));if(digest(sorted(listed))!==digest(sorted(finalListed)))reason('inventory_changed')
  const last=await preflight({provider,sourceId,timeoutMs:remaining()});if(!last.ok||!sameObservation(first.observation,last.observation,sourceId))reason('source_changed')
  if(coverage?.complete!==true||!Array.isArray(coverage.references))reason('coverage_unproven')
  const objects=result.objects.map(({key,bytes,sha256})=>({key,bytes,sha256}))
  const extracted=extractReferences(databasePath,{scopeConfirmed:coverage?.complete===true,expectedSchemaSha256,objectEvidence:objects})
  if(!extracted.coverage.complete)reason('coverage_unproven')
  const references=extracted.references,media=multimedia(references,objects)
  if(coverage?.references&&digest(multimedia(coverage.references,objects))!==digest(media))reason('coverage_unproven')
  if(media.missing||media.altered)reason('media_incomplete')
  if(database.sha256!==sha(fs.readFileSync(databasePath)))reason('copy_mismatch')
  const base=manifests.create({database:databasePath,sourceId,commit,references,objects,schemaOrigin:'locally_reproduced'})
  // Recheck every stored object after all provider work and before the final manifest.
  for(const obj of result.objects){
   try{
    const stat=fs.lstatSync(obj.file)
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==obj.bytes){reason('copy_mismatch');continue}
    const stored=fs.readFileSync(obj.file)
    if(stored.length!==obj.bytes||sha(stored)!==obj.sha256)reason('copy_mismatch')
   }catch{reason('copy_mismatch')}
  }
  if(Date.now()>deadline)reason('capture_failed')
  result.manifest=manifests.extend(base,{mode:'local_simulation',consistency:result.reasonCodes.some(x=>!['coverage_unproven','media_incomplete'].includes(x))?'incomplete':'verified',coverage:!result.reasonCodes.includes('coverage_unproven')&&!media.missing&&!media.altered?'verified':'incomplete',sourceRevisionSha256:digest(first.observation),scopeSha256:digest({schema:expectedSchemaSha256,references:media.referenceSha256}),reasonCodes:result.reasonCodes})
  if(!result.reasonCodes.length)result.status='complete'
 }catch{reason('capture_failed')}
 return result
}
module.exports={capture,inventory}
