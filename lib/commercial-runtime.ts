import { commercialPhotosEnabled } from '@/lib/commercial-events'
import { db } from '@/lib/turso'
import { commercialEpoch,appendCommercialEvent,commercialNonce } from '@/lib/commercial-events'
export async function recordUnlockAttempt(userId:string,offerId:number,attemptId?:unknown){
 if(!commercialPhotosEnabled())return
 const tx=await db.transaction('write');try{
  const epoch=await commercialEpoch(tx);if(!epoch){await tx.rollback();return}
  const result=await tx.execute({sql:'SELECT o.* FROM photo_offers o JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id WHERE o.id=? AND o.user_id=?',args:[offerId,userId]})
  const row=result.rows[0]
  if(!row||Number(row.id)<=epoch.offer_floor||Number(row.image_id)<=epoch.image_floor)throw Error('commercial_context_not_found')
  const nonce=typeof attemptId==='string'&&/^[0-9a-f-]{36}$/i.test(attemptId)?attemptId:commercialNonce()
  await appendCommercialEvent(tx,{key:'attempt:'+userId+':'+offerId+':'+nonce,userId,characterId:Number(row.character_id),imageId:Number(row.image_id),offerId,kind:'unlock_attempt'})
  await tx.commit()
 }catch(error){await tx.rollback().catch(()=>{});throw error}
}