'use strict'
// Offline, read-only reconciliation. No remote adapter or object mutation capability.
const fs=require('node:fs'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite')
const {existingFile}=require('./backup-safety.cjs'),{digest}=require('./backup-validation.cjs')
const PROFILE='82781914e737ba6951ac1e2db05932f9235d8a0e5ad3b5d5bdfe7dfb2792da73'
const LIMITS=Object.freeze({maxObjects:50000,maxRows:250000,maxReferences:250000,maxInputBytes:256*1024*1024,maxJSONBytes:200000,maxMs:30000})
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x)
const keyValid=k=>typeof k==='string'&&k.length>0&&k.length<2048&&!/[?:#%\\\x00-\x1f]/.test(k)&&!k.startsWith('/')&&k.split('/').every(p=>p&&p!=='.'&&p!=='..')
const identity=(namespace,key)=>digest([namespace,key])
const stop=code=>{throw Error('r2_'+code)}
function limits(options={}){const result={...LIMITS};for(const [k,v]of Object.entries(options)){if(!(k in result)||!Number.isSafeInteger(v)||v<1||v>LIMITS[k])stop('budget_invalid');result[k]=v}return result}
function readObservation(input,{budget={},clock=()=>Date.now()}={}){
 let db;const counts={LIST:0,HEAD:0,GET:0,PUT:0,DELETE:0,MOVE:0,databaseOpens:0,sqlQueries:0,rows:0,referenceEdges:0,inventoryObjects:0,bytesRead:0,verificationBytesRead:0},reasons=new Set(),references=new Map(),objects=new Map()
 let receipt=null,scope=null,receiptSha256=null,authoritySha256=null;const cap=limits(budget),started=clock()
 function tick(){if(clock()-started>=cap.maxMs)stop('budget_exhausted')}
 function boundedRead(p,counter,retain){
  tick();const fd=fs.openSync(p,'r'),parts=[],hash=crypto.createHash('sha256');let length=0
  try{
   const before=fs.fstatSync(fd),remaining=cap.maxInputBytes-counts[counter]
   if(!before.isFile())stop('input_invalid')
   if(before.size>remaining)stop('budget_exhausted')
   const buffer=Buffer.alloc(Math.min(65536,before.size));tick()
   while(length<before.size){
    tick();const n=fs.readSync(fd,buffer,0,Math.min(buffer.length,before.size-length),null)
    counts[counter]+=n;length+=n;tick()
    if(!n)stop('input_changed')
    if(counts[counter]>cap.maxInputBytes)stop('budget_exhausted')
    hash.update(buffer.subarray(0,n));if(retain)parts.push(Buffer.from(buffer.subarray(0,n)));tick()
   }
   const after=fs.fstatSync(fd);tick()
   if(after.size>remaining)stop('budget_exhausted')
   if(!after.isFile()||after.size!==before.size||length!==before.size)stop('input_changed')
   const sha256=hash.digest('hex'),b=retain?Buffer.concat(parts,length):undefined;tick()
   return {p,b,sha256}
  }finally{fs.closeSync(fd)}
 }
 function read(file,extensions){tick();return boundedRead(existingFile(file,extensions),'bytesRead',true)}
 function json(bytes){try{return JSON.parse(bytes.toString('utf8'))}catch{stop('input_invalid')}}
 const query=sql=>{tick();counts.sqlQueries++;return db.prepare(sql)}
 function rows(sql){const out=[];for(const r of query(sql).iterate()){if(++counts.rows>cap.maxRows)stop('budget_exhausted');tick();out.push(r)}return out}
 function unresolved(){reasons.add('coverage_incomplete')}
 function add(key,namespace,tags,source,hash){
  if(key===null||key===undefined||key==='')return
  if(!keyValid(key)||!scope.namespaces.includes(namespace)||!scope.prefixes.some(p=>key.startsWith(p))){unresolved();return}
  if(++counts.referenceEdges>cap.maxReferences)stop('budget_exhausted');tick()
  const id=identity(namespace,key);let r=references.get(id)
  if(!r){r={id,namespace,key,tags:new Set(),sources:new Set(),hashes:new Set()};references.set(id,r)}
  for(const tag of tags)r.tags.add(tag);r.sources.add(source)
  if(hash!==undefined&&hash!==null){if(!hex(hash))unresolved();else r.hashes.add(hash)}
 }
 try{
  const rc=read(input.receipt,['.json']),iv=read(input.inventory,['.json']),data=read(input.database,['.db','.sqlite','.sqlite3'])
  if(typeof input.trustedPublicKey!=='string'||input.trustedPublicKey.length>4096||!input.trustedPublicKey.startsWith('-----BEGIN PUBLIC KEY-----'))stop('receipt_invalid')
  receipt=json(rc.b);const publicKey=crypto.createPublicKey(input.trustedPublicKey)
  const fields=['version','kind','sourceId','captureId','nonce','sequence','previousReceiptSha256','scopeSha256','databaseSha256','inventorySha256','schemaSha256','begin','end','databaseAt','inventoryAt','paused','drained','startRevisionSha256','endRevisionSha256','signature']
  if(!receipt||Object.keys(receipt).sort().join(',')!==fields.sort().join(',')||publicKey.asymmetricKeyType!=='ed25519')stop('receipt_invalid')
  const {signature,...payload}=receipt
  if(typeof signature!=='string'||signature.length!==88||Buffer.from(signature,'base64').toString('base64')!==signature||!crypto.verify(null,Buffer.from(digest(payload)),publicKey,Buffer.from(signature,'base64')))stop('receipt_invalid')
  if(receipt.version!==1||receipt.kind!=='bl23-local-capture-v1'||!uuid(receipt.sourceId)||!uuid(receipt.captureId)||!hex(receipt.nonce)||!Number.isSafeInteger(receipt.sequence)||receipt.sequence<1||!(receipt.previousReceiptSha256===null||hex(receipt.previousReceiptSha256)))stop('receipt_invalid')
  if(!['scopeSha256','databaseSha256','inventorySha256','schemaSha256','startRevisionSha256','endRevisionSha256'].every(k=>hex(receipt[k]))||!['begin','end','databaseAt','inventoryAt'].every(k=>Number.isSafeInteger(receipt[k]))||typeof receipt.paused!=='boolean'||typeof receipt.drained!=='boolean')stop('receipt_invalid')
  authoritySha256=sha(publicKey.export({format:'der',type:'spki'}));receiptSha256=digest(receipt)
  if(receipt.databaseSha256!==data.sha256||receipt.inventorySha256!==iv.sha256)stop('input_hash_mismatch')
  const now=input.now??Date.now()
  if(!Number.isSafeInteger(now)||![receipt.begin,receipt.end,receipt.databaseAt,receipt.inventoryAt].every(Number.isSafeInteger)||receipt.begin<0||receipt.begin>receipt.end||receipt.end>now||receipt.end-receipt.begin>300000||receipt.databaseAt<receipt.begin||receipt.databaseAt>receipt.end||receipt.inventoryAt<receipt.begin||receipt.inventoryAt>receipt.end||receipt.paused!==true||receipt.drained!==true||!hex(receipt.startRevisionSha256)||receipt.startRevisionSha256!==receipt.endRevisionSha256)reasons.add('temporal_unproven')
  const inventory=json(iv.b)
  scope=inventory.scope
  if(Object.keys(inventory).sort().join(',')!=='complete,objects,scope,version'||inventory.version!==1||inventory.complete!==true)reasons.add('inventory_incomplete')
  if(!scope||Object.keys(scope).sort().join(',')!=='legacyNamespace,namespaces,prefixes'||!Array.isArray(scope.namespaces)||scope.namespaces.length<1||scope.namespaces.length>8||new Set(scope.namespaces).size!==scope.namespaces.length||scope.namespaces.some(s=>typeof s!=='string'||!s||s.length>500||s.includes('://'))||!scope.namespaces.includes(scope.legacyNamespace)||!Array.isArray(scope.prefixes)||scope.prefixes.length<1||scope.prefixes.some(p=>!keyValid(p.replace(/\/$/,''))||!p.endsWith('/'))||receipt.scopeSha256!==digest(scope))stop('scope_invalid')
  if(!Array.isArray(inventory.objects)||inventory.objects.length>cap.maxObjects)stop('budget_exhausted')
  for(const o of inventory.objects){tick();counts.inventoryObjects++
   if(!o||Object.keys(o).some(k=>!['namespace','key','bytes','sha256','incarnation','createdAt','identityVerified'].includes(k))||!keyValid(o.key)||!scope.namespaces.includes(o.namespace)||!scope.prefixes.some(p=>o.key.startsWith(p))||!Number.isSafeInteger(o.bytes)||o.bytes<0)stop('inventory_invalid')
   const id=identity(o.namespace,o.key);if(objects.has(id))stop('inventory_duplicate')
   const born=Date.parse(o.createdAt),proven=o.identityVerified===true&&hex(o.sha256)&&typeof o.incarnation==='string'&&o.incarnation.length>0&&o.incarnation.length<=128&&Number.isFinite(born)&&new Date(born).toISOString()===o.createdAt&&born<=receipt.end
   objects.set(id,{...o,id,born,identityProven:proven,fingerprint:proven?digest([o.namespace,o.key,o.bytes,o.sha256,o.incarnation,o.createdAt]):null})
  }
  for(const side of ['-wal','-shm','-journal'])if(fs.existsSync(data.p+side))stop('database_sidecar')
  if(data.b.length<100||data.b.subarray(0,16).toString('binary')!=='SQLite format 3\0')stop('database_invalid')
  db=new DatabaseSync(data.p,{readOnly:true});counts.databaseOpens++;db.exec('PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;BEGIN')
  if(query('PRAGMA integrity_check').all().some(r=>r.integrity_check!=='ok')||query('PRAGMA foreign_key_check').all().length)stop('database_invalid')
  const schema=query('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').all()
  if(digest(schema)!==PROFILE||receipt.schemaSha256!==PROFILE)reasons.add('schema_unknown')
  if(!reasons.has('schema_unknown')){
   const definitions={
    photo_assets:['id','original_key','preview_key','storage_namespace','content_sha256','metadata_json'],
    generated_images:['id','r2_key','blur_r2_key','r2_url','image_url'],
    inventory_operation_results:['id','operation_kind','status','r2_key','blur_r2_key','audio_r2_key','image_url','provider_started_at','published_at','inventory_reservation_id'],
    multimedia_operation_details:['operation_id','snapshot_json','artifact_manifest_json','result_json','provider_started_at','lease_until'],
    multimedia_existing_artifacts:['id','operation_id','original_key','preview_key','storage_namespace','content_sha256','preview_sha256'],
    gift_events:['id','image_id','photo_status','consumed_inventory_id'],
    gift_photo_operation_details:['event_id','snapshot_json','artifact_manifest_json','result_json','provider_started_at','lease_until'],
    photo_pool_members:['id','photo_id','original_key','preview_key','storage_namespace'],
    photo_access_grants:['user_id','photo_id'],photo_asset_aliases:['image_id','photo_id','evidence_json'],
    photo_offers:['id','image_id','state'],photo_offer_details:['offer_id','photo_id','context_json'],
    conversation_history:['id','content'],inventory_audio_details:['operation_id'],user_inventory:['id','item_key']
   }
   const tables={},columnIndex=new Map()
   for(const {name}of schema.filter(x=>x.type==='table'&&!x.name.startsWith('sqlite_'))){
    if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))stop('schema_unknown')
    const columns=query('PRAGMA table_info("'+name+'")').all().map(c=>c.name);columnIndex.set(name,columns)
    const reviewed=new Set(definitions[name]||[]),unhandled=columns.filter(c=>/(?:r2|storage|image|audio|photo|media).*(?:key|url)|(?:original|preview)_key|_json$|url$/i.test(c)&&!reviewed.has(c))
    if(unhandled.length&&query('SELECT 1 AS present FROM "'+name+'" WHERE '+unhandled.map(c=>'"'+c+'" IS NOT NULL').join(' OR ')+' LIMIT 1').get())unresolved()
   }
   for(const [table,wanted]of Object.entries(definitions)){
    const columns=columnIndex.get(table)||[],selected=wanted.filter(c=>columns.includes(c))
    if(!selected.length){unresolved();tables[table]=[];continue}
    tables[table]=rows('SELECT '+selected.map(c=>'"'+c+'"').join(',')+' FROM "'+table+'"')
   }
   const detailsByOp=new Map(tables.multimedia_operation_details.map(r=>[r.operation_id,r])),giftDetailsByEvent=new Map(tables.gift_photo_operation_details.map(r=>[r.event_id,r]));
   const audioManifestKeys=new Map(),photos=new Map(),images=new Map(tables.generated_images.map(r=>[String(r.id),r])),operations=new Map(tables.inventory_operation_results.map(r=>[String(r.id),r]))
   for(const p of tables.photo_assets)photos.set(p.id,{key:p.original_key,previewKey:p.preview_key,namespace:p.storage_namespace})
   function photo(id,variant,tags,source){const p=photos.get(id);if(!p){unresolved();return}if(variant==='both'){add(p.key,p.namespace,tags,source);add(p.previewKey,p.namespace,tags,source)}else add(variant==='preview'?p.previewKey:p.key,p.namespace,tags,source)}
   function reference(value,tags,source){
    if(typeof value!=='string')return
    if(Buffer.byteLength(value)>cap.maxJSONBytes){unresolved();return}
    let found=false;const text=value.replace(/&amp;/g,'&')
    for(const m of text.matchAll(/\/api\/photos\/content\?photo_id=([0-9a-f-]+)&variant=(original|preview)/g)){found=true;photo(m[1],m[2],tags,source)}
    for(const m of text.matchAll(/\/api\/audio-operations\/content\?operation_id=([1-9][0-9]*)/g)){found=true;const op=operations.get(m[1]);const saved=audioManifestKeys.get(m[1]);if(op?.audio_r2_key)add(op.audio_r2_key,scope.legacyNamespace,tags,source);else if(saved)add(saved.key,saved.namespace,tags,source);else unresolved()}
    if(/https?:\/\/|<(?:img|audio)\b/i.test(text))unresolved()
    if(/\[\[(?:audio|image|photo):|!\[[^\]]*\]\(/i.test(text)&&!found)unresolved()
    if(!found&&scope.prefixes.some(p=>text.startsWith(p)))add(text,scope.legacyNamespace,tags,source)
    return found
   }
   function jsonRefs(value,tags,source){
    if(value===null||value===undefined)return
    if(typeof value!=='string'||Buffer.byteLength(value)>cap.maxJSONBytes){unresolved();return}
    let obj;try{obj=JSON.parse(value)}catch{unresolved();return}
    function walk(v,namespace=scope.legacyNamespace,depth=0){
     tick();if(depth>32){unresolved();return}
     if(!v||typeof v!=='object')return
     if(Array.isArray(v)){for(const n of v)walk(n,namespace,depth+1);return}
     const ns=typeof v.namespace==='string'?v.namespace:typeof v.storage_namespace==='string'?v.storage_namespace:namespace
     if(typeof v.key==='string'){const audio=/^private-audio\/v1\/operations\/([1-9][0-9]*)\.wav$/.exec(v.key);if(audio&&operations.get(audio[1])?.operation_kind==='audio')audioManifestKeys.set(audio[1],{key:v.key,namespace:ns})}
     if(v.catalog?.id&&v.key&&v.previewKey){const old=photos.get(v.catalog.id);if(old&&digest(old)!==digest({key:v.key,previewKey:v.previewKey,namespace:ns}))unresolved();else photos.set(v.catalog.id,{key:v.key,previewKey:v.previewKey,namespace:ns})}
     for(const [k,x]of Object.entries(v)){
      if(['prompt','promptUsed','phrase_text','referencePrompt','negativePrompt'].includes(k))continue
      if(['key','previewKey','originalKey','r2_key','blur_r2_key','audio_r2_key','original_key','preview_key'].includes(k))add(x,ns,tags,source,k==='key'?(v.sha256??undefined):k==='previewKey'?(v.previewSha256??undefined):undefined)
      else if(['photo_id','photoId'].includes(k)&&typeof x==='string')photo(x,v.variant==='preview'?'preview':'original',tags,source)
      else if(typeof x==='string'&&/url|reference/i.test(k))reference(x,tags,source)
      else if(typeof x==='string'&&(/^(?:image|audio|photo|media|r2|storage).*(?:key|pointer)$/i.test(k)||scope.prefixes.some(p=>x.startsWith(p))))unresolved()
      else if(x&&typeof x==='object')walk(x,ns,depth+1)
     }
    }walk(obj)
   }
   for(const p of tables.photo_assets){add(p.original_key,p.storage_namespace,['catalog'],'catalog:'+p.id,p.content_sha256);add(p.preview_key,p.storage_namespace,['catalog'],'catalog:'+p.id);jsonRefs(p.metadata_json,['catalog'],'catalog:'+p.id)}
   for(const [table,id]of [['multimedia_operation_details','operation_id'],['gift_photo_operation_details','event_id']])for(const r of tables[table]){
    const source=table+':'+r[id],tags=['pending','recoverable'];for(const col of ['artifact_manifest_json','snapshot_json','result_json'])jsonRefs(r[col],tags,source)
    if(r.provider_started_at&&!r.artifact_manifest_json)reasons.add('unbounded_pending_operation')
   }
   for(const r of tables.generated_images){add(r.r2_key,scope.legacyNamespace,['historical'],'image:'+r.id);add(r.blur_r2_key,scope.legacyNamespace,['historical'],'image:'+r.id);if(r.image_url)reference(r.image_url,['historical'],'image:'+r.id);if(r.r2_url)reference(r.r2_url,['historical'],'image:'+r.id)}
   for(const r of tables.inventory_operation_results){
    const tags=r.status==='succeeded'&&r.published_at?['published']:['pending','recoverable'],source='operation:'+r.id
    for(const k of ['r2_key','blur_r2_key','audio_r2_key'])add(r[k],scope.legacyNamespace,tags,source)
    if(r.image_url)reference(r.image_url,tags,source)
    if(r.provider_started_at&&!r.r2_key&&!r.audio_r2_key&&!detailsByOp.get(r.id)?.artifact_manifest_json)reasons.add('unbounded_pending_operation')
   }
   for(const r of tables.multimedia_existing_artifacts){add(r.original_key,r.storage_namespace,['recoverable'],'existing:'+r.operation_id,r.content_sha256);add(r.preview_key,r.storage_namespace,['recoverable'],'existing:'+r.operation_id,r.preview_sha256)}
   for(const r of tables.photo_pool_members){add(r.original_key,r.storage_namespace,['shared'],'pool:'+r.photo_id);add(r.preview_key,r.storage_namespace,['shared'],'pool:'+r.photo_id)}
   for(const r of tables.photo_access_grants)photo(r.photo_id,'both',['rights'],'grant:'+digest([r.user_id,r.photo_id]))
   for(const r of tables.photo_asset_aliases){photo(r.photo_id,'both',['historical'],'alias:'+r.image_id);jsonRefs(r.evidence_json,['historical'],'alias:'+r.image_id)}
   for(const r of tables.photo_offer_details){photo(r.photo_id,'both',['offer'],'offer:'+r.offer_id);jsonRefs(r.context_json,['offer'],'offer:'+r.offer_id)}
   for(const r of tables.photo_offers){const im=images.get(String(r.image_id));if(!im)unresolved();else{add(im.r2_key,scope.legacyNamespace,['offer'],'offer:'+r.id);add(im.blur_r2_key,scope.legacyNamespace,['offer'],'offer:'+r.id)}}
   for(const r of tables.gift_events){if(r.image_id){const im=images.get(String(r.image_id));if(!im)unresolved();else{add(im.r2_key,scope.legacyNamespace,['published','gift'],'gift:'+r.id);add(im.blur_r2_key,scope.legacyNamespace,['published','gift'],'gift:'+r.id)}}else if(r.photo_status!=='ready'&&!giftDetailsByEvent.get(r.id)?.artifact_manifest_json)reasons.add('unbounded_pending_operation')}
   for(const r of tables.conversation_history)reference(r.content,['published','historical'],'history:'+r.id)
   for(const r of tables.user_inventory)if(typeof r.item_key==='string'&&scope.prefixes.some(p=>r.item_key.startsWith(p)))add(r.item_key,scope.legacyNamespace,['inventory'],'inventory:'+r.id)
  }
  db.exec('COMMIT');db.close();db=null
  for(const r of references.values()){
   tick();const o=objects.get(r.id)
   if(!o)reasons.add('referenced_object_missing')
   else if(r.hashes.size>1||(r.hashes.size&&(!o.identityProven||!r.hashes.has(o.sha256))))reasons.add('reference_identity_conflict')
  }
  tick()
  for(const f of [data,iv,rc]){tick();const checked=boundedRead(existingFile(f.p,['.json','.db','.sqlite','.sqlite3']), 'verificationBytesRead',false);if(checked.sha256!==f.sha256)reasons.add('input_changed');tick()}
  for(const side of ['-wal','-shm','-journal'])if(fs.existsSync(data.p+side))reasons.add('input_changed')
  tick()
 }catch(error){reasons.add(/^r2_[a-z_]+$/.test(error?.message)?error.message.slice(3):'input_invalid')}
 finally{if(db)try{db.close()}catch{}}
 return {complete:reasons.size===0,reasons:[...reasons].sort(),counts,receipt:receiptSha256?receipt:null,receiptSha256,authoritySha256,scope,references,objects}
}
module.exports={readObservation,limits,LIMITS,PROFILE,identity,sha}
