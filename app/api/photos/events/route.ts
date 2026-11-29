import {observePhotoProjection} from '@/lib/commercial-photo-evidence'
import { withPrivateRoute } from '@/lib/private-route'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { db } from '@/lib/turso'
import { observeCommercialEvent } from '@/lib/commercial-observations'
import { recoverCommercialPreferences } from '@/lib/commercial-events'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store',Vary:'Authorization'}
const id=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>0
async function bl12_POST(request:Request){try{
 const auth=await authenticateTelegramRequest(request)
 if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status,headers})
 const body=await request.json().catch(()=>null)
 if(!body||Object.keys(body).some(k=>!['kind','offer_id','message_id','character_id','opportunity_id'].includes(k))||typeof body.kind!=='string'||(body.offer_id!==undefined&&!id(body.offer_id))||(body.message_id!==undefined&&!id(body.message_id)))return Response.json({error:'invalid_commercial_event'},{status:400,headers})
 if(body.kind==='recover'){
  if(!id(body.character_id))return Response.json({error:'invalid_character'},{status:400,headers})
  const own=await db.execute({sql:'SELECT id FROM user_characters WHERE id=? AND telegram_id=?',args:[body.character_id,auth.telegramId]})
  if(!own.rows.length)return Response.json({error:'commercial_context_not_found'},{status:404,headers})
  await recoverCommercialPreferences(db,100,{userId:auth.telegramId,characterId:body.character_id})
  return Response.json({ok:true},{headers})
 }
 if(body.opportunity_id!==undefined&&(typeof body.opportunity_id!=='string'||!/^[a-f0-9-]{36}$/.test(body.opportunity_id)||body.offer_id!==undefined||body.kind!=='explicit_rejection'))return Response.json({error:'invalid_commercial_event'},{status:400,headers})
 const result=await observeCommercialEvent(db,auth.telegramId,{kind:body.kind,offerId:body.offer_id,messageId:body.message_id,opportunityId:body.opportunity_id})
 try{await observePhotoProjection(db,auth.telegramId,{kind:body.kind,offerId:body.offer_id,messageId:body.message_id,opportunityId:body.opportunity_id})}catch{/* Optional projection must not invalidate historical ACKs. */}
 return Response.json({ok:true,...result},{headers})
}catch(error){const message=error instanceof Error?error.message:'';const status=message==='commercial_context_not_found'?404:message==='invalid_commercial_observation'?400:503;return Response.json({error:status===503?'commercial_observation_unavailable':message},{status,headers})}}
export const POST=withPrivateRoute('write',bl12_POST)
