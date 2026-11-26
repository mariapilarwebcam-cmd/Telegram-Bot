import { photoOfferCurrent,photoReminderCurrent } from '@/lib/photo-offer-validity'
import { commercialPhotosEnabled } from '@/lib/commercial-events'
import type { Client } from '@libsql/client'
import { appendCommercialEvent,commercialEpoch,newPhotoTags,commercialNonce,recoverCommercialPreferences } from '@/lib/commercial-events'
export async function observeCommercialEvent(db:Pick<Client,'transaction'>,userId:string,input:{kind:string;offerId?:number;messageId?:number;characterId?:number;opportunityId?:string}){
 if(!commercialPhotosEnabled())return {enabled:false}
 const tx=await db.transaction('write');try{
  const epoch=await commercialEpoch(tx);if(!epoch){await tx.rollback();return {enabled:false}}
  if(!['opportunity_shown','offer_shown','preview_shown','delivery_confirmed','explicit_rejection','interest_expressed','reminder_shown'].includes(input.kind))throw Error('invalid_commercial_observation')
  if(input.kind==='opportunity_shown'){
   const found=await tx.execute({sql:"SELECT * FROM commercial_events WHERE user_id=? AND message_id=? AND kind='opportunity_detected'",args:[userId,input.messageId??0]})
   const e=found.rows[0];if(!e)throw Error('commercial_context_not_found')
   const schema=await tx.execute("SELECT name FROM sqlite_schema WHERE type='table' AND name IN('commercial_opportunity_schema','commercial_controls','commercial_opportunities','commercial_reminders')")
   if(schema.rows.length){
    if(schema.rows.length!==4)throw Error('commercial_context_not_found')
    const marker=await tx.execute('SELECT version FROM commercial_opportunity_schema WHERE id=1 AND version=15')
    const available=await tx.execute({sql:"SELECT id FROM commercial_opportunities WHERE user_id=? AND message_id=? AND expires_at>unixepoch() AND status IN('ready','started')",args:[userId,input.messageId??0]})
    if(marker.rows.length!==1||!available.rows.length)throw Error('commercial_context_not_found')
   }
   // 014-only historical ACKs remain scoped to their own durable opportunity fact.

   await appendCommercialEvent(tx,{key:'opportunity-shown:'+userId+':'+input.messageId,userId,characterId:Number(e.character_id),messageId:input.messageId,kind:input.kind,payload:{source:'authenticated_client_ack'}})
   await tx.commit();return {enabled:true}
  }
  if(input.opportunityId){
   if(input.kind!=='explicit_rejection')throw Error('invalid_commercial_observation')
   const o=(await tx.execute({sql:"SELECT o.* FROM commercial_opportunities o JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id WHERE o.id=? AND o.user_id=? AND o.status='ready' AND o.expires_at>unixepoch()",args:[input.opportunityId,userId]})).rows[0]
   if(!o)throw Error('commercial_context_not_found')
   await appendCommercialEvent(tx,{key:'declined-opportunity:'+input.opportunityId,userId,characterId:Number(o.character_id),kind:'explicit_rejection',operationRef:'opportunity:'+input.opportunityId,payload:{source:'explicit_opportunity_rejection'}})
   await tx.commit();return {enabled:true}
  }
  let context:any
  if(input.offerId){
   const row=await tx.execute({sql:`SELECT o.*,a.photo_id FROM photo_offers o JOIN photo_asset_aliases a ON a.image_id=o.image_id JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id WHERE o.id=? AND o.user_id=?`,args:[input.offerId,userId]});context=row.rows[0]
   if(context&&['offer_shown','preview_shown','reminder_shown'].includes(input.kind)){const now=Number((await tx.execute('SELECT unixepoch() now')).rows[0].now);if(!(input.kind==='reminder_shown'?photoReminderCurrent(context.created_at,now):photoOfferCurrent(context.created_at,now)))throw Error('commercial_context_not_found')}
   if(!context||Number(context.image_id)<=epoch.image_floor||Number(context.id)<=epoch.offer_floor)throw Error('commercial_context_not_found')
   if(['explicit_rejection','interest_expressed'].includes(input.kind)&&context.state!=='locked')throw Error('commercial_context_not_found')
   if(input.kind==='delivery_confirmed')throw Error('invalid_commercial_observation')
   if(['explicit_rejection','interest_expressed'].includes(input.kind)){
    const owned=await tx.execute({sql:"SELECT 1 FROM commercial_events WHERE user_id=? AND photo_id=? AND kind='acquisition_confirmed'",args:[userId,context.photo_id]})
    if(owned.rows.length)throw Error('commercial_context_not_found')
   }
   if(input.kind!=='explicit_rejection'&&input.kind!=='interest_expressed'){
    const publication=await tx.execute({sql:"SELECT message_id FROM commercial_events WHERE kind=? AND user_id=? AND offer_id=? AND message_id=?",args:[input.kind==='reminder_shown'?'reminder_prepared':'result_published',userId,input.offerId,input.messageId??0]})
    if(!publication.rows.length)throw Error('commercial_context_not_found')
    if(input.kind==='reminder_shown'){
      const active=await tx.execute({sql:"SELECT r.offer_id FROM commercial_reminders r JOIN commercial_controls c ON c.user_id=r.user_id AND c.character_id=r.character_id WHERE r.offer_id=? AND r.user_id=? AND r.message_id=? AND c.blocked=0 AND r.expires_at>unixepoch() AND NOT EXISTS(SELECT 1 FROM commercial_events e WHERE e.user_id=r.user_id AND e.photo_id=? AND e.kind IN('acquisition_confirmed','explicit_rejection'))",args:[input.offerId,userId,input.messageId??0,context.photo_id]})
      if(!active.rows.length||context.state!=='locked')throw Error('commercial_context_not_found')
    }
   }
  }else{
   if(input.kind!=='delivery_confirmed')throw Error('invalid_commercial_observation')
   const row=await tx.execute({sql:`SELECT e.* FROM commercial_events e JOIN commercial_events a ON a.user_id=e.user_id AND a.photo_id=e.photo_id AND a.kind='acquisition_confirmed'
    WHERE e.kind='result_published' AND e.user_id=? AND e.message_id=?`,args:[userId,input.messageId??0]});context=row.rows[0]
   if(!context)throw Error('commercial_context_not_found')
  }
  const imageId=Number(context.image_id),characterId=Number(context.character_id),photoId=String(context.photo_id),offerId=input.offerId
  const key=input.kind+':'+userId+':'+(offerId??photoId)
  await appendCommercialEvent(tx,{key,userId,characterId,kind:input.kind,photoId,imageId,offerId,messageId:input.messageId,
    tags:await newPhotoTags(tx,imageId,photoId),payload:{source:'authenticated_client_ack'}})
  await tx.commit()
  try{await recoverCommercialPreferences(db,50,{userId,characterId})}catch{/* Durable event remains pending, never retry economics. */}
  return {enabled:true}
 }catch(error){await tx.rollback().catch(()=>{});throw error}
}
export async function observeCommercialContent(db:Pick<Client,'transaction'>,userId:string,photoId:string,preview:boolean){
 if(!commercialPhotosEnabled())return
 const tx=await db.transaction('write');try{
  if(!await commercialEpoch(tx)){await tx.rollback();return}
  const r=await tx.execute({sql:"SELECT * FROM commercial_events WHERE kind='result_published' AND user_id=? AND photo_id=? ORDER BY id DESC LIMIT 1",args:[userId,photoId]})
  const e=r.rows[0];if(!e){await tx.rollback();return}
  await appendCommercialEvent(tx,{key:'content:'+commercialNonce(),userId,characterId:Number(e.character_id),photoId,imageId:Number(e.image_id),messageId:Number(e.message_id),kind:preview?'preview_requested':'content_served'})
  await tx.commit()
 }catch(error){await tx.rollback().catch(()=>{});throw error}
}