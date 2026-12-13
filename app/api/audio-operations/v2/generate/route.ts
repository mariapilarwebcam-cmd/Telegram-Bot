import { withPrivateRoute } from '@/lib/private-route'
import {authenticateTelegramRequest} from '@/lib/telegram-auth'
import {dispatchProtectedAudio} from '@/lib/audio-operation-adapter'
import {AUDIO_OPERATION_WINDOW_MS} from '@/lib/audio-render-policy'
export const runtime='nodejs'
export const maxDuration=60
const headers={'Cache-Control':'private, no-store',Vary:'Authorization'}
async function bl12_POST(request:Request,deadlineAt:number){try{
 const auth=await authenticateTelegramRequest(request)
 if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status,headers})
 const body=await request.json().catch(()=>null)
 if(!body||typeof body!=='object'||Array.isArray(body)||!Number.isSafeInteger(body.character_id)||body.character_id<=0||typeof body.request_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.request_id)||body.action!==undefined||(body.audio_token_only!==undefined&&typeof body.audio_token_only!=='boolean'))return Response.json({error:'invalid_operation_input'},{status:400,headers})
 const result=await dispatchProtectedAudio({owner:auth.telegramId,characterId:body.character_id,requestId:body.request_id,body,signal:request.signal,deadlineAt})
 return Response.json(result.body,{status:result.status,headers})
}catch{return Response.json({error:'audio_operation_unavailable',retry_safe:false},{status:503,headers})}}

const protectedPost=withPrivateRoute('audio',bl12_POST)
export function POST(request:Request){
 return protectedPost(request,Date.now()+AUDIO_OPERATION_WINDOW_MS)
}
