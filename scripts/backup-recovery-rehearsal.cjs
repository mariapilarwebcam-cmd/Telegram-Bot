'use strict'
// Isolated simulation only. Never replaces a database or invokes economic processors.
const fs=require('node:fs'),path=require('node:path')
const {existingFile,writeNew,destination}=require('./backup-safety.cjs')
const {sha,inspectDatabase,multimedia,digest}=require('./backup-validation.cjs')
const manifests=require('./backup-manifest.cjs')
async function rehearse({capture,destinationRoot,currentReference,referenceConfirmed=false}){
 const result={status:'blocked',reasonCodes:[]}
 try{
  if(capture?.status!=='complete'||capture.manifest?.version!==2||currentReference?.version!==2||capture.manifest.operation?.mode!=='local_simulation'||referenceConfirmed!==true||manifests.assess(capture.manifest,currentReference,{referenceConfirmed})!=='matches_confirmed_reference'){result.reasonCodes.push('recovery_unproven');return result}
  const source=existingFile(capture.databasePath,['.db']);if(manifests.verify(source,capture.manifest)!=='identical'){result.reasonCodes.push('source_mismatch');return result}
  if(!Array.isArray(capture.objects)||capture.objects.length>1000)throw Error('invalid')
  const local=[];let totalBytes=0
  for(const obj of capture.objects){const file=existingFile(obj.file,['.blob']);const st=fs.statSync(file);if(st.size>32*1024*1024||st.size!==obj.bytes)throw Error('invalid');totalBytes+=st.size;if(totalBytes>256*1024*1024)throw Error('invalid');const data=fs.readFileSync(file);if(sha(data)!==obj.sha256)throw Error('invalid');local.push({key:obj.key,bytes:data.length,sha256:sha(data),data})}
  const media=multimedia([],local.map(({key,bytes,sha256})=>({key,bytes,sha256})))
  if(media.inventorySha256!==capture.manifest.media.inventorySha256||media.objectCount!==capture.manifest.media.objectCount)throw Error('invalid')
  // Check all evidence before any output; destination is new and never production.
  const databasePath=path.join(destinationRoot,'recovered.db'),data=fs.readFileSync(source)
  if(sha(data)!==capture.manifest.database.sha256)throw Error('invalid')
  destination(databasePath,{allowedRoot:destinationRoot});for(const obj of local)destination(path.join(destinationRoot,sha(obj.key)+'.blob'),{allowedRoot:destinationRoot})
  writeNew(databasePath,data,{allowedRoot:destinationRoot});result.databasePath=databasePath
  for(const obj of local){const file=path.join(destinationRoot,sha(obj.key)+'.blob');writeNew(file,obj.data,{allowedRoot:destinationRoot});if(sha(fs.readFileSync(file))!==obj.sha256)throw Error('invalid')}
  if(manifests.verify(databasePath,capture.manifest)!=='identical'||inspectDatabase(databasePath).sha256!==sha(data))throw Error('invalid')
  result.status='verified';return result
 }catch{result.status=result.databasePath?'incomplete':'blocked';result.reasonCodes.push('recovery_failed');return result}
}
module.exports={rehearse}
