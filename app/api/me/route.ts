import { withPrivateRoute } from '@/lib/private-route'
// app/api/me/route.ts
// Endpoint usado por UserContext para cargar al usuario.

import { NextResponse } from 'next/server'
import { ensureUser } from '@/lib/db-queries'
import { db } from '@/lib/turso'
import { recordProactiveActivity } from '@/lib/proactive-activity'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { onboardingState } from '@/lib/onboarding-state'

export const dynamic = 'force-dynamic'

async function bl12_GET(request: Request) {
  let tid: string
  let profile: {first_name:string;username:string|null;language:string}

  try {
    const authentication = await authenticateTelegramRequest(request)

    if (authentication.ok === false) {
      return NextResponse.json(
        { error: authentication.error },
        { status: authentication.status }
      )
    }

    tid = authentication.telegramId
    profile={first_name:authentication.data.user.first_name,username:authentication.data.user.username??null,language:authentication.data.user.language_code==='en'?'en':'es'}
  } catch {
    return NextResponse.json(
      { error: 'Error interno del servidor' },
      { status: 500 }
    )
  }

  try {
    // ensureUser lee el user; si no existe lo crea
    const user = await ensureUser(tid,profile)

    if (!user) {
      return NextResponse.json({ error: 'No se pudo cargar la cuenta' }, { status: 500 })
    }

    if (request.headers.get('x-mini-app-visible') === '1' && onboardingState(user).complete) {
      await recordProactiveActivity(db,tid,60).catch(()=>{})
    }
    return NextResponse.json({ user })
  } catch (e: any) {
    console.error('[me] error:')
    return NextResponse.json(
      { error: 'Error interno' },
      { status: 500 }
    )
  }
}
export const GET=withPrivateRoute('read',bl12_GET,'registration')
