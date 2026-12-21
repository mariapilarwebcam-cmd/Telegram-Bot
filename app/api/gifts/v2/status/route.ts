import { withPrivateRoute } from '@/lib/private-route'
import {authenticateTelegramRequest} from '@/lib/telegram-auth'
import {readGiftPhoto} from '@/lib/gift-photo-operations'
import {GiftError} from '@/lib/gift-events'
export const runtime='nodejs'
const headers={'Cache-Control':'private, no-store',Vary:'Authorization'}
async function bl12_POST(request:Request){try{
 const auth=await authenticateTelegramRequest(request);if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status,headers})
 const b=await request.json();if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['character_id','event_id','idempotency_key','outfit_key'].includes(k))||!Number.isSafeInteger(b.character_id)||b.character_id<1||(b.event_id!==undefined&&(!Number.isSafeInteger(b.event_id)||b.event_id<1))||(b.idempotency_key!==undefined&&(typeof b.idempotency_key!=='string'||!b.idempotency_key.trim()||b.idempotency_key.length>200||typeof b.outfit_key!=='string'))||(b.event_id!==undefined&&b.idempotency_key!==undefined))return Response.json({error:'invalid_gift_status_request'},{status:400,headers})
 const {db}=await import('@/lib/turso');const events=await readGiftPhoto(db,{userId:auth.telegramId,characterId:b.character_id,eventId:b.event_id,idempotencyKey:b.idempotency_key,outfitKey:b.outfit_key})
 if((b.event_id||b.idempotency_key)&&!events.length)return Response.json({error:'gift_event_not_found',not_found:true},{status:404,headers})
 return Response.json({success:true,gift_events:events,...(events.length===1?{gift_event:events[0],gift_result:'existing'}:{})},{headers})
}catch(e){
 if(e instanceof GiftError&&e.code==='event_not_found')return Response.json({error:'gift_event_not_found',not_found:true},{status:404,headers})
 return Response.json({error:e instanceof GiftError?e.code:'gift_status_unavailable'},{status:e instanceof GiftError&&e.code==='character_not_found'?404:e instanceof GiftError&&e.code==='idempotency_conflict'?409:503,headers})
}}

export const POST=withPrivateRoute('recovery',bl12_POST)
