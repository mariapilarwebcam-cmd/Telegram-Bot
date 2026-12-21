import type {ConversationStyle} from './conversation-style'
import {assertWardrobeFresh,type WardrobeResolution} from './visual-wardrobe'
import type {PoolMatchDescriptor} from './photo-pool-matching'
// BL07 compatibility preparation only. No route, cron, gate or pool activation.
import { createHash } from 'node:crypto'
import { findOperation, getOperation, publishOperation, type InventoryOperationTx } from './inventory-operations'
import { reserveMultimedia, withMultimediaLease, requireMultimediaCompatibility, readPublicMultimediaReplay, type MultimediaPublication,
  type MultimediaDB, type MultimediaTx, type MultimediaLease, type MultimediaFunding } from './multimedia-operations'
import { listReusablePhotos } from './photo-pool-delivery'
import { resolveCanonicalPhoto, assertPhotoCharacter, hasPhotoRight, grantPhotoRight, photoDeliveryReference } from './photo-rights'
import { readPhotoPool, commercialPhotoPoolEnabled, commercialPhotoStorageReady, commercialPublication } from './commercial-events'
import { getPrivatePhoto, privatePhotoNamespace, validPhotoBytes } from './photo-r2'
import { photoReference } from './photo-contracts'
import { isOfficialCharacter } from './character-catalog'
const query = (tx: InventoryOperationTx, sql: string, args: any[] = []) => tx.execute({sql,args})
const one = async (tx: InventoryOperationTx, sql: string, args: any[] = []) => (await query(tx,sql,args)).rows[0]

export type PoolContext = {requireOwned?:boolean;photoStyle?:ConversationStyle;match?:PoolMatchDescriptor;wardrobe?:WardrobeResolution;faceLevel?:number;scene?:string|null;excludePending?:boolean;excludeOpportunityId?:string;characterKey:string;level:number;turbo:boolean;outfit:string|number|null;tagKey?:string}
type Verified = Readonly<{owner:string;characterId:number;imageId:number;photoId:string;epochToken:string;namespace:string;
  key:string;previewKey:string;sha256:string;previewSha256:string;bytes:number;previewBytes:number;verifiedAt:number;context:Readonly<PoolContext>}>
const verified = new WeakMap<object,number>()
const objects=['multimedia_existing_artifacts','multimedia_existing_photo','multimedia_existing_initial','multimedia_existing_no_update','multimedia_existing_no_delete','multimedia_existing_manifest','multimedia_existing_parent','multimedia_existing_origin_required','multimedia_existing_pending','multimedia_existing_current','multimedia_existing_grant','multimedia_existing_acquisition','multimedia_existing_schema']
export async function requireExistingArtifactSchema(tx:InventoryOperationTx){
  await requireMultimediaCompatibility(tx)
  const found=await query(tx,'SELECT name FROM sqlite_master WHERE name IN ('+objects.map(()=>'?').join(',')+')',objects)
  if(found.rows.length!==objects.length||!(await one(tx,'SELECT version FROM multimedia_existing_schema WHERE version=22')))throw Error('existing_artifact_schema_unavailable')
}
async function candidate(tx:InventoryOperationTx,input:{owner:string;characterId:number;imageId:number;context:PoolContext}){
  if(input.context.wardrobe)await assertWardrobeFresh(tx,input.owner,input.characterId,input.context.wardrobe)
  const rows=await listReusablePhotos(tx,{...input.context,userId:input.owner,privateMode:true,includeOwned:true})
  const row=rows.find(r=>Number(r.id)===input.imageId)
  if(!row)throw Error('existing_photo_not_eligible')
  const photo=await resolveCanonicalPhoto(tx,input.imageId)
  await assertPhotoCharacter(tx,input.owner,input.characterId,photo)
  const pool=await readPhotoPool(tx)
  if(!pool.epoch)throw Error('existing_pool_not_active')
  return {row,photo,pool:pool.epoch}
}
// Reads only the exact server-selected keys. No caller-provided URL/key is used.
// The reader injection is backend/test-only; no endpoint deserializes this proof.
export async function verifyExistingPoolPhoto(db:InventoryOperationTx,input:{owner:string;characterId:number;imageId:number;context:PoolContext},
  reader:(key:string,signal:AbortSignal)=>Promise<Uint8Array|null>=getPrivatePhoto):Promise<Verified>{
  await requireExistingArtifactSchema(db)
  if(!commercialPhotoPoolEnabled()||!await commercialPhotoStorageReady())throw Error('existing_pool_unavailable')
  const selected=await candidate(db,input),namespace=privatePhotoNamespace()
  const asset=await one(db,'SELECT content_sha256,storage_namespace FROM photo_assets WHERE id=?',[selected.photo.id])
  if(asset.storage_namespace!==namespace)throw Error('existing_storage_namespace_mismatch')
  if(selected.photo.original_key!=='private-photos/v1/original/'+selected.photo.id+'.webp')throw Error('existing_invalid_private_key')
  const previewId=selected.photo.preview_key.replace(/^private-photos\/v1\/preview\//,'').replace(/\.webp$/,'')
  photoReference(previewId,'preview')
  if(selected.photo.preview_key!=='private-photos/v1/preview/'+previewId+'.webp')throw Error('existing_invalid_private_key')
  const signal=AbortSignal.timeout(30000)
  const [original,preview]=await Promise.all([reader(selected.photo.original_key,signal),reader(selected.photo.preview_key,signal)])
  signal.throwIfAborted()
  if(!original||!preview||!validPhotoBytes(original)||!validPhotoBytes(preview))throw Error('existing_artifact_unavailable')
  const sha256=createHash('sha256').update(original).digest('hex')
  if(sha256!==asset.content_sha256)throw Error('existing_artifact_hash_mismatch')
  const expires=Date.now()+60000
  const verifiedAt=Number((await one(db,'SELECT unixepoch() AS now')).now)
  signal.throwIfAborted()
  const proof=Object.freeze({owner:input.owner,characterId:input.characterId,imageId:input.imageId,photoId:selected.photo.id,
    epochToken:selected.pool.token,namespace,key:selected.photo.original_key,previewKey:selected.photo.preview_key,
    sha256,previewSha256:createHash('sha256').update(preview).digest('hex'),bytes:original.byteLength,previewBytes:preview.byteLength,
    verifiedAt,context:Object.freeze({...input.context})})
  verified.set(proof,expires);return proof
}
// Caller supplies the unchanged economic rules, evaluated inside the write lock.
// Already-acquired rights override the plan to free; no debit callback is invoked.
export async function reserveExistingPoolPhoto(db:MultimediaDB,input:{owner:string;characterId:number;requestId:string;fingerprint:string;requireInactiveScope?:boolean;publicationDeadlineAt?:number;
  verify:()=>Promise<Verified>;ownedSnapshot?:(tx:MultimediaTx,context:Readonly<PoolContext>)=>Promise<Record<string,unknown>>;onReserved?:(tx:MultimediaTx,id:number)=>Promise<void>;selectFunding:(tx:MultimediaTx,context:Readonly<PoolContext>)=>Promise<{funding:MultimediaFunding;snapshot:Record<string,unknown>}>}){
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId))throw Error('invalid_request_id')
  // Replay precedes gates, R2 and selection. Existing S32/generated rows are
  // returned to the dispatcher without upgrading or consuming anything.
  const previous=await findOperation(db,input.owner,'image',input.requestId)
  if(previous){if(previous.character_id!==input.characterId||previous.request_fingerprint!==input.fingerprint)throw Error('idempotency_conflict');return {replay:true,operation:previous}}
  const proof=await input.verify()
  if(!verified.has(proof)||Date.now()>verified.get(proof)!||proof.owner!==input.owner||proof.characterId!==input.characterId)throw Error('existing_verification_required')
  return reserveMultimedia(db,{owner:input.owner,kind:'image',characterId:input.characterId,requestId:input.requestId,fingerprint:input.fingerprint,
    funding:{kind:'free'},snapshot:{},requireInactiveScope:input.requireInactiveScope,publicationDeadlineAt:input.publicationDeadlineAt,prepare:async tx=>{
      await requireExistingArtifactSchema(tx)
      if(Date.now()>verified.get(proof)!)throw Error('existing_verification_expired')
      if(!commercialPhotoPoolEnabled()||!await commercialPhotoStorageReady())throw Error('existing_pool_unavailable')
      const selected=await candidate(tx,{...proof,context:{...proof.context}})
      const asset=await one(tx,'SELECT content_sha256,storage_namespace FROM photo_assets WHERE id=?',[proof.photoId])
      if(selected.photo.id!==proof.photoId||selected.pool.token!==proof.epochToken||selected.photo.original_key!==proof.key||selected.photo.preview_key!==proof.previewKey||asset.content_sha256!==proof.sha256||asset.storage_namespace!==proof.namespace)throw Error('existing_selection_changed')
      const recovery=await one(tx,"SELECT 1 FROM sqlite_schema WHERE type='table' AND name='recovery_resolutions'")
      const unresolved=recovery?' AND NOT EXISTS(SELECT 1 FROM recovery_resolutions r WHERE r.operation_id=o.id)':''
      if(await one(tx,"SELECT 1 FROM multimedia_existing_artifacts a JOIN inventory_operation_results o ON o.id=a.operation_id WHERE a.photo_id=? AND o.user_id=? AND o.status IN('pending','review') AND o.refunded=0"+unresolved,[proof.photoId,input.owner]))throw Error('existing_photo_acquisition_pending')
      const owned=await hasPhotoRight(tx,input.owner,selected.photo)
      if(proof.context.requireOwned&&!owned)throw Error('existing_right_changed_review_required')
      const character=await one(tx,'SELECT gender,archetype FROM user_characters WHERE id=? AND telegram_id=?',[input.characterId,input.owner])
      if(!owned&&(!character||!isOfficialCharacter(character.gender,character.archetype)))throw Error('character_archived')
      const plan=owned?{funding:{kind:'free'} as MultimediaFunding,snapshot:{...(await input.ownedSnapshot?.(tx,proof.context)??{}),canonicalReplay:true}}:await input.selectFunding(tx,proof.context)
      if(plan.funding.kind==='inventory'||plan.funding.kind==='vip_audio')throw Error('existing_funding_not_allowed')
      const selection={imageId:proof.imageId,photoId:proof.photoId,epochToken:proof.epochToken,namespace:proof.namespace,key:proof.key,
        previewKey:proof.previewKey,sha256:proof.sha256,previewSha256:proof.previewSha256,bytes:proof.bytes,previewBytes:proof.previewBytes,verifiedAt:proof.verifiedAt,context:proof.context}
      return {funding:plan.funding,snapshot:{...plan.snapshot,artifactOrigin:'existing_verified',selection}}
    },onReserved:async(tx,id)=>{
      await query(tx,"INSERT INTO multimedia_existing_artifacts(operation_id,image_id,photo_id,epoch_token,storage_namespace,original_key,preview_key,content_sha256,preview_sha256,original_bytes,preview_bytes,selection_json,verified_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [id,proof.imageId,proof.photoId,proof.epochToken,proof.namespace,proof.key,proof.previewKey,proof.sha256,proof.previewSha256,proof.bytes,proof.previewBytes,JSON.stringify(proof.context),proof.verifiedAt])
      await input.onReserved?.(tx,id)
    }})
}
export async function adoptExistingPoolArtifact(db:MultimediaDB,lease:MultimediaLease){
  return withMultimediaLease(db,lease,async(tx,permit)=>{
    await requireExistingArtifactSchema(tx)
    const o=await getOperation(tx,lease.operationId),a=await one(tx,'SELECT * FROM multimedia_existing_artifacts WHERE operation_id=?',[o.id])
    if(!a)throw Error('existing_selection_missing')
    if(o.status!=='pending'||o.stored_at!==null)return
    const manifest={key:a.original_key,previewKey:a.preview_key,sha256:a.content_sha256,previewSha256:a.preview_sha256,bytes:a.original_bytes,previewBytes:a.preview_bytes}
    await query(tx,'UPDATE multimedia_operation_details SET artifact_manifest_json=? WHERE operation_id=?',[JSON.stringify(manifest),o.id])
    await permit('operation',()=>query(tx,'UPDATE inventory_operation_results SET stored_at=unixepoch(),r2_key=?,blur_r2_key=?,image_url=? WHERE id=?',
      [a.original_key,a.preview_key,'/api/photos/content?photo_id='+a.photo_id+'&variant=original',o.id]))
  })
}
// Adapter seam, not a new pool publisher: the callback reuses existing row/offer
// writers in this same transaction. It MUST NOT debit or invoke any provider.
export async function publishExistingPoolArtifact(db:MultimediaDB,lease:MultimediaLease,
  publication:(tx:MultimediaTx,context:{imageId:number;original:string;preview:string;owned:boolean})=>Promise<{messageId:number;offerId:number|null;locked:boolean;price:number;offerCreated:boolean}>, deadline:MultimediaPublication={}){
  return withMultimediaLease(db,lease,async(tx,permit)=>{
    await requireExistingArtifactSchema(tx)
    const o=await getOperation(tx,lease.operationId),d=await one(tx,'SELECT * FROM multimedia_operation_details WHERE operation_id=?',[o.id])
    if(o.status!=='pending')return readPublicMultimediaReplay(tx,o.user_id,'image',o.operation_key)
    const a=await one(tx,'SELECT * FROM multimedia_existing_artifacts WHERE operation_id=?',[o.id])
    if(!a||o.stored_at===null)throw Error('existing_artifact_not_stored')
    const photo=await resolveCanonicalPhoto(tx,Number(a.image_id))
    await assertPhotoCharacter(tx,o.user_id,o.character_id!,photo)
    const owned=await hasPhotoRight(tx,o.user_id,photo)
    if(owned&&d.funding_kind!=='free')throw Error('existing_right_changed_review_required')
    const original=photoDeliveryReference(photo),preview=photoDeliveryReference(photo,'preview')
    const result=await publication(tx,{imageId:Number(a.image_id),original,preview,owned})
    if((owned||d.funding_kind!=='free')&&result.locked)throw Error('existing_paid_result_cannot_be_locked')
    const durable={message_id:result.messageId,image_url:original,is_locked:result.locked,offer_id:result.offerId,
      ...(result.locked?{blur_url:preview,offer_price_gems:result.price}:{}),source:'pool'}
    await query(tx,'UPDATE multimedia_operation_details SET result_json=? WHERE operation_id=?',[JSON.stringify(durable),o.id])
    await permit('operation',async()=>{
      if(!result.locked&&!owned)await grantPhotoRight(tx,o.user_id,photo,'existing_verified','operation:'+o.id)
      await commercialPublication(tx,{userId:o.user_id,characterId:o.character_id!,photoId:photo.id,imageId:Number(a.image_id),offerId:result.offerId??undefined,messageId:result.messageId,
        operationId:o.id,operationRef:'multimedia:v1:'+o.id,source:'pool',mode:d.funding_kind==='gems'?'gems':d.funding_kind==='vip_photo'?'vip':'free',unlocked:!result.locked,canonicalReplay:owned,offerCreated:result.offerCreated})
      return publishOperation(tx,{operationId:o.id,image:{imageId:Number(a.image_id),offerId:result.offerId,messageId:result.messageId,locked:result.locked}})
    })
    return readPublicMultimediaReplay(tx,o.user_id,'image',o.operation_key)
  },deadline)
}
