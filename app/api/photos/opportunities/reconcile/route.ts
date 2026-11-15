import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { db } from '@/lib/turso'
import { readOpportunity } from '@/lib/commercial-opportunities'
import { reconcileTokenImageOperation } from '@/lib/inventory-operations-http'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store',Vary:'Authorization'}
export async function POST(request:Request){try{
 const auth=await authenticateTelegramRequest(request);if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status,headers})
 const b=await request.json().catch(()=>null);if(!Number.isSafeInteger(b?.character_id)||b.character_id<=0||typeof b?.commercial_opportunity_id!=='string')return Response.json({error:'invalid_commercial_opportunity'},{status:400,headers})
 const row=await readOpportunity(db,auth.telegramId,b.character_id,b.commercial_opportunity_id)
 if(row.status==='published')return Response.json(JSON.parse(String(row.result_json)),{headers})
 if(row.mode==='generate'&&row.status==='started'&&typeof row.request_id==='string'){
  const result=await reconcileTokenImageOperation({telegramId:auth.telegramId,characterId:b.character_id,requestId:row.request_id})
  return Response.json(result.body,{status:result.status,headers})
 }
 // Even READY is not automatically resubmitted: a lost request may still be arriving.
 return Response.json({error:'commercial_opportunity_pending',retry_safe:false},{status:409,headers})
}catch{return Response.json({error:'commercial_opportunity_unavailable'},{status:503,headers})}}
