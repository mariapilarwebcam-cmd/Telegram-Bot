// Real route + real Telegram signature validation; only the existing SQL reconciler is injected.
// No credentials, provider, database services or network.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { createHmac, webcrypto } = require('node:crypto')
const ts = require('typescript')
const ROOT = path.resolve(__dirname, '..')
const TOKEN = 'synthetic-reconciliation-token-not-real'
const NOW = 1800000000000
const REQUEST_ID = 'b1234567-1234-4234-8234-123456789abc'
const USER = 123456789
class Clock extends Date { static now() { return NOW } }
function signed(userId = USER, token = TOKEN) {
  const values = new URLSearchParams({ auth_date: String(NOW / 1000),
    user: JSON.stringify({ id: userId, first_name: 'Synthetic' }) })
  const check = [...values.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => key + '=' + value).join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  values.set('hash', createHmac('sha256', secret).update(check).digest('hex'))
  return values.toString()
}
function load(options = {}) {
  const calls = []
  const compile = (relative, dependencies) => {
    const exports = {}
    const source = readFileSync(path.join(ROOT, relative), 'utf8')
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
      target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS,
    } }).outputText, {
      exports, require(name) {if(name==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs');if(name==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};
        assert(Object.hasOwn(dependencies, name), 'Unexpected import: ' + name)
        return dependencies[name]
      },
      process: { env: options.unconfigured ? {} : { TELEGRAM_BOT_TOKEN: TOKEN } },
      crypto: webcrypto, TextEncoder, URLSearchParams, Uint8Array, Date: Clock,
      console: { log() {}, warn() {}, error() {} },
      fetch() { assert.fail('Network forbidden') },
    }, { filename: relative })
    return exports
  }
  const validator = compile('lib/validate-telegram.ts', {})
  const auth = compile('lib/telegram-auth.ts', { './validate-telegram': validator })
  const route = compile('app/api/image-operations/reconcile/route.ts', {
    'next/server': { NextResponse: { json: (body, init) => Response.json(body, init) } },
    '@/lib/telegram-auth': auth,
    '@/lib/inventory-operations-http': { async reconcileTokenImageOperation(input) {
      calls.push(input)
      if (options.throw) throw new Error('private implementation detail')
      return options.result || { status: 409, body: {
        error: 'operation_unknown', idempotency_scope: 'photo_token_only', retry_safe: false,
      } }
    } },
  })
  return { calls, post: (body = { character_id: 7, request_id: REQUEST_ID }, extra = {}) => route.POST(
    new Request('https://local.invalid/api/image-operations/reconcile', {
      method: 'POST', headers: { 'content-type': 'application/json',
        ...(extra.noAuth ? {} : { authorization: 'tma ' + signed(extra.userId || USER, extra.token || TOKEN) }),
        ...(extra.headers || {}) },
      body: extra.raw === undefined ? JSON.stringify(body) : extra.raw,
    })) }
}

test('reconciliation endpoint requires real signed Telegram auth, ignoring forged identity headers', async () => {
  const h = load()
  const response = await h.post(undefined, { noAuth: true,
    headers: { 'x-telegram-id-validated': String(USER), 'x-telegram-user-id': String(USER) } })
  assert.equal(response.status, 401)
  assert.equal(h.calls.length, 0)
  assert.equal(response.headers.get('cache-control'), 'no-store')
})

test('reconciliation endpoint rejects an invalid Telegram signature', async () => {
  const h = load()
  const response = await h.post(undefined, { token: 'wrong-synthetic-token' })
  assert.equal(response.status, 401)
  assert.equal(h.calls.length, 0)
})

test('reconciliation endpoint derives ownership only from signed user, not body/header hints', async () => {
  const h = load()
  const response = await h.post({ character_id: 7, request_id: ' ' + REQUEST_ID + ' ',
    telegram_id: '999', user_id: '999', is_direct_request: true, is_fantasy_pass: true,
  }, { headers: { 'x-telegram-id-validated': '999' } })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).error, 'operation_unknown')
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].telegramId, String(USER))
  assert.equal(h.calls[0].characterId, 7)
  assert.equal(h.calls[0].requestId, REQUEST_ID)
  assert.deepEqual(Object.keys(h.calls[0]).sort(), ['characterId', 'requestId', 'telegramId'])
})

test('reconciliation endpoint uses the separately signed account when identity changes', async () => {
  const h = load()
  await h.post(undefined, { userId: USER + 1, headers: { 'x-telegram-id-validated': String(USER) } })
  assert.equal(h.calls[0].telegramId, String(USER + 1))
})

test('reconciliation endpoint fails closed when Telegram auth is unconfigured', async () => {
  const h = load({ unconfigured: true })
  assert.equal((await h.post()).status, 503)
  assert.equal(h.calls.length, 0)
})

for (const body of [null, {}, { request_id: REQUEST_ID, character_id: 0 },
  { request_id: REQUEST_ID, character_id: '7' }, { request_id: REQUEST_ID, character_id: 1.5 },
  { request_id: 'not-a-uuid', character_id: 7 }]) {
  test('reconciliation endpoint rejects invalid input ' + JSON.stringify(body), async () => {
    const h = load()
    assert.equal((await h.post(body)).status, 400)
    assert.equal(h.calls.length, 0)
  })
}

test('reconciliation endpoint rejects malformed JSON without invoking SQL helper', async () => {
  const h = load()
  assert.equal((await h.post(undefined, { raw: '{broken' })).status, 400)
  assert.equal(h.calls.length, 0)
})

for (const value of [
  { status: 200, body: { replay: true, message_id: 42, image_url: 'https://images.invalid/x' } },
  { status: 409, body: { error: 'operation_in_progress' } },
  { status: 409, body: { error: 'operation_under_review' } },
  { status: 409, body: { error: 'operation_failed', refunded: true } },
  { status: 409, body: { error: 'idempotency_conflict' } },
]) {
  test('reconciliation endpoint returns existing state ' + (value.body.error || 'published') + ' without generation dispatch', async () => {
    const h = load({ result: value })
    const response = await h.post()
    assert.equal(response.status, value.status)
    assert.deepEqual(await response.json(), value.body)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(h.calls.length, 1)
  })
}

test('reconciliation endpoint hides database details on failure', async () => {
  const h = load({ throw: true })
  const response = await h.post()
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), { error: 'image_reconciliation_failed' })
  assert.equal(response.headers.get('cache-control'), 'no-store')
})