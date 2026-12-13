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
async function registerPhoto(input:{id:string;characterKey:string;category:'private'|'exclusive'|'reusable'|'unclassified';
  reason:string;originalKey:string;previewKey:string;sha256:string;metadata:Record<string,unknown>;poolTicket?:import('@/lib/commercial-events').PhotoPoolTicket},existingOnly=false){
  const namespace=privatePhotoNamespace()
  const tx=await db.transaction('write')
  try {
    const epoch=await (await import('@/lib/commercial-events')).commercialEpoch(tx)
    if(epoch)input={...input,metadata:{...input.metadata,commercial_epoch:epoch.token}}
    if(existingOnly){
      const known=await tx.execute({sql:'SELECT id,character_key FROM photo_assets WHERE content_sha256=?',args:[input.sha256]})
      if(!known.rows.length){await tx.rollback();return null}
      if(known.rows.some(row=>row.character_key!==input.characterKey))throw Error('photo_identity_conflict')
    }
    // Private/exclusive fresh generations without a pool ticket must not adopt old bytes.
    // A verified retry of the SAME exclusive gift is the sole supported exception.
    if(!input.poolTicket&&['private','exclusive'].includes(input.category)&&['generated','gift'].includes(String(input.metadata.provenance))){
      const prior=await tx.execute({sql:'SELECT category,metadata_json FROM photo_assets WHERE character_key=? AND content_sha256=?',args:[input.characterKey,input.sha256]})
      if(prior.rows.length){
        const old=JSON.parse(String(prior.rows[0].metadata_json)),meta=input.metadata
        const sameGift=input.category==='exclusive'&&prior.rows[0].category==='exclusive'&&meta.provenance==='gift'&&old.provenance==='gift'&&
          Number.isSafeInteger(meta.eventId)&&Number(meta.eventId)>0&&old.eventId===meta.eventId&&
          typeof meta.recipientUserId==='string'&&meta.recipientUserId.length>0&&old.recipientUserId===meta.recipientUserId&&
          Number.isSafeInteger(meta.recipientCharacterId)&&Number(meta.recipientCharacterId)>0&&old.recipientCharacterId===meta.recipientCharacterId&&old.outfit===meta.outfit
        if(!sameGift)throw Error('photo_private_generation_content_conflict')
      }
    }
    const otherIdentity=await tx.execute({sql:'SELECT id FROM photo_assets WHERE content_sha256=? AND character_key<>? LIMIT 1',args:[input.sha256,input.characterKey]})
    if(otherIdentity.rows.length)throw Error('photo_identity_conflict')
    const inserted=await tx.execute({sql:`INSERT INTO photo_assets(id,character_key,category,classification_reason,storage_namespace,
      original_key,preview_key,storage_access,content_sha256,metadata_json) VALUES(?,?,?,?,?,?,?,'private',?,?)
      ON CONFLICT(character_key,content_sha256) DO NOTHING`,
      args:[input.id,input.characterKey,input.category,input.reason,namespace,input.originalKey,input.previewKey,input.sha256,JSON.stringify(input.metadata)]})
    if(inserted.rowsAffected!==1&&input.metadata.photoStyle&&input.metadata.provenance==='generated'){
      const prior=await tx.execute({sql:"SELECT json_extract(metadata_json,'$.photoStyle') AS style FROM photo_assets WHERE character_key=? AND content_sha256=?",args:[input.characterKey,input.sha256]})
      if((prior.rows[0]?.style??'immersive')!==input.metadata.photoStyle)throw Error('photo_generation_style_conflict')
    }
    if(input.poolTicket){
      const pool=await (await import('@/lib/commercial-events')).readPhotoPool(tx)
      if(!pool.epoch||pool.epoch.token!==input.poolTicket.epochToken)throw Error('photo_pool_generation_conflict')
      if(inserted.rowsAffected!==1){
        if(input.category!=='reusable')throw Error('photo_pool_historical_content_conflict')
        const current=await tx.execute({sql:'SELECT p.id FROM photo_assets p JOIN photo_pool_members m ON m.photo_id=p.id WHERE p.character_key=? AND p.content_sha256=? AND m.epoch_token=? AND m.original_key=p.original_key AND m.preview_key=p.preview_key AND m.storage_namespace=p.storage_namespace AND m.content_sha256=p.content_sha256 AND m.provenance=? AND p.storage_access=? AND p.category=?',args:[input.characterKey,input.sha256,pool.epoch.token,'server_generation','private','reusable']})
        if(current.rows.length!==1)throw Error('photo_pool_historical_content_conflict')
      }
    }
    // Restriction is monotonic: duplicate bytes cannot turn a private/new exclusive product into shared stock.
    if(input.category==='private'||input.category==='exclusive')await tx.execute({sql:`UPDATE photo_assets SET category=?,classification_reason='restrictive_duplicate_hash'
      WHERE character_key=? AND content_sha256=? AND ((?='exclusive' AND category<>'exclusive') OR (?='private' AND category NOT IN('private','exclusive')))`,
      args:[input.category,input.characterKey,input.sha256,input.category,input.category]})
    const result=await tx.execute({sql:'SELECT id,original_key,preview_key,storage_namespace,storage_access FROM photo_assets WHERE character_key=? AND content_sha256=?',args:[input.characterKey,input.sha256]})
    const row=result.rows[0]
    if(!row || row.storage_namespace!==namespace || row.storage_access!=='private')throw Error('photo_storage_conflict')
    if(input.poolTicket && inserted.rowsAffected===1 && input.category==='reusable'){
      const state=await (await import('@/lib/commercial-events')).readPhotoPool(tx)
      if(!state.epoch||state.epoch.token!==input.poolTicket.epochToken)throw Error('photo_pool_generation_conflict')
      if(input.id!==input.poolTicket.generationId||input.originalKey!=='private-photos/v1/original/'+input.poolTicket.generationId+'.webp'||input.previewKey!=='private-photos/v1/preview/'+input.poolTicket.previewId+'.webp'||!/^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.test(input.poolTicket.generationId)||!/^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.test(input.poolTicket.previewId))throw Error('photo_pool_generation_conflict')
      const fresh=await tx.execute({sql:'SELECT rowid FROM photo_assets WHERE id=? AND rowid>?',args:[input.id,state.epoch.asset_floor]})
      if(fresh.rows.length!==1||row.id!==input.id||row.original_key!==input.originalKey||row.preview_key!==input.previewKey||input.metadata.provenance!=='generated')throw Error('photo_pool_generation_conflict')
      await tx.execute({sql:"INSERT INTO photo_pool_members(photo_id,epoch_token,generation_id,original_key,preview_key,storage_namespace,content_sha256,provenance) VALUES(?,?,?,?,?,?,?,'server_generation')",args:[input.id,state.epoch.token,input.poolTicket.generationId,input.originalKey,input.previewKey,namespace,input.sha256]})
    }
    await tx.commit()
    // Never promote an existing private/exclusive image to reusable on a duplicate hash.
    return {imageUrl:photoReference(String(row.id)),r2Key:String(row.original_key),blurR2Key:String(row.preview_key)}
  }catch(e){await tx.rollback().catch(()=>{});throw e}
}
export async function registerPrivatePhoto(input:Parameters<typeof registerPhoto>[0]){
  const result=await registerPhoto(input);if(!result)throw Error('photo_registration_failed');return result
}
/** Same write lock and provenance checks as registration, but never creates an asset. */
export async function reusePrivatePhoto(input:Parameters<typeof registerPhoto>[0]){return registerPhoto(input,true)}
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
export async function authorizedPhotoKey(userId:string,photoId:string,variant:'original'|'preview',tx:Pick<typeof db,'execute'>=db){
  const namespace=privatePhotoNamespace()
  if(await (await import('@/lib/commercial-events')).commercialEpoch(tx)){
    const r=await tx.execute({sql:`SELECT a.original_key,a.preview_key FROM photo_assets a WHERE a.id=? AND a.storage_namespace=? AND a.storage_access='private' AND (
      EXISTS(SELECT 1 FROM commercial_events e WHERE e.user_id=? AND e.photo_id=a.id AND e.kind='acquisition_confirmed') OR
      (?='preview' AND EXISTS(SELECT 1 FROM commercial_events e JOIN photo_offers o ON o.id=e.offer_id AND o.user_id=e.user_id WHERE e.user_id=? AND e.photo_id=a.id AND e.kind='offer_created' AND o.state IN ('locked','unlocked'))))`,args:[photoId,namespace,userId,variant,userId]})
    return r.rows[0]?String(variant==='preview'?r.rows[0].preview_key:r.rows[0].original_key):null
  }
  const result=await tx.execute({sql:`SELECT a.original_key,a.preview_key FROM photo_assets a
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
/** Read-only snapshot: same canonical authorization as the authenticated content endpoint. */
export async function authorizedPhotoDelivery(userId:string,photoId:string,variant:'original'|'preview'){
 const tx=await db.transaction('read')
 try{
  const key=await authorizedPhotoKey(userId,photoId,variant,tx)
  if(!key){await tx.rollback();return null}
  const pool=await (await import('@/lib/commercial-events')).readPhotoPool(tx)
  let signed=false
  if(pool.epoch){const reusable=await tx.execute({sql:`SELECT p.id FROM photo_assets p JOIN photo_pool_members m ON m.photo_id=p.id
    WHERE p.id=? AND p.category='reusable' AND p.storage_access='private' AND m.epoch_token=?
    AND p.storage_namespace=? AND p.original_key=m.original_key AND p.preview_key=m.preview_key
    AND p.content_sha256=m.content_sha256 AND p.storage_namespace=m.storage_namespace AND m.provenance='server_generation'`,args:[photoId,pool.epoch.token,privatePhotoNamespace()]});signed=reusable.rows.length===1}
  await tx.commit();return {key,signed}
 }catch(error){await tx.rollback().catch(()=>{});throw error}
}
