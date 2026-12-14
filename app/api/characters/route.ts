import { withPrivateRoute } from '@/lib/private-route'
// app/api/characters/route.ts
// GET /api/characters         → lista de personajes del usuario
// GET /api/characters?active=1 → solo el activo

import { NextResponse } from 'next/server'
import { getAllUserCharacters, getActiveCharacter, getLastConversationCharacter } from '@/lib/db-queries'

export const dynamic = 'force-dynamic'

async function bl12_GET(request: Request) {
  try {
    const tid = request.headers.get('x-telegram-id-validated')
    if (!tid) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    }

    const url = new URL(request.url)
    if (url.searchParams.get('recentConversation') === '1') {
      const recent = await getLastConversationCharacter(tid)
      return NextResponse.json({
        character: recent ?? await getActiveCharacter(tid),
        hasConversation: recent != null,
      })
    }

    const onlyActive = url.searchParams.get('active') === '1'

    if (onlyActive) {
      const character = await getActiveCharacter(tid)
      return NextResponse.json({ character })
    }

    const characters = await getAllUserCharacters(tid)
    return NextResponse.json({ characters })
  } catch (e: any) {
    console.error('[characters] error:')
    return NextResponse.json(
      { error: 'Error interno' },
      { status: 500 }
    )
  }
}
export const GET=withPrivateRoute('read',bl12_GET)
