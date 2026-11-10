'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const fixture = { exports: {} }
const source = fs.readFileSync(path.join(__dirname, 'stars-inbox.test.cjs'), 'utf8')
vm.runInNewContext(source.slice(0, source.indexOf("test('H5 concurrent")) +
  '\nmodule.exports={setup,loadDbQueries,GEMS_PLAN,MESSAGES_PLAN,HYBRID_PLAN}',
  { require, module: fixture, __dirname, process, console, Buffer, setTimeout })
const { setup, loadDbQueries, GEMS_PLAN, MESSAGES_PLAN, HYBRID_PLAN } = fixture.exports
async function prepare(t, plan = GEMS_PLAN) {
  const f = await setup(t)
  await f.db.executeMultiple(fs.readFileSync(path.join(__dirname, '../migrations/011_stars_admin_review.sql'), 'utf8'))
  if (plan.stars_amount !== f.facts.total_amount) {
    await f.db.execute('DELETE FROM stars_payment_inbox')
    f.facts.total_amount = plan.stars_amount
    await f.db.execute({ sql: `INSERT INTO stars_payment_inbox
      (bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount) VALUES ('999',?,?,?,?,?)`,
      args: [f.facts.telegram_charge_id, '123', f.facts.invoice_payload, 'XTR', plan.stars_amount] })
  }
  const receipt = await f.lib.prepareStarsReceipt('999', f.facts, plan)
  await f.db.execute("UPDATE stars_payment_inbox SET status='review_required'")
  const review = { token: 'a'.repeat(32), receipt_id: receipt.id, admin_id: '42', chat_id: '-100', message_id: '7' }
  const confirmation = async (c = review) => f.db.execute({
    sql: `INSERT INTO stars_review_confirmations (token,receipt_id,admin_id,chat_id,message_id,expires_at)
      VALUES (?,?,?,?,?,datetime('now','+5 minutes'))`,
    args: [c.token,c.receipt_id,c.admin_id,c.chat_id,c.message_id],
  })
  await confirmation()
  return { ...f, receipt, review, confirmation,
    input: { telegram_id: '123', telegram_charge_id: 'charge', is_first_purchase: true, plan, stars_receipt: receipt } }
}
async function counts(db) {
  const value = async sql => (await db.execute(sql)).rows[0]
  return { balance: await value("SELECT gems,purchased_gems,bonus_gems FROM users WHERE telegram_id='123'"),
    purchases: (await value('SELECT count(*) n FROM star_purchases')).n,
    audits: (await value('SELECT count(*) n FROM stars_review_audit')).n,
    receipt: (await value('SELECT status FROM stars_payment_inbox')).status }
}
for (const plan of [GEMS_PLAN, MESSAGES_PLAN, HYBRID_PLAN]) {
  test(`${plan.type}: closes review, consumes/audits atomically and repeat retains original result`, async t => {
    const f = await prepare(t, plan)
    assert.equal((await f.lib.applyGemPurchaseAtomic(f.input, f.review)).status, 'applied')
    const before = await counts(f.db)
    assert.equal(before.receipt, 'applied')
    assert.equal(before.audits, 1)
    const repeat = await f.lib.applyGemPurchaseAtomic(f.input, f.review)
    assert.equal(repeat.status, 'duplicate')
    assert.equal(repeat.confirmation_result, 'applied')
    assert.deepEqual(await counts(f.db), before)
  })
}
test('historical gems duplicate closes review without new delivery; retains duplicate result', async t => {
  const f = await prepare(t)
  await f.db.execute({ sql: `INSERT INTO star_purchases
    (telegram_id,stars_amount,gems_amount,telegram_charge_id,payment_method,status) VALUES ('123',?,?,'charge','gems','applied')`,
    args: [GEMS_PLAN.stars_amount,GEMS_PLAN.gems_amount] })
  await f.db.execute({ sql: `INSERT INTO gem_transactions (telegram_id,amount,transaction_type,charge_id)
    VALUES ('123',?,'purchase','charge')`, args: [GEMS_PLAN.ledger.amount] })
  const result = await f.lib.applyGemPurchaseAtomic(f.input, f.review)
  assert.equal(result.confirmation_result, 'duplicate')
  assert.equal((await counts(f.db)).balance.gems, 0)
  assert.equal((await counts(f.db)).receipt, 'applied')
  assert.equal((await f.lib.recoverStarsReviewResult(f.review, '999')).confirmation_result, 'duplicate')
})
for (const failure of ['audit', 'close', 'h5', 'identity', 'invoice', 'messages']) {
  test(`${failure}: blocks or rolls back receipt, benefits, confirmation and audit`, async t => {
    const f = await prepare(t, failure === 'h5' ? { ...GEMS_PLAN, first_time_only: true } :
      failure === 'messages' ? MESSAGES_PLAN : GEMS_PLAN)
    if (failure === 'audit') await f.db.execute("CREATE TRIGGER fail_review BEFORE INSERT ON stars_review_audit BEGIN SELECT RAISE(ABORT,'fail'); END")
    if (failure === 'close') await f.db.execute("CREATE TRIGGER fail_review BEFORE UPDATE OF status ON stars_payment_inbox WHEN NEW.status='applied' BEGIN SELECT RAISE(ABORT,'fail'); END")
    if (failure === 'h5') await f.db.execute("INSERT INTO subscriptions (telegram_id) VALUES ('123')")
    if (failure === 'identity') await f.db.execute('UPDATE stars_payment_inbox SET identity_conflict=1')
    if (failure === 'invoice') await f.db.execute("UPDATE stars_invoices SET consuming_charge_id='other'")
    if (failure === 'messages') await f.db.execute({ sql: `INSERT INTO star_purchases
      (telegram_id,stars_amount,gems_amount,telegram_charge_id,payment_method,status) VALUES ('123',?,0,'charge','messages','applied')`, args: [MESSAGES_PLAN.stars_amount] })
    const before = await counts(f.db)
    await assert.rejects(f.lib.applyGemPurchaseAtomic(f.input, f.review))
    assert.deepEqual(await counts(f.db), before)
    assert.equal((await f.db.execute('SELECT state FROM stars_review_confirmations')).rows[0].state, 'pending')
  })
}
for (const kind of ['same', 'admins', 'webhook']) {
  test(`${kind}: two connections deliver once`, async t => {
    const f = await prepare(t)
    const otherConnection = f.open()
    const other = loadDbQueries(otherConnection).lib
    const second = { ...f.review, token: 'b'.repeat(32), admin_id: '43' }
    if (kind === 'admins') await f.confirmation(second)
    if (kind === 'webhook') await f.db.execute("UPDATE stars_payment_inbox SET status='uncertain'")
    const results = await Promise.allSettled([
      f.lib.applyGemPurchaseAtomic(f.input, f.review),
      other.applyGemPurchaseAtomic(f.input, kind === 'same' ? f.review : kind === 'admins' ? second : undefined),
    ])
    assert.ok(results.some(r => r.status === 'fulfilled'))
    assert.equal((await counts(f.db)).purchases, 1)
    assert.equal((await counts(f.db)).balance.gems, GEMS_PLAN.credit_gems)
    await f.lib.applyGemPurchaseAtomic(f.input, f.review)
    if (kind === 'admins') {
      // A failed local BEGIN can retain a native statement on that connection.
      // Model a later explicit request with a fresh connection, not a retry of
      // an uncertain economic execution. Delivery is already proven above.
      otherConnection.close()
      await loadDbQueries(f.open()).lib.applyGemPurchaseAtomic(f.input, second)
    }
    assert.equal((await counts(f.db)).audits, kind === 'admins' ? 2 : 1)
  })
}
for (const persisted of [true, false]) {
  test(`uncertain commit persisted=${persisted}: recovery reads only; never retries credit`, async t => {
    const f = await prepare(t)
    let writes = 0
    const wrapped = { transaction: async mode => {
      const tx = await f.db.transaction(mode)
      if (mode !== 'write') return tx
      writes++
      return { execute: x => tx.execute(x), rollback: () => tx.rollback(), close: () => tx.close(),
        commit: async () => { if (persisted) await tx.commit(); throw Error('lost commit response') } }
    } }
    const lib = loadDbQueries(wrapped).lib
    if (persisted) {
      const result = await lib.applyGemPurchaseAtomic(f.input, f.review)
      assert.equal(result.status, 'duplicate')
      assert.equal(result.confirmation_result, 'applied')
    } else await assert.rejects(lib.applyGemPurchaseAtomic(f.input, f.review), /commit_uncertain/)
    assert.equal(writes, 1)
    assert.equal((await counts(f.db)).balance.gems, persisted ? GEMS_PLAN.credit_gems : 0)
    if (!persisted) {
      await assert.rejects(lib.recoverStarsReviewResult(f.review, '999'), /uncertain/)
      assert.equal(writes, 1)
      assert.equal((await counts(f.db)).receipt, 'review_required')
    }
  })
}

test('H5 exclusive offer ignores its own provisional charge', async t => {
  const f = await prepare(t, { ...GEMS_PLAN, first_time_only: true })
  assert.equal((await f.lib.applyGemPurchaseAtomic(f.input, f.review)).status, 'applied')
  assert.equal((await counts(f.db)).purchases, 1)
})

test('server snapshot wins over untrusted caller terms', async t => {
  const f = await prepare(t)
  const poisoned = { ...f.input, plan: { ...GEMS_PLAN, credit_gems: 999999 },
    stars_receipt: { ...f.receipt, plan_json: '{"credit_gems":999999}' } }
  assert.equal((await f.lib.applyGemPurchaseAtomic(poisoned, f.review)).status, 'applied')
  assert.equal((await counts(f.db)).balance.gems, GEMS_PLAN.credit_gems)
})

test('commission resolution and economic writes match the normal processor', async t => {
  const normal = await prepare(t)
  const admin = await prepare(t)
  for (const f of [normal, admin]) {
    await f.db.execute("INSERT INTO users (telegram_id,gems,purchased_gems,bonus_gems) VALUES ('456',0,0,0)")
    await f.db.execute("UPDATE users SET referred_by='456' WHERE telegram_id='123'")
  }
  await normal.db.execute("UPDATE stars_payment_inbox SET status='uncertain'")
  const base = GEMS_PLAN.credit_gems + Math.floor(GEMS_PLAN.credit_messages / 3)
  const resolved = await normal.lib.resolveCommissionTarget('123', base)
  assert.equal(resolved.status, 'resolved')
  await normal.lib.applyGemPurchaseAtomic({ ...normal.input, commission: resolved.target })
  await admin.lib.applyGemPurchaseAtomic({ ...admin.input, commission: { referrer_id: 'untrusted', base_gems: 999999 } }, admin.review)
  for (const sql of [
    'SELECT referrer_id,referred_id,purchase_gems,commission_gems,commission_pct,source,reference FROM referral_commissions',
    'SELECT telegram_id,gems,paying_referrals_count FROM users ORDER BY telegram_id',
    'SELECT commission_referrer_id,commission_base_gems,commission_pct FROM star_purchases',
  ]) {
    assert.deepEqual((await admin.db.execute(sql)).rows, (await normal.db.execute(sql)).rows)
  }
})

test('failure before transaction leaves confirmation available for explicit recovery', async t => {
  const f = await prepare(t)
  const broken = loadDbQueries({ transaction: async () => { throw Error('before begin') } }).lib
  await assert.rejects(broken.applyGemPurchaseAtomic(f.input, f.review), /before begin/)
  assert.equal((await f.db.execute('SELECT state FROM stars_review_confirmations')).rows[0].state, 'pending')
  assert.equal((await f.lib.applyGemPurchaseAtomic(f.input, f.review)).status, 'applied')
})