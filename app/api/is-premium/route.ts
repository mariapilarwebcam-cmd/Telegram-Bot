import { withPrivateRoute } from '@/lib/private-route'
// app/api/is-premium/route.ts
// Devuelve si el usuario ha comprado alguna vez (usado por shop).

import { NextResponse } from 'next/server'
import { getLastPurchase } from '@/lib/db-queries'

export const dynamic = 'force-dynamic'

async function bl12_GET(request: Request) {
  try {
    const tid = request.headers.get('x-telegram-id-validated')
    if (!tid) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    }

    const purchase = await getLastPurchase(tid)
    return NextResponse.json({ has_purchased: !!purchase })
  } catch (e: any) {
    console.error('[is-premium] error:')
    return NextResponse.json(
      { error: 'Error interno' },
      { status: 500 }
    )
  }
} 

export const GET=withPrivateRoute('read',bl12_GET)
