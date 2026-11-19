import { withPrivateRoute } from '@/lib/private-route'
import { NextResponse } from 'next/server'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { reconcileAudio,hasExtendedAudioOperation } from '@/lib/audio-operations'
export const runtime = 'nodejs'
async function bl12_POST(request: Request) {
  const reply = (body: unknown,status:number) => NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}})
  try {
    const auth = await authenticateTelegramRequest(request)
    if (auth.ok === false) return reply({error:auth.error},auth.status)
    const body = await request.json().catch(()=>null)
    if (!Number.isSafeInteger(body?.character_id) || body.character_id<=0 ||
      typeof body.request_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.request_id)) {
      return reply({error:'invalid_operation_input'},400)
    }
    if(typeof hasExtendedAudioOperation==='function'&&await hasExtendedAudioOperation({telegramId:auth.telegramId,characterId:body.character_id,requestId:body.request_id})){
      const {reconcileProtectedAudio}=await import('@/lib/audio-operation-adapter')
      const result=await reconcileProtectedAudio({owner:auth.telegramId,characterId:body.character_id,requestId:body.request_id,signal:request.signal,deadlineAt:Date.now()+50000})
      return reply(result.body,result.status)
    }
    const result = await reconcileAudio({telegramId:auth.telegramId,characterId:body.character_id,requestId:body.request_id})
    return reply(result.body,result.status)
  } catch { return reply({error:'audio_reconciliation_failed'},500) }
}

export const POST=withPrivateRoute('recovery',bl12_POST)
