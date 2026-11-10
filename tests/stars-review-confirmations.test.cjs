'use strict'
// Real module and real local SQLite. No credentials, .env, network or economic writes.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const vm = require('node:vm')
const ts = require('typescript')
const { createClient } = require('@libsql/client/sqlite3')
const root = path.resolve(__dirname, '..')
const moduleUnderTest = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'lib/stars-review-confirmations.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, { exports: moduleUnderTest.exports, require: id => assert.fail(`Unexpected import: ${id}`) })
const lib = moduleUnderTest.exports
const context = { token: 'a'.repeat(32), receipt_id: 1, admin_id: '42', chat_id: '-100', message_id: '7' }
async function setup(t) {
  const file = path.join(os.tmpdir(), `stars-confirmation-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.db`)
  const db = createClient({ url: `file:${file}` })
  t.after(async () => {
    db.close()
    await new Promise(resolve => setTimeout(resolve, 100))
    try { fs.rmSync(file, { force: true }) } catch (error) {
      if (!['EPERM', 'EBUSY'].includes(error.code)) throw error
      t.diagnostic(`Windows retained synthetic fixture: ${file}`)
    }
  })
  await db.executeMultiple('PRAGMA foreign_keys=ON; CREATE TABLE stars_payment_inbox (id INTEGER PRIMARY KEY); INSERT INTO stars_payment_inbox VALUES (1);')
  await db.executeMultiple(fs.readFileSync(path.join(root, 'migrations/011_stars_admin_review.sql'), 'utf8'))
  await lib.createStarsReviewConfirmation(db, context)
  return db
}
for (const result of ['applied', 'duplicate']) {
  test(`${result}: consumption and audit commit together; repeated confirmation cannot authorize`, async t => {
    const db = await setup(t)
    const tx = await db.transaction('write')
    try {
      await lib.checkPendingStarsReview(tx, context)
      await lib.completeStarsReview(tx, context, result)
      await tx.commit()
    } finally { tx.close() }
    const saved = await lib.readStarsReviewResolution(db, context, true)
    assert.equal(saved.state, 'completed')
    assert.equal(saved.result, result)
    const repeat = await db.transaction('write')
    try {
      await assert.rejects(lib.checkPendingStarsReview(repeat, context), /not_pending/)
      await assert.rejects(lib.completeStarsReview(repeat, context, result), /not_pending/)
    } finally { await repeat.rollback(); repeat.close() }
    assert.equal((await db.execute('SELECT count(*) AS n FROM stars_review_audit')).rows[0].n, 1)
  })
}
test('every context component is required for checking, reading and consumption', async t => {
  const db = await setup(t)
  for (const key of Object.keys(context)) {
    const changed = { ...context, [key]: key === 'receipt_id' ? 2 : 'wrong' }
    assert.equal((await lib.readStarsReviewResolution(db, changed)).state, 'missing')
    const tx = await db.transaction('write')
    try {
      await assert.rejects(lib.checkPendingStarsReview(tx, changed), /not_pending/)
      await assert.rejects(lib.completeStarsReview(tx, changed, 'applied'), /not_pending/)
    } finally { await tx.rollback(); tx.close() }
  }
})
test('audit failure rolls back consumption; uncertain read does not authorize or mutate', async t => {
  const db = await setup(t)
  await db.execute("CREATE TRIGGER fail_audit BEFORE INSERT ON stars_review_audit BEGIN SELECT RAISE(ABORT, 'synthetic'); END")
  const tx = await db.transaction('write')
  try { await assert.rejects(lib.completeStarsReview(tx, context, 'applied'), /synthetic/) }
  finally { await tx.rollback(); tx.close() }
  assert.equal((await lib.readStarsReviewResolution(db, context)).state, 'pending')
  assert.equal((await lib.readStarsReviewResolution(db, context, true)).state, 'uncertain')
  assert.equal((await db.execute('SELECT count(*) AS n FROM stars_review_audit')).rows[0].n, 0)
})
test('expired confirmation cannot be consumed; context is immutable', async t => {
  const db = await setup(t)
  await assert.rejects(db.execute("UPDATE stars_review_confirmations SET admin_id='99'"), /immutable/)
  const expired = { ...context, token: 'b'.repeat(32) }
  await db.execute({ sql: `INSERT INTO stars_review_confirmations
    (token,receipt_id,admin_id,chat_id,message_id,expires_at) VALUES (?,1,'42','-100','7',datetime('now','-1 minute'))`, args: [expired.token] })
  assert.equal((await lib.readStarsReviewResolution(db, expired)).state, 'expired')
  const tx = await db.transaction('write')
  try { await assert.rejects(lib.completeStarsReview(tx, expired, 'duplicate'), /not_pending/) }
  finally { await tx.rollback(); tx.close() }
})