'use strict'
// Real economic functions and local file SQLite. No environment files / network.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const vm = require('node:vm')
const { createClient } = require('@libsql/client/sqlite3')
const root = path.resolve(__dirname, '..')
// Reuse the reviewed atomic fixture, without registering its tests.
const source = fs.readFileSync(path.join(__dirname, 'gem-purchase-atomic-sqlite.test.cjs'), 'utf8')
const fixture = { exports: {} }
vm.runInNewContext(source.slice(0, source.indexOf("test('gemas:")) +
  '\nmodule.exports = { SCHEMA, loadDbQueries, GEMS_PLAN, MESSAGES_PLAN, HYBRID_PLAN }',
  { require, module: fixture, __dirname, process, console, setTimeout })
const { SCHEMA, loadDbQueries, GEMS_PLAN, MESSAGES_PLAN, HYBRID_PLAN } = fixture.exports
// H4 plans are ordinary offers; H5 snapshots now explicitly persist that fact.
for (const plan of [GEMS_PLAN, MESSAGES_PLAN, HYBRID_PLAN]) plan.first_time_only = false
const routeFixture = { exports: {} }
const routeSource = fs.readFileSync(path.join(__dirname, 'stars-payment-validation.test.cjs'), 'utf8')
vm.runInNewContext(routeSource.slice(0, routeSource.indexOf("test('harness")) +
  '\nmodule.exports = { harness }',
  { require, module: routeFixture, __dirname, process, console, Buffer })
async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stars-h4-'))
  const url = `file:${path.join(dir, 'test.db')}`
  const clients = []
  const open = () => { const db = createClient({ url }); clients.push(db); return db }
  const db = open()
  const journal = await db.execute('PRAGMA journal_mode = WAL')
  assert.equal(String(journal.rows[0].journal_mode).toLowerCase(), 'wal')
  await db.executeMultiple(SCHEMA + fs.readFileSync(path.join(root, 'migrations/009_stars_payment_inbox.sql'), 'utf8') +
    fs.readFileSync(path.join(root, 'migrations/010_stars_invoice_snapshots.sql'), 'utf8'))
  await db.execute("INSERT INTO users (telegram_id,gems,purchased_gems,bonus_gems) VALUES ('123',0,0,0)")
  await db.execute('CREATE TABLE subscriptions (id INTEGER PRIMARY KEY, telegram_id TEXT)')
  t.after(async () => { for (const c of clients) { try { c.close() } catch {} }
    await new Promise(resolve => setTimeout(resolve, 100))
    try {
      for (const suffix of ['', '-wal', '-shm']) {
        fs.rmSync(path.join(dir, 'test.db') + suffix, { force: true })
      }
      fs.rmdirSync(dir)
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EBUSY') throw error
      t.diagnostic(`Windows retained local synthetic fixture: ${dir}`)
    }
  })
  const facts = { telegram_id: '123', telegram_charge_id: 'charge', invoice_payload: 'stars_v1_' + 'a'.repeat(32),
    currency: 'XTR', total_amount: 150 }
  await db.execute({ sql: `INSERT INTO stars_payment_inbox
    (bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount) VALUES ('999',?,?,?,?,?)`,
    args: [facts.telegram_charge_id, facts.telegram_id, facts.invoice_payload, facts.currency, facts.total_amount] })
  // Supply issuance evidence for existing H4 cases; preserve their fault scenarios.
  const lib = loadDbQueries(db).lib
  const prepare = lib.prepareStarsReceipt
  lib.prepareStarsReceipt = async (bot, payment, plan) => {
    if (!await lib.getStarsInvoice(payment.invoice_payload)) {
      await lib.createStarsInvoice({ invoice_payload: payment.invoice_payload, bot_id: bot,
        telegram_id: payment.telegram_id, package_index: 0, plan })
    }
    return prepare(bot, payment, plan)
  }
  return { db, open, facts, lib }
}
const row = async db => (await db.execute('SELECT * FROM stars_payment_inbox')).rows[0]
const balance = async db => (await db.execute("SELECT gems,bonus_gems FROM users WHERE telegram_id='123'")).rows[0]

async function h5Invoice(db, lib, facts, plan, suffix) {
  const payment = { ...facts, telegram_charge_id: `h5-charge-${suffix}`,
    invoice_payload: 'stars_v1_' + suffix.repeat(32) }
  await lib.createStarsInvoice({ invoice_payload: payment.invoice_payload, bot_id: '999',
    telegram_id: '123', package_index: 0, plan })
  await db.execute({ sql: `INSERT INTO stars_payment_inbox
    (bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount) VALUES ('999',?,?,?,?,?)`,
    args: [payment.telegram_charge_id, payment.telegram_id, payment.invoice_payload, 'XTR', payment.total_amount] })
  const receipt = await lib.prepareStarsReceipt('999', payment, plan)
  return { ...payment, plan, is_first_purchase: true, stars_receipt: receipt }
}

function h5Processor(lib, diagnostic = () => {}) {
  const harness = routeFixture.exports.harness({ ...lib,
    getUser: async () => ({ telegram_id: '123' }), getLastPurchase: async () => null,
    resolveCommissionTarget: async () => ({ status: 'no_referrer' }),
    applyGemPurchaseAtomic: async input => {
      try { return await lib.applyGemPurchaseAtomic(input) }
      catch (error) { diagnostic(error); throw error }
    },
  })
  const route = harness.load('app/api/bot/gem-payments/route.ts')
  return input => route.POST({ headers: { get: () => 'Bearer synthetic-secret' },
    json: async () => ({ provider: 'stars', telegram_id: input.telegram_id,
      telegram_charge_id: input.telegram_charge_id, invoice_payload: input.invoice_payload,
      currency: 'XTR', total_amount: input.total_amount }) })
}

test('H5 concurrent distinct exclusive invoices: one applied, one persistent H4 review; duplicate remains duplicate', async t => {
  const { db, open, lib, facts } = await setup(t)
  const plan = { ...HYBRID_PLAN, first_time_only: true }
  const paid = { ...facts, total_amount: plan.stars_amount }
  const otherLib = loadDbQueries(open()).lib
  const inputs = [await h5Invoice(db, lib, paid, plan, 'b'), await h5Invoice(db, otherLib, paid, plan, 'c')]
  const errors = []
  const processors = [lib, otherLib].map((connection, i) => h5Processor(connection, error => {
    errors[i] = error
    t.diagnostic(`${error.name}: ${error.message} (${error.code || ''})`)
  }))
  const results = await Promise.all(inputs.map((input, i) => processors[i](input)))
  const lockErrors = new Set(['SQLITE_BUSY', 'SQLITE_LOCKED'])
  for (let i = 0; i < results.length; i++) {
    if (results[i].status === 503 && lockErrors.has(errors[i]?.code)) {
      assert.equal((await db.execute('SELECT count(*) n FROM star_purchases')).rows[0].n, 1)
      // One controlled replay of this specific local lock error; no other 503.
      results[i] = await processors[i](inputs[i])
      assert.equal(results[i].body.status, 'review_required')
      assert.equal(results[i].status, 409)
    }
  }
  assert.deepEqual(results.map(r => r.body.status).sort(), ['applied', 'review_required'], JSON.stringify(results))
  const winner = results.findIndex(r => r.body.status === 'applied')
  const loser = 1 - winner
  assert.equal(results[loser].status, 409)
  assert.equal(results[loser].body.reason, 'stars_first_purchase_ineligible')
  const rejected = (await db.execute({ sql: 'SELECT * FROM stars_payment_inbox WHERE telegram_charge_id = ?',
    args: [inputs[loser].telegram_charge_id] })).rows[0]
  assert.equal(rejected.status, 'review_required')
  assert.equal(rejected.last_error_code, 'stars_first_purchase_ineligible')
  assert.equal(rejected.invoice_payload, inputs[loser].invoice_payload)
  assert.equal((await lib.getStarsInvoice(inputs[loser].invoice_payload)).consuming_charge_id, null)
  assert.equal((await balance(db)).gems, plan.credit_gems)
  assert.equal((await balance(db)).bonus_gems, plan.credit_messages)
  assert.equal((await db.execute('SELECT count(*) n FROM star_purchases')).rows[0].n, 1)
  assert.equal((await db.execute('SELECT count(*) n FROM gem_transactions')).rows[0].n, 1)
  assert.equal((await db.execute('SELECT count(*) n FROM referral_commissions')).rows[0].n, 0)
  assert.equal((await processors[winner](inputs[winner])).body.status, 'duplicate')
  assert.equal((await lib.applyGemPurchaseAtomic(inputs[winner])).status, 'duplicate')
})

test('H5 conservative purchase/subscription history blocks exclusive offers, not ordinary offers', async t => {
  const { db, lib, facts } = await setup(t)
  await db.execute("INSERT INTO subscriptions (telegram_id) VALUES ('123')")
  const exclusive = await h5Invoice(db, lib, facts, { ...GEMS_PLAN, first_time_only: true }, 'd')
  await assert.rejects(lib.applyGemPurchaseAtomic(exclusive), /stars_first_purchase_ineligible/)
  await db.execute('DELETE FROM subscriptions')
  await db.execute("INSERT INTO star_purchases (telegram_id,status) VALUES ('123','review_required')")
  await assert.rejects(lib.applyGemPurchaseAtomic(exclusive), /stars_first_purchase_ineligible/)
  await db.execute('DELETE FROM star_purchases')
  await db.execute("INSERT INTO star_purchases (telegram_id,telegram_charge_id,status) VALUES ('123','historic','review_required')")
  await assert.rejects(lib.applyGemPurchaseAtomic(exclusive), /stars_first_purchase_ineligible/)
  const ordinary = await h5Invoice(db, lib, facts, GEMS_PLAN, 'e')
  assert.equal((await lib.applyGemPurchaseAtomic(ordinary)).status, 'applied')
  assert.equal((await balance(db)).gems, GEMS_PLAN.credit_gems)
  assert.equal((await lib.getStarsInvoice(exclusive.invoice_payload)).consuming_charge_id, null)
})

test('H5 failed credit rolls back eligibility, invoice, purchase and receipt; retry can apply once', async t => {
  const { db, lib, facts } = await setup(t)
  const input = await h5Invoice(db, lib, facts, { ...GEMS_PLAN, first_time_only: true }, 'f')
  await db.execute("CREATE TRIGGER fail_h5 BEFORE UPDATE OF gems ON users BEGIN SELECT RAISE(ABORT,'offline'); END")
  await assert.rejects(lib.applyGemPurchaseAtomic(input))
  assert.equal((await lib.getStarsInvoice(input.invoice_payload)).consuming_charge_id, null)
  assert.equal((await db.execute('SELECT count(*) n FROM star_purchases')).rows[0].n, 0)
  assert.equal((await db.execute('SELECT count(*) n FROM gem_transactions')).rows[0].n, 0)
  assert.equal((await balance(db)).gems, 0)
  await db.execute('DROP TRIGGER fail_h5')
  assert.equal((await lib.applyGemPurchaseAtomic(input)).status, 'applied')
  assert.equal((await lib.applyGemPurchaseAtomic(input)).status, 'duplicate')
})

for (const plan of [GEMS_PLAN, MESSAGES_PLAN, HYBRID_PLAN]) {
  test(`${plan.type}: receipt and benefits commit together; duplicate credits zero`, async t => {
    const { db, lib, facts } = await setup(t)
    await db.execute({ sql: 'DELETE FROM stars_payment_inbox', args: [] })
    facts.total_amount = plan.stars_amount
    await db.execute({ sql: `INSERT INTO stars_payment_inbox
      (bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount) VALUES ('999',?,?,?,?,?)`,
      args: ['charge', '123', facts.invoice_payload, 'XTR', plan.stars_amount] })
    const receipt = await lib.prepareStarsReceipt('999', facts, plan)
    const input = { ...facts, plan, is_first_purchase: true, stars_receipt: receipt }
    assert.equal((await lib.applyGemPurchaseAtomic(input)).status, 'applied')
    assert.equal((await row(db)).status, 'applied')
    assert.equal((await lib.applyGemPurchaseAtomic(input)).status, 'duplicate')
    await lib.finishStarsReceiptDuplicate(receipt, plan)
    const b = await balance(db)
    assert.equal(b.gems, plan.credit_gems)
    assert.equal(b.bonus_gems, plan.credit_messages)
    assert.equal((await db.execute('SELECT count(*) n FROM star_purchases')).rows[0].n, 1)
  })
}

test('missing receipt and concurrent different plans cannot pass prepare', async t => {
  const { db, facts, lib } = await setup(t)
  await assert.rejects(lib.prepareStarsReceipt('wrong-bot', facts, GEMS_PLAN))
  const outcomes = await Promise.allSettled([
    lib.prepareStarsReceipt('999', facts, GEMS_PLAN),
    lib.prepareStarsReceipt('999', facts, { ...GEMS_PLAN, credit_gems: 999 }),
  ])
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal((await balance(db)).gems, 0)
})

test('full identity rechecked inside economic transaction; rollback retains receipt', async t => {
  const { db, facts, lib } = await setup(t)
  const receipt = await lib.prepareStarsReceipt('999', facts, GEMS_PLAN)
  for (const changes of [{ bot_id: 'other' }, { invoice_payload: 'other' }, { currency: 'USD' },
    { total_amount: 1 }, { telegram_id: 'other' }, { telegram_charge_id: 'other' }, { plan_json: '{}' }]) {
    await assert.rejects(lib.applyGemPurchaseAtomic({ ...facts, plan: GEMS_PLAN,
      is_first_purchase: false, stars_receipt: { ...receipt, ...changes } }))
  }
  await db.execute(`CREATE TRIGGER fail_credit BEFORE UPDATE OF gems ON users BEGIN SELECT RAISE(ABORT,'offline'); END`)
  await assert.rejects(lib.applyGemPurchaseAtomic({ ...facts, plan: GEMS_PLAN,
    is_first_purchase: false, stars_receipt: receipt }))
  assert.equal((await row(db)).status, 'pending')
  assert.equal((await balance(db)).gems, 0)
  assert.equal((await db.execute('SELECT count(*) n FROM star_purchases')).rows[0].n, 0)
})

test('two connections and lost commit response: one credit; reopened database preserves evidence', async t => {
  const { db, open, facts, lib } = await setup(t)
  const receipt = await lib.prepareStarsReceipt('999', facts, GEMS_PLAN)
  const lost = { transaction: async mode => {
    const tx = await db.transaction(mode)
    return { execute: x => tx.execute(x), rollback: () => tx.rollback(), close: () => tx.close(),
      commit: async () => { await tx.commit(); throw Error('lost response') } }
  }, execute: x => db.execute(x) }
  const input = { ...facts, plan: GEMS_PLAN, is_first_purchase: false, stars_receipt: receipt }
  await assert.rejects(loadDbQueries(lost).lib.applyGemPurchaseAtomic(input), /commit_uncertain/)
  assert.equal((await row(db)).status, 'applied')
  db.close()
  const reopened = open()
  const lib2 = loadDbQueries(reopened).lib
  const other = loadDbQueries(open()).lib
  const results = await Promise.allSettled([lib2.applyGemPurchaseAtomic(input), other.applyGemPurchaseAtomic(input)])
  assert.ok(results.some(r => r.status === 'fulfilled' && r.value.status === 'duplicate'))
  await lib2.finishStarsReceiptDuplicate(receipt, GEMS_PLAN)
  assert.equal((await balance(reopened)).gems, GEMS_PLAN.credit_gems)
  assert.equal((await reopened.execute('SELECT count(*) n FROM star_purchases')).rows[0].n, 1)
})

test('two independent connections racing a new charge credit at most once', async t => {
  const { db, open, facts, lib } = await setup(t)
  const receipt = await lib.prepareStarsReceipt('999', facts, GEMS_PLAN)
  const input = { ...facts, plan: GEMS_PLAN, is_first_purchase: false, stars_receipt: receipt }
  const lib2 = loadDbQueries(open()).lib
  await Promise.allSettled([lib.applyGemPurchaseAtomic(input), lib2.applyGemPurchaseAtomic(input)])
  // A busy connection may fail; replay must resolve without additional benefit.
  assert.equal((await lib.applyGemPurchaseAtomic(input)).status, 'duplicate')
  assert.equal((await balance(db)).gems, GEMS_PLAN.credit_gems)
  assert.equal((await db.execute('SELECT count(*) n FROM star_purchases')).rows[0].n, 1)
})

test('receipt closure failure rolls back benefits; unproven duplicate cannot close', async t => {
  const { db, facts, lib } = await setup(t)
  const receipt = await lib.prepareStarsReceipt('999', facts, GEMS_PLAN)
  await assert.rejects(lib.finishStarsReceiptDuplicate(receipt, GEMS_PLAN))
  await db.execute(`CREATE TRIGGER fail_receipt BEFORE UPDATE OF status ON stars_payment_inbox
    WHEN NEW.status='applied' BEGIN SELECT RAISE(ABORT,'offline-close-failure'); END`)
  await assert.rejects(lib.applyGemPurchaseAtomic({ ...facts, plan: GEMS_PLAN,
    is_first_purchase: false, stars_receipt: receipt }))
  assert.equal((await balance(db)).gems, 0)
  assert.equal((await row(db)).status, 'pending')
  assert.equal((await db.execute('SELECT count(*) n FROM star_purchases')).rows[0].n, 0)
})

test('review discrepancies retain original facts and diagnosis is read only', async t => {
  const { db, facts, lib } = await setup(t)
  await lib.noteStarsReceiptResult('999', facts, 'amount_mismatch')
  assert.equal((await row(db)).status, 'review_required')
  await assert.rejects(lib.prepareStarsReceipt('999', facts, GEMS_PLAN))
  const statements = fs.readFileSync(path.join(__dirname, 'stars-payment-diagnostics.sql'), 'utf8')
    .split(/\r?\n/).filter(line => !line.trim().startsWith('--')).join('\n')
    .split(';').filter(s => s.trim() && /SELECT/.test(s))
  for (const sql of statements) {
    await db.execute({ sql, args: sql.includes(':bot_id') ? { bot_id: '999', charge_id: 'charge' } : [] })
  }
  assert.equal((await balance(db)).gems, 0)
})

test('TON / legacy no-receipt path needs no inbox and evidence reads retain semantics', async t => {
  const { db, lib, facts } = await setup(t)
  await db.execute('DROP TABLE stars_payment_inbox')
  const plan = { ...GEMS_PLAN, rail: 'crypto', stars_amount: 0, payment_method: 'crypto',
    ledger: { ...GEMS_PLAN.ledger, type: 'crypto_purchase' } }
  const input = { ...facts, plan, is_first_purchase: false }
  assert.equal((await lib.applyGemPurchaseAtomic(input)).status, 'applied')
  const previous = await lib.proveAppliedPurchase(input, plan)
  assert.equal(previous.state, 'applied')
  const tx = await db.transaction('read')
  try {
    assert.equal(JSON.stringify(await lib.proveAppliedPurchase(input, plan, tx)), JSON.stringify(previous))
    const absent = { ...input, telegram_charge_id: 'absent' }
    assert.equal((await lib.proveAppliedPurchase(absent, plan, tx)).reason, 'purchase_absent')
  } finally { await tx.rollback(); tx.close() }
  assert.equal((await lib.applyGemPurchaseAtomic(input)).status, 'duplicate')
  assert.equal((await balance(db)).gems, GEMS_PLAN.credit_gems)
})

test('duplicate closure lost commit remains uncertain without economic reexecution', async t => {
  const { db, lib, facts } = await setup(t)
  const receipt = await lib.prepareStarsReceipt('999', facts, GEMS_PLAN)
  await lib.applyGemPurchaseAtomic({ ...facts, plan: GEMS_PLAN, is_first_purchase: false, stars_receipt: receipt })
  const wrapped = { execute: x => db.execute(x), transaction: async mode => {
    const tx = await db.transaction(mode)
    return { execute: x => tx.execute(x), rollback: () => tx.rollback(), close: () => tx.close(),
      commit: async () => { await tx.commit(); throw Error('lost response') } }
  } }
  await assert.rejects(loadDbQueries(wrapped).lib.finishStarsReceiptDuplicate(receipt, GEMS_PLAN), /commit_uncertain/)
  assert.equal((await row(db)).status, 'applied')
  assert.equal((await balance(db)).gems, GEMS_PLAN.credit_gems)
})

test('H3 immutable terms survive mutation attempts; receipt failure rolls back invoice consumption', async t => {
  const { db, lib, facts } = await setup(t)
  const receipt = await lib.prepareStarsReceipt('999', facts, GEMS_PLAN)
  const original = await lib.getStarsInvoice(facts.invoice_payload)
  for (const sql of [
    "UPDATE stars_invoices SET total_amount = 1",
    "UPDATE stars_invoices SET plan_json = '{}'",
    "UPDATE stars_invoices SET telegram_id = '456'",
    'DELETE FROM stars_invoices',
  ]) await assert.rejects(db.execute(sql))
  await db.execute(`CREATE TRIGGER fail_h3_close BEFORE UPDATE OF status ON stars_payment_inbox
    WHEN NEW.status='applied' BEGIN SELECT RAISE(ABORT,'offline-close-failure'); END`)
  const input = { ...facts, plan: GEMS_PLAN, is_first_purchase: false, stars_receipt: receipt }
  await assert.rejects(lib.applyGemPurchaseAtomic(input))
  assert.equal((await lib.getStarsInvoice(facts.invoice_payload)).consuming_charge_id, null)
  assert.equal((await balance(db)).gems, 0)
  await db.execute('DROP TRIGGER fail_h3_close')
  assert.equal((await lib.applyGemPurchaseAtomic(input)).status, 'applied')
  const consumed = await lib.getStarsInvoice(facts.invoice_payload)
  assert.equal(consumed.plan_json, original.plan_json)
  assert.equal(consumed.consuming_charge_id, facts.telegram_charge_id)
  await assert.rejects(db.execute('UPDATE stars_invoices SET consuming_charge_id = NULL'))
})

test('H3 two charges racing one invoice cannot consume twice or credit twice', async t => {
  const { db, open, lib, facts } = await setup(t)
  const receipt = await lib.prepareStarsReceipt('999', facts, GEMS_PLAN)
  const otherFacts = { ...facts, telegram_charge_id: 'other-charge' }
  await db.execute({ sql: `INSERT INTO stars_payment_inbox
    (bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount) VALUES ('999',?,?,?,?,?)`,
    args: [otherFacts.telegram_charge_id, otherFacts.telegram_id, otherFacts.invoice_payload, 'XTR', otherFacts.total_amount] })
  const otherLib = loadDbQueries(open()).lib
  const otherReceipt = await otherLib.prepareStarsReceipt('999', otherFacts, GEMS_PLAN)
  const inputs = [
    { ...facts, plan: GEMS_PLAN, is_first_purchase: false, stars_receipt: receipt },
    { ...otherFacts, plan: GEMS_PLAN, is_first_purchase: false, stars_receipt: otherReceipt },
  ]
  await Promise.allSettled([lib.applyGemPurchaseAtomic(inputs[0]), otherLib.applyGemPurchaseAtomic(inputs[1])])
  const invoice = await lib.getStarsInvoice(facts.invoice_payload)
  assert.ok(['charge', 'other-charge'].includes(invoice.consuming_charge_id))
  const loser = invoice.consuming_charge_id === 'charge' ? 1 : 0
  await assert.rejects(lib.applyGemPurchaseAtomic(inputs[loser]), /stars_invoice_review_required/)
  assert.equal((await balance(db)).gems, GEMS_PLAN.credit_gems)
  assert.equal((await db.execute('SELECT count(*) n FROM star_purchases')).rows[0].n, 1)
  assert.equal((await db.execute("SELECT count(*) n FROM stars_payment_inbox WHERE status='applied'")).rows[0].n, 1)
})