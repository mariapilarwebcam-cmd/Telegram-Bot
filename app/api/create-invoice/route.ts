import { withPrivateRoute } from '@/lib/private-route'
// app/api/create-invoice/route.ts

import { NextResponse } from 'next/server'
import { getLastPurchase, createStarsInvoice } from '@/lib/db-queries'
import { randomBytes } from 'crypto'
import { resolveStarPurchase } from '@/lib/gem-payments'
import {
  STAR_PACKAGES,
  MESSAGE_PACKAGES,
  HYBRID_PACKAGES,
  getFinalGems,
  getFinalStarMessages, // ✅ FIX #1: Importamos el helper
} from '@/lib/constants'

async function bl12_POST(request: Request) {
  try {
    const tid = request.headers.get('x-telegram-id-validated')
    if (!tid) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    }

    const body = await request.json().catch(() => ({}))
    const { package_id, package_type } = body

    const isMessages = package_type === 'messages'
    const isHybrid = package_type === 'hybrid'
    const activePackages = isHybrid ? HYBRID_PACKAGES : (isMessages ? MESSAGE_PACKAGES : STAR_PACKAGES)

    // ✅ FIX #2: Validar que package_id sea un número entero
    if (
      typeof package_id !== 'number' ||
      !Number.isInteger(package_id) ||
      package_id >= activePackages.length ||
      package_id < 0
    ) {
      return NextResponse.json({ error: 'Paquete no válido' }, { status: 400 })
    }

    const pkg = activePackages[package_id]

    // Validar first_time_only (getLastPurchase ya incluye suscripciones VIP)
    if ((pkg as any).first_time_only) {
      const purchase = await getLastPurchase(tid)
      if (purchase) {
        return NextResponse.json(
          { error: 'Paquete no disponible' },
          { status: 400 }
        )
      }
    }

    let title = ''
    let description = ''
    let payload = ''
    let label = 'Gems'

    if (isHybrid) {
      title = `${(pkg as any).stars_final_gems} Gems + ${(pkg as any).stars_final_messages} Messages`
      description = `${(pkg as any).stars_final_gems} gems and ${(pkg as any).stars_final_messages} messages for chatting`
      payload = `hybrid_purchase_${package_id}`
      label = 'Hybrid Pack'
    } else if (isMessages) {
      // ✅ FIX #1: Aplicamos el bono del 5% de Stars a los mensajes
      const finalAmount = getFinalStarMessages(pkg as any)
      title = `${finalAmount} Messages`
      description = `${finalAmount} messages for chatting (includes star bonus)`
      payload = `message_purchase_${package_id}`
      label = 'Messages'
    } else {
      const finalAmount = getFinalGems(pkg as any)
      title = `${finalAmount} Gems`
      description = `${finalAmount} gems${(pkg as any).bonus > 0 ? ` (+${(pkg as any).bonus}% bonus)` : ''}`
      payload = `gem_purchase_${package_id}`
      label = 'Gems'
    }

    if (!process.env.TELEGRAM_BOT_TOKEN) {
      return NextResponse.json({ error: 'Configuración incompleta' }, { status: 500 })
    }

    const botId = process.env.TELEGRAM_BOT_TOKEN.split(':')[0]
    if (!/^\d+$/.test(botId)) {
      return NextResponse.json({ error: 'Configuración incompleta' }, { status: 500 })
    }
    const resolved = resolveStarPurchase({ invoice_payload: payload, currency: 'XTR', total_amount: pkg.stars })
    if (!resolved.ok) return NextResponse.json({ error: 'Paquete no válido' }, { status: 400 })
    const invoice = await createStarsInvoice({
      invoice_payload: `stars_v1_${randomBytes(16).toString('hex')}`,
      bot_id: botId, telegram_id: tid, package_index: package_id, plan: resolved.plan,
    })

    const response = await fetch(
      `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/createInvoiceLink`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          description,
          payload: invoice.invoice_payload,
          currency: invoice.currency,
          prices: [{ label, amount: invoice.total_amount }],
        }),
      }
    )

    const data = await response.json()

    if (!data.ok) {
      console.error('[create-invoice] Telegram error:', data)
      return NextResponse.json(
        { error: 'Error creando factura' },
        { status: 500 }
      )
    }

    return NextResponse.json({ invoice_link: data.result, reference: invoice.invoice_payload })
  } catch (error: any) {
    console.error('Error creando invoice:', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export const POST=withPrivateRoute('purchase',bl12_POST)
