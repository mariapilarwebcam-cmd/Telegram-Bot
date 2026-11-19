import { readBoundedJson, HttpBodyError } from '@/lib/request-body'
import { NextResponse } from 'next/server'
import { db } from '@/lib/turso'
import { authorizedVipWorker, processVipInbox } from '@/lib/vip-inbox'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(request: Request) {
  if (!authorizedVipWorker(request.headers.get('authorization'), process.env.VIP_PROCESSOR_SECRET)) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
  const botId = process.env.TELEGRAM_BOT_TOKEN?.split(':')[0]
  if (!botId || !/^\d+$/.test(botId)) {
    return NextResponse.json({ error: 'Configuración incompleta' }, { status: 503 })
  }
  let body:any
  try { body=await readBoundedJson(request,16*1024) }
  catch(error){ return NextResponse.json({error:error instanceof HttpBodyError?error.code:'invalid_json'}, {status:error instanceof HttpBodyError?error.status:400}) }
  if (!Number.isSafeInteger(body?.inboxId) || body.inboxId <= 0) {
    return NextResponse.json({ error: 'inboxId inválido' }, { status: 400 })
  }
  try {
    return NextResponse.json(await processVipInbox(db, botId, body.inboxId))
  } catch {
    return NextResponse.json({ error: 'Error procesando pagos' }, { status: 503 })
  }
}