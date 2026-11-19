import { withPrivateRoute } from '@/lib/private-route'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { db } from '@/lib/turso'
import { readOpportunity } from '@/lib/commercial-opportunities'
import * as inventoryOperations from '@/lib/inventory-operations-http'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store',Vary:'Authorization'}
async function bl12_POST(request:Request){try{
 const auth=await authenticateTelegramRequest(request);if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status,headers})
 const b=await request.json().catch(()=>null);if(!Number.isSafeInteger(b?.character_id)||b.character_id<=0||typeof b?.commercial_opportunity_id!=='string')return Response.json({error:'invalid_commercial_opportunity'},{status:400,headers})
 const row=await readOpportunity(db,auth.telegramId,b.character_id,b.commercial_opportunity_id)
 if(typeof row.request_id==='string' && typeof inventoryOperations.hasExtendedImageOperation==='function' &&
   await inventoryOperations.hasExtendedImageOperation({telegramId:auth.telegramId,characterId:b.character_id,requestId:row.request_id})){
  const {reconcileProtectedImage}=await import('@/lib/image-operation-adapter')
  const result=await reconcileProtectedImage({owner:auth.telegramId,characterId:b.character_id,requestId:row.request_id,signal:request.signal})
  if(!result)return Response.json({error:'image_reconciliation_unavailable',retry_safe:false},{status:503,headers})
  return Response.json(result.body,{status:result.status,headers})
 }
 if(row.status==='published')return Response.json(JSON.parse(String(row.result_json)),{headers})
 if(row.mode==='generate'&&row.status==='started'&&typeof row.request_id==='string'){
  const result=await inventoryOperations.reconcileTokenImageOperation({telegramId:auth.telegramId,characterId:b.character_id,requestId:row.request_id})
  return Response.json(result.body,{status:result.status,headers})
 }
 // Even READY is not automatically resubmitted: a lost request may still be arriving.
 return Response.json({error:'commercial_opportunity_pending',retry_safe:false},{status:409,headers})
}catch{return Response.json({error:'commercial_opportunity_unavailable'},{status:503,headers})}}

export const POST=withPrivateRoute('recovery',bl12_POST)
