import {resolutionReply,reopenVerifiedArtifact,resolveRejectedRunwareImage,resolveUnsentRunwareImage,compensateUnpublishedMultimedia,clientFailurePolicy,settleExpiredClientMedia} from './operational-recovery'
import {randomUUID} from 'node:crypto'
// Protected legacy image coordinator. No SDK mutation and no economic fallback.
import {getOperation,markProviderStarted,markProviderFinished,markGenerated,markStored,markReview,type InventoryOperationTx,type InventoryOperationRow} from './inventory-operations'
import {reserveMultimedia,acquireMultimediaLease,renewMultimediaLease,withMultimediaLease,multimediaPublicationTx,
  readMultimediaIntent,readPublicMultimediaReplay,requireMultimediaCompatibility,compensateMultimedia,closeFreeMultimediaFailure,
  validVipPhotoCycleMarker,type MultimediaDB,type MultimediaFunding,type MultimediaLease} from './multimedia-operations'
import {isOfficialCharacter} from './character-catalog'
import {getLevelFromMessages,getImageCost} from './levels'
import type {GeneratedImageManifest,PhotoRepair} from './image-storage'
import type {ImageGenerationAttempt} from './image-provider'
import type {RunwareImageTaskResult} from './runware'
import {ddlHash} from './operational-recovery-schema'
import {reserveExistingPoolPhoto,verifyExistingPoolPhoto,adoptExistingPoolArtifact,publishExistingPoolArtifact,type PoolContext} from './multimedia-existing-artifacts'

export type ImageEconomicSelection={character:any;level:number;messageCount:number;funding:MultimediaFunding;locked:boolean;price:number;source:'free'|'inventory'|'vip'|'gems'|'locked';firstPhoto:boolean}
export type ImagePlan=Record<string,any>&{tagKey:string;quotaTagKey?:string;prompt:string}
export type StoredImage={imageUrl:string;r2Key:string;blurR2Key:string;manifest?:GeneratedImageManifest}
export type ImageOperationInput={owner:string;characterId:number;requestId:string;fingerprint:string;body:{isDirectRequest?:boolean;isFantasyPass?:boolean}}
export type ImageOperationReply={status:number;body:Record<string,unknown>}
export type ImageGenerationAdmission={
 // Synchronous/local only. No provider construction or external IO in the reserve TX.
 assertContext(character:any):void
 prepareInvocation(plan:ImagePlan,signal:AbortSignal):Promise<(attempt:ImageGenerationAttempt)=>Promise<{imageUrl:string}>>
}
export type ImageOperationDependencies={
 db:MultimediaDB
 settleFailures?:boolean
 signal?:AbortSignal
 deadlineAt?:number
 // Backend-only callback: no debit, transaction, external IO or mutable selection.
 prepare(tx:InventoryOperationTx,selection:ImageEconomicSelection,origin?:'generated'|'existing_verified',context?:Readonly<PoolContext>):Promise<ImagePlan>
 existing?:{choose():Promise<null|{verify:()=>ReturnType<typeof verifyExistingPoolPhoto>}>;
 publish(tx:InventoryOperationTx,context:{imageId:number;original:string;preview:string;owned:boolean},snapshot:{plan:ImagePlan;selection:ImageEconomicSelection}):Promise<{messageId:number;offerId:number|null;locked:boolean;price:number;offerCreated:boolean}>}
 onReserved?:(tx:InventoryOperationTx,id:number,selection:ImageEconomicSelection)=>Promise<void>
 ready():boolean
 admitGenerated(character:any):Promise<ImageGenerationAdmission>
 lookupRunwareResult?(reference:string,signal:AbortSignal):Promise<RunwareImageTaskResult>
 store(url:string,plan:ImagePlan,onPrepared:(manifest:GeneratedImageManifest)=>Promise<void>,signal:AbortSignal):Promise<StoredImage>
 recover(manifest:GeneratedImageManifest,signal:AbortSignal,repair?:PhotoRepair):Promise<StoredImage>
 // Reuse the existing publisher inside the supplied transaction. Call beforePublish
 // after writing message/offer/link rows, immediately before its parent transition.
 publish(tx:InventoryOperationTx,input:{operation:InventoryOperationRow;plan:ImagePlan;selection:ImageEconomicSelection;stored:StoredImage},beforePublish:(result:Record<string,unknown>)=>Promise<void>):Promise<void>
}
const query=(tx:InventoryOperationTx,sql:string,args:any[]=[])=>tx.execute({sql,args})
const one=async(tx:InventoryOperationTx,sql:string,args:any[]=[]) => (await query(tx,sql,args)).rows[0]
export const imageLegacyOperationsEnabled=()=>process.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED==='true'&&process.env.IMAGE_LEGACY_OPERATIONS_ENABLED==='true'
const uuid=(id:unknown)=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)

const hasRecoveryResolutions=async(tx:InventoryOperationTx)=>Boolean(await one(tx,"SELECT 1 FROM sqlite_schema WHERE type='table' AND name='recovery_resolutions'"))
function imageQuotaFilter(hasResolutions:boolean){
 const failed="NOT EXISTS(SELECT 1 FROM inventory_operation_results o WHERE o.id=g.inventory_operation_id AND o.status='failed')"
 return hasResolutions?failed+" AND NOT EXISTS(SELECT 1 FROM recovery_resolutions r WHERE r.operation_id=g.inventory_operation_id AND (r.actor='system:runware_not_sent' OR r.actor IN ('system:media_request_failed','system:media_deadline_elapsed') OR r.actor GLOB 'compensation:*'))":failed
}

export async function selectImageEconomy(tx:InventoryOperationTx,input:ImageOperationInput,agreedPoolPrice?:number,hasResolutions?:boolean):Promise<ImageEconomicSelection>{
 const c=await one(tx,'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',[input.characterId,input.owner])
 if(!c)throw Error('character_not_found')
 if(!isOfficialCharacter(c.gender,c.archetype))throw Error('character_archived')
 const user=await one(tx,'SELECT *,typeof(photo_tokens_at) AS marker_type,CAST(photo_tokens_at AS TEXT) AS marker FROM users WHERE telegram_id=?',[input.owner])
 if(!user)throw Error('user_not_found')
 const now=Number((await one(tx,'SELECT unixepoch() AS now')).now)
 let rest=await one(tx,'SELECT level,last_updated,rest_until FROM spend_state WHERE user_id=?',[input.owner])
 if(rest&&(now-Number(rest.last_updated)>86400||(rest.level==='rest'&&Number(rest.rest_until)<now))){await query(tx,"UPDATE spend_state SET gems_spent_24h=0,level='green',last_updated=? WHERE user_id=?",[now,input.owner]);rest=null}
 if(rest?.level==='rest'&&now-Number(rest.last_updated)<=86400&&Number(rest.rest_until)>=now&&!input.body.isDirectRequest&&!input.body.isFantasyPass)throw Error('spending_rest')
 const count=Number((await one(tx,"SELECT COUNT(*) AS n FROM conversation_history WHERE telegram_id=? AND character_id=? AND role='user'",[input.owner,input.characterId])).n)
 let level=getLevelFromMessages(count).level
 const firstPhoto=Number((await one(tx,'SELECT COUNT(*) AS n FROM image_generations g WHERE telegram_id=? AND character_id=? AND '+imageQuotaFilter(hasResolutions??await hasRecoveryResolutions(tx)),[input.owner,input.characterId])).n)===0
 const itemType=input.body.isFantasyPass?'fantasy_pass':'photo_token'
 const stock=await query(tx,'SELECT item_key FROM user_inventory WHERE user_id=? AND item_type=? ORDER BY id',[input.owner,itemType])
 const valid=stock.rows.find(r=>typeof r.item_key==='string'&&r.item_key.trim().length>0)
 if(stock.rows.length&&!valid)throw Error('inventory_legacy_invalid')
 if(input.body.isFantasyPass&&!valid)throw Error('fantasy_pass_unavailable')
 let funding:MultimediaFunding={kind:'free'},source:ImageEconomicSelection['source']='free',locked=false
 if(valid){funding={kind:'inventory',itemType,itemKey:valid.item_key};source='inventory';level=input.body.isFantasyPass?5:level<3?(Math.random()<0.5?3:4):level}
 const price=!input.body.isDirectRequest&&agreedPoolPrice!==undefined?agreedPoolPrice:getImageCost(level)
 if(!valid&&!firstPhoto&&price!==0){
  const vip=await one(tx,"SELECT id FROM subscriptions WHERE telegram_id=? AND status='active' AND expires_at>datetime('now') ORDER BY expires_at DESC LIMIT 1",[input.owner])
  let quota=Number(user.photo_tokens)
  if(vip&&!input.body.isDirectRequest){
   if(!validVipPhotoCycleMarker(user.marker,user.marker_type)||!Number.isSafeInteger(quota)||quota<0||quota>5)throw Error('vip_cycle_invalid')
   const days=Math.floor((now-Number(user.marker))/86400)
   if(days>0){quota=Math.min(5,quota+days);const marker=quota>=5?now:Number(user.marker)+days*86400
    await query(tx,'UPDATE users SET photo_tokens=?,photo_tokens_at=? WHERE telegram_id=?',[quota,user.marker_type==='text'?String(marker):marker,input.owner])}
   if(quota>0){funding={kind:'vip_photo'};source='vip'}
  }
  if(source!=='vip'){
   if(!Number.isSafeInteger(Number(user.purchased_gems))||Number(user.purchased_gems)<price)throw Error('insufficient_gems')
   if(input.body.isDirectRequest){funding={kind:'gems',units:price};source='gems'}else{locked=true;source='locked'}
  }
 }
 return {character:c,level,messageCount:count,funding,locked,price,source,firstPhoto}
}
async function lookup(input:ImageOperationInput,deps:ImageOperationDependencies){
 // A missing schema may use the old route ONLY while no protected identity exists
 // and both writers are disabled. A database error is never evidence of absence.
 const exists=await one(deps.db,"SELECT name FROM sqlite_master WHERE name='multimedia_operation_details'")
 if(!exists)return null
 const row=await readMultimediaIntent(deps.db,input.owner,'image',input.requestId)
 if(!row)return null
 if(row.character_id!==input.characterId||row.request_fingerprint!==input.fingerprint)throw Error('operation_conflict')
 const detail=await one(deps.db,'SELECT * FROM multimedia_operation_details WHERE operation_id=?',[row.id])
 return detail?{operation:row,detail}:null
}
async function result(input:ImageOperationInput,deps:ImageOperationDependencies){return readPublicMultimediaReplay(deps.db,input.owner,'image',input.requestId)}
async function publication(input:ImageOperationInput,deps:ImageOperationDependencies,lease:MultimediaLease,stored:StoredImage,signal=deps.signal){
 await withMultimediaLease(deps.db,lease,async(tx,permit)=>{
  const assertCurrent=()=>{if(deps.deadlineAt!==undefined&&Date.now()>=deps.deadlineAt)throw Error('operation_deadline_exceeded')}
  const operation=await getOperation(tx,lease.operationId)
  const d=await one(tx,'SELECT snapshot_json FROM multimedia_operation_details WHERE operation_id=?',[operation.id])
  const terms=JSON.parse(String(d.snapshot_json)).terms
  await deps.publish(multimediaPublicationTx(tx,permit,assertCurrent),{operation,plan:terms.plan,selection:terms.economicSelection,stored},async durable=>{
   const model=terms.plan.modelId
   if(typeof model==='string'&&model.trim()){
    await query(tx,'UPDATE image_generations SET model=? WHERE inventory_operation_id=? AND telegram_id=? AND character_id=? AND model=?',
     [model,operation.id,operation.user_id,operation.character_id,'pending:operation:'+operation.id])
   }
   await query(tx,'UPDATE multimedia_operation_details SET result_json=? WHERE operation_id=?',[JSON.stringify(durable),operation.id])
  })
 },{deadlineAt:deps.deadlineAt,signal})
 return result(input,deps)
}
async function recordStored(deps:ImageOperationDependencies,lease:MultimediaLease,stored:StoredImage){
 await withMultimediaLease(deps.db,lease,async(tx,permit)=>{await permit('operation',()=>markStored(tx,{operationId:lease.operationId,image:stored}))})
}
function generatedPlan(input:ImageOperationInput,detail:any):ImagePlan{
 const snapshot=JSON.parse(String(detail.snapshot_json))
 if(snapshot.owner!==input.owner||snapshot.kind!=='image'||snapshot.requestId!==input.requestId||
  snapshot.characterId!==input.characterId||snapshot.fingerprint!==input.fingerprint||snapshot.terms?.artifactOrigin!=='generated')throw Error('image_snapshot_mismatch')
 return snapshot.terms.plan
}
function runwareReference(operation:InventoryOperationRow,plan:ImagePlan){
 const reference=operation.provider_reference
 return operation.operation_source==='client'&&operation.provider_started_at!==null&&
  typeof reference==='string'&&reference===operation.provider_attempt_id&&plan.providerId==='runware'&&
  plan.modelId==='runware:z-image@turbo'?reference:null
}
async function reviewedRunwareStagingInstalled(db:MultimediaDB){
 const row=await one(db,"SELECT sql FROM sqlite_schema WHERE type='trigger' AND name='multimedia_manifest'")
 return typeof row?.sql==='string'&&ddlHash(row.sql)==='55432a6aa8c9ec3deffcafe9afa9e4fa50d8cb83de60887c4be963e5e94aa6cd'
}
async function recordGenerated(deps:ImageOperationDependencies,lease:MultimediaLease){
 await withMultimediaLease(deps.db,lease,async(tx,permit)=>{
  const current=await getOperation(tx,lease.operationId)
  if(current.provider_finished_at===null)await permit('operation',()=>markProviderFinished(tx,{operationId:lease.operationId}))
  if(current.generated_at===null)await permit('operation',()=>markGenerated(tx,lease.operationId))
 })
}
async function storeAndPublish(input:ImageOperationInput,deps:ImageOperationDependencies,lease:MultimediaLease,
 imageUrl:string,plan:ImagePlan,signal:AbortSignal,reopen=false){
 const stored=await deps.store(imageUrl,plan,async manifest=>{
  await withMultimediaLease(deps.db,lease,async tx=>{
   await query(tx,'UPDATE multimedia_operation_details SET artifact_manifest_json=? WHERE operation_id=?',[JSON.stringify(manifest),lease.operationId])
  })
 },signal)
 signal.throwIfAborted()
 await renewMultimediaLease(deps.db,lease,deps.settleFailures&&!reopen?75:300)
 if(reopen){
  if(!stored.manifest)throw Error('image_artifact_unavailable')
  // Acknowledged PUT alone does not release a review operation.
  const verified=await deps.recover(stored.manifest,signal)
  await reopenVerifiedArtifact(deps.db,lease,JSON.stringify(stored.manifest))
  await recordGenerated(deps,lease)
  await recordStored(deps,lease,verified)
  return publication(input,deps,lease,verified,signal)
 }
 await recordStored(deps,lease,stored)
 signal.throwIfAborted()
 return publication(input,deps,lease,stored,signal)
}
async function recoverExisting(input:ImageOperationInput,deps:ImageOperationDependencies,found:NonNullable<Awaited<ReturnType<typeof lookup>>>,ownedLease?:MultimediaLease):Promise<ImageOperationReply>{
 const {operation,detail}=found
 if(!['pending','review'].includes(operation.status))return result(input,deps)
 if(!ownedLease&&await settleExpiredClientMedia(deps.db,operation.id))return result(input,deps)
 const plan=deps.lookupRunwareResult&&operation.provider_started_at!==null&&!detail.artifact_manifest_json
  ? generatedPlan(input,detail):null
 const reference=plan?runwareReference(operation,plan):null
 if(operation.status==='review'&&!detail.artifact_manifest_json&&!reference)return result(input,deps)
 const lease=ownedLease??await acquireMultimediaLease(deps.db,found.operation.id,300)
 if(!lease)return result(input,deps)
 const existing=await one(deps.db,"SELECT name FROM sqlite_master WHERE name='multimedia_existing_artifacts'")
 if(existing&&await one(deps.db,'SELECT operation_id FROM multimedia_existing_artifacts WHERE operation_id=?',[found.operation.id])){
  if(!deps.existing)throw Error('existing_image_adapter_unavailable')
  await adoptExistingPoolArtifact(deps.db,lease)
  const terms=JSON.parse(String(found.detail.snapshot_json)).terms
  try{
   return (await publishExistingPoolArtifact(deps.db,lease,(tx,c)=>deps.existing!.publish(tx,c,{plan:terms.plan,selection:terms.economicSelection}),
    {deadlineAt:deps.deadlineAt,signal:deps.signal}))!
  }catch(error){
   if(!ownedLease&&await settleExpiredClientMedia(deps.db,operation.id))return result(input,deps)
   throw error
  }
 }
 if(found.detail.artifact_manifest_json){
  // Recover only the same bytes and keys from the immutable manifest.
  try{
   const signal=AbortSignal.timeout(30000)
   const manifest=JSON.parse(String(detail.artifact_manifest_json)) as GeneratedImageManifest
   const repairReference=deps.lookupRunwareResult&&operation.provider_reference&&operation.provider_reference===operation.provider_attempt_id
    ?runwareReference(operation,generatedPlan(input,detail)):null
   const repair=repairReference?{
    original:async()=>{
     const outcome=await deps.lookupRunwareResult!(repairReference,signal)
     return outcome.kind==='image'?outcome.imageUrl:null
    },
    beforeWrite:()=>renewMultimediaLease(deps.db,lease,300),
   }:undefined
   const stored=await deps.recover(manifest,signal,repair)
   if(found.operation.status==='review')await reopenVerifiedArtifact(deps.db,lease,String(found.detail.artifact_manifest_json))
   await renewMultimediaLease(deps.db,lease,300)
   if(found.operation.stored_at===null){
    if(found.operation.generated_at===null)await recordGenerated(deps,lease)
    await recordStored(deps,lease,stored)
   }
   return await publication(input,deps,lease,stored)
  }catch{
   if(await settleExpiredClientMedia(deps.db,operation.id))return result(input,deps)
   if(operation.status==='pending'){
    await withMultimediaLease(deps.db,lease,(tx,permit)=>permit('operation',()=>markReview(tx,{operationId:lease.operationId,reason:'storage_unconfirmed'}))).catch(()=>{})
   }
   return result(input,deps)
  }
 }
 if(reference&&plan&&deps.lookupRunwareResult){
  const signal=AbortSignal.timeout(30000)
  try{
   const outcome=await deps.lookupRunwareResult(reference,signal)
   if(outcome.kind==='rejected')await resolveRejectedRunwareImage(deps.db,lease,reference,outcome.code)
   if(outcome.kind==='image'){
    const reopening=operation.status==='review'
    if(reopening&&(operation.review_reason!=='provider_outcome_unknown'||!await reviewedRunwareStagingInstalled(deps.db)))return result(input,deps)
    await renewMultimediaLease(deps.db,lease,300)
    if(!reopening)await recordGenerated(deps,lease)
    return await storeAndPublish(input,deps,lease,outcome.imageUrl,plan,signal,reopening)
   }
  }catch{await settleExpiredClientMedia(deps.db,operation.id)}
  return result(input,deps)
 }
 if(found.operation.provider_started_at!==null){
  await withMultimediaLease(deps.db,lease,async(tx,permit)=>{await permit('operation',()=>markReview(tx,{operationId:lease.operationId,reason:'provider_outcome_unknown'}))})
 }else{
  // A replay never starts external work. Only a demonstrated pre-provider debit
  // can be undone; the common helper keeps uncertain VIP cycles under review.
  if(found.detail.funding_kind==='free')await closeFreeMultimediaFailure(deps.db,lease)
  else await compensateMultimedia(deps.db,lease)
 }
 return result(input,deps)
}
export async function reconcileImageOperation(input:ImageOperationInput,deps:ImageOperationDependencies):Promise<ImageOperationReply>{
 const resolved=await resolutionReply(deps.db,input.owner,'image',input.requestId);if(resolved)return resolved
 const found=await lookup(input,deps)
 return found?recoverExisting(input,deps,found):{status:409,body:{error:'operation_unknown',retry_safe:false}}
}
export async function handleImageOperation(input:ImageOperationInput,deps:ImageOperationDependencies):Promise<ImageOperationReply|null>{
 const deadlineAt=deps.deadlineAt??Date.now()+45_000
 const publicationDeadlineAt=deps.settleFailures?deadlineAt:undefined
 const resolved=await resolutionReply(deps.db,input.owner,'image',input.requestId);if(resolved)return resolved
 const previous=await lookup(input,deps)
 if(previous)return recoverExisting(input,deps,previous)
 if(!imageLegacyOperationsEnabled())return null
 if(!uuid(input.requestId))return {status:400,body:{error:'request_id_required'}}
 if(!deps.ready())return {status:503,body:{error:'image_services_unavailable'}}
 let selection!:ImageEconomicSelection,plan!:ImagePlan,initialLease:MultimediaLease|undefined
 const claim=async(tx:InventoryOperationTx,id:number)=>{
  const token=randomUUID()
  const row=await one(tx,'UPDATE multimedia_operation_details SET lease_token=?,fence=fence+1,lease_until=unixepoch()+? WHERE operation_id=? AND lease_token IS NULL RETURNING fence',[token,deps.settleFailures?75:300,id])
  if(!row)throw Error('image_initial_lease_unavailable')
  initialLease={operationId:id,token,fence:Number(row.fence)}
  if(selection.funding.kind==='gems'){
   const now=Number((await one(tx,'SELECT unixepoch() AS now')).now),amount=selection.funding.units
   await query(tx,'INSERT INTO spend_state(user_id,gems_spent_24h,last_updated) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET gems_spent_24h=gems_spent_24h+?,last_updated=?',[input.owner,amount,now,amount,now])
   const state=await one(tx,'SELECT gems_spent_24h FROM spend_state WHERE user_id=?',[input.owner])
   if(Number(state.gems_spent_24h)>=500)await query(tx,"UPDATE spend_state SET level='rest',rest_until=? WHERE user_id=?",[now+86400,input.owner])
   else if(Number(state.gems_spent_24h)>=300)await query(tx,"UPDATE spend_state SET level='amber' WHERE user_id=?",[input.owner])
  }
  await deps.onReserved?.(tx,id,selection)
 }
 const useExisting=async(chosen:any)=>{
  let verifiedImageId:number|undefined
  const reserve=await reserveExistingPoolPhoto(deps.db,{...input,requireInactiveScope:deps.settleFailures,publicationDeadlineAt,
   verify:async()=>{const proof=await chosen.verify();verifiedImageId=proof.imageId;return proof},
   selectFunding:async(tx,context)=>{
    let agreedPrice:number|undefined
    if(!input.body.isDirectRequest){
     const stored=await one(tx,"SELECT f.price_gems,f.state FROM photo_offers f JOIN photo_asset_aliases a ON a.image_id=f.image_id WHERE f.user_id=? AND f.character_id=? AND a.photo_id=(SELECT photo_id FROM photo_asset_aliases WHERE image_id=?) ORDER BY f.id LIMIT 1",[input.owner,input.characterId,verifiedImageId])
     if(stored){
      if(!['number','bigint'].includes(typeof stored.price_gems)||!Number.isSafeInteger(Number(stored.price_gems))||Number(stored.price_gems)<0)throw Error('invalid_offer_price')
      if(stored.state==='unlocked')throw Error('photo_delivery_requires_reconciliation')
      agreedPrice=Number(stored.price_gems)
     }
    }
    selection=await selectImageEconomy(tx,input,agreedPrice)
    if(selection.funding.kind==='inventory'||input.body.isFantasyPass)throw Error('existing_funding_not_allowed')
    plan=await deps.prepare(tx,selection,'existing_verified',context)
    return {funding:selection.funding,snapshot:{economicSelection:selection,plan,...(deps.settleFailures?{failurePolicy:clientFailurePolicy}:{})}}
   },ownedSnapshot:async(tx,context)=>{
    const character=await one(tx,'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',[input.characterId,input.owner])
    if(!character)throw Error('character_not_found')
    const messageCount=Number((await one(tx,"SELECT COUNT(*) AS n FROM conversation_history WHERE telegram_id=? AND character_id=? AND role='user'",[input.owner,input.characterId])).n)
    selection={character,level:context.level,messageCount,funding:{kind:'free'},locked:false,price:0,source:'free',firstPhoto:false}
    plan=await deps.prepare(tx,selection,'existing_verified',context)
    return {economicSelection:selection,plan,...(deps.settleFailures?{failurePolicy:clientFailurePolicy}:{})}
   },onReserved:async(tx,id)=>{
    await query(tx,'INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level,inventory_operation_id) VALUES(?,?,?,?,?,?)',[input.owner,input.characterId,plan.tagKey,'existing:operation:'+id,selection.level,id]);await claim(tx,id)
   }})
  const found=await lookup(input,deps)
  if(!found)throw Error('image_operation_missing')
  try{return await recoverExisting(input,deps,found,reserve.replay?undefined:initialLease)}catch(error){
   if(!reserve.replay&&initialLease&&deps.settleFailures){
    try{if(await compensateUnpublishedMultimedia(deps.db,initialLease,Date.now()>=deadlineAt?'deadline_elapsed':'request_failed'))return result(input,deps)}catch{/* Expiry worker retries settlement. */}
   }
   throw error
  }
 }
 const chosen=await deps.existing?.choose()
 if(chosen)return useExisting(chosen)
 // Provider readiness never runs under the economic write lock.
 let admission:ImageGenerationAdmission
 try{
  const character=await one(deps.db,'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',[input.characterId,input.owner])
  if(!character)throw Error('character_not_found')
  if(!isOfficialCharacter(character.gender,character.archetype))throw Error('character_archived')
  admission=await deps.admitGenerated(character)
 }catch(error){
  const raced=await lookup(input,deps)
  if(raced)return recoverExisting(input,deps,raced)
  throw error
 }
 const raced=await lookup(input,deps)
 if(raced)return recoverExisting(input,deps,raced)
 const late=await deps.existing?.choose()
 if(late)return useExisting(late)
 const uncertain=async():Promise<ImageOperationReply>=>{
  // Only read confirmed terminal evidence. Never reconcile/compensate an uncertain commit here.
  try{const saved=await lookup(input,deps);if(saved&&saved.operation.status!=='pending')return await result(input,deps)}catch{}
  return {status:503,body:{error:'image_operation_uncertain',request_id:input.requestId,retry_safe:false}}
 }
 let reserved:Awaited<ReturnType<typeof reserveMultimedia>>
 try{reserved=await reserveMultimedia(deps.db,{owner:input.owner,kind:'image',requestId:input.requestId,characterId:input.characterId,fingerprint:input.fingerprint,snapshot:{},funding:{kind:'free'},requireInactiveScope:deps.settleFailures,publicationDeadlineAt,
  prepare:async tx=>{
   await requireMultimediaCompatibility(tx)
   // Detect missing 013 BEFORE any debit and verify the persisted context table.
   await query(tx,'SELECT inventory_operation_id FROM image_generations LIMIT 0')
   if(!imageLegacyOperationsEnabled()||!deps.ready())throw Error('image_admission_context_changed')
   const character=await one(tx,'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',[input.characterId,input.owner])
   if(!character)throw Error('character_not_found')
   admission.assertContext(character)
   const hasResolutions=await hasRecoveryResolutions(tx)
   selection=await selectImageEconomy(tx,input,undefined,hasResolutions)
   plan=await deps.prepare(tx,selection)
   if(typeof plan.tagKey!=='string'||!plan.tagKey||typeof plan.prompt!=='string'||!plan.prompt)throw Error('image_plan_invalid')
   const attempts=Number((await one(tx,"SELECT COUNT(*) AS n FROM image_generations g WHERE telegram_id=? AND tag_key=? AND created_at>=datetime('now','-30 days') AND "+imageQuotaFilter(hasResolutions),[input.owner,plan.quotaTagKey??plan.tagKey])).n)
   if(attempts>=10)throw Error('image_context_limit')
   return {funding:selection.funding,snapshot:{economicSelection:selection,plan,artifactOrigin:'generated',...(deps.settleFailures?{failurePolicy:clientFailurePolicy}:{})}}
  },onReserved:async(tx,id)=>{
   await query(tx,'INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level,inventory_operation_id) VALUES(?,?,?,?,?,?)',[input.owner,input.characterId,plan.quotaTagKey??plan.tagKey,'pending:operation:'+id,selection.level,id]);await claim(tx,id)
  }})}catch(error){
  if(error instanceof Error&&['multimedia_commit_uncertain','multimedia_rollback_uncertain'].includes(error.message))return uncertain()
  throw error
 }
 if(reserved.replay){const found=await lookup(input,deps);if(!found)throw Error('image_operation_missing');return recoverExisting(input,deps,found)}
 const lease=initialLease
 if(!lease)return result(input,deps)
 let stage='admission'
 let notSentResolved=false
 try{
  const durable=await lookup(input,deps)
  if(!durable||durable.operation.id!==lease.operationId)throw Error('image_operation_missing')
  if(durable.operation.status!=='pending'||durable.operation.provider_started_at!==null)return result(input,deps)
  const persistedPlan=generatedPlan(input,durable.detail)
  if(Date.now()>=deadlineAt)throw Error('operation_deadline_exceeded')
  const timeout=AbortSignal.timeout(Math.max(1,deadlineAt-Date.now()))
  const signal=deps.signal?AbortSignal.any([deps.signal,timeout]):timeout
  const invoke=await admission.prepareInvocation(persistedPlan,signal)
  signal.throwIfAborted()
  const started=await withMultimediaLease(deps.db,lease,async(tx,permit)=>permit('operation',()=>markProviderStarted(tx,lease.operationId)))
  if(started.kind!=='started')return result(input,deps)
  stage='before_reference'
  const generated=await invoke({
   attemptId:started.attemptId,
   onReference:async reference=>{
    await withMultimediaLease(deps.db,lease,async(tx,permit)=>{await permit('operation',()=>query(tx,'UPDATE inventory_operation_results SET provider_reference=? WHERE id=? AND status=\'pending\' AND (provider_reference IS NULL OR provider_reference=?)',[reference,lease.operationId,reference]))})
    stage='reference_persisted'
   },
   onNotSent:async reference=>{
    stage='http_not_sent'
    try{notSentResolved=await resolveUnsentRunwareImage(deps.db,lease,reference)}catch(error){
     stage='restitute_not_sent'
     throw error
    }
   },
   onTransportStage:transportStage=>{stage=transportStage},
  })
  signal.throwIfAborted()
  stage='persist_generated'
  await renewMultimediaLease(deps.db,lease,deps.settleFailures?75:300)
  await recordGenerated(deps,lease)
  stage='store_and_publish'
  return await storeAndPublish(input,deps,lease,generated.imageUrl,persistedPlan,signal)
 }catch(error){
  const reason=error instanceof Error?error.message:''
  const code=/^(?:runware_(?:transport_error|http_error|provider_error|invalid_response|unsafe_output|invalid_output_url|invalid_url|response_too_large)|operation_deadline_exceeded|visual_context_changed|multimedia_lease_lost|multimedia_commit_uncertain|multimedia_rollback_uncertain)$/.test(reason)?reason:'image_stage_failed'
  try{console.warn('[image-operation-failure]',{operationId:lease.operationId,stage,code})}catch{/* Diagnostics must not affect settlement. */}
  if(notSentResolved)return result(input,deps)
  if(error instanceof Error&&['multimedia_commit_uncertain','multimedia_rollback_uncertain'].includes(error.message))return uncertain()
  if(deps.settleFailures){
   try{if(await compensateUnpublishedMultimedia(deps.db,lease,Date.now()>=deadlineAt?'deadline_elapsed':'request_failed'))return result(input,deps)}catch{/* Durable replay or the expiry worker retries settlement. */}
  }
  const found=await lookup(input,deps)
  if(!found)throw Error('image_operation_missing')
  // Do not reacquire our own live lease. An uncertain provider keeps its debit.
  if(found.operation.status==='pending'&&!found.detail.artifact_manifest_json&&found.operation.provider_started_at===null){
   if(found.detail.funding_kind==='free')await closeFreeMultimediaFailure(deps.db,lease)
   else await compensateMultimedia(deps.db,lease)
  }else if(found.operation.status==='pending'&&!found.detail.artifact_manifest_json&&
    !(deps.lookupRunwareResult&&runwareReference(found.operation,generatedPlan(input,found.detail)))){
   await withMultimediaLease(deps.db,lease,async(tx,permit)=>{await permit('operation',()=>markReview(tx,{operationId:lease.operationId,reason:'provider_outcome_unknown'}))}).catch(()=>{})
  }
  return result(input,deps)
 }
}