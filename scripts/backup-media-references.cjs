'use strict'
// BL20-B local reference discovery. No remote adapter, mutation or automatic repair.
const {DatabaseSync}=require('node:sqlite')
const {inspectDatabase,digest}=require('./backup-validation.cjs')
const {existingFile,fail}=require('./backup-safety.cjs')
const keyValid=k=>typeof k==='string'&&k.length>0&&k.length<2048&&!/[?:\\\x00-\x1f]/.test(k)&&!k.startsWith('/')&&k.split('/').every(p=>p&&p!=='.'&&p!=='..')
const hashValid=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h)
const evidenceValid=e=>e&&Number.isSafeInteger(e.bytes)&&e.bytes>=0&&hashValid(e.sha256)
const keyColumns={photo_assets:['original_key','preview_key'],generated_images:['r2_key','blur_r2_key'],inventory_operation_results:['r2_key','blur_r2_key','audio_r2_key'],multimedia_existing_artifacts:['original_key','preview_key'],photo_pool_members:['original_key','preview_key']}
const manifests=new Set(['multimedia_operation_details','gift_photo_operation_details'])
function extractReferences(input,{scopeConfirmed=false,expectedSchemaSha256,objectEvidence=[]}={}){
 let db
 try{
  const file=existingFile(input,['.db','.sqlite','.sqlite3']),before=inspectDatabase(file)
  db=new DatabaseSync(file,{readOnly:true});db.exec('PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;BEGIN')
  const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name").all().map(r=>r.name)
  const wanted=new Map(),proof=new Map(),expectedHashes=new Map(),badKeys=new Set(),namespaces=new Set();let unresolved=0,unhandledColumns=0,rowBudget=1000000
  function add(k,e){if(k===null||k===undefined||k==='')return;if(!keyValid(k)){unresolved++;return}wanted.set(k,true);if(e!==undefined){if(!evidenceValid(e)){badKeys.add(k);return}const old=proof.get(k);if(old&&digest(old)!==digest(e))badKeys.add(k);else proof.set(k,{bytes:e.bytes,sha256:e.sha256})}}
  function manifest(value){try{if(typeof value!=='string'||value.length>200000)throw Error();const m=JSON.parse(value);if(!m||typeof m!=='object'||Array.isArray(m))throw Error();if(m.namespace!==undefined){if(typeof m.namespace!=='string'||!m.namespace||m.namespace.includes('://'))throw Error();namespaces.add(m.namespace)}add(m.key,{bytes:m.bytes,sha256:m.sha256});if(m.previewKey!==undefined)add(m.previewKey,{bytes:m.previewBytes,sha256:m.previewSha256});if(!m.key)throw Error()}catch{unresolved++}}
  for(const table of tables){
   const columns=db.prepare('PRAGMA table_info("'+table+'")').all().map(c=>c.name)
   if(columns.some(c=>!/^[A-Za-z_][A-Za-z0-9_]*$/.test(c))){unresolved++;continue}
   const selected=new Set(keyColumns[table]||[])
   const hasManifest=manifests.has(table)&&columns.includes('artifact_manifest_json')
   const mediaColumns=columns.filter(c=>/(?:image|audio|photo|media|r2|storage).*(?:key|url)|(?:original|preview)_key|manifest_json|url$/i.test(c))
   const needed=[...new Set([...mediaColumns,...[...selected].filter(c=>columns.includes(c)),...(hasManifest?['artifact_manifest_json']:[]),...(table==='conversation_history'&&columns.includes('content')?['content']:[]),...(table==='photo_assets'&&columns.includes('content_sha256')?['content_sha256']:[]),...(['photo_assets','multimedia_existing_artifacts','photo_pool_members'].includes(table)&&columns.includes('storage_namespace')?['storage_namespace']:[]),...(table==='multimedia_existing_artifacts'?['content_sha256','preview_sha256','original_bytes','preview_bytes']:[])])]
   if(!needed.length)continue
   if(needed.some(c=>!columns.includes(c))) {unresolved++;continue}
   for(const row of db.prepare('SELECT '+needed.map(c=>'"'+c+'"').join(',')+' FROM "'+table+'"').iterate()){
    if(--rowBudget<0)fail('backup_reference_limit')
    for(const column of selected)if(columns.includes(column))add(row[column])
    if(hasManifest&&row.artifact_manifest_json!==null)manifest(row.artifact_manifest_json)
    if(table==='photo_assets'&&keyValid(row.original_key)&&row.content_sha256!==null&&row.content_sha256!==undefined){if(!hashValid(row.content_sha256))badKeys.add(row.original_key);else if(expectedHashes.has(row.original_key)&&expectedHashes.get(row.original_key)!==row.content_sha256)badKeys.add(row.original_key);else expectedHashes.set(row.original_key,row.content_sha256)}
    if(table==='multimedia_existing_artifacts'){
     add(row.original_key,{bytes:row.original_bytes,sha256:row.content_sha256});add(row.preview_key,{bytes:row.preview_bytes,sha256:row.preview_sha256})
    }
    if(row.storage_namespace!==undefined&&row.storage_namespace!==null){if(typeof row.storage_namespace!=='string'||!row.storage_namespace||row.storage_namespace.includes('://'))unresolved++;else namespaces.add(row.storage_namespace)}
    if(table==='conversation_history'&&typeof row.content==='string'&&/(?:\[{1,2}(?:image|audio|photo):|https?:\/\/|<(?:img|audio)\b|!\[[^\]]*\]\()/i.test(row.content))unresolved++
    for(const column of mediaColumns){if(selected.has(column)||(hasManifest&&column==='artifact_manifest_json'))continue;if(row[column]!==null&&row[column]!==undefined&&row[column]!==''){unresolved++;unhandledColumns++}}
   }
  }
  if(!Array.isArray(objectEvidence)||objectEvidence.length>100000)fail('backup_reference_evidence_invalid')
  for(const item of objectEvidence){
   if(!item||Object.keys(item).sort().join(',')!=='bytes,key,sha256'||!keyValid(item.key)||!evidenceValid(item)){unresolved++;continue}
   // Observed copied bytes may fill unavailable legacy metadata only for DB-derived keys.
   // They never create a reference, override a persisted hash or authenticate provenance.
   if(wanted.has(item.key))add(item.key,{bytes:item.bytes,sha256:item.sha256})
  }
  db.exec('COMMIT');db.close();db=null
  const references=[];for(const key of [...wanted.keys()].sort()){const e=proof.get(key);if(!e||badKeys.has(key)||(expectedHashes.has(key)&&expectedHashes.get(key)!==e.sha256))unresolved++;else references.push({key,...e})}
  if(namespaces.size>1)unresolved++
  const after=inspectDatabase(file),stable=before.sha256===after.sha256,schemaMatched=hashValid(expectedSchemaSha256)&&before.schemaSha256===expectedSchemaSha256
  if(!stable)unresolved++
  return {references,coverage:{databaseSha256:before.sha256,complete:scopeConfirmed===true&&schemaMatched&&stable&&unresolved===0,unresolved,reviewedKeys:wanted.size,unhandledColumns,schemaMatched,scopeConfirmed:scopeConfirmed===true}}
 }catch(e){if(/^backup_[a-z_]+$/.test(e.message))throw e;fail('backup_reference_invalid')}finally{if(db)try{db.close()}catch{}}
}
module.exports={extractReferences}
