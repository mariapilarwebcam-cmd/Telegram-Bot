'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { loader, OWNER } = require('./helpers/crypto-invoice-harness.cjs')

const policy = loader()('lib/digital-purchase-policy.ts')
const catalog = loader()('lib/constants.ts')

function request(path, body) {
  return new Request('https://local.invalid/api/' + path, {
    method: 'POST',
    headers: { 'x-telegram-id-validated': OWNER },
    body: JSON.stringify(body),
  })
}

function api(overrides = {}) {
  const auth = { authenticateTelegramRequest: async () => ({ ok: true, telegramId: OWNER }) }
  return loader({
    'next/server': { NextResponse: Response },
    '@/lib/telegram-auth': auth,
    './telegram-auth': auth,
    '@/lib/db-queries': {},
    '@/lib/turso': { db: {} },
    './turso': { db: {} },
    '@/lib/vip-subscription': {},
    './vip-ton-intents': {},
    '@ton/ton': { TonClient: class {}, JettonMaster: {} },
    ...overrides,
  }, { TELEGRAM_BOT_TOKEN: '999:synthetic' })
}

test('all TON issuance routes reject fresh and historical requests before business effects', async () => {
  assert.equal(policy.TON_DIGITAL_PURCHASES_ENABLED, false)
  const effects = []
  const deny = name => () => { effects.push(name); throw Error(name) }
  const db = new Proxy({}, { get: (_, name) => deny(name) })
  const load = api({
    '@/lib/db-queries': db,
    '@/lib/turso': { db },
    './turso': { db },
    './vip-ton-intents': db,
    '@ton/ton': { TonClient: class { open() { deny('TON RPC')() } }, JettonMaster: {} },
    fetch: deny('external request'),
  })
  const endpoints = [
    ['create-crypto-invoice', { package_id: 1 }],
    ['ton-pay/create-transfer', { reference: 'TABOO_' + OWNER + '_gems_1_' + 'a'.repeat(32) }],
    ['ton-pay/create-transfer', { reference: 'VIP_weekly_' + OWNER + '_history' }],
    ['vip-ton/v2/invoice', { plan: 'weekly' }],
    ['vip-ton/v2/transfer', { sender_address: '0:' + 'a'.repeat(64) }],
    ['subscription', { action: 'create_crypto_invoice', plan: 'weekly' }],
  ]
  for (const [path, body] of endpoints) {
    for (const request_id of ['523ca4b2-1111-4111-a111-111111111111', '523ca4b2-2222-4222-a222-222222222222']) {
      const result = await load('app/api/' + path + '/route.ts').POST(request(path, { ...body, request_id }))
      assert.equal(result.status, 403, path)
      assert.deepEqual(await result.json(), { error: 'stars_required' }, path)
    }
  }
  assert.deepEqual(effects, [])
})

const packages = [
  ['gems', catalog.STAR_PACKAGES],
  ['messages', catalog.MESSAGE_PACKAGES],
  ['hybrid', catalog.HYBRID_PACKAGES],
]

test('all 15 products issue Stars at catalog prices and preserve purchase snapshots', async () => {
  const invoices = [], snapshots = [], vipRows = []
  let previousPurchase = null
  const load = api({
    '@/lib/db-queries': {
      getLastPurchase: async () => previousPurchase,
      createStarsInvoice: async snapshot => {
        snapshots.push(snapshot)
        return { invoice_payload: snapshot.invoice_payload, currency: 'XTR', total_amount: snapshot.plan.stars_amount }
      },
      ensureUser: async () => ({ language: 'en' }),
    },
    '@/lib/turso': { db: { execute: async query => {
      if (query.sql.includes('INSERT INTO vip_invoices')) vipRows.push(query)
      return { rows: [] }
    } } },
    fetch: async (url, options) => {
      assert.equal(url, 'https://api.telegram.org/bot999:synthetic/createInvoiceLink')
      invoices.push(JSON.parse(options.body))
      return Response.json({ ok: true, result: 'https://t.me/$synthetic' })
    },
  })
  const issue = load('app/api/create-invoice/route.ts').POST
  const subscribe = load('app/api/subscription/route.ts').POST
  for (const [type, products] of packages) {
    for (const [index, product] of products.entries()) {
      const result = await issue(request('create-invoice', { package_type: type, package_id: index }))
      assert.equal(result.status, 200, type + ' ' + index)
      const invoice = invoices.at(-1), snapshot = snapshots.at(-1)
      const expectedGems = type === 'gems' ? catalog.getFinalGems(product) : product.stars_final_gems ?? 0
      const expectedMessages = type === 'messages' ? catalog.getFinalStarMessages(product) : product.stars_final_messages ?? 0
      assert.equal(invoice.currency, 'XTR')
      assert.equal(invoice.prices[0].amount, product.stars)
      assert.equal(invoice.payload, snapshot.invoice_payload)
      assert.equal(snapshot.package_index, index)
      assert.equal(snapshot.plan.credit_gems, expectedGems)
      assert.equal(snapshot.plan.credit_messages, expectedMessages)
      assert.equal(snapshot.plan.first_time_only, Boolean(product.first_time_only))
    }
  }
  for (const plan of catalog.VIP_PLANS) {
    const result = await subscribe(request('subscription', { action: 'create_invoice', plan: plan.id }))
    assert.equal(result.status, 200, plan.id)
    const invoice = invoices.at(-1), row = vipRows.at(-1)
    assert.equal(invoice.currency, 'XTR')
    assert.equal(invoice.prices[0].amount, plan.stars)
    assert.match(row.sql, /'stars'.*'XTR'/s)
    assert.deepEqual([...row.args], [invoice.payload, OWNER, plan.id, plan.days, plan.stars])
  }
  assert.equal(invoices.length, 15)
  assert.equal(snapshots.length, 11)
  assert.equal(vipRows.length, 4)
  previousPurchase = { id: 1 }
  const firstPurchase = catalog.STAR_PACKAGES.findIndex(product => product.first_time_only)
  assert.equal((await issue(request('create-invoice', { package_type: 'gems', package_id: firstPurchase }))).status, 400)
  assert.equal(invoices.length, 15)
  assert.equal(snapshots.length, 11)
})

function renderShop(category, { premium = 'hybrid', lang = 'es', pending } = {}) {
  let stateIndex = 0
  const state = new Map([[2, false], [3, 'crypto'], [4, category], [5, premium], [11, Boolean(pending)], [13, false]])
  const readTree = (type, props, key) => ({ type, props, key })
  const alerts = [], polls = [], calls = []
  const load = loader({
    react: {
      useState(initial) {
        const index = stateIndex++
        return [state.has(index) ? state.get(index) : initial, () => {}]
      },
      useRef: current => ({ current }),
      useEffect() {},
    },
    'react/jsx-runtime': { jsx: readTree, jsxs: readTree, Fragment: Symbol('Fragment') },
    '@/components/AnimatedNumber': { AnimatedNumber() {} },
    '@/lib/UserContext': { useUser: () => ({ user: { telegram_id: OWNER }, sessionVersion: 1, lang }) },
    '@/lib/telegram-fetch': { tgFetch: async path => {
      calls.push(path)
      return Response.json({ status: 'pending' })
    } },
    '@/lib/crypto-request-client': { readCryptoIntent: () => pending },
    '@/lib/posthog': {},
    '@tonconnect/ui-react': { useTonConnectUI: () => [{ sendTransaction: () => assert.fail('wallet opened') }] },
  }, {}, {
    localStorage: {},
    alert: value => alerts.push(value),
    setInterval: fn => polls.push(fn),
    clearInterval() {},
  })
  return { tree: load('app/shop/page.tsx').default(), alerts, polls, calls }
}

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  return node?.props ? [node, ...elements(node.props.children)] : []
}

function copy(node) {
  if (Array.isArray(node)) return node.map(copy).join(' ').replace(/\s+/g, ' ').trim()
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  return node?.props ? copy(node.props.children) : ''
}

for (const lang of ['es', 'en']) {
  test('shop is Stars-only with full-width VIP actions and no payment selector in ' + lang, () => {
    const vip = renderShop('vip', { lang }).tree
    const cards = elements(vip).filter(node => catalog.VIP_PLANS.some(plan => plan.id === node.key))
    assert.equal(cards.length, 4)
    for (const card of cards) {
      const plan = catalog.VIP_PLANS.find(item => item.id === card.key)
      const buttons = elements(card).filter(node => node.type === 'button')
      assert.equal(buttons.length, 1)
      assert.equal(buttons[0].props.disabled, false)
      assert.ok(copy(buttons[0]).includes(plan.stars + ' Stars'))
      const row = elements(card).find(node => node.props.style?.gridTemplateColumns)
      assert.equal(row.props.style.gridTemplateColumns, '1fr')
    }
    for (const [premium, products] of packages) {
      const tree = renderShop('premium', { premium, lang }).tree
      const nodes = elements(tree)
      const cards = nodes.filter(node => typeof node.key === 'string' && node.key.startsWith('stars_'))
      assert.equal(cards.length, products.length)
      cards.forEach((card, index) => assert.ok(copy(card).includes(products[index].stars + ' Stars')))
      assert.doesNotMatch(copy(tree), /Crypto|USDT|\bTON\b|Stars \+5%|Preparar otra compra|Prepare a different purchase/i)
      const section = nodes.find(node => node.type === 'section' && elements(node).includes(cards[0]))
      const layout = [section.props.children].flat(Infinity).filter(node => node?.props)
      const heading = layout.findIndex(node => node.type === 'h2')
      assert.notEqual(heading, -1)
      const content = layout.slice(heading + 1)
      assert.equal(content.length, 1)
      assert.deepEqual(elements(content[0]).slice(1).filter(node => cards.includes(node)), cards)
    }
    assert.doesNotMatch(copy(vip), /Crypto|USDT|\bTON\b|\$\d/i)
  })
}

test('historical TON review only checks payment and never resumes an unreferenced purchase', async () => {
  for (const reference of [undefined, 'TABOO_' + OWNER + '_gems_1_' + 'a'.repeat(32)]) {
    const { tree, alerts, polls, calls } = renderShop('premium', { pending: { reference, index: 1, type: 'gems' } })
    assert.doesNotMatch(copy(tree), /Preparar otra compra|Prepare a different purchase/)
    const review = elements(tree).find(node => node.type === 'button' && copy(node) === 'Revisar solicitud TON')
    assert.ok(review)
    review.props.onClick()
    assert.equal(polls.length, reference ? 1 : 0)
    assert.equal(alerts.length, reference ? 0 : 1)
    if (reference) await polls[0]()
    assert.deepEqual(calls, reference ? ['/api/check-crypto-payment'] : [])
  }
})
