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

function harness(overrides = {}) {
  const cache = new Map()
  const calls = []
  const blocked = () => assert.fail('Offline boundary violated')
  const db = {
    prepareStarsReceipt: async (_bot, facts, plan) => ({ id: 1, ...facts, plan_json: JSON.stringify(plan) }),
    finishStarsReceiptDuplicate: async () => {},
    noteStarsReceiptResult: async () => {},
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
      'app/api/bot/gem-payments/route.ts'].includes(file), `Forbidden module: ${file}`)
    const compiled = ts.transpileModule(readFileSync(path.join(root, file), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
      reportDiagnostics: true,
    })
    assert.equal((compiled.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
    const module = { exports: {} }
    cache.set(file, module.exports)
    function requireAllowed(id) {
      if (id === 'crypto') return { timingSafeEqual: crypto.timingSafeEqual }
      if (id === './levels') return load('lib/levels.ts')
      if (id === './constants') return load('lib/constants.ts')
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
      console: { error() {} }, fetch: blocked, WebSocket: blocked,
    }, { filename: file })
    return module.exports
  }
  return { load, calls }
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

test('endpoint rejects original mismatches before all database calls', async () => {
  for (const item of packageCases(harness().load('lib/constants.ts'))) {
    for (const changes of [{ total_amount: item.amount - 1 }, { total_amount: item.amount + 1 }, { currency: 'USD' }]) {
      const h = harness()
      const result = await h.load('app/api/bot/gem-payments/route.ts').POST(request(facts(item, changes)))
      assert.equal(result.status, 400)
      assert.equal(result.body.status, 'rejected')
      assert.equal(result.body.reason, changes.currency ? 'invalid_currency' : 'amount_mismatch')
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
  const result = await h.load('app/api/bot/gem-payments/route.ts').POST(request(facts(item)))
  assert.equal(result.body.status, 'duplicate')
  assert.ok(h.calls.every(call => typeof call === 'string'))
  assert.ok(!h.calls.includes('commission'))
})

test('new Stars flow cannot credit without a durable receipt', async () => {
  const h = harness({ prepareStarsReceipt: async () => { throw new Error('receipt unavailable') } })
  const item = packageCases(h.load('lib/constants.ts'))[0]
  const result = await h.load('app/api/bot/gem-payments/route.ts').POST(request(facts(item)))
  assert.equal(result.status, 503)
  assert.equal(h.calls.length, 0)
})

test('all valid packages forward server-derived benefits and unchanged charge identity', async () => {
  for (const item of packageCases(harness().load('lib/constants.ts'))) {
    const h = harness()
    const result = await h.load('app/api/bot/gem-payments/route.ts').POST(request(facts(item)))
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