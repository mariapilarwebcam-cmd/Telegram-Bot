import { readBoundedJson, HttpBodyError } from '@/lib/request-body'
import { randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { authorizedGemWorker } from '@/lib/gem-payments'
import { db } from '@/lib/turso'
import { applyGemPurchaseAtomic, inspectStarsReview, recoverStarsReviewResult, GemPurchaseTransactionError } from '@/lib/db-queries'
import { createStarsReviewConfirmation, checkPendingStarsReview, readStarsReviewResolution, type StarsReviewContext } from '@/lib/stars-review-confirmations'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const json = (body: object, status = 200) => NextResponse.json(body, { status })
const id = (v: unknown): v is string => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v)
const blocked = (reason: string) => json({ status: 'blocked', reason }, 409)

export async function POST(request: Request) {
  const secret = process.env.STARS_REVIEW_SECRET
  if (!secret) return json({ status: 'unavailable' }, 503)
  if (!authorizedGemWorker(request.headers.get('authorization'), secret)) return json({ status: 'unauthorized' }, 401)
  const admins = process.env.STARS_REVIEW_ADMIN_IDS?.split(',').map(s => s.trim())
  const chat = process.env.ADMIN_CHAT_ID
  const supportBot = process.env.SUPPORT_BOT_TOKEN?.split(':')[0]
  const botId = process.env.TELEGRAM_BOT_TOKEN?.split(':')[0]
  let validUrl = false
  try {
    const url = new URL(process.env.STARS_REVIEW_URL || '')
    validUrl = url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash &&
      url.pathname === '/api/bot/stars-review'
  } catch { /* Invalid review configuration disables this endpoint only. */ }
  if (!validUrl || !admins?.length || admins.some(s => !id(s)) || !chat || !/^-?[1-9]\d{0,19}$/.test(chat) ||
      !id(supportBot) || !id(botId)) return json({ status: 'unavailable' }, 503)
  let b:any
  try { b=await readBoundedJson(request,16*1024) }
  catch(error){ return NextResponse.json({error:error instanceof HttpBodyError?error.code:'invalid_json'}, {status:error instanceof HttpBodyError?error.status:400}) }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return json({ status: 'blocked', reason: 'invalid_body' }, 400)
  if (!id(b.admin_id) || !admins.includes(b.admin_id) || b.chat_id !== chat ||
      !id(b.message_id) || b.message_bot_id !== supportBot) return json({ status: 'unauthorized' }, 403)
  const selector = b.action === 'preview' ? 'receipt_id' : b.action === 'confirm' ? 'token' :
    b.token !== undefined ? 'token' : 'receipt_id'
  const allowed = ['action', 'admin_id', 'chat_id', 'message_id', 'message_bot_id', selector]
  if (!['preview', 'confirm', 'status'].includes(b.action) || Object.keys(b).some(k => !allowed.includes(k)) ||
      (selector === 'token' ? typeof b.token !== 'string' || !/^[a-f0-9]{32}$/.test(b.token) :
        !Number.isSafeInteger(b.receipt_id) || b.receipt_id <= 0)) {
    return json({ status: 'blocked', reason: 'invalid_body' }, 400)
  }
  let executing = false
  try {
    if (selector === 'receipt_id') {
      const inspected = await inspectStarsReview(b.receipt_id, botId)
      if (inspected.status === 'missing') return json({ status: 'missing' }, 404)
      const diagnosis = { status: inspected.status, payment: inspected.payment,
        reason: inspected.status === 'blocked' ? inspected.reason : undefined,
        benefits: inspected.status === 'eligible' ? inspected.benefits : undefined }
      if (b.action === 'status') return json({ ...diagnosis, scope: 'receipt' })
      if (inspected.status !== 'eligible') return json(diagnosis, 409)
      const review = { token: randomBytes(16).toString('hex'), receipt_id: b.receipt_id,
        admin_id: b.admin_id, chat_id: chat, message_id: b.message_id }
      await createStarsReviewConfirmation(db, review)
      return json({ ...diagnosis, status: 'preview', token: review.token, expires_in: 300 })
    }
    const found = await db.execute({ sql: `SELECT receipt_id FROM stars_review_confirmations
      WHERE token = ? AND admin_id = ? AND chat_id = ? AND message_id = ?`,
      args: [b.token, b.admin_id, chat, b.message_id] })
    if (found.rows.length !== 1) return blocked('confirmation_missing')
    const review: StarsReviewContext = { token: b.token, receipt_id: Number(found.rows[0].receipt_id),
      admin_id: b.admin_id, chat_id: chat, message_id: b.message_id }
    const resolution = await readStarsReviewResolution(db, review)
    // Completion takes precedence over expiry, and recovery never credits.
    if (resolution.state === 'completed') return json(await recoverStarsReviewResult(review, botId))
    if (b.action === 'status') {
      const inspected = await inspectStarsReview(review.receipt_id, botId)
      return json({ status: 'unconfirmed', confirmation_state: resolution.state,
        diagnosis: inspected.status, reason: inspected.status === 'blocked' ? inspected.reason : undefined,
        payment: 'payment' in inspected ? inspected.payment : undefined })
    }
    if (resolution.state !== 'pending') return blocked('confirmation_not_pending')
    const inspected = await inspectStarsReview(review.receipt_id, botId)
    if (inspected.status !== 'eligible') return blocked(inspected.status === 'blocked' ? inspected.reason : 'receipt_missing')
    // Explicit preflight expiry check; the economic transaction repeats it.
    const preflight = await db.transaction('read')
    try { await checkPendingStarsReview(preflight, review) } finally { preflight.close() }
    executing = true
    const outcome = await applyGemPurchaseAtomic(inspected.input, review)
    if (outcome.status === 'applied' || outcome.status === 'duplicate') return json(outcome)
    return blocked(outcome.status)
  } catch (error) {
    if (error instanceof GemPurchaseTransactionError &&
        !/uncertain|rollback_failed|evidence_insufficient/.test(error.message)) return blocked(error.message)
    if (error instanceof Error && error.message === 'stars_confirmation_not_pending') return blocked(error.message)
    if (executing) return json({ status: 'uncertain', phase: 'confirm', reason: 'result_not_confirmed' }, 503)
    return json({ status: 'unavailable', phase: b.action, reason: 'query_not_confirmed' }, 503)
  }
}