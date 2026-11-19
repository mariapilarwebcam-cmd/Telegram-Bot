import { withPrivateRoute } from '@/lib/private-route'
// app/api/gacha/spin/route.ts
import { NextResponse } from 'next/server'
import { db, execute } from '@/lib/turso'
import { ensureUser, insertGemTransaction } from '@/lib/db-queries'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { awardGacha, GachaRewardError } from '@/lib/gacha-rewards'

async function bl12_POST(request: Request) {
  let tid: string

  try {
    const authentication = await authenticateTelegramRequest(request)

    if (authentication.ok === false) {
      return NextResponse.json(
        { error: authentication.error },
        { status: authentication.status }
      )
    }

    tid = authentication.telegramId
  } catch {
    return NextResponse.json(
      { error: 'Error interno del servidor' },
      { status: 500 }
    )
  }

  try {
    const user = await ensureUser(tid)
    if (!user) return NextResponse.json({ error: 'Error cargando cuenta' }, { status: 500 })

    const tx = await db.transaction('write')

    try {
      const reward = await awardGacha(tx,tid,user)
      await tx.commit()
      return NextResponse.json(reward.result)

    } catch (txError) {
      await tx.rollback().catch(() => {})
      if (txError instanceof GachaRewardError) return NextResponse.json({ error:'insufficient_gems', message:'Necesitas 50 gemas compradas.' },{status:402})
      throw txError
    }
  } catch (error: any) {
    console.error('[gacha/spin] error:', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export const POST=withPrivateRoute('spin',bl12_POST)
