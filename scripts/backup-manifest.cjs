'use strict'
const fs=require('node:fs'),crypto=require('node:crypto')
const {fail,existingFile,writeNew}=require('./backup-safety.cjs')
const {inspectDatabase,multimedia,compareDatabase,digest}=require('./backup-validation.cjs')
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x)
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x
const integer=x=>Number.isSafeInteger(x)&&x>=0
function exact(obj,keys){if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).sort().join(',')!==keys.slice().sort().join(','))fail('backup_manifest_invalid')}
function validateV1(m){try{exact(m,['version','backupId','sourceId','commit','capturedAt','schemaOrigin','database','media']);if(m.version!==1||!uuid(m.backupId)||!uuid(m.sourceId)||!/^[a-f0-9]{40}$/.test(m.commit)||!date(m.capturedAt)||!['locally_reproduced','operator_snapshot_unverified'].includes(m.schemaOrigin))fail('backup_manifest_invalid');exact(m.database,['bytes','sha256','schemaSha256','dataSha256','sequenceSha256','tablesSha256','tableCount','rowCount','integrity','foreignKeyViolations']);const d=m.database;if(!['bytes','tableCount','rowCount'].every(k=>integer(d[k]))||!['sha256','schemaSha256','dataSha256','sequenceSha256','tablesSha256'].every(k=>hex(d[k]))||d.integrity!=='ok'||d.foreignKeyViolations!==0)fail('backup_manifest_invalid');exact(m.media,['referenceCount','objectCount','missing','altered','orphaned','referenceSha256','inventorySha256']);if(!['referenceCount','objectCount','missing','altered','orphaned'].every(k=>integer(m.media[k]))||(!hex(m.media.inventorySha256)||!hex(m.media.referenceSha256)))fail('backup_manifest_invalid');return m}catch{fail('backup_manifest_invalid')}}
const reasonCodes = new Set(['pause_unproven','schema_unproven','snapshot_mismatch','object_changed','copy_mismatch','inventory_changed','source_changed','coverage_unproven','media_incomplete','capture_failed'])
function validate(m){
 if(m?.version!==2)return validateV1(m)
 try{
  exact(m,['version','backupId','sourceId','commit','capturedAt','schemaOrigin','database','media','operation'])
  const {operation,...base}=m;validateV1({...base,version:1})
  exact(operation,['mode','consistency','coverage','sourceRevisionSha256','scopeSha256','reasonCodes'])
  if(operation.mode!=='local_simulation'||!['verified','incomplete'].includes(operation.consistency)||!['verified','incomplete'].includes(operation.coverage)||!hex(operation.sourceRevisionSha256)||!hex(operation.scopeSha256)||!Array.isArray(operation.reasonCodes)||operation.reasonCodes.length>10||new Set(operation.reasonCodes).size!==operation.reasonCodes.length||!operation.reasonCodes.every(x=>reasonCodes.has(x)))fail('backup_manifest_invalid')
  if(operation.consistency==='verified'&&operation.coverage==='verified'&&(operation.reasonCodes.length||m.media.missing||m.media.altered))fail('backup_manifest_invalid')
  return m
 }catch{fail('backup_manifest_invalid')}
}
function extend(base,operation){validateV1(base);return validate({...base,version:2,operation})}
function create({database,sourceId,commit,references=[],objects=[],schemaOrigin='locally_reproduced'}){return validate({version:1,backupId:crypto.randomUUID(),sourceId,commit,capturedAt:new Date().toISOString(),schemaOrigin,database:inspectDatabase(database),media:multimedia(references,objects)})}
function read(input){try{const file=existingFile(input,['.json']);if(fs.statSync(file).size>65536)fail('backup_manifest_invalid');return validate(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')))}catch{fail('backup_manifest_invalid')}}
function write(file,manifest,options){if(require('node:path').extname(file).toLowerCase()!=='.json')fail('backup_output_type_invalid');validate(manifest);return writeNew(file,JSON.stringify(manifest,null,2)+'\n',options)}
function verify(file,manifest){validate(manifest);return compareDatabase(inspectDatabase(file),manifest.database)}
// Reference authenticity, writer pause and freshness require operator evidence outside this tool.
function assess(candidate,reference,{referenceConfirmed=false}={}){validate(candidate);if(!reference||referenceConfirmed!==true)return 'freshness_unknown';validate(reference);if([candidate,reference].some(x=>x.version===2&&(x.operation.consistency!=='verified'||x.operation.coverage!=='verified'||x.operation.reasonCodes.length)))return 'stale_or_divergent_review_required';if(candidate.version===2&&reference.version===2&&(candidate.operation.sourceRevisionSha256!==reference.operation.sourceRevisionSha256||candidate.operation.scopeSha256!==reference.operation.scopeSha256))return 'stale_or_divergent_review_required';if(candidate.sourceId!==reference.sourceId)return 'source_mismatch';if(Date.parse(candidate.capturedAt)>Date.parse(reference.capturedAt))return 'freshness_unknown';if(compareDatabase(candidate.database,reference.database)!=='identical'||digest(candidate.media)!==digest(reference.media)||candidate.media.missing>0||candidate.media.altered>0)return 'stale_or_divergent_review_required';return 'matches_confirmed_reference'}
module.exports={extend,create,read,write,validate,verify,assess}
