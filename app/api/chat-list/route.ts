import { withPrivateRoute } from '@/lib/private-route'
// app/api/chat-list/route.ts
// Lista de personajes del usuario + preview del último mensaje + contador.
// Usado por app/chats/page.tsx

import { NextResponse } from 'next/server'
import { getChatListData } from '@/lib/db-queries'

export const dynamic = 'force-dynamic'

async function bl12_GET(request: Request) {
  try {
    const tid = request.headers.get('x-telegram-id-validated')
    if (!tid) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    }

    const chats = await getChatListData(tid)

    return NextResponse.json({ chats })
  } catch (e: any) {
    console.error('[chat-list] error:')
    return NextResponse.json(
      { error: 'Error interno' },
      { status: 500 }
    )
  }
}
export const GET=withPrivateRoute('read',bl12_GET)
