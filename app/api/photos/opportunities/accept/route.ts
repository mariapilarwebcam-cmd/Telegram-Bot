import { withPrivateRoute,forwardPrivateRequest } from '@/lib/private-route'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
export const dynamic='force-dynamic'
export const runtime='nodejs'
export const maxDuration=60
const headers={'Cache-Control':'private, no-store',Vary:'Authorization'}
async function bl12_POST(request:Request){
 try{
  const auth=await authenticateTelegramRequest(request);if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status,headers})
  const b=await request.json().catch(()=>null)
  if(!b||!Number.isSafeInteger(b.character_id)||b.character_id<=0||typeof b.commercial_opportunity_id!=='string'||!/^[0-9a-f-]{36}$/i.test(b.commercial_opportunity_id)||typeof b.request_id!=='string')return Response.json({error:'invalid_commercial_opportunity'},{status:400,headers})
  // An old server returns 404 here; this path is never a generation fallback on that server.
  const generate=await import('@/app/api/generate-image/route')
  const response=await generate.POST(forwardPrivateRequest(request,{method:'POST',signal:request.signal,headers:{'Content-Type':'application/json','Authorization':request.headers.get('authorization')!,'x-telegram-id-validated':auth.telegramId},body:JSON.stringify({character_id:b.character_id,request_id:b.request_id,commercial_opportunity_id:b.commercial_opportunity_id,is_direct_request:false,photo_protocol:1})}))
  response.headers.set('Cache-Control','private, no-store');response.headers.set('Vary','Authorization');return response
 }catch{return Response.json({error:'commercial_opportunity_unavailable'},{status:503,headers:{'Cache-Control':'private, no-store'}})}
}

export const POST=withPrivateRoute('image',bl12_POST)
