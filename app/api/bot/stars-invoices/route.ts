import { readBoundedJson, HttpBodyError } from '@/lib/request-body'
import { randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { createStarsInvoice, getLastPurchase, getStarsInvoice } from '@/lib/db-queries'
import { STAR_PACKAGES, MESSAGE_PACKAGES, HYBRID_PACKAGES } from '@/lib/constants'
import { authorizedGemWorker, resolveStarPurchase, validateStarsInvoice } from '@/lib/gem-payments'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const secret = process.env.GEM_PROCESSOR_SECRET
  if (!secret) return NextResponse.json({ ok: false }, { status: 503 })
  if (!authorizedGemWorker(request.headers.get('authorization'), secret)) {
    return NextResponse.json({ ok: false }, { status: 401 })
  }
  let body:any
  try { body=await readBoundedJson(request,16*1024) }
  catch(error){ return NextResponse.json({error:error instanceof HttpBodyError?error.code:'invalid_json'}, {status:error instanceof HttpBodyError?error.status:400}) }
  const botId = process.env.TELEGRAM_BOT_TOKEN?.split(':')[0]
  if (!botId || !/^\d+$/.test(botId)) return NextResponse.json({ ok: false }, { status: 503 })
  if (!body || typeof body.telegram_id !== 'string' || !/^\d{1,32}$/.test(body.telegram_id) || body.bot_id !== botId) {
    return NextResponse.json({ ok: false, reason: 'invalid_identity' }, { status: 400 })
  }
  try {
    if (body.action === 'validate') {
      if (typeof body.invoice_payload !== 'string' || !/^stars_v1_[a-f0-9]{32}$/.test(body.invoice_payload)) {
        return NextResponse.json({ ok: false, reason: 'invalid_payload' }, { status: 400 })
      }
      const invoice = await getStarsInvoice(body.invoice_payload)
      // Never accept a caller-supplied charge during precheckout.
      const result = validateStarsInvoice(invoice, { invoice_payload: body.invoice_payload,
        telegram_id: body.telegram_id, currency: body.currency, total_amount: body.total_amount }, botId)
      return NextResponse.json(result.ok ? { ok: true } : { ok: false, reason: result.reason },
        { status: result.ok ? 200 : 400 })
    }
    if (body.action !== 'prepare' || !['gems', 'messages', 'hybrid'].includes(body.package_type) ||
        !Number.isSafeInteger(body.package_index) || body.package_index < 0) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }
    const catalogue = body.package_type === 'hybrid' ? HYBRID_PACKAGES : body.package_type === 'messages' ? MESSAGE_PACKAGES : STAR_PACKAGES
    const pkg = catalogue[body.package_index]
    if (!pkg || ((pkg as any).first_time_only && await getLastPurchase(body.telegram_id))) {
      return NextResponse.json({ ok: false, reason: 'invalid_package' }, { status: 400 })
    }
    const prefix = body.package_type === 'gems' ? 'gem' : body.package_type === 'messages' ? 'message' : 'hybrid'
    const resolved = resolveStarPurchase({ invoice_payload: `${prefix}_purchase_${body.package_index}`,
      currency: 'XTR', total_amount: pkg.stars })
    if (!resolved.ok) return NextResponse.json({ ok: false }, { status: 400 })
    const invoice = await createStarsInvoice({ invoice_payload: `stars_v1_${randomBytes(16).toString('hex')}`,
      bot_id: botId, telegram_id: body.telegram_id, package_index: body.package_index, plan: resolved.plan })
    return NextResponse.json({ ok: true, invoice_payload: invoice.invoice_payload,
      currency: invoice.currency, total_amount: invoice.total_amount, plan: JSON.parse(invoice.plan_json) })
  } catch {
    return NextResponse.json({ ok: false, reason: 'invoice_unavailable' }, { status: 503 })
  }
}