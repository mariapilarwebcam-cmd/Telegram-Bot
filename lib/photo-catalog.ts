import { db } from '@/lib/turso'
import { photoReference } from '@/lib/photo-contracts'
import { privatePhotoNamespace } from '@/lib/photo-r2'
export async function requirePhotoSchema(){
  const version=await db.execute('SELECT version FROM photo_schema_versions WHERE version=13')
  if(!version.rows.length)throw Error('photo_schema_unavailable')
  // No remote migrations, no cached success; detect partial installations.
  for(const sql of ['SELECT id,character_key,category,storage_access,original_key,preview_key,metadata_json FROM photo_assets LIMIT 0',
    'SELECT image_id,photo_id,evidence_json FROM photo_asset_aliases LIMIT 0',
    'SELECT user_id,photo_id,source,source_ref FROM photo_access_grants LIMIT 0',
    'SELECT offer_id,photo_id,context_json FROM photo_offer_details LIMIT 0',
    'SELECT id,user_id,character_id,state,price_gems FROM photo_offers LIMIT 0',
    'SELECT id,r2_key,gender,archetype FROM generated_images LIMIT 0',
    'SELECT id,user_id,operation_kind,status,refunded,published_at,r2_key,locked,message_id FROM inventory_operation_results LIMIT 0',
    'SELECT id,user_id,photo_status,image_id,photo_message_id FROM gift_events LIMIT 0'])await db.execute(sql)
}
export async function registerPrivatePhoto(input:{id:string;characterKey:string;category:'private'|'exclusive'|'reusable'|'unclassified';
  reason:string;originalKey:string;previewKey:string;sha256:string;metadata:Record<string,unknown>}){
  const namespace=privatePhotoNamespace()
  const tx=await db.transaction('write')
  try {
    const epoch=await (await import('@/lib/commercial-events')).commercialEpoch(tx)
    if(epoch)input={...input,metadata:{...input.metadata,commercial_epoch:epoch.token}}
    const otherIdentity=await tx.execute({sql:'SELECT id FROM photo_assets WHERE content_sha256=? AND character_key<>? LIMIT 1',args:[input.sha256,input.characterKey]})
    if(otherIdentity.rows.length)throw Error('photo_identity_conflict')
    await tx.execute({sql:`INSERT INTO photo_assets(id,character_key,category,classification_reason,storage_namespace,
      original_key,preview_key,storage_access,content_sha256,metadata_json) VALUES(?,?,?,?,?,?,?,'private',?,?)
      ON CONFLICT(character_key,content_sha256) DO NOTHING`,
      args:[input.id,input.characterKey,input.category,input.reason,namespace,input.originalKey,input.previewKey,input.sha256,JSON.stringify(input.metadata)]})
    // Restriction is monotonic: duplicate bytes cannot turn a private/new exclusive product into shared stock.
    if(input.category==='private'||input.category==='exclusive')await tx.execute({sql:`UPDATE photo_assets SET category=?,classification_reason='restrictive_duplicate_hash'
      WHERE character_key=? AND content_sha256=? AND ((?='exclusive' AND category<>'exclusive') OR (?='private' AND category NOT IN('private','exclusive')))`,
      args:[input.category,input.characterKey,input.sha256,input.category,input.category]})
    const result=await tx.execute({sql:'SELECT id,original_key,preview_key,storage_namespace,storage_access FROM photo_assets WHERE character_key=? AND content_sha256=?',args:[input.characterKey,input.sha256]})
    const row=result.rows[0]
    if(!row || row.storage_namespace!==namespace || row.storage_access!=='private')throw Error('photo_storage_conflict')
    await tx.commit()
    // Never promote an existing private/exclusive image to reusable on a duplicate hash.
    return {imageUrl:photoReference(String(row.id)),r2Key:String(row.original_key),blurR2Key:String(row.preview_key)}
  }catch(e){await tx.rollback().catch(()=>{});throw e}
}
export async function linkPhotoDelivery(input:{imageId:number;photoId:string;userId:string;unlocked:boolean}){
  const tx=await db.transaction('write')
  try {await tx.execute({sql:'INSERT OR IGNORE INTO photo_asset_aliases(image_id,photo_id,evidence_json) VALUES(?,?,?)',
    args:[input.imageId,input.photoId,JSON.stringify({source:'private_storage_publication'})]})
    const alias=await tx.execute({sql:'SELECT photo_id FROM photo_asset_aliases WHERE image_id=?',args:[input.imageId]})
    if(alias.rows[0]?.photo_id!==input.photoId)throw Error('photo_alias_conflict')
    if(input.unlocked)await tx.execute({sql:'INSERT OR IGNORE INTO photo_access_grants(user_id,photo_id,source,source_ref) VALUES(?,?,?,?)',
      args:[input.userId,input.photoId,'authorized_result','image:'+input.imageId]})
    await tx.commit()
  } catch(e){await tx.rollback().catch(()=>{});throw e}
}
export async function authorizedPhotoKey(userId:string,photoId:string,variant:'original'|'preview'){
  const namespace=privatePhotoNamespace()
  if(await (await import('@/lib/commercial-events')).commercialEpoch(db)){
    const r=await db.execute({sql:`SELECT a.original_key,a.preview_key FROM photo_assets a WHERE a.id=? AND a.storage_namespace=? AND a.storage_access='private' AND (
      EXISTS(SELECT 1 FROM commercial_events e WHERE e.user_id=? AND e.photo_id=a.id AND e.kind='acquisition_confirmed') OR
      (?='preview' AND EXISTS(SELECT 1 FROM commercial_events e JOIN photo_offers o ON o.id=e.offer_id AND o.user_id=e.user_id WHERE e.user_id=? AND e.photo_id=a.id AND e.kind='offer_created' AND o.state IN ('locked','unlocked'))))`,args:[photoId,namespace,userId,variant,userId]})
    return r.rows[0]?String(variant==='preview'?r.rows[0].preview_key:r.rows[0].original_key):null
  }
  const result=await db.execute({sql:`SELECT a.original_key,a.preview_key FROM photo_assets a
    WHERE a.id=? AND a.storage_namespace=? AND a.storage_access='private' AND (
      EXISTS(SELECT 1 FROM photo_access_grants g WHERE g.photo_id=a.id AND g.user_id=?) OR
      EXISTS(SELECT 1 FROM photo_offers o JOIN generated_images i ON i.id=o.image_id
        JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id
        WHERE o.user_id=? AND i.r2_key=a.original_key AND c.gender||'_'||c.archetype=a.character_key AND (o.state='unlocked' OR (?='preview' AND o.state='locked'))) OR
      EXISTS(SELECT 1 FROM inventory_operation_results r JOIN user_characters c ON c.id=r.character_id AND c.telegram_id=r.user_id
        JOIN generated_images i ON i.id=r.image_id AND i.r2_key=r.r2_key
        JOIN conversation_history m ON m.id=r.message_id AND m.telegram_id=r.user_id AND m.character_id=r.character_id AND m.role='assistant'
        WHERE r.user_id=? AND c.gender||'_'||c.archetype=a.character_key AND r.operation_kind='image' AND r.status='succeeded' AND r.refunded=0
          AND r.published_at IS NOT NULL AND r.r2_key=a.original_key AND r.locked=0) OR
      EXISTS(SELECT 1 FROM gift_events e JOIN generated_images i ON i.id=e.image_id
        JOIN user_characters c ON c.id=e.character_id AND c.telegram_id=e.user_id
        JOIN conversation_history m ON m.id=e.photo_message_id AND m.telegram_id=e.user_id AND m.character_id=e.character_id AND m.role='assistant'
        WHERE e.user_id=? AND c.gender||'_'||c.archetype=a.character_key AND e.photo_status='ready' AND i.r2_key=a.original_key))`,
    args:[photoId,namespace,userId,userId,variant,userId,userId]})
  const r=result.rows[0];return r ? String(variant==='preview'?r.preview_key:r.original_key) : null
}