import { withPrivateRoute } from '@/lib/private-route'
import { recoverReferralBenefits } from '@/lib/registration-referrals'
import { NextResponse } from 'next/server'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { db } from '@/lib/turso'
import { HOOK_MODE_MESSAGES } from '@/lib/constants'
import { validChatRequestId,chatSchemaReady,getChatOperation,publishChat,refundChat,markChatReview,recoverChatPresentation,chatOperationStatus,chatOperationResponse } from '@/lib/chat-operations'
async function bl12_POST(request:Request){
 try{
  const auth=await authenticateTelegramRequest(request)
  if(auth.ok===false)return NextResponse.json({error:auth.error},{status:auth.status})
  const body=await request.json().catch(()=>({}))
  if(!validChatRequestId(body.request_id))return NextResponse.json({error:'request_id_required'},{status:400})
  await chatSchemaReady(db)
  let op=await getChatOperation(db,auth.telegramId,body.request_id)
  if(!op)return NextResponse.json({error:'chat_operation_not_found',protocol:'chat_v1'},{status:404})
  if(op.status==='response_ready')op=await publishChat(db,op,HOOK_MODE_MESSAGES)
  // Fenced recovery only: no worker can start from refunded. Never expire a started provider.
  const age=Date.now()-Date.parse(op.updated_at.replace(' ','T')+'Z')
  if(op.status==='reserved'&&Number.isFinite(age)&&age>=120000)op=await refundChat(db,op,'chat_never_started_expired')
  if(op.status==='provider_started'&&Number.isFinite(age)&&age>=120000){
    await markChatReview(db,op,'chat_provider_uncertain');op=(await getChatOperation(db,auth.telegramId,body.request_id))!
  }
  if(op.status==='published')await recoverReferralBenefits(db,auth.telegramId)
  op=await recoverChatPresentation(db,op)
  const offerAvailability=async({owner,character,offer,audio}:{owner:string;character:number;offer:{id:string};audio:boolean})=>{
   try{
    if(audio){
     const audioModule=await import('@/lib/commercial-audio') as any
     if(typeof audioModule.activeCommercialAudio!=='function')return false
     const active=await audioModule.activeCommercialAudio(db,owner,character,offer.id)
     return String(active?.id??'')===String(offer.id)
    }
    const opportunityModule=await import('@/lib/commercial-opportunities') as any
    if(typeof opportunityModule.activeCommercialState!=='function')return false
    const active=await opportunityModule.activeCommercialState(db,owner,character,undefined,offer.id)
    return String(active?.commercial_offer?.id??'')===String(offer.id)
   }catch{return false}
  }
  return NextResponse.json(await chatOperationResponse(db,op,offerAvailability),{status:chatOperationStatus(op)})
 }catch{return NextResponse.json({error:'chat_reconciliation_unavailable'},{status:503})}
}

export const POST=withPrivateRoute('recovery',bl12_POST)
