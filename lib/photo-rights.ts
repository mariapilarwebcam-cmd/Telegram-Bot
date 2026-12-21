import { createHash } from 'node:crypto'
import type { InventoryOperationTx } from '@/lib/inventory-operations'
import { commercialEpoch,assertCommercialImage,commercialPublication } from '@/lib/commercial-events'
import { historicalObjectIdentity, planHistoricalPhoto, photoReference } from '@/lib/photo-contracts'
export type PhotoSQL = InventoryOperationTx
export type CanonicalPhoto = {id:string;character_key:string;category:string;original_key:string;preview_key:string;storage_access:string;storage_namespace:string}
const tables=['photo_assets','photo_asset_aliases','photo_access_grants','photo_offer_details','photo_schema_versions']

/** Absence of ALL sidecars preserves legacy behavior. Partial installation never fails open. */
export async function photoRightsSchemaPresent(tx:PhotoSQL):Promise<boolean>{
  const result=await tx.execute({sql:`SELECT name FROM sqlite_schema WHERE type='table' AND name IN (${tables.map(()=>'?').join(',')})`,args:tables})
  if(result.rows.length===0)return false
  if(result.rows.length!==tables.length)throw Error('photo_schema_incomplete')
  const version=await tx.execute({sql:'SELECT version FROM photo_schema_versions WHERE version=13',args:[]})
  if(!version.rows.length)throw Error('photo_schema_incomplete')
  const expected:Record<string,string[]>={photo_assets:['id','character_key','category','classification_reason','storage_namespace','original_key','preview_key','storage_access','content_sha256','metadata_json','created_at'],photo_asset_aliases:['image_id','photo_id','evidence_json'],photo_access_grants:['user_id','photo_id','source','source_ref','created_at'],photo_offer_details:['offer_id','photo_id','context_json','created_at'],photo_schema_versions:['version']}
  const columns=await tx.execute({sql:`SELECT m.name AS table_name,p.name AS column_name FROM sqlite_schema m JOIN pragma_table_info(m.name) p WHERE m.type='table' AND m.name IN (${tables.map(()=>'?').join(',')})`,args:tables})
  for(const [table,names] of Object.entries(expected))if(names.some(name=>!columns.rows.some(row=>row.table_name===table&&row.column_name===name)))throw Error('photo_schema_incomplete')
  return true
}
function fail(message:string):never{throw Error(message)}
function characterKey(row:Record<string,unknown>):string{
  const gender=String(row.gender),archetype=String(row.archetype),key=gender+'_'+archetype
  if(!/^(female|male)$/.test(gender)||!/^[a-z0-9_]+$/.test(archetype)||
    (row.character_key!==key&&row.character_key!==archetype+'_'+gender))fail('photo_character_mismatch')
  return key
}
function publicLocation(raw:string){
  const base=process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.replace(/\/$/,'')
  if(!base||!/^https:\/\//.test(base))return fail('photo_identity_unverifiable')
  const namespace='legacy-public:'+base
  const identity=historicalObjectIdentity(raw,namespace,base)
  if(!identity)return fail('photo_identity_unverifiable')
  const [,key]=JSON.parse(identity) as [string,string]
  const keys=[key,base+'/'+key]
  if(/^[a-z0-9_]+_[1-4]\.jpg$/.test(key))keys.push(key+'?v=8',base+'/'+key+'?v=8')
  return {namespace,key,keys:[...new Set(keys)],base}
}
function stableId(namespace:string,key:string){
  const hash=createHash('sha256').update(JSON.stringify([namespace,key])).digest('hex')
  return hash.slice(0,8)+'-'+hash.slice(8,12)+'-4'+hash.slice(13,16)+'-8'+hash.slice(17,20)+'-'+hash.slice(20,32)
}
/** Called under the caller's write transaction. No downloads, fuzzy matches or row rewrites. */
export async function resolveCanonicalPhoto(tx:PhotoSQL,imageId:number):Promise<CanonicalPhoto>{
  const result=await tx.execute({sql:'SELECT * FROM generated_images WHERE id=?',args:[imageId]})
  const image=result.rows[0]
  if(!image)fail('image_not_found')
  await assertCommercialImage(tx,imageId)
  const key=characterKey(image),raw=String(image.r2_key)
  const linked=await tx.execute({sql:'SELECT a.* FROM photo_assets a JOIN photo_asset_aliases l ON l.photo_id=a.id WHERE l.image_id=?',args:[imageId]})
  let photo=linked.rows[0] as unknown as CanonicalPhoto|undefined
  if(photo&&photo.character_key!==key)fail('photo_character_mismatch')
  if(!photo){
    if(raw.startsWith('private-photos/')){
      const rows=await tx.execute({sql:"SELECT * FROM photo_assets WHERE original_key=? AND storage_access='private'",args:[raw]})
      if(rows.rows.length!==1)fail('photo_identity_unverifiable')
      photo=rows.rows[0] as unknown as CanonicalPhoto
      if(photo.character_key!==key)fail('photo_character_mismatch')
    }else{
      const location=publicLocation(raw)
      const mixed=await tx.execute({sql:`SELECT id FROM generated_images WHERE r2_key IN (${location.keys.map(()=>'?').join(',')}) AND (gender<>? OR archetype<>?) LIMIT 1`,args:[...location.keys,String(image.gender),String(image.archetype)]})
      if(mixed.rows.length)fail('photo_character_mismatch')
      const plan=planHistoricalPhoto({...image,id:imageId,archetype:String(image.archetype),gender:String(image.gender),character_key:String(image.character_key),r2_key:location.key}, {bucket:location.namespace,publicBase:location.base})
      const preview=typeof image.blur_r2_key==='string'?historicalObjectIdentity(image.blur_r2_key,location.namespace,location.base):null
      await tx.execute({sql:`INSERT INTO photo_assets(id,character_key,category,classification_reason,storage_namespace,original_key,preview_key,storage_access,metadata_json)
        VALUES(?,?,?,?,?,?,?,'public_legacy',?) ON CONFLICT(storage_namespace,original_key) DO NOTHING`,
        args:[stableId(location.namespace,location.key),key,plan.category,plan.reason,location.namespace,location.key,preview?JSON.parse(preview)[1]:location.key,JSON.stringify({provenance:'verified_object_locator',legacyImageId:imageId})]})
      const rows=await tx.execute({sql:'SELECT * FROM photo_assets WHERE storage_namespace=? AND original_key=?',args:[location.namespace,location.key]})
      photo=rows.rows[0] as unknown as CanonicalPhoto
      if(!photo||photo.character_key!==key)fail('photo_character_mismatch')
    }
  }
  // Attach other legacy/Turbo rows only when the same object is independently verifiable.
  let aliases=[imageId]
  if(!raw.startsWith('private-photos/')){
    const location=publicLocation(raw)
    const rows=await tx.execute({sql:`SELECT id,gender,archetype,character_key FROM generated_images WHERE r2_key IN (${location.keys.map(()=>'?').join(',')})`,args:location.keys})
    for(const row of rows.rows){if(characterKey(row)!==key)fail('photo_character_mismatch');aliases.push(Number(row.id))}
  }else{
    const rows=await tx.execute({sql:'SELECT id,gender,archetype,character_key FROM generated_images WHERE r2_key=?',args:[raw]})
    for(const row of rows.rows){if(characterKey(row)!==key)fail('photo_character_mismatch');aliases.push(Number(row.id))}
  }
  for(const id of new Set(aliases)){
    await tx.execute({sql:'INSERT OR IGNORE INTO photo_asset_aliases(image_id,photo_id,evidence_json) VALUES(?,?,?)',args:[id,photo.id,JSON.stringify({source:'verified_object_locator'})]})
    const check=await tx.execute({sql:'SELECT photo_id FROM photo_asset_aliases WHERE image_id=?',args:[id]})
    if(check.rows[0]?.photo_id!==photo.id)fail('photo_alias_conflict')
  }
  return photo
}
export async function assertPhotoCharacter(tx:PhotoSQL,userId:string,characterId:number,photo:CanonicalPhoto){
  const row=await tx.execute({sql:'SELECT gender,archetype FROM user_characters WHERE id=? AND telegram_id=?',args:[characterId,userId]})
  if(!row.rows[0]||String(row.rows[0].gender)+'_'+String(row.rows[0].archetype)!==photo.character_key)fail('photo_character_mismatch')
}
export async function grantPhotoRight(tx:PhotoSQL,userId:string,photo:CanonicalPhoto,source:string,ref:string){
  await tx.execute({sql:'INSERT OR IGNORE INTO photo_access_grants(user_id,photo_id,source,source_ref) VALUES(?,?,?,?)',args:[userId,photo.id,source,ref]})
}
/** Historic payment/publication evidence is promoted once; first_user_id and markdown are NOT proof. */
export async function hasPhotoRight(tx:PhotoSQL,userId:string,photo:CanonicalPhoto,promoteHistory=true):Promise<boolean>{
  if(await commercialEpoch(tx)){
    const fresh=await tx.execute({sql:"SELECT 1 FROM commercial_events WHERE user_id=? AND photo_id=? AND kind='acquisition_confirmed'",args:[userId,photo.id]})
    return fresh.rows.length>0 // Never infer rights from failed historical tests after cutover.
  }
  const granted=await tx.execute({sql:'SELECT 1 FROM photo_access_grants WHERE user_id=? AND photo_id=?',args:[userId,photo.id]})
  if(granted.rows.length)return true
  const owned=await tx.execute({sql:`SELECT 1 WHERE EXISTS(
    SELECT 1 FROM photo_offers o JOIN photo_asset_aliases a ON a.image_id=o.image_id
    JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id
    WHERE o.user_id=? AND a.photo_id=? AND o.state='unlocked' AND c.gender||'_'||c.archetype=?) OR EXISTS(
    SELECT 1 FROM inventory_operation_results r JOIN photo_asset_aliases a ON a.image_id=r.image_id
    JOIN generated_images i ON i.id=r.image_id AND i.r2_key=r.r2_key
    JOIN conversation_history m ON m.id=r.message_id AND m.telegram_id=r.user_id AND m.character_id=r.character_id AND m.role='assistant'
    JOIN user_characters c ON c.id=r.character_id AND c.telegram_id=r.user_id
    WHERE r.user_id=? AND a.photo_id=? AND c.gender||'_'||c.archetype=? AND r.operation_kind='image' AND r.status='succeeded' AND r.refunded=0 AND r.locked=0 AND r.published_at IS NOT NULL) OR EXISTS(
    SELECT 1 FROM gift_events g JOIN photo_asset_aliases a ON a.image_id=g.image_id
    JOIN conversation_history m ON m.id=g.photo_message_id AND m.telegram_id=g.user_id AND m.character_id=g.character_id AND m.role='assistant'
    JOIN user_characters c ON c.id=g.character_id AND c.telegram_id=g.user_id
    WHERE g.user_id=? AND a.photo_id=? AND c.gender||'_'||c.archetype=? AND g.photo_status='ready')`,
    args:[userId,photo.id,photo.character_key,userId,photo.id,photo.character_key,userId,photo.id,photo.character_key]})
  if(!owned.rows.length)return false
  if(promoteHistory)await grantPhotoRight(tx,userId,photo,'verified_history','photo:'+photo.id)
  return true
}
export function photoDeliveryReference(photo:CanonicalPhoto,variant:'original'|'preview'='original'){
  if(photo.storage_access==='private')return photoReference(photo.id,variant)
  const base=process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.replace(/\/$/,'')
  if(!base||photo.storage_namespace!=='legacy-public:'+base)fail('photo_storage_conflict')
  return base+'/'+(variant==='original'?photo.original_key:photo.preview_key)
}
export async function registerPublishedPhoto(tx:PhotoSQL,input:{imageId:number;userId:string;characterId:number;messageId:number;unlocked:boolean;source:string;classification?:'private'|'exclusive';mode?:'gems'|'vip'|'free'|'inventory';operationId?:number;operationRef?:string}){
  if(!await photoRightsSchemaPresent(tx))return
  const photo=await resolveCanonicalPhoto(tx,input.imageId)
  await assertPhotoCharacter(tx,input.userId,input.characterId,photo)
  const message=await tx.execute({sql:"SELECT id FROM conversation_history WHERE id=? AND telegram_id=? AND character_id=? AND role='assistant'",args:[input.messageId,input.userId,input.characterId]})
  if(message.rows.length!==1)fail('photo_publication_not_owned')
  if(input.classification)await tx.execute({sql:"UPDATE photo_assets SET category=?,classification_reason='server_product_provenance' WHERE id=? AND ((?='exclusive' AND category<>'exclusive') OR (?='private' AND category NOT IN('private','exclusive')))",args:[input.classification,photo.id,input.classification,input.classification]})
  if(input.unlocked)await grantPhotoRight(tx,input.userId,photo,input.source,'message:'+input.messageId)
  if(await commercialEpoch(tx)){
    const offer=await tx.execute({sql:'SELECT id FROM photo_offers WHERE user_id=? AND image_id=? AND character_id=? ORDER BY id LIMIT 1',args:[input.userId,input.imageId,input.characterId]})
    await commercialPublication(tx,{...input,photoId:photo.id,offerId:offer.rows[0]?Number(offer.rows[0].id):undefined,
      mode:input.mode??(input.classification==='exclusive'?'inventory':'free'),offerCreated:!!offer.rows.length})
  }
}
/** A shared offer cannot transfer a private/exclusive product to a different recipient. */
export async function assertPhotoOfferEligibility(tx:PhotoSQL,userId:string,imageId:number,photo:CanonicalPhoto){
  if(photo.category!=='private'&&photo.category!=='exclusive')return
  const image=await tx.execute({sql:'SELECT first_user_id FROM generated_images WHERE id=?',args:[imageId]})
  if(image.rows[0]?.first_user_id!==userId)fail('photo_not_shareable')
}
/** Read-only projection for client recovery; never imports aliases, grants or consumes. */
export async function readGrantedPhoto(tx:PhotoSQL,userId:string,imageId:number,characterId:number):Promise<CanonicalPhoto|null>{
  if(!await photoRightsSchemaPresent(tx))return null
  const epoch=await commercialEpoch(tx)
  const result=await tx.execute({sql:`SELECT p.* FROM photo_assets p JOIN photo_asset_aliases a ON a.photo_id=p.id
    JOIN photo_access_grants g ON g.photo_id=p.id JOIN user_characters c ON c.id=? AND c.telegram_id=g.user_id
    WHERE a.image_id=? AND g.user_id=? AND p.character_key=c.gender||'_'||c.archetype
    ${epoch?"AND EXISTS(SELECT 1 FROM commercial_events e WHERE e.user_id=g.user_id AND e.photo_id=p.id AND e.kind='acquisition_confirmed')":''}`,args:[characterId,imageId,userId]})
  return result.rows[0] as unknown as CanonicalPhoto??null
}