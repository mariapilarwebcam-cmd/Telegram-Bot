import type { Client } from '@libsql/client'
import { POST as processStarsPayment } from '../app/api/bot/gem-payments/route'
import { validateStarsInvoice } from './gem-payments'
import type { StarsInvoice } from './db-queries'

export interface StarsPaymentRecoveryOptions {
  limit?: number
  budgetMs?: number
  itemTimeoutMs?: number
  /** Backend injection seam; never populate from an HTTP body. */
  processor?: (request: Request) => Promise<Response>
}
export interface StarsPaymentRecoverySummary {
  processed: number
  applied: number
  duplicate: number
  deferred: number
  review_required: number
  skipped: number
  errors: number
  truncated: boolean
}
type RecoveryDb = Pick<Client, 'execute'>
const eligible = "bot_id = ? AND identity_conflict = 0 AND status IN ('pending','uncertain')"
const due = '(next_attempt_at IS NULL OR next_attempt_at <= CURRENT_TIMESTAMP)'
const LEASE_SECONDS = 120

/** Scheduling metadata only. Credit, invoice binding and evidence belong to the
 * ordinary processor. A lease never permits reopening review_required/applied.
 * Timed-out processors can finish later; their economic transaction remains the
 * authority, and every scheduler write is fenced by attempt + lease + status.
 */
export async function runStarsPaymentRecovery(
  db: RecoveryDb, botId: string, options: StarsPaymentRecoveryOptions = {}
): Promise<StarsPaymentRecoverySummary> {
  const limit = options.limit ?? 5, budgetMs = options.budgetMs ?? 25000
  const itemTimeoutMs = options.itemTimeoutMs ?? 8000
  if (!/^\d+$/.test(botId) || !Number.isInteger(limit) || limit < 1 || limit > 10 ||
      !Number.isInteger(budgetMs) || budgetMs < 1 || budgetMs > 25000 ||
      !Number.isInteger(itemTimeoutMs) || itemTimeoutMs < 1 || itemTimeoutMs > 10000) {
    throw new Error('invalid_stars_recovery_options')
  }
  const secret = process.env.GEM_PROCESSOR_SECRET
  if (!secret || process.env.TELEGRAM_BOT_TOKEN?.split(':')[0] !== botId) {
    throw new Error('stars_recovery_not_configured')
  }
  const processor = options.processor ?? processStarsPayment
  const summary: StarsPaymentRecoverySummary = { processed: 0, applied: 0, duplicate: 0,
    deferred: 0, review_required: 0, skipped: 0, errors: 0, truncated: false }
  const deadline = Date.now() + budgetMs
  const candidates = await db.execute({ sql: `SELECT id FROM stars_payment_inbox
    WHERE ${eligible} AND ${due} ORDER BY id LIMIT ?`, args: [botId, limit] })
  for (const candidate of candidates.rows) {
    if (Date.now() >= deadline) { summary.truncated = true; break }
    const claim = await db.execute({ sql: `UPDATE stars_payment_inbox SET
      attempt_count = attempt_count + 1, next_attempt_at = datetime('now', '+${LEASE_SECONDS} seconds'),
      updated_at = CURRENT_TIMESTAMP WHERE id = ? AND ${eligible} AND ${due}
      RETURNING id, attempt_count, next_attempt_at`, args: [candidate.id, botId] })
    if (claim.rows.length !== 1) { summary.skipped++; continue }
    const owner = claim.rows[0]
    summary.processed++
    const fenceArgs = [owner.id, botId, owner.attempt_count, owner.next_attempt_at]
    const fence = `id = ? AND ${eligible} AND attempt_count = ? AND next_attempt_at = ?`
    // No status is reset on timeout, commit uncertainty or a stale worker.
    const finish = async (review: boolean, reason: string, keepLease = false) => {
      const delay = Math.min(3600, 60 * 2 ** Math.min(Number(owner.attempt_count) - 1, 6))
      await db.execute({ sql: `UPDATE stars_payment_inbox SET
        status = ${review ? "'review_required'" : 'status'}, last_error_code = ?,
        next_attempt_at = ${review ? 'NULL' : keepLease ? 'next_attempt_at' : "datetime('now', '+' || ? || ' seconds')"},
        updated_at = CURRENT_TIMESTAMP WHERE ${fence} AND next_attempt_at > CURRENT_TIMESTAMP`,
        args: [reason, ...(!review && !keepLease ? [delay] : []), ...fenceArgs] })
    }
    let timedOut = false
    try {

      const current = await db.execute({ sql: `SELECT * FROM stars_payment_inbox WHERE ${fence}
        AND next_attempt_at > CURRENT_TIMESTAMP`, args: fenceArgs })
      if (current.rows.length !== 1) { summary.skipped++; continue }
      const receipt = current.rows[0]
      const invoices = await db.execute({ sql: 'SELECT * FROM stars_invoices WHERE invoice_payload = ?',
        args: [receipt.invoice_payload] })
      const valid = validateStarsInvoice((invoices.rows[0] as unknown as StarsInvoice) ?? null, {
        invoice_payload: receipt.invoice_payload, telegram_id: receipt.telegram_id,
        telegram_charge_id: receipt.telegram_charge_id, currency: receipt.currency,
        total_amount: receipt.total_amount,
      }, botId)
      if (!valid.ok) {
        await finish(true, 'recovery_invoice_invalid'); summary.review_required++; continue
      }
      if (Date.now() >= deadline) {
        summary.truncated = true; await finish(false, 'recovery_budget_exhausted'); summary.deferred++; break
      }
      // Recheck ownership/status after the invoice read. The core repeats all
      // invoice/receipt checks under its own economic write lock.
      const fresh = await db.execute({ sql: `SELECT id FROM stars_payment_inbox WHERE ${fence}
        AND next_attempt_at > CURRENT_TIMESTAMP`, args: fenceArgs })
      if (fresh.rows.length !== 1) { summary.skipped++; continue }
      if (Date.now() >= deadline) {
        summary.truncated = true; await finish(false, 'recovery_budget_exhausted'); summary.deferred++; break
      }
      const request = new Request('https://internal.invalid/api/bot/gem-payments', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
        body: JSON.stringify({ provider: 'stars', telegram_id: receipt.telegram_id,
          telegram_charge_id: receipt.telegram_charge_id, invoice_payload: receipt.invoice_payload,
          currency: receipt.currency, total_amount: receipt.total_amount }),
      })
      let timer: ReturnType<typeof setTimeout> | undefined
      let response: Response, body: { status?: string; reason?: string }
      try {
        const result = await Promise.race([
          (async () => { const response = await processor(request)
            return { response, body: await response.json() as { status?: string; reason?: string } } })(),
          new Promise<never>((_, reject) => { timer = setTimeout(() => {
            timedOut = true; reject(new Error('stars_recovery_timeout'))
          }, Math.min(itemTimeoutMs, deadline - Date.now())) }),
        ])
        response = result.response; body = result.body
      } finally { if (timer !== undefined) clearTimeout(timer) }
      // Persisted state wins over the HTTP answer, including a lost commit reply.
      const after = await db.execute({ sql: 'SELECT status FROM stars_payment_inbox WHERE id = ? AND bot_id = ?',
        args: [owner.id, botId] })
      if (after.rows[0]?.status === 'applied') {
        if (body.status === 'duplicate') summary.duplicate++; else summary.applied++
      } else if (after.rows[0]?.status === 'review_required') summary.review_required++
      else if (response.status === 400 || response.status === 404 || response.status === 409 ||
          ['rejected', 'conflict', 'review_required'].includes(String(body.status))) {
        await finish(true, 'recovery_processor_blocked'); summary.review_required++
      } else {
        await finish(false, 'recovery_processor_unconfirmed'); summary.deferred++
      }
    } catch {
      // Do not expose arbitrary error messages, charge IDs or credentials.
      summary.errors++
      try { await finish(false, timedOut ? 'recovery_timeout' : 'recovery_unavailable', timedOut) }
      catch { /* Lease expires independently; no blind retry or unlock. */ }
      summary.deferred++
    }
  }
  return summary
}
