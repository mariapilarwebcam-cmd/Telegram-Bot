'use strict'

// Real TS modules in memory. Strict imports, synthetic env; no DB/network/.env.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const crypto = require('node:crypto')
const root = path.resolve(__dirname, '..')

function harness(overrides = {}, fetchMock) {
  const cache = new Map()
  const calls = []
  const snapshots = new Map()
  const reviews = []
  const blocked = () => assert.fail('Offline boundary violated')
  const db = {
    getStarsInvoice: async payload => snapshots.get(payload) || null,
    prepareStarsReceipt: async (_bot, facts, plan) => ({ id: 1, ...facts, plan_json: JSON.stringify(plan) }),
    finishStarsReceiptDuplicate: async () => {},
    noteStarsReceiptResult: async (bot, payment, reason) => { reviews.push({ bot, payment, reason }) },
    getUser: async () => { calls.push('getUser'); return { telegram_id: '123' } },
    getLastPurchase: async () => { calls.push('getLastPurchase'); return null },
    proveAppliedPurchase: async () => { calls.push('evidence'); return { state: 'conflict', reason: 'purchase_absent' } },
    resolveCommissionTarget: async () => { calls.push('commission'); return { status: 'no_referrer' } },
    applyGemPurchaseAtomic: async input => {
      calls.push(input)
      return { status: 'applied', gems: input.plan.credit_gems,
        purchased_gems: input.plan.credit_gems, bonus_gems: input.plan.credit_messages }
    },
    GemPurchaseTransactionError: class extends Error {},
    ...overrides,
  }
  function load(file) {
    if (cache.has(file)) return cache.get(file)
    assert.ok(['lib/constants.ts', 'lib/levels.ts', 'lib/gem-payments.ts',
      'app/api/bot/gem-payments/route.ts', 'app/api/create-invoice/route.ts',
      'app/api/bot/stars-invoices/route.ts'].includes(file), `Forbidden module: ${file}`)
    const compiled = ts.transpileModule(readFileSync(path.join(root, file), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
      reportDiagnostics: true,
    })
    assert.equal((compiled.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
    const module = { exports: {} }
    cache.set(file, module.exports)
    // Explicit HTTP-boundary fixtures; economic assertions and processors remain real.
    function requireAllowed(id) {
      if(id==='@/lib/request-body'||id==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs')
      if (id === 'crypto') return { timingSafeEqual: crypto.timingSafeEqual, randomBytes: crypto.randomBytes }
      if (id === './levels') return load('lib/levels.ts')
      if (id === './constants') return load('lib/constants.ts')
      if (id === '@/lib/constants') return load('lib/constants.ts')
      if (id === '@/lib/gem-payments') return load('lib/gem-payments.ts')
      if (id === '@/lib/db-queries') return db
      if (id === 'next/server') return { NextResponse: {
        json: (body, options = {}) => ({ status: options.status || 200, body }),
      } }
      throw new Error(`Forbidden dependency: ${id}`)
    }
    vm.runInNewContext(compiled.outputText, {
      module, exports: module.exports, require: requireAllowed, Buffer,
      process: { env: { GEM_PROCESSOR_SECRET: 'synthetic-secret', TELEGRAM_BOT_TOKEN: '999:synthetic' } },
      console: { error() {} }, fetch: fetchMock || blocked, WebSocket: blocked,
    }, { filename: file })
    return module.exports
  }
  function issue(item) {
    const plan = load('lib/gem-payments.ts').resolveStarPurchase(facts(item)).plan
    const payload = 'stars_v1_' + snapshots.size.toString(16).padStart(32, '0')
    snapshots.set(payload, { invoice_payload: payload, bot_id: '999', telegram_id: '123',
      currency: 'XTR', total_amount: item.amount, package_type: plan.type, package_index: 0,
      plan_json: JSON.stringify(plan), format_version: 1, consuming_charge_id: null })
    return { ...item, payload }
  }
  return { load, calls, issue, snapshots, reviews }
}

function packageCases(c) {
  return [
    ...c.STAR_PACKAGES.map((pkg, i) => ({ payload: `gem_purchase_${i}`, amount: pkg.stars,
      gems: c.getFinalGems(pkg), messages: 0 })),
    ...c.MESSAGE_PACKAGES.map((pkg, i) => ({ payload: `message_purchase_${i}`, amount: pkg.stars,
      gems: 0, messages: c.getFinalStarMessages(pkg) })),
    ...c.HYBRID_PACKAGES.map((pkg, i) => ({ payload: `hybrid_purchase_${i}`, amount: pkg.stars,
      gems: pkg.stars_final_gems, messages: pkg.stars_final_messages })),
  ]
}

function facts(item, changes = {}) {
  return { provider: 'stars', telegram_id: '123', telegram_charge_id: 'synthetic-charge',
    invoice_payload: item.payload, total_amount: item.amount, currency: 'XTR', ...changes }
}
const request = (body, header = 'Bearer synthetic-secret') => ({
  headers: { get: () => header }, json: async () => body,
})

test('harness loads only allowlisted modules and synthetic dependencies', () => {
  const h = harness()
  assert.equal(packageCases(h.load('lib/constants.ts')).length, 11)
  assert.equal(typeof h.load('app/api/bot/gem-payments/route.ts').POST, 'function')
  assert.throws(() => h.load('lib/turso.ts'), /Forbidden module/)
  assert.throws(() => h.load('.env'), /Forbidden module/)
  assert.equal(h.calls.length, 0)
})

test('all packages preserve server catalogue price and rewards', () => {
  const h = harness()
  const resolve = h.load('lib/gem-payments.ts').resolveStarPurchase
  for (const item of packageCases(h.load('lib/constants.ts'))) {
    const result = resolve(facts(item))
    assert.equal(result.ok, true, item.payload)
    assert.equal(result.plan.stars_amount, item.amount)
    assert.equal(result.plan.credit_gems, item.gems)
    assert.equal(result.plan.credit_messages, item.messages)
    for (const delta of [-1, 1]) {
      assert.equal(resolve(facts(item, { total_amount: item.amount + delta })).reason, 'amount_mismatch')
    }
  }
})

test('invalid amounts currencies and payloads fail closed', () => {
  const h = harness()
  const resolve = h.load('lib/gem-payments.ts').resolveStarPurchase
  const item = packageCases(h.load('lib/constants.ts'))[0]
  for (const total_amount of [0, -1, 1.5, String(item.amount), null, undefined, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(resolve(facts(item, { total_amount })).reason, 'amount_mismatch')
  }
  for (const currency of ['USD', 'xtr', ' XTR', '', null, undefined]) {
    assert.equal(resolve(facts(item, { currency })).reason, 'invalid_currency')
  }
  for (const invoice_payload of ['gem_purchase_-1', 'gem_purchase_1x', 'unknown_1', null]) {
    assert.equal(resolve(facts(item, { invoice_payload })).ok, false)
  }
})

test('H3 endpoint records issued-invoice mismatches for H4 review before credit', async () => {
  for (const item of packageCases(harness().load('lib/constants.ts'))) {
    for (const changes of [{ total_amount: item.amount - 1 }, { total_amount: item.amount + 1 }, { currency: 'USD' }]) {
      const h = harness()
      const issued = h.issue(item)
      const result = await h.load('app/api/bot/gem-payments/route.ts').POST(request(facts(issued, changes)))
      assert.equal(result.status, 409)
      assert.equal(result.body.status, 'review_required')
      assert.equal(result.body.reason, changes.currency ? 'invoice_snapshot_invalid_currency' : 'invoice_snapshot_amount_mismatch')
      assert.equal(h.reviews.length, 1)
      assert.equal(h.calls.length, 0)
    }
  }
})

test('authentication precedes body parsing and all database calls', async () => {
  for (const header of [null, '', 'Bearer wrong']) {
    const h = harness()
    const req = request(null, header)
    req.json = () => assert.fail('Unauthenticated body read')
    assert.equal((await h.load('app/api/bot/gem-payments/route.ts').POST(req)).status, 401)
    assert.equal(h.calls.length, 0)
  }
})

test('proven duplicates never reach credit or commission resolution', async () => {
  const h = harness({ proveAppliedPurchase: async () => ({ state: 'applied' }) })
  const item = packageCases(h.load('lib/constants.ts'))[0]
  const result = await h.load('app/api/bot/gem-payments/route.ts').POST(request(facts(h.issue(item))))
  assert.equal(result.body.status, 'duplicate')
  assert.ok(h.calls.every(call => typeof call === 'string'))
  assert.ok(!h.calls.includes('commission'))
})

test('new Stars flow cannot credit without a durable receipt', async () => {
  const h = harness({ prepareStarsReceipt: async () => { throw new Error('receipt unavailable') } })
  const item = packageCases(h.load('lib/constants.ts'))[0]
  const result = await h.load('app/api/bot/gem-payments/route.ts').POST(request(facts(h.issue(item))))
  assert.equal(result.status, 503)
  assert.equal(h.calls.length, 0)
})

test('all valid packages forward server-derived benefits and unchanged charge identity', async () => {
  for (const item of packageCases(harness().load('lib/constants.ts'))) {
    const h = harness()
    const result = await h.load('app/api/bot/gem-payments/route.ts').POST(request(facts(h.issue(item))))
    assert.equal(result.body.status, 'applied')
    const credits = h.calls.filter(call => typeof call === 'object')
    assert.equal(credits.length, 1)
    assert.equal(credits[0].telegram_charge_id, 'synthetic-charge')
    assert.equal(credits[0].plan.credit_gems, item.gems)
    assert.equal(credits[0].plan.credit_messages, item.messages)
    assert.equal(result.body.gems_added, item.gems)
    assert.equal(result.body.messages_added, item.messages)
  }
})

test('H3 issuance persists before Telegram, emits saved terms, preserves response; save failure prevents issuance', async () => {
  let finishSave
  let startedSave
  const started = new Promise(resolve => { startedSave = resolve })
  const saved = new Promise(resolve => { finishSave = resolve })
  const sent = []
  const stored = { invoice_payload: 'stars_v1_' + 'a'.repeat(32), currency: 'XTR', total_amount: 777 }
  const h = harness({ createStarsInvoice: async input => {
    assert.equal(input.telegram_id, '123')
    assert.equal(input.plan.rail, 'stars')
    startedSave()
    await saved
    return stored
  } }, async (_url, options) => {
    sent.push(JSON.parse(options.body))
    return { json: async () => ({ ok: true, result: 'synthetic-invoice-link' }) }
  })
  const req = () => ({ headers: { get: () => '123' }, json: async () => ({ package_id: 0 }) })
  const pending = h.load('app/api/create-invoice/route.ts').POST(req())
  await started
  assert.equal(sent.length, 0)
  finishSave()
  const result = await pending
  assert.equal(result.body.invoice_link, 'synthetic-invoice-link')
  assert.deepEqual(Object.keys(result.body), ['invoice_link', 'reference'])
  assert.equal(result.body.reference, stored.invoice_payload)
  assert.equal(sent[0].payload, stored.invoice_payload)
  assert.equal(sent[0].currency, stored.currency)
  assert.equal(sent[0].prices[0].amount, stored.total_amount)
  const failed = harness({ createStarsInvoice: async () => { throw Error('offline save failure') } },
    () => assert.fail('Telegram called after failed persistence'))
  assert.equal((await failed.load('app/api/create-invoice/route.ts').POST(req())).status, 500)
  const unauthorized = req()
  unauthorized.headers.get = () => null
  unauthorized.json = () => assert.fail('Unauthenticated body parsed')
  assert.equal((await h.load('app/api/create-invoice/route.ts').POST(unauthorized)).status, 401)
})

test('H3 catalogue price, benefits and ordering changes cannot reinterpret issued terms', async () => {
  const h = harness()
  const c = h.load('lib/constants.ts')
  const item = packageCases(c)[0]
  const issued = h.issue(item)
  c.STAR_PACKAGES[0].stars += 1000
  c.STAR_PACKAGES[0].gems = 999999
  c.STAR_PACKAGES.reverse()
  const result = await h.load('app/api/bot/gem-payments/route.ts').POST(request(facts(issued)))
  assert.equal(result.body.status, 'applied')
  assert.equal(result.body.gems_added, item.gems)
  assert.equal(h.calls.find(x => typeof x === 'object').plan.stars_amount, item.amount)
})

test('H3 legacy, missing, inconsistent and consumed snapshots retain H4 review without credit', async () => {
  for (const scenario of ['legacy', 'missing', 'user', 'bot', 'plan', 'consumed']) {
    const h = harness()
    const item = packageCases(h.load('lib/constants.ts'))[0]
    const issued = h.issue(item)
    const snapshot = h.snapshots.get(issued.payload)
    if (scenario === 'missing') h.snapshots.clear()
    if (scenario === 'user') snapshot.telegram_id = '456'
    if (scenario === 'bot') snapshot.bot_id = '456'
    if (scenario === 'plan') snapshot.plan_json = '{}'
    if (scenario === 'consumed') snapshot.consuming_charge_id = 'different-charge'
    const payment = facts(scenario === 'legacy' ? item : issued)
    const result = await h.load('app/api/bot/gem-payments/route.ts').POST(request(payment))
    assert.equal(result.body.status, 'review_required', scenario)
    assert.equal(result.status, 409)
    assert.equal(h.reviews.length, 1)
    assert.equal(h.reviews[0].payment.invoice_payload, payment.invoice_payload)
    assert.equal(h.calls.length, 0)
  }
})

test('H3 precheckout checks identity, currency, amount, reference and consumption; unavailable fails closed', async () => {
  const h = harness()
  const issued = h.issue(packageCases(h.load('lib/constants.ts'))[0])
  const route = h.load('app/api/bot/stars-invoices/route.ts')
  const base = { ...facts(issued), action: 'validate', bot_id: '999' }
  assert.equal((await route.POST(request(base))).body.ok, true)
  for (const change of [{ bot_id: '123' }, { telegram_id: '456' }, { currency: 'USD' },
    { total_amount: base.total_amount + 1 }, { invoice_payload: 'gem_purchase_0' }]) {
    assert.equal((await route.POST(request({ ...base, ...change }))).body.ok, false)
  }
  h.snapshots.get(issued.payload).consuming_charge_id = 'synthetic-charge'
  assert.equal((await route.POST(request(base))).body.ok, false)
  const failed = harness({ getStarsInvoice: async () => { throw Error('offline') } })
  assert.equal((await failed.load('app/api/bot/stars-invoices/route.ts').POST(request(base))).status, 503)
})

test('H5 issuance snapshots the server eligibility flag; catalogue changes cannot reinterpret it', async () => {
  const h = harness()
  const c = h.load('lib/constants.ts')
  const cases = packageCases(c)
  for (const item of cases) {
    const issued = h.issue(item)
    const plan = JSON.parse(h.snapshots.get(issued.payload).plan_json)
    assert.equal(plan.first_time_only, item.payload === 'gem_purchase_0')
  }
  const issued = h.issue(cases[0])
  c.STAR_PACKAGES[0].first_time_only = false
  c.STAR_PACKAGES.reverse()
  const snapshot = h.snapshots.get(issued.payload)
  assert.equal(h.load('lib/gem-payments.ts').validateStarsInvoice(snapshot, facts(issued), '999').plan.first_time_only, true)
})

test('H5 missing or malformed historical eligibility terms are H4 review, never inferred', async () => {
  for (const invalid of [undefined, null, 0, 1, 'false', 'true', {}, []]) {
    const h = harness()
    const issued = h.issue(packageCases(h.load('lib/constants.ts'))[0])
    const snapshot = h.snapshots.get(issued.payload)
    const plan = JSON.parse(snapshot.plan_json)
    if (invalid === undefined) delete plan.first_time_only
    else plan.first_time_only = invalid
    snapshot.plan_json = JSON.stringify(plan)
    const result = await h.load('app/api/bot/gem-payments/route.ts').POST(request(facts(issued)))
    assert.equal(result.status, 409)
    assert.equal(result.body.status, 'review_required')
    assert.equal(h.reviews.length, 1)
    assert.equal(h.calls.length, 0)
  }
})

test('H5 transaction ineligibility persists diagnostic; review storage failure is not acknowledged as success', async () => {
  for (const storageFailure of [false, true]) {
    // Use the exact error class imported by the real endpoint.
    const errorHarness = harness({ applyGemPurchaseAtomic: async () => {
      const error = new Error('stars_first_purchase_ineligible')
      Object.setPrototypeOf(error, H5Error.prototype)
      throw error
    }, GemPurchaseTransactionError: H5Error,
    ...(storageFailure ? { noteStarsReceiptResult: async () => { throw Error('offline') } } : {}) })
    const issued = errorHarness.issue(packageCases(errorHarness.load('lib/constants.ts'))[0])
    const result = await errorHarness.load('app/api/bot/gem-payments/route.ts').POST(request(facts(issued)))
    assert.equal(result.status, storageFailure ? 503 : 409)
    assert.equal(result.body.status, storageFailure ? 'error' : 'review_required')
    if (!storageFailure) assert.equal(errorHarness.reviews[0].reason, 'stars_first_purchase_ineligible')
  }
})

class H5Error extends Error {}