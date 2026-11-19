// Etapa 3.2: secuencia transaccional de /api/generate-image con tokens.
// Ejerce los helpers reales que usa la ruta sobre SQLite temporal. Sin red ni .env.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const ts = require('typescript')
const { DatabaseSync } = require('node:sqlite')

const root = path.resolve(__dirname, '..')
const read = file => readFileSync(path.join(root, file), 'utf8')
const migrations = [
  read('migrations/007_inventory_gift_ledger.sql'),
  read('migrations/008_inventory_consumption_reservations.sql'),
  read('migrations/009_inventory_operation_results.sql'),
]

const compiledModules = new Map()
function runModule(file, dependencies = {}) {
  const exports = {}
  if (!compiledModules.has(file)) {
    compiledModules.set(file, ts.transpileModule(read(file), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText)
  }
  const compiled = compiledModules.get(file)
  vm.runInNewContext(compiled, {
    exports, require: name => {if(name==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs');if(name==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};
      if(name==='@/lib/image-prompt')return require('./helpers/image-prompt.cjs').loadImagePrompt(dependencies)
      if(name==='@/lib/character-catalog')return require('./helpers/character-catalog.cjs')
      if(name === '@/lib/commercial-events'||name === '@/lib/commercial-runtime')return require('./helpers/commercial-disabled.cjs')
      if (name === '@/lib/photo-rights') return {photoRightsSchemaPresent:async()=>false,registerPublishedPhoto:async()=>{}}
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected import ${name}`)
      return dependencies[name]
    },
    process: { env: { NEXT_PUBLIC_R2_PUBLIC_URL: 'https://images.invalid' } },
    console: { log() {}, warn() {}, error() {} }, Buffer, URL, setTimeout, clearTimeout,
    AbortController, fetch() { assert.fail('Network forbidden') },
    Math, Date, Number, Object, Array, JSON, Set, Map, Promise, Error, String, Boolean, BigInt,
  }, { filename: file })
  return exports
}

const capacity = runModule('lib/inventory-capacity.ts')
const operations = runModule('lib/inventory-operations.ts', { 'node:crypto': require('node:crypto') })

// Stub de @/lib/turso sobre la sala activa: cada transaction() abre BEGIN IMMEDIATE.
let active = null
const turso = {
  async execute(input) { return adapter(active).execute(input) },
  async transaction() {
    const database = active
    database.exec('BEGIN IMMEDIATE')
    let done = false
    return {
      execute: async ({ sql, args = [] }) => adapter(database).execute({ sql, args }),
      commit: async () => { database.exec('COMMIT'); done = true },
      rollback: async () => { if (!done) database.exec('ROLLBACK'); done = true },
    }
  },
}

const http = runModule('lib/inventory-operations-http.ts', {
  '@/lib/inventory-capacity': capacity,
  '@/lib/inventory-operations': operations,
  '@/lib/turso': { db: turso },
})

const USER = 'user-1'
const OTHER_USER = 'user-2'
const CHARACTER = 7
const FOREIGN_CHARACTER = 8
const BASE = 'https://images.invalid'

const LEGACY = `
CREATE TABLE user_inventory (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT,
  item_type TEXT, item_key TEXT);
CREATE TABLE user_characters (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT,
  character_name TEXT, gender TEXT, archetype TEXT, personality TEXT, equipped_outfit TEXT,
  owned_outfits TEXT DEFAULT '[]', is_active INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE generated_images (id INTEGER PRIMARY KEY AUTOINCREMENT, tag_key TEXT, archetype TEXT,
  gender TEXT, mood TEXT, level_bucket TEXT, r2_key TEXT, blur_r2_key TEXT, r2_url TEXT,
  prompt_used TEXT, times_used INTEGER DEFAULT 0, reports INTEGER DEFAULT 0,
  status TEXT DEFAULT 'candidate', max_level INTEGER, character_key TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, first_user_id TEXT);
CREATE TABLE photo_offers (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, image_id INTEGER,
  character_id INTEGER, price_gems INTEGER, source TEXT, state TEXT DEFAULT 'locked',
  paid_with TEXT, created_at INTEGER, unlocked_at INTEGER);
CREATE TABLE conversation_history (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT,
  character_id INTEGER, role TEXT, content TEXT, reaction TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`

function adapter(db) {
  return {
    async execute({ sql, args = [] }) {
      const statement = db.prepare(sql)
      const rows = statement.all(...args)
      const changes = db.prepare('SELECT changes() AS c').get().c
      return { rows, rowsAffected: Number(changes) }
    },
  }
}

function openDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(LEGACY)
  for (const migration of migrations) db.exec(migration)
  const insertCharacter = db.prepare(`INSERT INTO user_characters
    (id, telegram_id, character_name, gender, archetype, personality) VALUES (?, ?, ?, ?, ?, ?)`)
  insertCharacter.run(CHARACTER, USER, 'Test', 'female', 'model', 'kind')
  insertCharacter.run(FOREIGN_CHARACTER, OTHER_USER, 'Other', 'female', 'model', 'kind')
  db.exec(`CREATE TABLE IF NOT EXISTS inventory_limits_activation (id INTEGER PRIMARY KEY,
    activation_key TEXT NOT NULL, activated_at INTEGER NOT NULL, gacha_history_watermark INTEGER NOT NULL)`)
  active = db
  return { db }
}

const room = t => {
  const opened = openDb()
  t.after(() => { opened.db.close() })
  return opened
}

const count = (db, sql) => Number(db.prepare(sql).get().c)
const activate = db => db.exec(`INSERT INTO inventory_limits_activation
  (id, activation_key, activated_at, gacha_history_watermark) VALUES (1, 'k', 1, 0)`)
const addToken = (db, key = 'level_34') =>
  db.prepare('INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, ?, ?)')
    .run(USER, 'photo_token', key)
const tokens = db => count(db, `SELECT COUNT(*) AS c FROM user_inventory WHERE item_type = 'photo_token'`)
const operationRows = db => count(db, 'SELECT COUNT(*) AS c FROM inventory_operation_results')
const reservationStatus = db =>
  db.prepare('SELECT status, item_key FROM inventory_consumption_reservations').all().map(row => ({ ...row }))

const prepare = (db, requestId, options = {}) => http.prepareTokenImageOperation({
  telegramId: options.telegramId ?? USER,
  characterId: options.characterId ?? CHARACTER,
  requestId,
  fingerprint: options.fingerprint ?? `fp-${requestId}`,
})

async function beginAndGenerate(operationId) {
  assert.equal(await http.beginProviderAttempt(operationId), true)
  await http.recordProviderFinished(operationId, 'ref-1')
  await http.recordGenerated(operationId)
  await http.recordStoredImage(operationId, {
    imageUrl: `${BASE}/o.webp`, r2Key: 'orig/o.webp', blurR2Key: 'blur/o.webp',
  })
}

const publishInput = (operationId, overrides = {}) => ({
  operationId,
  telegramId: USER,
  characterId: CHARACTER,
  image: {
    tagKey: 'tag', archetype: 'model', gender: 'female', mood: 'warm', levelBucket: 'sfw',
    r2Key: 'orig/o.webp', blurR2Key: 'blur/o.webp', characterKey: 'model_female',
    maxLevel: 3, imageUrl: `${BASE}/o.webp`, promptUsed: 'prompt', firstUserId: USER,
  },
  offer: { priceGems: 0, source: 'generated' },
  messageContent: 'Test te envia una foto\n\n![Selfie](https://images.invalid/o.webp)',
  ...overrides,
})

// Real POST + real economic helpers; only unrelated dependencies are simulated.
function routeHarness(db, options = {}) {
  db.exec(`CREATE TABLE image_generations (id INTEGER PRIMARY KEY, telegram_id TEXT,
    character_id INTEGER, tag_key TEXT, model TEXT, level INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP)`)
  const calls = { resolution: 0, provider: 0, storage: 0, subscription: 0, economic: 0 }
  const events = []
  let responseFailed = false
  const character = options.character || { gender: 'female', archetype: 'model', character_name: 'Test', equipped_outfit: null }
  const realHttp = { ...http,
    async releaseFailedTokenImageQuota(id) {
      if (options.cleanupFailure) {
        events.push('cleanup_failure')
        throw new Error('synthetic cleanup failure')
      }
      return http.releaseFailedTokenImageQuota(id)
    },
    async prepareTokenImageOperation(input) {
      if (options.prepareFailure) throw new Error('synthetic preparation database failure')
      return http.prepareTokenImageOperation(input)
    },
    async resolveOperationFailure(id) {
      calls.resolution++
      events.push('resolution')
      if (options.resolutionFailure === 'begin') throw new Error('synthetic transaction failure')
      const result = await http.resolveOperationFailure(id)
      if (options.resolutionFailure === 'after_commit' && calls.resolution === 1) {
        throw new Error('synthetic lost commit acknowledgement')
      }
      return result
    },
  }
  const post = runModule('app/api/generate-image/route.ts', {
    'next/server': { NextResponse: { json(body, init) {
      if (options.responseFailure && !responseFailed && (body.error === 'context_limit_reached' || body.error === 'Error al generar la imagen') && calls.resolution === 1) {
        responseFailed = true
        throw new Error('synthetic response failure after internal recovery')
      }
      return Response.json(body, init)
    } } },
    '@/lib/inventory-operations': operations,
    '@/lib/inventory-operations-http': realHttp,
    '@/lib/db-queries': {
      ensureUser: async () => ({ language: 'es', gems: 100, purchased_gems: 100 }),
      getCharacter: async () => character,
      countUserMessages: async () => options.boostFailure ? 1 : 20,
      getSpendState: async () => null,
      async getActiveSubscription() {
        calls.subscription++
        if (options.subscriptionFailure !== false) {
          if (!options.noToken) {
            assert.equal(tokens(db), 0)
            assert.equal(db.prepare('SELECT status FROM inventory_operation_results').get().status, 'pending')
            assert.equal(reservationStatus(db)[0].status, 'pending')
          }
          throw new Error('synthetic subscription database failure')
        }
        if (options.recoverDuringRequest) {
          db.exec("UPDATE inventory_operation_results SET created_at = datetime('now', '-901 seconds')")
          await http.recoverStaleTokenImageOperation(db.prepare('SELECT id FROM inventory_operation_results').get().id)
        }
        return options.vip ? { status: 'active' } : null
      },
      insertGemTransaction: async () => {}, updateSpendState: async () => {},
      getSeenR2Indices: async () => new Set([1, 2, 3, 4]),
      getUserTopTags: async () => [], getAvailablePoolImage: async () => null,
      saveContentTags: async () => {},
    },
    '@/lib/constants': { VIP_LIMITS: {}, MAX_GENERATIONS_PER_CONTEXT_PER_USER: 10,
      getCharacterFace: () => 'synthetic face', getCharacterImageUrl: () => 'https://images.invalid/seed.webp' },
    '@/lib/levels': {
      getLevelFromMessages(n) {
        if (options.crashIfLevelRecomputed) throw new Error('mutable level must not affect replay')
        if (options.boostFailure && n !== 1) throw new Error('synthetic boost failure')
        return { level: n === 1 ? 1 : 3 }
      },
      getImageCost: () => 10, getFaceVisibility: () => 'full', getClothingLevel: () => 'clothed',
    },
    '@/lib/image-generation-profile': {
      resolveImageGenerationProfile: () => ({ mode: 'legacy' }),
      resolveCharacterImageIdentity: () => ({ mode: 'reference' }),
    },
    '@/lib/image-provider-factory': { createImageProvider: async () => {
      if (options.beforeProviderFailure) throw new Error('synthetic factory failure')
      return { providerId: 'wiro', modelId: 'synthetic', capabilities: { architecture: 'legacy' },
        provider: { async generate() { calls.provider++; throw new Error('synthetic provider failure') } } }
    } },
    '@/lib/image-storage': { async storeGeneratedImage() { calls.storage++; assert.fail('Unexpected storage') } },
    '@/lib/runware-turbo-compositor': {}, '@/lib/runware-turbo-pool': {},
    '@/lib/operation-budget': { createOperationBudget: () => ({
      check() {},
      dispose() { events.push('dispose') },
      signal: undefined,
    }) },
    '@/lib/r2-upload': { r2Available: false, buildTagKey: () => 'synthetic-tag' },
    '@/lib/turso': {
      db: turso,
      queryOne: async (sql, args = []) => {
        if (sql.includes('UPDATE users')) calls.economic++
        return (await adapter(db).execute({ sql, args })).rows[0] ?? null
      },
      query: async () => [],
      execute: async (sql, args = []) => {
        if (sql.includes('UPDATE users')) calls.economic++
        if (options.cleanupFailure && sql.includes('DELETE FROM image_generations')) {
          events.push('cleanup_failure')
          throw new Error('synthetic cleanup failure')
        }
        if (options.limit && sql.includes('INSERT INTO image_generations')) return { rowsAffected: 0 }
        const result = await adapter(db).execute({ sql, args })
        return { ...result, lastInsertRowid: db.prepare('SELECT last_insert_rowid() AS id').get().id }
      },
    },
  }).POST
  const reconcile = runModule('app/api/image-operations/reconcile/route.ts', {
    'next/server': { NextResponse: { json: (body, init) => Response.json(body, init) } },
    '@/lib/telegram-auth': { authenticateTelegramRequest: async request => ({
      ok: true, telegramId: request.headers.get('x-fixture-authenticated-user') || USER,
    }) },
    '@/lib/inventory-operations-http': http,
  }).POST
  return { calls, events,
    reconcile: (requestId, identity = {}) => reconcile(new Request('https://local.invalid/api/image-operations/reconcile', {
      method: 'POST', headers: { 'content-type': 'application/json',
        'x-fixture-authenticated-user': identity.userId || USER },
      body: JSON.stringify({ character_id: identity.characterId || CHARACTER, request_id: requestId }),
    })),
    post: (requestId, body = {}) => post(new Request('https://local.invalid/api', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-id-validated': USER },
    body: JSON.stringify({ character_id: CHARACTER, request_id: requestId, ...body }),
  })) }
}

test('POST subscription exception refunds committed consumption once; replay is terminal', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db, 'level_44')
  const h = routeHarness(db)
  const id = randomUUID()
  assert.equal((await h.post(id)).status, 500)
  assert.equal(tokens(db), 1)
  assert.equal(db.prepare('SELECT item_key FROM user_inventory').get().item_key, 'level_44')
  const row = db.prepare('SELECT * FROM inventory_operation_results').get()
  assert.equal(row.status, 'failed')
  assert.equal(row.refunded, 1)
  assert.equal(row.resolution_code, 'non_delivery_refund')
  assert.deepEqual(reservationStatus(db), [{ status: 'refunded', item_key: 'level_44' }])
  const replay = await h.post(id)
  assert.equal(replay.status, 409)
  assert.deepEqual(await replay.json(), { error: 'operation_failed', refunded: true })
  assert.equal(await http.resolveOperationFailure(row.id), 'final')
  assert.equal(tokens(db), 1)
  assert.deepEqual(h.calls, { resolution: 1, provider: 0, storage: 0, subscription: 1, economic: 0 })
})

for (const scenario of ['noToken', 'prepareFailure', 'boostFailure']) {
  test(`POST recovery only follows confirmed consumption: ${scenario}`, async t => {
    const { db } = room(t)
    activate(db)
    if (scenario !== 'noToken') addToken(db)
    const h = routeHarness(db, { [scenario]: true })
    assert.equal((await h.post(randomUUID())).status, 500)
    assert.equal(h.calls.resolution, scenario === 'boostFailure' ? 1 : 0)
    assert.equal(tokens(db), scenario === 'noToken' ? 0 : 1)
    assert.equal(operationRows(db), scenario === 'boostFailure' ? 1 : 0)
  })
}

for (const failure of ['begin', 'insert', 'after_commit']) {
  test(`POST controls resolution database failure without blind legacy refund: ${failure}`, async t => {
    const { db } = room(t)
    activate(db)
    addToken(db)
    if (failure === 'insert') db.exec(`CREATE TRIGGER reject_refund BEFORE INSERT ON user_inventory
      BEGIN SELECT RAISE(ABORT, 'synthetic refund insert failure'); END`)
    const h = routeHarness(db, { resolutionFailure: failure })
    assert.equal((await h.post(randomUUID())).status, 500)
    assert.equal(h.calls.resolution, 1)
    assert.equal(tokens(db), failure === 'after_commit' ? 1 : 0)
    const row = db.prepare('SELECT * FROM inventory_operation_results').get()
    assert.equal(row.status, failure === 'after_commit' ? 'failed' : 'pending')
    assert.equal(reservationStatus(db)[0].status, failure === 'after_commit' ? 'refunded' : 'pending')
    if (failure === 'insert') db.exec('DROP TRIGGER reject_refund')
    await http.resolveOperationFailure(row.id)
    await http.resolveOperationFailure(row.id)
    assert.equal(tokens(db), 1)
  })
}

for (const resolutionFailure of [undefined, 'after_commit']) {
  test(`POST outer catch shares successful resolution or retries rejected resolution: ${resolutionFailure ?? 'success'}`, async t => {
    const { db } = room(t)
    activate(db)
    addToken(db)
    const h = routeHarness(db, { subscriptionFailure: false, limit: true, responseFailure: true, resolutionFailure })
    assert.equal((await h.post(randomUUID())).status, 500)
    assert.equal(h.calls.resolution, resolutionFailure ? 2 : 1)
    assert.equal(tokens(db), 1)
    assert.equal(db.prepare('SELECT status FROM inventory_operation_results').get().status, 'failed')
  })
}

for (const beforeProviderFailure of [true, false]) {
  test(`POST internal generation recovery preserves provider boundary: ${beforeProviderFailure}`, async t => {
    const { db } = room(t)
    activate(db)
    addToken(db)
    const h = routeHarness(db, { subscriptionFailure: false, beforeProviderFailure })
    assert.equal((await h.post(randomUUID())).status, 500)
    assert.equal(h.calls.resolution, 1)
    assert.equal(h.calls.provider, beforeProviderFailure ? 0 : 1)
    assert.equal(tokens(db), beforeProviderFailure ? 1 : 0)
    assert.equal(db.prepare('SELECT status FROM inventory_operation_results').get().status, beforeProviderFailure ? 'failed' : 'review')
  })
}

for (const beforeProviderFailure of [true, false]) {
  test(`S32-02 cleanup failure preserves internal resolution and replay: ${beforeProviderFailure}`, async t => {
    const { db } = room(t)
    activate(db)
    addToken(db, ' original-key ')
    const h = routeHarness(db, {
      subscriptionFailure: false,
      beforeProviderFailure,
      cleanupFailure: true,
    })
    const requestId = randomUUID()

    const response = await h.post(requestId)
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), {
      error: 'Error al generar la imagen',
    })

    const row = db.prepare('SELECT * FROM inventory_operation_results').get()
    assert.equal(row.status, beforeProviderFailure ? 'failed' : 'review')
    assert.equal(row.provider_started_at === null, beforeProviderFailure)
    assert.equal(tokens(db), beforeProviderFailure ? 1 : 0)
    assert.deepEqual(reservationStatus(db), [{
      status: beforeProviderFailure ? 'refunded' : 'pending',
      item_key: ' original-key ',
    }])
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM image_generations'), 1)
    assert.equal(h.calls.resolution, 1)
    assert.equal(h.calls.provider, beforeProviderFailure ? 0 : 1)
    assert.deepEqual(h.events, ['resolution', 'cleanup_failure', 'dispose'])

    const callsBeforeReplay = { ...h.calls }
    const replay = await h.post(requestId)
    assert.equal(replay.status, 409)
    assert.deepEqual(await replay.json(), beforeProviderFailure
      ? { error: 'operation_failed', refunded: true }
      : { error: 'operation_under_review' })
    assert.deepEqual(h.calls, callsBeforeReplay)
    assert.deepEqual(h.events, ['resolution', 'cleanup_failure', 'dispose'])
    assert.equal(tokens(db), beforeProviderFailure ? 1 : 0)
  })
}

test('S32-02 cleanup and resolution failures do not trigger a blind refund', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db)
  const h = routeHarness(db, {
    subscriptionFailure: false,
    cleanupFailure: true,
    resolutionFailure: 'begin',
  })

  const response = await h.post(randomUUID())
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), {
    error: 'Error al generar la imagen',
  })
  assert.deepEqual(h.events, ['resolution', 'cleanup_failure', 'dispose'])
  assert.equal(h.calls.resolution, 1)
  assert.equal(h.calls.provider, 1)
  assert.equal(tokens(db), 0)
  assert.equal(
    db.prepare('SELECT status FROM inventory_operation_results').get().status,
    'pending',
  )
  assert.deepEqual(reservationStatus(db), [{
    status: 'pending',
    item_key: 'level_34',
  }])
})

test('interruptor inactivo: no escribe operacion ni consume token', async t => {
  const { db } = room(t)
  addToken(db)
  assert.deepEqual({ ...(await prepare(db, randomUUID())) }, { kind: 'disabled' })
  assert.equal(operationRows(db), 0)
  assert.equal(tokens(db), 1)
})

test('consumo unico: operacion y reserva pendientes en la misma transaccion', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db, 'level_44')
  const result = await prepare(db, randomUUID())
  assert.equal(result.kind, 'consumed')
  assert.equal(result.itemKey, 'level_44')
  assert.equal(tokens(db), 0)
  const row = db.prepare('SELECT status, character_id, provider_started_at FROM inventory_operation_results').get()
  assert.equal(row.status, 'pending')
  assert.equal(row.character_id, CHARACTER)
  assert.equal(row.provider_started_at, null)
  assert.deepEqual(reservationStatus(db), [{ status: 'pending', item_key: 'level_44' }])
})

test('publicacion atomica: imagen, oferta gratuita, mensaje, operacion y reserva', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db)
  const prepared = await prepare(db, randomUUID())
  await beginAndGenerate(prepared.operationId)

  const published = await http.publishPreparedImageOperation(publishInput(prepared.operationId))
  assert.equal(published.kind, 'published')
  assert.equal(published.locked, false)
  assert.ok(published.offerId)
  await http.recordDelivered(prepared.operationId)

  const image = db.prepare('SELECT status, r2_url FROM generated_images').get()
  assert.equal(image.status, 'active')
  assert.equal(image.r2_url, `${BASE}/o.webp`)
  const offer = db.prepare('SELECT price_gems, state FROM photo_offers').get()
  assert.equal(offer.price_gems, 0)
  assert.equal(offer.state, 'unlocked')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM conversation_history'), 1)

  const operation = db.prepare(`SELECT status, image_id, message_id, offer_id, published_at, delivered_at,
    resolution_code, generated_at, stored_at FROM inventory_operation_results`).get()
  assert.equal(operation.status, 'succeeded')
  assert.equal(operation.image_id, published.imageId)
  assert.equal(operation.message_id, published.messageId)
  assert.equal(operation.offer_id, published.offerId)
  assert.ok(operation.published_at)
  assert.ok(operation.delivered_at)
  assert.equal(operation.resolution_code, 'published')
  assert.deepEqual(reservationStatus(db), [{ status: 'succeeded', item_key: 'level_34' }])
})

test('replay tras publicar: 200 con message_id sin proveedor ni consumo extra', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db)
  const requestId = randomUUID()
  const prepared = await prepare(db, requestId)
  await beginAndGenerate(prepared.operationId)
  const published = await http.publishPreparedImageOperation(publishInput(prepared.operationId))

  addToken(db, 'level_34')
  const replay = await prepare(db, requestId)
  assert.equal(replay.kind, 'respond')
  assert.equal(replay.status, 200)
  assert.equal(replay.body.replay, true)
  assert.equal(replay.body.message_id, published.messageId)
  assert.equal(tokens(db), 1)
  assert.equal(operationRows(db), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM generated_images'), 1)
})

test('conflicto de idempotencia: misma request_id con otra huella devuelve 409', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db)
  addToken(db)
  const requestId = randomUUID()
  const first = await prepare(db, requestId, { fingerprint: 'fp-a' })
  assert.equal(first.kind, 'consumed')

  const conflict = await prepare(db, requestId, { fingerprint: 'fp-b' })
  assert.equal(conflict.kind, 'respond')
  assert.equal(conflict.status, 409)
  assert.equal(conflict.body.error, 'idempotency_conflict')
  assert.equal(tokens(db), 1)
  assert.equal(operationRows(db), 1)
})

test('replay de estados no terminales o fallidos: 409 estable', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db)
  addToken(db)

  const requestA = randomUUID()
  const pending = await prepare(db, requestA)
  const inProgress = await prepare(db, requestA)
  assert.equal(inProgress.status, 409)
  assert.equal(inProgress.body.error, 'operation_in_progress')

  await beginAndGenerate(pending.operationId)
  await http.resolveOperationFailure(pending.operationId)
  const reviewReplay = await prepare(db, requestA)
  assert.equal(reviewReplay.status, 409)
  assert.equal(reviewReplay.body.error, 'operation_under_review')

  const requestB = randomUUID()
  const failed = await prepare(db, requestB)
  assert.equal(await http.resolveOperationFailure(failed.operationId), 'refunded')
  const failedReplay = await prepare(db, requestB)
  assert.equal(failedReplay.status, 409)
  assert.equal(failedReplay.body.error, 'operation_failed')
  assert.equal(failedReplay.body.refunded, true)
})

test('sin token: no queda operacion huerfana', async t => {
  const { db } = room(t)
  activate(db)
  const prepared = await prepare(db, randomUUID())
  assert.deepEqual({ ...prepared }, { kind: 'unavailable' })
  assert.equal(operationRows(db), 0)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_consumption_reservations'), 0)
})

test('fallo antes del proveedor: reembolso con la clave original', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db, 'legacy-key-9')
  const prepared = await prepare(db, randomUUID())
  assert.equal(prepared.kind, 'consumed')
  assert.equal(await http.resolveOperationFailure(prepared.operationId), 'refunded')

  const restored = db.prepare(`SELECT item_key FROM user_inventory WHERE item_type = 'photo_token'`).all()
  assert.deepEqual(restored.map(row => row.item_key), ['legacy-key-9'])
  const operation = db.prepare('SELECT status, refunded, resolution_code FROM inventory_operation_results').get()
  assert.equal(operation.status, 'failed')
  assert.equal(operation.refunded, 1)
  assert.equal(operation.resolution_code, 'non_delivery_refund')
  assert.deepEqual(reservationStatus(db), [{ status: 'refunded', item_key: 'legacy-key-9' }])
})

test('fallo despues del intento: revision sin reembolso y resolucion idempotente', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db)
  const prepared = await prepare(db, randomUUID())
  await beginAndGenerate(prepared.operationId)

  assert.equal(await http.resolveOperationFailure(prepared.operationId), 'review')
  // Reintento: sigue en revisión, sin reembolso ni segunda escritura.
  assert.equal(await http.resolveOperationFailure(prepared.operationId), 'review')

  assert.equal(tokens(db), 0)
  const operation = db.prepare('SELECT status, refunded, review_reason, review_deadline FROM inventory_operation_results').get()
  assert.equal(operation.status, 'review')
  assert.equal(operation.refunded, 0)
  assert.equal(operation.review_reason, 'delivery_unconfirmed')
  assert.ok(operation.review_deadline > 0)
  assert.deepEqual(reservationStatus(db), [{ status: 'pending', item_key: 'level_34' }])
})

test('fallo de publicacion: rollback total y operacion aun pendiente', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db)
  const prepared = await prepare(db, randomUUID())
  await beginAndGenerate(prepared.operationId)

  await assert.rejects(
    () => http.publishPreparedImageOperation(publishInput(prepared.operationId, { characterId: FOREIGN_CHARACTER })),
    /character_mismatch/,
  )

  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM generated_images'), 0)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM photo_offers'), 0)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM conversation_history'), 0)
  const operation = db.prepare('SELECT status, published_at, message_id FROM inventory_operation_results').get()
  assert.equal(operation.status, 'pending')
  assert.equal(operation.published_at, null)
  assert.equal(operation.message_id, null)
  assert.deepEqual(reservationStatus(db), [{ status: 'pending', item_key: 'level_34' }])

  assert.equal(await http.resolveOperationFailure(prepared.operationId), 'review')
})

test('segunda publicacion: already_published sin duplicar artefactos', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db)
  const prepared = await prepare(db, randomUUID())
  await beginAndGenerate(prepared.operationId)
  const first = await http.publishPreparedImageOperation(publishInput(prepared.operationId))
  const second = await http.publishPreparedImageOperation(publishInput(prepared.operationId))

  assert.equal(first.kind, 'published')
  assert.deepEqual({ ...second }, { kind: 'already_published' })
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM generated_images'), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM photo_offers'), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM conversation_history'), 1)
})

test('replay con personaje distinto: conflicto sin consumir ni publicar', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db)
  addToken(db)
  const requestId = randomUUID()
  const prepared = await prepare(db, requestId)
  await beginAndGenerate(prepared.operationId)

  const mismatch = await prepare(db, requestId, { characterId: FOREIGN_CHARACTER })
  assert.equal(mismatch.kind, 'respond')
  assert.equal(mismatch.status, 409)
  assert.equal(mismatch.body.error, 'idempotency_conflict')
  assert.equal(tokens(db), 1)
  assert.equal(operationRows(db), 1)
})

test('doble envio con la misma request_id: una operacion y un consumo', async t => {
  const { db } = room(t)
  activate(db)
  addToken(db)
  addToken(db)
  addToken(db)
  const requestId = randomUUID()

  const first = await prepare(db, requestId)
  const second = await prepare(db, requestId)
  assert.equal(first.kind, 'consumed')
  assert.equal(second.kind, 'respond')
  assert.equal(second.status, 409)
  assert.equal(second.body.error, 'operation_in_progress')
  assert.equal(operationRows(db), 1)
  assert.equal(tokens(db), 2)
})

for (const key of [null, '', '   ']) {
  for (const direct of [true, false]) {
    test(`S32-03 POST blocks invalid-only ${JSON.stringify(key)} before ${direct ? 'gems' : 'VIP'} fallback`, async t => {
      const { db } = room(t)
      activate(db)
      addToken(db, key)
      const before = db.prepare('SELECT * FROM user_inventory').all()
      const h = routeHarness(db, { subscriptionFailure: false, vip: !direct })
      const requestId = randomUUID()
      for (let replay = 0; replay < 2; replay++) {
        const response = await h.post(requestId, { is_direct_request: direct })
        assert.equal(response.status, 409)
        assert.deepEqual(await response.json(), { error: 'invalid_inventory_item_key' })
      }
      assert.deepEqual(db.prepare('SELECT * FROM user_inventory').all(), before)
      assert.equal(operationRows(db), 0)
      assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_consumption_reservations'), 0)
      assert.equal(count(db, 'SELECT COUNT(*) AS c FROM image_generations'), 0)
      assert.deepEqual(h.calls, { resolution: 0, provider: 0, storage: 0, subscription: 0, economic: 0 })
    })
  }
}

test('S32-03 mixed inventory preserves exact key, refund and terminal replay', async t => {
  const { db } = room(t)
  activate(db)
  for (const key of [null, '', '   ', ' valid ']) addToken(db, key)
  const before = db.prepare('SELECT * FROM user_inventory ORDER BY id').all()
  const h = routeHarness(db, { subscriptionFailure: false, beforeProviderFailure: true })
  const requestId = randomUUID()
  assert.equal((await h.post(requestId)).status, 500)
  assert.equal(db.prepare('SELECT item_key FROM inventory_consumption_reservations').get().item_key, ' valid ')
  assert.equal(db.prepare('SELECT item_key FROM user_inventory ORDER BY id DESC').get().item_key, ' valid ')
  assert.deepEqual(db.prepare('SELECT * FROM user_inventory WHERE id <= 3 ORDER BY id').all(), before.slice(0, 3))
  const replay = await h.post(requestId)
  assert.equal(replay.status, 409)
  assert.deepEqual(await replay.json(), { error: 'operation_failed', refunded: true })
  assert.equal(operationRows(db), 1)
  assert.equal(h.calls.resolution, 1)
  assert.equal(h.calls.economic, 0)
})

for (const direct of [true, false]) {
  test(`S32-03 genuinely empty inventory retains ${direct ? 'gems' : 'VIP'} fallback`, async t => {
    const { db } = room(t)
    activate(db)
    const h = routeHarness(db, { subscriptionFailure: false, vip: !direct })
    db.exec(`CREATE TABLE users (telegram_id TEXT PRIMARY KEY, gems INTEGER, purchased_gems INTEGER,
      photo_tokens INTEGER, photo_tokens_at INTEGER);
      INSERT INTO users VALUES ('${USER}', 100, 100, 2, unixepoch());
      INSERT INTO image_generations (telegram_id, character_id) VALUES ('${USER}', ${CHARACTER});`)
    const response = await h.post(randomUUID(), { is_direct_request: direct })
    assert.equal(response.status, 500) // Simulated provider failure: fallback debit is refunded.
    assert.equal(h.calls.subscription, 1)
    assert.equal(h.calls.provider, 1)
    assert.equal(h.calls.economic, 2)
    assert.equal(operationRows(db), 0)
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_consumption_reservations'), 0)
    const user = db.prepare('SELECT * FROM users').get()
    assert.equal(user.gems, 100)
    assert.equal(user.purchased_gems, 100)
    assert.equal(user.photo_tokens, 2)
  })
}
test('S32-03 pending replay takes precedence over invalid remaining stock', async t => {
  const { db } = room(t)
  activate(db)
  for (const key of [null, '', '   ', ' exact ']) addToken(db, key)
  const requestId = randomUUID()
  const first = await prepare(db, requestId)
  assert.equal(first.kind, 'consumed')
  assert.equal(first.itemKey, ' exact ')
  const replay = await prepare(db, requestId)
  assert.equal(replay.kind, 'respond')
  assert.equal(replay.status, 409)
  assert.deepEqual({ ...replay.body }, { error: 'operation_in_progress' })
  const blocked = await prepare(db, randomUUID())
  assert.equal(blocked.kind, 'respond')
  assert.equal(blocked.status, 409)
  assert.deepEqual({ ...blocked.body }, { error: 'invalid_inventory_item_key' })
  assert.equal(operationRows(db), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_consumption_reservations'), 1)
  assert.equal(await http.resolveOperationFailure(first.operationId), 'refunded')
  const next = await prepare(db, randomUUID())
  assert.equal(next.kind, 'consumed')
  assert.equal(next.itemKey, ' exact ')
  assert.deepEqual(db.prepare('SELECT item_key FROM user_inventory ORDER BY id').all().map(row => row.item_key), [null, '', '   '])
})
test('S32-04 replay survives mutable outfit/level and binds exact explicit intent/context', async t => {
  const { db } = room(t)
  activate(db); addToken(db)
  const options = {
    subscriptionFailure: false, beforeProviderFailure: true,
    character: { gender: 'female', archetype: 'model', character_name: 'Test', equipped_outfit: null },
  }
  const h = routeHarness(db, options)
  const id = randomUUID()
  const body = { recent_messages: ['discarded', '', 'a', 'b', 'c', 'd'], description: '  scene  ' }
  assert.equal((await h.post(id, body)).status, 500)
  const fingerprint = db.prepare('SELECT request_fingerprint FROM inventory_operation_results').get().request_fingerprint
  options.character.equipped_outfit = 'different-outfit'
  options.crashIfLevelRecomputed = true
  const replay = await h.post(id, { recent_messages: ['a', 'b', 'c', 'd'], description: 'scene' })
  assert.equal(replay.status, 409)
  assert.deepEqual(await replay.json(), { error: 'operation_failed', refunded: true })
  for (const changed of [
    { recent_messages: ['a', 'b', 'c', 'different'], description: 'scene' },
    { recent_messages: ['b', 'a', 'c', 'd'], description: 'scene' },
    { recent_messages: ['a', 'b', 'c', 'd'], description: 'different' },
    { recent_messages: ['a', 'b', 'c', 'd'], description: 'scene', is_direct_request: true },
    { recent_messages: ['a', 'b', 'c', 'd'], description: 'scene', is_fantasy_pass: true },
  ]) {
    const conflict = await h.post(id, changed)
    assert.equal(conflict.status, 409)
    assert.deepEqual(await conflict.json(), { error: 'idempotency_conflict' })
  }
  assert.equal(db.prepare('SELECT request_fingerprint FROM inventory_operation_results').get().request_fingerprint, fingerprint)
  assert.equal(h.calls.subscription, 1)
  assert.equal(h.calls.provider, 0)
  assert.equal(h.calls.economic, 0)
  assert.equal(operationRows(db), 1)
})

test('S32-05 reconciliation cannot create operations, consume stock or use another user/character record', async t => {
  const { db } = room(t)
  activate(db); addToken(db)
  const h = routeHarness(db)
  const id = randomUUID()
  const unknown = await h.reconcile(id)
  assert.equal(unknown.status, 409)
  assert.deepEqual(await unknown.json(), {
    error: 'operation_unknown', idempotency_scope: 'photo_token_only', retry_safe: false,
  })
  assert.equal(operationRows(db), 0)
  const prepared = await prepare(db, id)
  const wrongUser = await http.reconcileTokenImageOperation({
    telegramId: OTHER_USER, characterId: CHARACTER, requestId: id,
  })
  assert.equal(wrongUser.body.error, 'operation_unknown')
  const wrongCharacter = await http.reconcileTokenImageOperation({
    telegramId: USER, characterId: FOREIGN_CHARACTER, requestId: id,
  })
  assert.equal(wrongCharacter.body.error, 'idempotency_conflict')
  const pending = await h.reconcile(id)
  assert.equal(pending.status, 409)
  assert.equal((await pending.json()).error, 'operation_in_progress')
  assert.equal(prepared.kind, 'consumed')
  assert.equal(h.calls.provider, 0)
  assert.equal(h.calls.economic, 0)
})

async function recoveryFixture(t, options = {}) {
  const { db } = room(t)
  activate(db); addToken(db, ' exact-key ')
  routeHarness(db)
  const requestId = randomUUID()
  const prepared = await prepare(db, requestId)
  const operationId = prepared.operationId
  if (options.started) await http.beginProviderAttempt(operationId)
  if (options.stale !== false) db.exec("UPDATE inventory_operation_results SET created_at = datetime('now', '-901 seconds')")
  if (options.lease) db.exec("UPDATE inventory_operation_results SET claim_token = 'other-worker', lease_until = unixepoch()+300")
  db.prepare('INSERT INTO image_generations (telegram_id,character_id,model) VALUES (?,?,?)')
    .run(USER, CHARACTER, 'pending:operation:' + operationId)
  db.prepare('INSERT INTO image_generations (telegram_id,character_id,model) VALUES (?,?,?)')
    .run(USER, CHARACTER, 'pending')
  db.prepare('INSERT INTO image_generations (telegram_id,character_id,model) VALUES (?,?,?)')
    .run(OTHER_USER, CHARACTER, 'pending:operation:' + operationId)
  return { db, requestId, operationId }
}

test('S32-06 stale never-invoked operation refunds once, releases only its linked quota and fences provider start', async t => {
  const { db, requestId, operationId } = await recoveryFixture(t)
  for (let repeat = 0; repeat < 2; repeat++) {
    const result = await http.reconcileTokenImageOperation({ telegramId: USER, characterId: CHARACTER, requestId })
    assert.equal(result.body.error, 'operation_failed')
    assert.equal(result.body.refunded, true)
  }
  assert.equal(tokens(db), 1)
  assert.equal(db.prepare('SELECT item_key FROM user_inventory').get().item_key, ' exact-key ')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM image_generations'), 2)
  assert.equal(db.prepare('SELECT status FROM inventory_consumption_reservations').get().status, 'refunded')
  await assert.rejects(http.beginProviderAttempt(operationId), /provider_not_startable/)
})

for (const scenario of ['started', 'recent', 'lease', 'inconsistent']) {
  test('S32-06 never releases stock/quota for ' + scenario + ' operation', async t => {
    const options = scenario === 'started' ? { started: true }
      : scenario === 'recent' ? { stale: false } : scenario === 'lease' ? { lease: true } : {}
    const { db, requestId } = await recoveryFixture(t, options)
    if (scenario === 'inconsistent') db.exec('UPDATE inventory_operation_results SET generated_at = unixepoch()')
    const result = await http.reconcileTokenImageOperation({ telegramId: USER, characterId: CHARACTER, requestId })
    assert.equal(result.body.error, scenario === 'started' || scenario === 'inconsistent'
      ? 'operation_under_review' : 'operation_in_progress')
    assert.equal(tokens(db), 0)
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM image_generations'), 3)
    assert.equal(db.prepare('SELECT status FROM inventory_consumption_reservations').get().status, 'pending')
  })
}

test('S32-06 failed quota cleanup cannot roll back refund, later reconciliation retries only cleanup', async t => {
  const { db, requestId } = await recoveryFixture(t)
  db.exec("CREATE TRIGGER synthetic_cleanup_failure BEFORE DELETE ON image_generations BEGIN SELECT RAISE(ABORT,'cleanup failed'); END")
  const first = await http.reconcileTokenImageOperation({ telegramId: USER, characterId: CHARACTER, requestId })
  assert.equal(first.body.refunded, true)
  assert.equal(tokens(db), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM image_generations'), 3)
  db.exec('DROP TRIGGER synthetic_cleanup_failure')
  const second = await http.reconcileTokenImageOperation({ telegramId: USER, characterId: CHARACTER, requestId })
  assert.equal(second.body.refunded, true)
  assert.equal(tokens(db), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM image_generations'), 2)
})

test('S32-06 recovered live request cannot admit new quota or invoke provider later', async t => {
  const { db } = room(t)
  activate(db); addToken(db)
  const h = routeHarness(db, { subscriptionFailure: false, recoverDuringRequest: true })
  const response = await h.post(randomUUID())
  assert.equal(response.status, 409)
  assert.equal((await response.json()).error, 'operation_failed')
  assert.equal(h.calls.provider, 0)
  assert.equal(h.calls.economic, 0)
  assert.equal(tokens(db), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM image_generations'), 0)
})

test('S32-06 provider failure retains its context quota for review', async t => {
  const { db } = room(t)
  activate(db); addToken(db)
  const h = routeHarness(db, { subscriptionFailure: false })
  assert.equal((await h.post(randomUUID())).status, 500)
  assert.equal(db.prepare('SELECT status FROM inventory_operation_results').get().status, 'review')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM image_generations'), 1)
  assert.equal(tokens(db), 0)
})
test('S32-04 successful replay uses persisted result without reselecting level/outfit', async t => {
  const { db } = room(t)
  activate(db); addToken(db)
  const options = { subscriptionFailure: false, crashIfLevelRecomputed: true,
    character: { gender: 'female', archetype: 'model', character_name: 'Changed', equipped_outfit: 'new-outfit' } }
  const h = routeHarness(db, options)
  const requestId = randomUUID()
  const fingerprint = operations.buildRequestFingerprint(['image-intent-v2', CHARACTER, '', false, false, false, []])
  const prepared = await prepare(db, requestId, { fingerprint })
  await beginAndGenerate(prepared.operationId)
  const published = await http.publishPreparedImageOperation(publishInput(prepared.operationId))
  const response = await h.post(requestId)
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.replay, true)
  assert.equal(data.message_id, published.messageId)
  assert.equal(data.image_url, BASE + '/o.webp')
  assert.equal(data.remaining_gems, undefined)
  assert.equal(h.calls.subscription, 0)
  assert.equal(h.calls.provider, 0)
  assert.equal(h.calls.economic, 0)
})

test('S32-06 confirmed failed/refunded operation can retry quota cleanup without waiting 900 seconds', async t => {
  const { db, requestId, operationId } = await recoveryFixture(t, { stale: false })
  assert.equal(await http.resolveOperationFailure(operationId), 'refunded')
  const response = await http.reconcileTokenImageOperation({ telegramId: USER, characterId: CHARACTER, requestId })
  assert.equal(response.body.error, 'operation_failed')
  assert.equal(response.body.refunded, true)
  assert.equal(tokens(db), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM image_generations'), 2)
})

test('S32-06 provider writer wins a real SQLite race: recovery must retain stock and quota', async t => {
  const { db, requestId, operationId } = await recoveryFixture(t)
  const { mkdtempSync } = require('node:fs')
  const { rm } = require('node:fs/promises')
  const dir = mkdtempSync(path.join(require('node:os').tmpdir(), 's32-recovery-race-'))
  const file = path.join(dir, 'race.db')
  db.prepare('VACUUM INTO ?').run(file)
  const provider = new DatabaseSync(file)
  const recovery = new DatabaseSync(file)
  t.after(async () => {
    provider.close(); recovery.close()
    await rm(dir, { recursive: true, force: true })
  })
  active = recovery
  provider.exec('BEGIN IMMEDIATE')
  try {
    await operations.markProviderStarted(adapter(provider), operationId)
    await assert.rejects(http.recoverStaleTokenImageOperation(operationId), /locked|busy/i)
    provider.exec('COMMIT')
  } catch (error) { provider.exec('ROLLBACK'); throw error }
  const result = await http.reconcileTokenImageOperation({ telegramId: USER, characterId: CHARACTER, requestId })
  assert.equal(result.body.error, 'operation_under_review')
  assert.equal(tokens(recovery), 0)
  assert.equal(count(recovery, 'SELECT COUNT(*) AS c FROM image_generations'), 3)
})
test('S32 compatibility stale reconciliation action is rejected before all economic work', async t => {
  const { db } = room(t)
  activate(db); addToken(db)
  const h = routeHarness(db)
  const before = db.prepare('SELECT * FROM user_inventory').all()
  const response = await h.post(randomUUID(), { action: 'reconcile_operation', is_direct_request: true })
  assert.equal(response.status, 410)
  assert.deepEqual(await response.json(), { error: 'reconciliation_endpoint_moved' })
  assert.deepEqual(db.prepare('SELECT * FROM user_inventory').all(), before)
  assert.equal(operationRows(db), 0)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM image_generations'), 0)
  assert.deepEqual(h.calls, { resolution: 0, provider: 0, storage: 0, subscription: 0, economic: 0 })
})
test('S32 compatibility dedicated endpoint enforces real operation ownership without consuming other stock', async t => {
  const { db } = room(t)
  activate(db); addToken(db)
  const h = routeHarness(db)
  const id = randomUUID()
  const first = await prepare(db, id)
  assert.equal(first.kind, 'consumed')
  addToken(db, 'remaining-stock')
  const inventory = db.prepare('SELECT * FROM user_inventory ORDER BY id').all()
  const reservation = db.prepare('SELECT * FROM inventory_consumption_reservations').all()
  const foreignUser = await h.reconcile(id, { userId: OTHER_USER })
  assert.equal(foreignUser.status, 409)
  assert.equal((await foreignUser.json()).error, 'operation_unknown')
  const foreignCharacter = await h.reconcile(id, { characterId: FOREIGN_CHARACTER })
  assert.equal(foreignCharacter.status, 409)
  assert.equal((await foreignCharacter.json()).error, 'idempotency_conflict')
  const owner = await h.reconcile(id)
  assert.equal(owner.status, 409)
  assert.equal((await owner.json()).error, 'operation_in_progress')
  assert.deepEqual(db.prepare('SELECT * FROM user_inventory ORDER BY id').all(), inventory)
  assert.deepEqual(db.prepare('SELECT * FROM inventory_consumption_reservations').all(), reservation)
  assert.equal(operationRows(db), 1)
  assert.deepEqual(h.calls, { resolution: 0, provider: 0, storage: 0, subscription: 0, economic: 0 })
})