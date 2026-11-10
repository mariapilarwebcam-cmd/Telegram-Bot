// Confirmation storage only. No credit, receipt unlock, transaction ownership,
// administrator authorization or economic evidence is implemented here.
import type { Transaction } from '@libsql/client'

export type StarsReviewContext = {
  token: string
  receipt_id: number
  admin_id: string
  chat_id: string
  message_id: string
}
type Executor = Pick<Transaction, 'execute'>
type ReviewResult = 'applied' | 'duplicate'
const args = (c: StarsReviewContext) =>
  [c.token, c.receipt_id, c.admin_id, c.chat_id, c.message_id]
const match = 'token = ? AND receipt_id = ? AND admin_id = ? AND chat_id = ? AND message_id = ?'

export async function createStarsReviewConfirmation(executor: Executor, c: StarsReviewContext) {
  if (!/^[a-f0-9]{32}$/.test(c.token) || !Number.isSafeInteger(c.receipt_id) || c.receipt_id <= 0 ||
      !/^\d+$/.test(c.admin_id) || !/^-?\d+$/.test(c.chat_id) || !/^\d+$/.test(c.message_id)) {
    throw new Error('stars_confirmation_invalid_context')
  }
  await executor.execute({
    sql: `INSERT INTO stars_review_confirmations
      (token, receipt_id, admin_id, chat_id, message_id, expires_at)
      VALUES (?, ?, ?, ?, ?, datetime('now', '+5 minutes'))`, args: args(c),
  })
}

// Must be called inside the SAME write transaction as the eventual economic
// operation. No separate durable claim: a pre-transaction failure changes nothing.
// This checks confirmation permission only, NOT receipt/H3/H4/H5 eligibility.
export async function checkPendingStarsReview(tx: Transaction, c: StarsReviewContext) {
  const result = await tx.execute({
    sql: `SELECT token FROM stars_review_confirmations WHERE ${match}
      AND state = 'pending' AND expires_at > datetime('now')`, args: args(c),
  })
  if (result.rows.length !== 1) throw new Error('stars_confirmation_not_pending')
}

// Caller must already have proven applied OR duplicate using existing economic
// evidence. Never call this outside its economic/duplicate-closure transaction.
export async function completeStarsReview(tx: Transaction, c: StarsReviewContext, result: ReviewResult) {
  const consumed = await tx.execute({
    sql: `UPDATE stars_review_confirmations SET state = 'completed', result = ?, consumed_at = datetime('now')
      WHERE ${match} AND state = 'pending' AND expires_at > datetime('now') RETURNING token`,
    args: [result, ...args(c)],
  })
  if (consumed.rows.length !== 1) throw new Error('stars_confirmation_not_pending')
  await tx.execute({
    sql: `INSERT INTO stars_review_audit
      (confirmation_token, receipt_id, admin_id, chat_id, message_id, result) VALUES (?, ?, ?, ?, ?, ?)`,
    args: [...args(c), result],
  })
}

export type StarsReviewStoredResolution =
  | { state: 'completed'; result: ReviewResult }
  | { state: 'pending' | 'expired' | 'uncertain' | 'missing' }

// SELECT-only. A stored resolution is not by itself proof of benefit delivery:
// economic recovery must ALSO verify receipt, H3 and proveAppliedPurchase in the
// same read snapshot. An uncertain response never grants execution permission.
export async function readStarsReviewResolution(
  executor: Executor, c: StarsReviewContext, afterUncertainCommit = false
): Promise<StarsReviewStoredResolution> {
  const result = await executor.execute({
    sql: `SELECT c.state, c.result, c.expires_at > datetime('now') AS valid, a.result AS audit_result
      FROM stars_review_confirmations c LEFT JOIN stars_review_audit a
        ON a.confirmation_token = c.token AND a.receipt_id = c.receipt_id
        AND a.admin_id = c.admin_id AND a.chat_id = c.chat_id AND a.message_id = c.message_id
      WHERE c.token = ? AND c.receipt_id = ? AND c.admin_id = ? AND c.chat_id = ? AND c.message_id = ?`,
    args: args(c),
  })
  const row = result.rows[0]
  if (!row) return { state: 'missing' }
  if (row.state === 'completed') {
    if (row.result !== row.audit_result || !['applied', 'duplicate'].includes(String(row.result))) {
      return { state: 'uncertain' }
    }
    return { state: 'completed', result: row.result as ReviewResult }
  }
  if (afterUncertainCommit) return { state: 'uncertain' }
  return { state: row.valid === 1 ? 'pending' : 'expired' }
}