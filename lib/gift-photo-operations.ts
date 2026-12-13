import { randomUUID } from 'node:crypto'
import type { Client,Transaction } from '@libsql/client'
import { checkGiftSchema,GiftError,publishGiftArtifact,type Identity,type Context,type Artifact } from './gift-events'
import type { ImageGenerationRequest } from './image-provider'
import type { GeneratedImageManifest } from './image-storage'
type DB=Pick<Client,'execute'|'transaction'>
type SQL=Pick<Client,'execute'>
import type {ConversationStyle} from './conversation-style'

export type GiftPhotoPlan={photoStyle?:ConversationStyle;context:Context;consumedInventoryId:number;thankYouMessageId:number;providerId:string;modelId:string;prompt:string;referenceImageUrl:string;namespace:string;previewId:string;generation?:{version:2;request:Omit<ImageGenerationRequest,'attempt'>}}
type Lease={eventId:number;token:string;fence:number}
export type GiftPhotoAdmission={assertContext:(event:any)=>void;prepareInvocation:(plan:GiftPhotoPlan)=>Promise<(attempt:{attemptId:string;onReference:(ref:string)=>Promise<void>})=>Promise<string>>}
export type GiftPhotoDependencies={db:DB;recoverOnly?:boolean;initialOnly?:boolean;enabled:()=>boolean;admit:(event:any,plan?:GiftPhotoPlan)=>Promise<GiftPhotoAdmission>;prepare:(tx:SQL,event:any)=>Promise<GiftPhotoPlan>;
 store:(url:string,plan:GiftPhotoPlan,attemptId:string,onPrepared:(manifest:GeneratedImageManifest)=>Promise<void>)=>Promise<Artifact>;
 recover:(manifest:GeneratedImageManifest,plan:GiftPhotoPlan)=>Promise<Artifact|null>}
const query=(tx:SQL,sql:string,args:any[]=[])=>tx.execute({sql,args})
const one=async(tx:SQL,sql:string,args:any[]=[]) => (await query(tx,sql,args)).rows[0] as any
const stop=(code:string):never=>{throw new GiftError(code)}
async function transaction<T>(db:DB,mode:'read'|'write',work:(tx:Transaction)=>Promise<T>){const tx=await db.transaction(mode);let committing=false;try{const result=await work(tx);committing=true;await tx.commit();return result}catch(e){let rollbackFailed=false;try{await tx.rollback()}catch{rollbackFailed=true}if(committing)stop('gift_photo_commit_uncertain');if(rollbackFailed)stop('gift_photo_rollback_uncertain');throw e}finally{tx.close()}}
async function owned(tx:SQL,i:Identity){const row=await one(tx,'SELECT e.* FROM gift_events e JOIN user_characters c ON c.id=e.character_id AND c.telegram_id=e.user_id WHERE e.id=? AND e.user_id=? AND e.character_id=?',[i.eventId,i.userId,i.characterId]);return row??stop('event_not_found')}
async function schema(tx:SQL){const s=await checkGiftSchema(tx);if(!s.compatible||!s.extended)stop('gift_photo_schema_unavailable')}
const detail=(tx:SQL,id:number)=>one(tx,'SELECT *,lease_until>unixepoch() AS lease_active FROM gift_photo_operation_details WHERE event_id=?',[id])
export function giftPhotoView(event:any,d?:any){return {id:Number(event.id),outfitKey:String(event.outfit_key),status:event.photo_status==='ready'?'ready':d?.review_reason||(!d&&event.attempt_count>0)?'uncertain':event.photo_status,attempts:Number(event.attempt_count),leaseUntil:event.lease_until==null?null:Number(event.lease_until),thankYouMessageId:Number(event.thank_you_message_id),imageId:event.image_id==null?null:Number(event.image_id),photoMessageId:event.photo_message_id==null?null:Number(event.photo_message_id)}}
export async function readGiftPhoto(db:DB,input:{userId:string;characterId:number;eventId?:number;idempotencyKey?:string;outfitKey?:string}){
 return transaction(db,'read',async tx=>{const checked=await checkGiftSchema(tx);if(!checked.compatible)stop('gift_schema_incompatible');if(!await one(tx,'SELECT id FROM user_characters WHERE id=? AND telegram_id=?',[input.characterId,input.userId]))stop('character_not_found');
 let events:any[]=[]
 if(input.eventId)events=[await owned(tx,{...input,eventId:input.eventId})]
 else if(input.idempotencyKey){const r=await one(tx,'SELECT * FROM gift_events WHERE user_id=? AND idempotency_key=?',[input.userId,input.idempotencyKey]);if(r){if(Number(r.character_id)!==input.characterId||r.outfit_key!==input.outfitKey)stop('idempotency_conflict');events=[r]}}
 else events=(await query(tx,'SELECT * FROM gift_events WHERE user_id=? AND character_id=? ORDER BY id DESC LIMIT 100',[input.userId,input.characterId])).rows
 const result=[];for(const e of events)result.push(giftPhotoView(e,checked.extended?await detail(tx,Number(e.id)):undefined));return result
 })
}
async function underLease<T>(deps:GiftPhotoDependencies,l:Lease,work:(tx:Transaction,d:any,e:any)=>Promise<T>){return transaction(deps.db,'write',async tx=>{
 const d=await one(tx,'SELECT * FROM gift_photo_operation_details WHERE event_id=? AND lease_token=? AND fence=? AND lease_until>unixepoch()',[l.eventId,l.token,l.fence]);if(!d)stop('claim_lost');const e=await one(tx,"SELECT * FROM gift_events WHERE id=? AND photo_status='generating' AND claim_token=? AND lease_until>unixepoch()",[l.eventId,l.token]);if(!e)stop('claim_lost');return work(tx,d,e)
})}
async function permit(tx:SQL,id:number){await query(tx,"UPDATE gift_photo_operation_details SET write_scope='parent' WHERE event_id=?",[id])}
async function review(deps:GiftPhotoDependencies,l:Lease){await underLease(deps,l,async(tx,d)=>{if(!d.review_reason)await query(tx,"UPDATE gift_photo_operation_details SET review_reason='provider_or_artifact_uncertain' WHERE event_id=?",[l.eventId])})}
async function publish(deps:GiftPhotoDependencies,l:Lease,artifact:Artifact){return underLease(deps,l,async(tx,d,e)=>{
 const plan=JSON.parse(d.snapshot_json) as GiftPhotoPlan
 await permit(tx,l.eventId)
 return publishGiftArtifact(tx,{userId:e.user_id,characterId:Number(e.character_id),eventId:l.eventId},l.token,plan.context,artifact,async(_tx,result)=>{
  await query(tx,'UPDATE gift_photo_operation_details SET result_json=? WHERE event_id=?',[JSON.stringify(result),l.eventId])
 })
})}
export async function processGiftPhoto(deps:GiftPhotoDependencies,i:Identity){
 const inspect=()=>transaction(deps.db,'read',async tx=>{
  const checked=await checkGiftSchema(tx);if(!checked.compatible)stop('gift_schema_incompatible')
  const e=await owned(tx,i),d=checked.extended?await detail(tx,i.eventId):undefined
  if(e.photo_status==='ready')return {kind:'ready' as const,event:giftPhotoView(e,d),e,d}
  if(!checked.extended)stop('gift_photo_schema_unavailable')
  if(!d&&e.attempt_count>0)return {kind:'uncertain' as const,event:giftPhotoView(e),e,d}
  if(d?.lease_active===1)return {kind:'busy' as const,event:giftPhotoView(e,d),e,d}
  if(d&&(d.artifact_manifest_json||d.provider_started_at||d.review_reason))return {kind:'recover' as const,event:giftPhotoView(e,d),e,d}
  if(!deps.enabled())stop('gift_photo_operations_disabled')
  return {kind:'generate' as const,event:giftPhotoView(e,d),e,d}
 })
 let before=await inspect(),admission:GiftPhotoAdmission|undefined
 if(deps.initialOnly&&before.kind==='recover')return {kind:'deferred' as const,event:before.event}
 if(deps.recoverOnly&&before.kind==='generate')return {kind:'deferred' as const,event:before.event}
 if(['ready','uncertain','busy'].includes(before.kind))return {kind:before.kind,event:before.event}
 if(before.kind==='generate'){
  try{admission=await deps.admit(before.e,before.d?JSON.parse(before.d.snapshot_json):undefined)}
  catch(error){before=await inspect();if(before.kind==='generate')throw error;if(['ready','uncertain','busy'].includes(before.kind))return {kind:before.kind,event:before.event}}
 }
 const admitted=await transaction(deps.db,'write',async tx=>{const checked=await checkGiftSchema(tx);if(!checked.compatible)stop('gift_schema_incompatible');const e=await owned(tx,i);let d=checked.extended?await detail(tx,i.eventId):undefined
  if(e.photo_status==='ready')return {kind:'ready' as const,event:giftPhotoView(e,d)}
  if(!checked.extended)stop('gift_photo_schema_unavailable')
  if(!d&&e.attempt_count>0)return {kind:'uncertain' as const,event:giftPhotoView(e)}
  if(deps.initialOnly&&d&&(d.provider_started_at||d.artifact_manifest_json||d.review_reason))return {kind:'deferred' as const,event:giftPhotoView(e,d)}
  if(deps.recoverOnly&&!d)return {kind:'deferred' as const,event:giftPhotoView(e)}
  if(deps.recoverOnly&&d&&!d.provider_started_at&&!d.artifact_manifest_json&&!d.review_reason)return {kind:'deferred' as const,event:giftPhotoView(e,d)}
  if(!d){if(!deps.enabled())stop('gift_photo_operations_disabled');if(!admission)return stop('gift_photo_admission_required');admission.assertContext(e);const plan=await deps.prepare(tx,e);await query(tx,'INSERT INTO gift_photo_operation_details(event_id,attempt_id,snapshot_json) VALUES(?,?,?)',[i.eventId,randomUUID(),JSON.stringify(plan)]);d=await detail(tx,i.eventId)}
  if(d.lease_active===1)return {kind:'busy' as const,event:giftPhotoView(e,d)}
  if(!d.provider_started_at&&!d.artifact_manifest_json&&!d.review_reason){if(!deps.enabled())stop('gift_photo_operations_disabled');if(!admission)return stop('gift_photo_admission_required');admission.assertContext(e)}
  const token=randomUUID(),rows=await query(tx,'UPDATE gift_photo_operation_details SET lease_token=?,lease_until=unixepoch()+240,fence=fence+1 WHERE event_id=? AND (lease_until IS NULL OR lease_until<=unixepoch()) RETURNING fence',[token,i.eventId]);if(rows.rows.length!==1)stop('claim_lost')
  await permit(tx,i.eventId)
  await query(tx,"UPDATE gift_events SET photo_status='generating',claim_token=?,lease_until=(SELECT lease_until FROM gift_photo_operation_details WHERE event_id=?),attempt_count=attempt_count+1,last_error=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?",[token,i.eventId,i.eventId])
  return {kind:'claimed' as const,lease:{eventId:i.eventId,token,fence:Number(rows.rows[0].fence)},detail:await detail(tx,i.eventId)}
 })
 if(admitted.kind!=='claimed')return admitted
 const l=admitted.lease,d=admitted.detail,plan=JSON.parse(d.snapshot_json) as GiftPhotoPlan
 try{
  if(d.artifact_manifest_json){const artifact=await deps.recover(JSON.parse(d.artifact_manifest_json),plan);if(!artifact){await review(deps,l);return {kind:'uncertain' as const,event:(await readGiftPhoto(deps.db,i))[0]}}
   await underLease(deps,l,async(tx,row)=>{if(row.artifact_stored_at===null)await query(tx,'UPDATE gift_photo_operation_details SET artifact_stored_at=unixepoch() WHERE event_id=?',[i.eventId])});await publish(deps,l,artifact)
  }else if(d.provider_started_at||d.review_reason){await review(deps,l);return {kind:'uncertain' as const,event:(await readGiftPhoto(deps.db,i))[0]}}
  else{
   if(!admission)return stop('gift_photo_admission_required')
   const invoke=await admission.prepareInvocation(plan)
   await underLease(deps,l,async(tx)=>{await query(tx,'UPDATE gift_photo_operation_details SET provider_started_at=unixepoch() WHERE event_id=?',[i.eventId])})
   const url=await invoke({attemptId:d.attempt_id,onReference:async ref=>{if(!/^[A-Za-z0-9_-]{1,128}$/.test(ref))stop('invalid_provider_reference');await underLease(deps,l,async(tx)=>{await query(tx,'UPDATE gift_photo_operation_details SET provider_reference=? WHERE event_id=?',[ref,i.eventId])})}})
   await underLease(deps,l,async tx=>{await query(tx,'UPDATE gift_photo_operation_details SET provider_finished_at=unixepoch() WHERE event_id=?',[i.eventId])})
   const artifact=await deps.store(url,plan,d.attempt_id,async manifest=>{await underLease(deps,l,async tx=>{await query(tx,'UPDATE gift_photo_operation_details SET artifact_manifest_json=? WHERE event_id=?',[JSON.stringify(manifest),i.eventId])})})
   await underLease(deps,l,async tx=>{await query(tx,'UPDATE gift_photo_operation_details SET artifact_stored_at=unixepoch() WHERE event_id=?',[i.eventId])})
   await publish(deps,l,artifact)
  }
  return {kind:'ready' as const,event:(await readGiftPhoto(deps.db,i))[0]}
 }catch(error){
  // A lost commit response is not a failed publication. Read first, never regenerate.
  try{const saved=(await readGiftPhoto(deps.db,i))[0];if(saved?.status==='ready')return {kind:'ready' as const,event:saved}}catch{}
  if(error instanceof GiftError&&['gift_photo_commit_uncertain','gift_photo_rollback_uncertain'].includes(error.code))throw error
  await underLease(deps,l,async(tx,row)=>{
   if(row.provider_started_at===null){await permit(tx,i.eventId);await query(tx,"UPDATE gift_events SET photo_status='failed',claim_token=NULL,lease_until=NULL,last_error='photo_not_started',updated_at=CURRENT_TIMESTAMP WHERE id=?",[i.eventId])}
   else if(!row.review_reason)await query(tx,"UPDATE gift_photo_operation_details SET review_reason='provider_or_artifact_uncertain' WHERE event_id=?",[i.eventId])
  }).catch(()=>{})
  throw error
 }
}
