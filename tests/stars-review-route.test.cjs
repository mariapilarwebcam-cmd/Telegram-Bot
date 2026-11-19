'use strict'
// Real local SQLite, economic processor and confirmation helpers. No network/.env.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const fixture = { exports: {} }
const source = fs.readFileSync(path.join(__dirname, 'stars-review-economic.test.cjs'), 'utf8')
vm.runInNewContext(source.slice(0, source.indexOf('for (const plan of')) +
  '\nmodule.exports={prepare,counts,MESSAGES_PLAN,GEMS_PLAN,loadDbQueries}',
  { require, module: fixture, __dirname, process, console, Buffer, setTimeout })
const { prepare, counts, MESSAGES_PLAN, GEMS_PLAN, loadDbQueries } = fixture.exports
// Simulate time advancing at the SQL read boundary, preserving immutable tokens.
function clockDb(db, advanced = () => true) {
  const execute = executor => statement => executor.execute(typeof statement === 'object' && advanced()
    ? { ...statement, sql: statement.sql.replaceAll("datetime('now')", "datetime('now','+1 hour')") }
    : statement)
  return { execute: execute(db), transaction: async mode => {
    const tx = await db.transaction(mode)
    return { execute: execute(tx), close: () => tx.close() }
  } }
}
function compile(file, dependencies, env = {}) {
  const module = { exports: {} }
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } })
  vm.runInNewContext(compiled.outputText, { module, exports: module.exports,
    require: id => {if(id==='@/lib/request-body')return require('./helpers/private-route-fixture.cjs');if(id==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs');if(id==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})}; assert.ok(id in dependencies, `Forbidden import ${id}`); return dependencies[id] },
    process: { env }, Buffer, URL, Error, console: { error() {} } }, { filename: file })
  return module.exports
}
function endpoint(f, overrides = {}, settings = {}) {
  const calls = []
  const confirmations = compile('lib/stars-review-confirmations.ts', {})
  // Use the actual constant-time service authentication helper.
  const paymentFixture = { exports: {} }
  const paymentSource = fs.readFileSync(path.join(__dirname, 'stars-payment-validation.test.cjs'), 'utf8')
  vm.runInNewContext(paymentSource.slice(0, paymentSource.indexOf("test('harness")) +
    '\nmodule.exports={harness}', { require, module: paymentFixture, __dirname, process, console, Buffer })
  const payments = paymentFixture.exports.harness().load('lib/gem-payments.ts')
  const env = { STARS_REVIEW_SECRET: 'synthetic', STARS_REVIEW_ADMIN_IDS: '42,43', ADMIN_CHAT_ID: '-100',
    SUPPORT_BOT_TOKEN: '777:synthetic', TELEGRAM_BOT_TOKEN: '999:synthetic',
    STARS_REVIEW_URL: 'https://offline.invalid/api/bot/stars-review', ...settings }
  const lib = { ...f.lib, applyGemPurchaseAtomic: async (...args) => {
    calls.push(args); return f.lib.applyGemPurchaseAtomic(...args)
  }, ...overrides }
  const route = compile('app/api/bot/stars-review/route.ts', {
    crypto: require('node:crypto'), 'next/server': { NextResponse: { json: (body, options = {}) =>
      ({ status: options.status || 200, body: JSON.parse(JSON.stringify(body)) }) } },
    '@/lib/turso': { db: f.db }, '@/lib/db-queries': lib,
    '@/lib/stars-review-confirmations': confirmations, '@/lib/gem-payments': payments,
  }, env)
  const request = (body, auth = 'Bearer synthetic', json = async () => body) => route.POST({
    headers: { get: () => auth }, json })
  const context = { admin_id: '42', chat_id: '-100', message_id: '7', message_bot_id: '777' }
  const run = (action, selector, changes = {}) => request({ ...context, action, ...selector, ...changes })
  return { run, request, calls, confirmations }
}

test('service authentication precedes parsing; invalid configuration disables review only', async t => {
  const f = await prepare(t)
  const h = endpoint(f)
  assert.equal((await h.request(null, 'Bearer wrong', () => assert.fail('body read'))).status, 401)
  for (const settings of [{ STARS_REVIEW_ADMIN_IDS: '' }, { STARS_REVIEW_URL: 'http://x/api/bot/stars-review' }]) {
    assert.equal((await endpoint(f, {}, settings).run('preview', { receipt_id: f.receipt.id })).status, 503)
  }
  assert.equal(h.calls.length, 0)
})

test('strict bodies and authenticated context reject manipulation before economic calls', async t => {
  const f = await prepare(t)
  const h = endpoint(f)
  for (const changes of [{ gems: 999 }, { plan: {} }, { telegram_id: '456' }, { amount: 1 },
    { token: 'a'.repeat(32) }, { admin_id: '99' }, { chat_id: '-200' }, { message_bot_id: '778' },
    { message_id: 7 }, { receipt_id: -1 }, { action: 'other' }]) {
    assert.ok((await h.run('preview', { receipt_id: f.receipt.id }, changes)).status >= 400)
  }
  for (const body of [null, [], 'bad']) assert.equal((await h.request(body)).status, 400)
  assert.equal(h.calls.length, 0)
})

test('preview uses server terms; confirm and replay credit only once; completed survives expiry', async t => {
  const f = await prepare(t)
  const h = endpoint(f)
  const preview = await h.run('preview', { receipt_id: f.receipt.id })
  assert.equal(preview.body.status, 'preview')
  assert.equal(preview.body.benefits.gems, GEMS_PLAN.credit_gems)
  assert.equal('input' in preview.body, false)
  const token = preview.body.token
  assert.equal((await h.run('confirm', { token })).body.status, 'applied')
  const before = await counts(f.db)
  const later = endpoint({ ...f, db: clockDb(f.db) })
  for (const action of ['status', 'confirm']) {
    const result = await later.run(action, { token })
    assert.equal(result.body.status, 'duplicate')
    assert.equal(result.body.confirmation_result, 'applied')
  }
  assert.equal(h.calls.length, 1)
  assert.equal(later.calls.length, 0)
  assert.deepEqual(await counts(f.db), before)
})

test('tokens bind admin, chat and message; expired pending never executes', async t => {
  const f = await prepare(t)
  const h = endpoint(f)
  const token = f.review.token
  for (const changes of [{ admin_id: '43' }, { message_id: '8' }, { chat_id: '-200' }]) {
    for (const action of ['confirm', 'status']) assert.ok((await h.run(action, { token }, changes)).status >= 400)
  }
  const later = endpoint({ ...f, db: clockDb(f.db) })
  assert.equal((await later.run('confirm', { token })).body.reason, 'confirmation_not_pending')
  assert.equal((await later.run('status', { token })).body.confirmation_state, 'expired')
  assert.equal(h.calls.length, 0)
  assert.equal(later.calls.length, 0)
})

test('explicit preflight detects expiry occurring after resolution read', async t => {
  const f = await prepare(t)
  const inspect = f.lib.inspectStarsReview
  let advanced = false
  const h = endpoint({ ...f, db: clockDb(f.db, () => advanced) }, { inspectStarsReview: async (...args) => {
    const result = await inspect(...args)
    advanced = true
    return result
  } })
  assert.equal((await h.run('confirm', { token: f.review.token })).body.reason, 'stars_confirmation_not_pending')
  assert.equal(h.calls.length, 0)
})

test('applied receipt without administrative confirmation shows facts, not administrative attribution', async t => {
  const f = await prepare(t)
  await f.db.execute('DELETE FROM stars_review_confirmations')
  await f.db.execute("UPDATE stars_payment_inbox SET status='uncertain'")
  await f.lib.applyGemPurchaseAtomic(f.input)
  const h = endpoint(f)
  const result = await h.run('status', { receipt_id: f.receipt.id })
  assert.equal(result.body.scope, 'receipt')
  assert.equal(result.body.payment.status, 'applied')
  assert.equal(result.body.status, 'eligible')
  assert.equal('confirmation_result' in result.body, false)
  assert.equal('admin_id' in result.body, false)
  assert.equal(h.calls.length, 0)
  assert.equal((await f.db.execute('SELECT count(*) n FROM stars_review_audit')).rows[0].n, 0)
})

test('insufficient historical message evidence blocks preview but receipt status stays queryable', async t => {
  const f = await prepare(t, MESSAGES_PLAN)
  await f.db.execute({ sql: `INSERT INTO star_purchases
    (telegram_id,stars_amount,gems_amount,telegram_charge_id,payment_method,status)
    VALUES ('123',?,0,'charge','messages','applied')`, args: [MESSAGES_PLAN.stars_amount] })
  const h = endpoint(f)
  const preview = await h.run('preview', { receipt_id: f.receipt.id })
  assert.equal(preview.body.status, 'blocked')
  assert.equal('token' in preview.body, false)
  const result = await h.run('status', { receipt_id: f.receipt.id })
  assert.equal(result.body.status, 'blocked')
  assert.equal(result.body.payment.id, f.receipt.id)
  assert.ok(result.body.reason)
  assert.equal(h.calls.length, 0)
})

test('query failure is unavailable, economic failure uncertain, status never submits credit', async t => {
  const f = await prepare(t)
  const broken = endpoint(f, { inspectStarsReview: async () => { throw Error('offline') } })
  const result = await broken.run('preview', { receipt_id: f.receipt.id })
  assert.equal(result.body.status, 'unavailable')
  assert.equal(result.body.phase, 'preview')
  const h = endpoint(f, { applyGemPurchaseAtomic: async () => { throw Error('lost response') } })
  assert.equal((await h.run('confirm', { token: f.review.token })).body.status, 'uncertain')
  assert.equal((await h.run('status', { token: f.review.token })).body.status, 'unconfirmed')
})

test('concurrent administrator confirmations cannot double credit', async t => {
  const f = await prepare(t)
  const other = { ...f.review, token: 'b'.repeat(32), admin_id: '43', message_id: '8' }
  await f.confirmation(other)
  const secondDb = f.open()
  const h1 = endpoint(f)
  const h2 = endpoint({ ...f, db: secondDb, lib: loadDbQueries(secondDb).lib })
  const results = await Promise.all([
    h1.run('confirm', { token: f.review.token }),
    h2.run('confirm', { token: other.token }, { admin_id: '43', message_id: '8' }),
  ])
  assert.ok(results.some(r => ['applied', 'duplicate'].includes(r.body.status)), JSON.stringify(results))
  assert.equal((await counts(f.db)).purchases, 1)
  assert.equal((await counts(f.db)).balance.gems, GEMS_PLAN.credit_gems)
})