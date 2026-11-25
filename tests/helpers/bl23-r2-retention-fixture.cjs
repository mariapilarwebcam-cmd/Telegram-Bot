'use strict'
// Synthetic local fixtures only. Existing BL20 builder reproduces schema in a new disposable database.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite')
const {createFixture,ROOT}=require('./bl20-backup-fixture.cjs')
const {digest}=require('../../scripts/backup-validation.cjs')
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const NS='synthetic/private',DAY=86400000
function setup(t){
 const temp=path.resolve(os.tmpdir());if(!temp.startsWith(ROOT+path.sep))throw Error('fixture_temp_outside_repo')
 const dir=fs.mkdtempSync(path.join(temp,'bl23-b3-synthetic-')),base=createFixture(dir),keys=crypto.generateKeyPairSync('ed25519')
 const scope={namespaces:[NS],legacyNamespace:NS,prefixes:['private/','private-photos/v1/','private-audio/v1/']}
 const sourceId=crypto.randomUUID(),trustedPublicKey=keys.publicKey.export({type:'spki',format:'pem'}),objects=base.inventory.map((o,i)=>({namespace:NS,key:o.key,bytes:o.size,sha256:o.sha256,incarnation:'synthetic-generation-'+i,createdAt:new Date(Date.UTC(2027,0,1)).toISOString(),identityVerified:true}))
 let sequence=0,previous=null
 function mutate(fn){const db=new DatabaseSync(base.file);db.exec('PRAGMA foreign_keys=ON');try{return fn(db)}finally{db.close()}}
 function capture({at=Date.UTC(2027,3,1)+sequence*8*DAY,inventory={},receipt={},schemaChange}={}){
  const folder=path.join(dir,'capture-'+crypto.randomUUID());fs.mkdirSync(folder)
  const database=folder+'/snapshot.db';fs.copyFileSync(base.file,database,fs.constants.COPYFILE_EXCL)
  if(schemaChange){const db=new DatabaseSync(database);try{db.exec(schemaChange)}finally{db.close()}}
  const inv={version:1,complete:true,scope,objects:objects.map(o=>({...o})),...inventory},inventoryPath=folder+'/inventory.json';fs.writeFileSync(inventoryPath,JSON.stringify(inv))
  const db=new DatabaseSync(database,{readOnly:true});let schema;try{schema=digest(db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').all())}finally{db.close()}
  const payload={version:1,kind:'bl23-local-capture-v1',sourceId,captureId:crypto.randomUUID(),nonce:crypto.randomBytes(32).toString('hex'),sequence:++sequence,previousReceiptSha256:previous,scopeSha256:digest(inv.scope),databaseSha256:sha(fs.readFileSync(database)),inventorySha256:sha(fs.readFileSync(inventoryPath)),schemaSha256:schema,begin:at,end:at+1000,databaseAt:at+100,inventoryAt:at+200,paused:true,drained:true,startRevisionSha256:sha(Buffer.from('synthetic-fence-'+sequence)),endRevisionSha256:sha(Buffer.from('synthetic-fence-'+sequence)),...receipt}
  const signed={...payload,signature:crypto.sign(null,Buffer.from(digest(payload)),keys.privateKey).toString('base64')},receiptPath=folder+'/receipt.json';fs.writeFileSync(receiptPath,JSON.stringify(signed));previous=digest(signed)
  return {database,inventory:inventoryPath,receipt:receiptPath,trustedPublicKey,now:at+1001,schemaSha256:schema}
 }
 function orphan(key='private/unreferenced.webp',bytes=31){const o={namespace:NS,key,bytes,sha256:sha(Buffer.from('synthetic-'+key)),incarnation:crypto.randomUUID(),createdAt:new Date(Date.UTC(2027,0,1)).toISOString(),identityVerified:true};objects.push(o);return o}
 function image(key=base.inventory[0].key,preview=base.inventory[1].key){return mutate(db=>Number(db.prepare("INSERT INTO generated_images(tag_key,archetype,gender,level_bucket,r2_key,blur_r2_key) VALUES(?,'model','female','1',?,?)").run(crypto.randomUUID(),key,preview).lastInsertRowid))}
 function durable({missingPreview=false,kind='image',contentSha256}={}){
  const id=crypto.randomUUID(),previewId=crypto.randomUUID();let operationId
  mutate(db=>{operationId=Number(db.prepare("INSERT INTO inventory_operation_results(user_id,operation_kind,operation_key,operation_source,character_id,request_fingerprint)VALUES(?,?,?,'client',1,'synthetic')").run(base.owner,kind,crypto.randomUUID()).lastInsertRowid);db.prepare("INSERT INTO multimedia_operation_details(operation_id,contract_version,snapshot_json,funding_kind,units)VALUES(?,1,?,'free',0)").run(operationId,JSON.stringify({version:1,owner:base.owner,kind,requestId:db.prepare('SELECT operation_key FROM inventory_operation_results WHERE id=?').get(operationId).operation_key,characterId:1,fingerprint:'synthetic',terms:{},funding:{kind:'free',units:0}}));db.prepare("UPDATE multimedia_operation_details SET fence=1,lease_token=?,lease_until=unixepoch()+300 WHERE operation_id=?").run(crypto.randomUUID(),operationId);db.prepare("UPDATE multimedia_operation_details SET write_scope='operation' WHERE operation_id=?").run(operationId);db.prepare("UPDATE inventory_operation_results SET provider_started_at=unixepoch(),provider_attempt_id=?,provider_finished_at=unixepoch(),generated_at=unixepoch() WHERE id=?").run(crypto.randomUUID(),operationId)})
  const key=kind==='image'?'private-photos/v1/original/'+id+'.webp':'private-audio/v1/operations/'+operationId+'.wav',previewKey='private-photos/v1/preview/'+previewId+'.webp',original=orphan(key),preview=kind==='image'?orphan(previewKey):null,manifest={namespace:NS,key,bytes:original.bytes,sha256:original.sha256}
  if(contentSha256){original.sha256=contentSha256;manifest.sha256=contentSha256}
  if(preview)Object.assign(manifest,{previewKey,previewBytes:preview.bytes,previewSha256:preview.sha256,catalog:{id}})
  mutate(db=>db.prepare('UPDATE multimedia_operation_details SET artifact_manifest_json=? WHERE operation_id=?').run(JSON.stringify(manifest),operationId))
  if(missingPreview)objects.splice(objects.indexOf(preview),1)
  return {operationId,key,previewKey,manifest}
 }
 function readyGift(){
  const attempt=crypto.randomUUID(),previewId=crypto.randomUUID(),key='private-photos/v1/original/'+attempt+'.webp',previewKey='private-photos/v1/preview/'+previewId+'.webp',original=orphan(key),preview=orphan(previewKey),imageId=image(key,previewKey)
  return mutate(db=>{
   db.prepare('UPDATE user_characters SET owned_outfits=? WHERE id=1').run(JSON.stringify(['maid']))
   const thank=Number(db.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES(?,1,'assistant','synthetic thank you')").run(base.owner).lastInsertRowid),photo=Number(db.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES(?,1,'assistant','synthetic ready gift')").run(base.owner).lastInsertRowid)
   const event=Number(db.prepare("INSERT INTO gift_events(user_id,character_id,outfit_key,idempotency_key,consumed_inventory_id,thank_you_message_id)VALUES(?,1,'maid',?,999999,?)").run(base.owner,crypto.randomUUID(),thank).lastInsertRowid)
   const snapshot={context:{userId:base.owner,characterId:1,eventId:event,outfitKey:'maid',gender:'female',archetype:'model'},consumedInventoryId:999999,thankYouMessageId:thank,providerId:'runware',modelId:'synthetic',prompt:'synthetic prompt never exported',namespace:NS,referenceImageUrl:'https://unreviewed-provider-input.invalid/ref.jpg',previewId}
   db.prepare('INSERT INTO gift_photo_operation_details(event_id,attempt_id,snapshot_json)VALUES(?,?,?)').run(event,attempt,JSON.stringify(snapshot))
   const token=crypto.randomUUID(),until=Number(db.prepare('SELECT unixepoch()+300 v').get().v)
   db.prepare('UPDATE gift_photo_operation_details SET fence=1,lease_token=?,lease_until=? WHERE event_id=?').run(token,until,event)
   db.prepare("UPDATE gift_photo_operation_details SET write_scope='parent' WHERE event_id=?").run(event)
   db.prepare("UPDATE gift_events SET photo_status='generating',attempt_count=1,claim_token=?,lease_until=? WHERE id=?").run(token,until,event)
   const manifest={namespace:NS,key,previewKey,bytes:original.bytes,sha256:original.sha256,previewBytes:preview.bytes,previewSha256:preview.sha256,catalog:{id:attempt,category:'exclusive',originalKey:key,previewKey,sha256:original.sha256,characterKey:'female_model',reason:'server_generation_provenance',metadata:{provenance:'gift',eventId:event,recipientUserId:base.owner,recipientCharacterId:1,outfit:'maid'}}}
   const imageUrl='/api/photos/content?photo_id='+attempt+'&variant=original'
   db.prepare('UPDATE generated_images SET r2_url=? WHERE id=?').run(imageUrl,imageId)
   db.prepare('UPDATE gift_photo_operation_details SET provider_started_at=unixepoch(),provider_finished_at=unixepoch(),artifact_manifest_json=?,artifact_stored_at=unixepoch(),result_json=? WHERE event_id=?').run(JSON.stringify(manifest),JSON.stringify({imageId,messageId:photo,imageUrl}),event)
   db.prepare("UPDATE gift_photo_operation_details SET write_scope='parent' WHERE event_id=?").run(event)
   db.prepare("UPDATE gift_events SET photo_status='ready',claim_token=NULL,lease_until=NULL,image_id=?,photo_message_id=?,completed_at=unixepoch() WHERE id=?").run(imageId,photo,event)
   return {event,key,previewKey}
  })
 }
 t.after(()=>{if(!path.basename(dir).startsWith('bl23-b3-synthetic-'))throw Error('unsafe_fixture_cleanup');fs.rmSync(dir,{recursive:true,force:true})})
 return {...base,dir,scope,objects,mutate,capture,orphan,image,durable,readyGift,NS,DAY,sourceId,trustedPublicKey,sha,receiptHash:p=>digest(JSON.parse(fs.readFileSync(p)))}
}
module.exports={setup,NS,DAY}
