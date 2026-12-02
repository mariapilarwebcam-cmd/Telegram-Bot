import {withCronMonitoring} from '@/lib/cron-monitor'
import { NextResponse } from 'next/server'
import { db } from '@/lib/turso'
import { authorizedVipWorker, processVipInbox } from '@/lib/vip-inbox'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export const GET=withCronMonitoring('vip-payments',async(request,report)=>{
  if (!authorizedVipWorker(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
  const botId = process.env.TELEGRAM_BOT_TOKEN?.split(':')[0]
  if (!botId || !/^\d+$/.test(botId)) {
    return NextResponse.json({ error: 'Configuración incompleta' }, { status: 503 })
  }
  try {
    const result=await processVipInbox(db, botId)
    report(result.retry===0&&result.review_required===0)
    return NextResponse.json(result)
  } catch {
    return NextResponse.json({ error: 'Error procesando pagos' }, { status: 503 })
  }
})
