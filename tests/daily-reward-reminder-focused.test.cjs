const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DatabaseSync } = require('node:sqlite')
const { loader, connect } = require('./helpers/narrative-memory-harness.cjs')

function server(t, redisAvailable = true) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  sqlite.exec(`
    CREATE TABLE users (telegram_id TEXT PRIMARY KEY, last_daily_claim TEXT,
      age_verified INTEGER, gender TEXT, interested_in TEXT, onboarding_complete INTEGER);
    INSERT INTO users VALUES
      ('1', NULL, 1, 'female', 'both', 1),
      ('2', NULL, 1, 'male', 'both', 1),
      ('3', NULL, 1, 'female', NULL, 0),
      ('4', datetime('now'), 1, 'female', 'both', 1),
      ('5', datetime('now', '-25 hours'), 1, 'female', 'both', 1);
  `)
  const db = connect(sqlite)
  const keys = new Map()
  const constants = loader()('lib/constants.ts')
  class FakeRedis {
    async eval(script, [key], [ttl]) {
      assert.match(script, /'NX', 'EX'/)
      assert.match(script, /redis.call\('TTL'/)
      assert.equal(ttl, constants.HOURS_BETWEEN_CLAIMS * 3600 + 1)
      if (keys.has(key)) return -keys.get(key)
      keys.set(key, ttl)
      return ttl
    }
  }
  const load = loader({
    globals: { Headers, Blob },
    env: redisAvailable ? { UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'test' } : {},
    '@upstash/redis/cloudflare': { Redis: FakeRedis },
    './telegram-auth': { authenticateTelegramRequest: async request => {
      const id = request.headers.get('authorization')
      return id ? { ok: true, telegramId: id } : { ok: false, status: 401, error: 'unauthorized' }
    } },
    './request-limits': { limitPrivateRequest: async () => ({ ok: true }) },
    './turso': { db },
    '@/lib/turso': { queryOne: async (sql, args) => (await db.execute({ sql, args })).rows[0] },
  })
  const route = load('app/api/daily/reminder/route.ts')
  const post = (id, headers = {}) => route.POST(new Request('https://app.invalid/api/daily/reminder', {
    method: 'POST', headers: { ...headers, ...(id ? { authorization: id } : {}) },
  }))
  return { post, keys, sqlite }
}

test('one simultaneous reminder per eligible account, independent of device', async t => {
  const { post, keys, sqlite } = server(t)
  const responses = await Promise.all([post('1'), post('1'), post('2')])
  const results = await Promise.all(responses.map(response => response.json()))
  assert.equal(results.filter(result => result.show).length, 2)
  assert.equal(results.slice(0, 2).filter(result => result.show).length, 1)
  assert.equal(results[2].show, true)
  assert.match(responses[0].headers.get('cache-control'), /no-store/)
  assert.equal(sqlite.prepare("SELECT last_daily_claim FROM users WHERE telegram_id='1'").get().last_daily_claim, null)
  assert.ok(results[0].retryAfter > 0)
  keys.delete('daily-reminder:v1:1')
  assert.equal((await (await post('1')).json()).show, true)
})

test('auth, identity, onboarding and cooldown gate the presentation reservation', async t => {
  const { post, keys } = server(t)
  assert.equal((await post(null)).status, 401)
  assert.equal((await post('1', { 'x-telegram-id-validated': '2' })).status, 401)
  assert.equal((await post('3')).status, 403)
  assert.equal((await (await post('4')).json()).show, false)
  assert.equal(keys.size, 0)
  assert.equal((await (await post('5')).json()).show, true)
})

test('Redis unavailable disables the optional reminder without changing claims', async t => {
  const { post, keys } = server(t, false)
  assert.equal((await (await post('1')).json()).show, false)
  assert.equal(keys.size, 0)
})

function browser({ lang = 'es', lastClaim = null, blocked = false, pendingKey, claimResponse, hidden = false, reminder } = {}) {
  let cursor, dirty, tree, refreshes = 0
  let now = Date.now()
  const slots = [], queue = [], requests = []
  const data = new Map(pendingKey ? [[pendingKey, '{}']] : [])
  const visibility = new Set()
  const storageListeners = new Set()
  const document = {
    visibilityState: hidden ? 'hidden' : 'visible',
    addEventListener(name, listener) { if (name === 'visibilitychange') visibility.add(listener) },
    removeEventListener(name, listener) { if (name === 'visibilitychange') visibility.delete(listener) },
  }
  const constants = loader()('lib/constants.ts')
  const jsx = (type, props) => ({ type, props })
  const load = loader({
    react: {
      useState(initial) {
        const i = cursor++
        if (!(i in slots)) slots[i] = initial
        return [slots[i], value => { if (slots[i] !== value) { slots[i] = value; dirty = true } }]
      },
      useRef(value) { const i = cursor++; return slots[i] ??= { current: value } },
      useEffect(effect, deps) {
        const i = cursor++
        const previous = slots[i]
        if (!previous || deps.some((dep, j) => dep !== previous.deps[j])) {
          const next = { deps, cleanup: undefined }
          slots[i] = next
          queue.push(() => { previous?.cleanup?.(); next.cleanup = effect() })
        }
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/lib/UserContext': { useUser: () => ({
      user: { telegram_id: '1', last_daily_claim: lastClaim }, lang,
      refresh: async () => { refreshes++ },
    }) },
    '@/lib/telegram-fetch': { tgFetch: async (url, init) => {
      requests.push([url, init.method])
      if (url === '/api/daily/reminder') return reminder?.() ?? Response.json({ show: true, retryAfter: 60 })
      assert.equal(url, '/api/daily')
      return claimResponse ? claimResponse() : Response.json({ claimed: constants.DAILY_MESSAGES })
    } },
    globals: {
      HTMLDialogElement: class { showModal() {} },
      Date: class extends Date { static now() { return now } },
      document,
      window: {
        addEventListener(name, listener) { if (name === 'storage') storageListeners.add(listener) },
        removeEventListener(name, listener) { if (name === 'storage') storageListeners.delete(listener) },
      },
      localStorage: { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) },
    },
  })
  const Modal = load('components/DailyRewardReminder.tsx').default
  const dialog = { open: false, showModal() { this.open = true }, close() { this.open = false } }
  function render() {
    cursor = 0
    dirty = false
    tree = Modal({ blocked })
    if (tree) tree.props.ref.current = dialog
    for (const effect of queue.splice(0)) effect()
  }
  async function settle() {
    for (let i = 0; i < 30; i++) {
      await Promise.resolve()
      if (dirty) render()
    }
  }
  const visit = (node, select) => [...(Array.isArray(node) ? node : [node])].flatMap(child =>
    child && typeof child === 'object' ? [...(select(child) ? [child] : []), ...visit(child.props.children, select)] : [])
  return { requests, data, dialog, constants, settle, render,
    advance(ms) { now += ms },
    block(value) { blocked = value; render() },
    leave() { for (const slot of slots) slot?.cleanup?.() },
    updateStorage(key, value) {
      if (value === null) data.delete(key)
      else data.set(key, value)
      storageListeners.forEach(listener => listener())
    },
    enter() { document.visibilityState = 'visible'; visibility.forEach(listener => listener()) },
    hide() { document.visibilityState = 'hidden'; visibility.forEach(listener => listener()) },
    buttons: () => visit(tree, node => node.type === 'button'),
    status: () => visit(tree, node => node.props.role === 'status')[0]?.props.children,
    icon: () => visit(tree, node => node.type === 'span' && node.props['aria-hidden'])[0]?.props.children,
    heading: () => tree?.props['aria-label'], get refreshes() { return refreshes },
  }
}

test('cooldown, home operations, payments, canjes and gacha suppress even the reminder request', async () => {
  for (const setup of [
    { lastClaim: new Date().toISOString() }, { blocked: true }, { pendingKey: 'taboo:stars:pending:1' },
    { pendingKey: 'taboo:vip-ton:v2:1' }, { pendingKey: 'taboo:ton:v1:1:active' },
    { pendingKey: 'taboo:exchange:v2:1' }, { pendingKey: 'bl09:spin:1' },
    { pendingKey: 'taboo:daily-reminder:until:1' },
  ]) {
    const h = browser(setup)
    if (setup.pendingKey?.includes(':until:')) h.data.set(setup.pendingKey, String(Date.now() + 60000))
    h.render()
    await h.settle()
    assert.equal(h.dialog.open, false)
    assert.deepEqual(h.requests, [])
  }
})

test('a hidden Mini App defers the check until entry and repeated focus does not repeat the request', async () => {
  const h = browser({ hidden: true })
  h.render()
  await h.settle()
  assert.deepEqual(h.requests, [])
  h.enter()
  await h.settle()
  assert.equal(h.dialog.open, true)
  h.enter()
  await h.settle()
  assert.deepEqual(h.requests, [['/api/daily/reminder', 'POST']])
})

test('Spanish dismissal closes the dialog without claiming', async () => {
  const h = browser()
  h.render()
  await h.settle()
  assert.equal(h.heading(), 'Recompensa diaria')
  assert.equal(h.icon(), '🎁')
  assert.equal(h.dialog.open, true)
  const dismiss = h.buttons().find(button => button.props.children === 'Ahora no')
  dismiss.props.onClick()
  await h.settle()
  assert.equal(h.dialog.open, false)
  assert.deepEqual(h.requests, [['/api/daily/reminder', 'POST']])
})

test('dismissal expires with the cycle and a mounted Home can show the next reminder on entry', async () => {
  const h = browser()
  h.render()
  await h.settle()
  h.buttons().find(button => button.props.children === 'Ahora no').props.onClick()
  await h.settle()
  h.advance(59999)
  h.enter()
  await h.settle()
  assert.equal(h.dialog.open, false)
  assert.equal(h.requests.length, 1)
  h.advance(1)
  await h.settle()
  assert.equal(h.requests.length, 1)
  h.enter()
  h.enter()
  await h.settle()
  assert.equal(h.dialog.open, true)
  assert.deepEqual(h.requests, Array.from({ length: 2 }, () => ['/api/daily/reminder', 'POST']))
})

test('a server denial expires and temporary errors allow only a later entry check', async () => {
  for (const [firstResponse, delay] of [
    [Response.json({ show: false, retryAfter: 60 }), 60000],
    [Response.json({ error: 'unavailable' }, { status: 503 }), 300000],
  ]) {
    let first = true
    const h = browser({ reminder: () => {
      if (!first) return Response.json({ show: true, retryAfter: 60 })
      first = false
      return firstResponse
    } })
    h.render()
    await h.settle()
    h.advance(delay - 1)
    h.enter()
    await h.settle()
    assert.equal(h.requests.length, 1)
    assert.equal(h.dialog.open, false)
    h.advance(1)
    h.enter()
    await h.settle()
    assert.equal(h.requests.length, 2)
    assert.equal(h.dialog.open, true)
  }
})

test('another Home modal or a payment in another tab dismisses the reminder without reopening in that cycle', async () => {
  for (const operate of [
    (h, active) => h.block(active),
    (h, active) => h.updateStorage('taboo:stars:pending:1', active ? '{}' : null),
  ]) {
    const h = browser()
    h.render()
    await h.settle()
    assert.equal(h.dialog.open, true)
    operate(h, true)
    await h.settle()
    assert.equal(h.dialog.open, false)
    operate(h, false)
    h.enter()
    await h.settle()
    assert.equal(h.dialog.open, false)
    assert.equal(h.requests.length, 1)
  }
})

test('navigating away or starting an operation while the request is in flight discards the presentation', async () => {
  for (const interrupt of [h => h.leave(), h => h.block(true)]) {
    let resolve
    const h = browser({ reminder: () => new Promise(done => { resolve = done }) })
    h.render()
    interrupt(h)
    resolve(Response.json({ show: true, retryAfter: 60 }))
    await h.settle()
    assert.equal(h.dialog.open, false)
    assert.equal(h.requests.length, 1)
  }
})

test('returning to Home closes an open reminder when a payment began while hidden', async () => {
  const h = browser()
  h.render()
  await h.settle()
  assert.equal(h.dialog.open, true)
  h.hide()
  h.updateStorage('taboo:stars:pending:1', '{}')
  h.enter()
  await h.settle()
  assert.equal(h.dialog.open, false)
  assert.equal(h.requests.length, 1)
})

test('English claim is voluntary and two clicks send one POST', async () => {
  const h = browser({ lang: 'en' })
  h.render()
  await h.settle()
  assert.equal(h.heading(), 'Daily reward')
  const button = h.buttons().find(button => button.props.children === 'Claim')
  await Promise.all([button.props.onClick(), button.props.onClick()])
  await h.settle()
  assert.equal(h.status(), `You received ${h.constants.DAILY_MESSAGES} free messages.`)
  assert.equal(h.refreshes, 1)
  assert.deepEqual(h.requests, [['/api/daily/reminder', 'POST'], ['/api/daily', 'POST']])
})

test('another completed claim and an uncertain response do not retry or expose internals', async () => {
  for (const [response, message] of [
    [() => Response.json({ last_daily_claim: '2026-12-10 12:00:00' }, { status: 429 }), /Ya reclamaste/],
    [() => new Response('<html>internal details</html>', { status: 502 }), /No pudimos confirmar/],
  ]) {
    const h = browser({ claimResponse: response })
    h.render()
    await h.settle()
    await h.buttons()[0].props.onClick()
    await h.settle()
    assert.match(h.status(), message)
    assert.equal(h.buttons().length, 1)
    assert.deepEqual(h.requests, [['/api/daily/reminder', 'POST'], ['/api/daily', 'POST']])
  }
})
