// C1 capacity: SQLite real en archivos temporales. Sin .env, Turso ni red.
// Verifica las reglas aprobadas, la activaciÃ³n de 008, el rollback atÃ³mico,
// la concurrencia real y la compensaciÃ³n exacta de 40 mensajes.
const assert = require('node:assert/strict')
const { readFileSync, mkdtempSync } = require('node:fs')
const { rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const { DatabaseSync } = require('node:sqlite')

const root = path.resolve(__dirname, '..')
const USER = 'user-1'

function loadTs(file, dependencies = {}, globals = {}) {
  const exports = {}
  const source = readFileSync(path.join(root, file), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(compiled, {
    exports, require: name => {if(name==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs');if(name==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected import ${name}`)
      return dependencies[name]
    },
    process: { env: {} }, console: { log() {}, warn() {}, error() {} },
    Math, Date, Number, Object, Array, JSON, Set, Map, Promise, Error, String, Boolean, ...globals,
  }, { filename: file })
  return exports
}

const capacity = loadTs('lib/inventory-capacity.ts')

const SCHEMA = `
CREATE TABLE users (telegram_id TEXT PRIMARY KEY, purchased_gems INTEGER, gems INTEGER,
  bonus_gems INTEGER, interested_in TEXT, language TEXT, first_name TEXT);
CREATE TABLE user_inventory (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT,
  item_type TEXT, item_key TEXT);
CREATE TABLE inventory_consumption_reservations (id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL, item_type TEXT NOT NULL, item_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending');
`

const ACTIVATION = `
CREATE TABLE inventory_limits_activation (id INTEGER PRIMARY KEY CHECK (id = 1),
  activation_key TEXT NOT NULL UNIQUE, activated_at INTEGER NOT NULL,
  gacha_history_watermark INTEGER NOT NULL);
`

function openDatabase(options = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'c1-'))
  const database = new DatabaseSync(path.join(dir, 'test.db'))
  database.exec(SCHEMA)
  if (options.activationTable !== false) database.exec(ACTIVATION)
  if (options.activated) {
    database.exec(`INSERT INTO inventory_limits_activation
      (id, activation_key, activated_at, gacha_history_watermark) VALUES (1, 'activation-1', 100, 0)`)
  }
  return { database, dir }
}

function adapter(database, options = {}) {
  let calls = 0
  return {
    async execute({ sql, args = [] }) {
      calls++
      if (options.failOnCall === calls) return { rows: [], rowsAffected: 0 }
      const statement = database.prepare(sql)
      const rows = statement.all(...args)
      const changes = database.prepare('SELECT changes() AS c').get().c
      return { rows, rowsAffected: Number(changes) }
    },
    async commit() { database.exec('COMMIT') },
    async rollback() { database.exec('ROLLBACK') },
  }
}

const insertRow = (database, type, key, user = USER) =>
  database.prepare('INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, ?, ?)')
    .run(user, type, key)

const count = (database, sql, args = []) => Number(database.prepare(sql).get(...args).c)

const legacy = (type, key) => ({
  sql: `INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, ?, ?)`,
  args: [USER, type, key],
})

const activate = database => database.exec(`INSERT INTO inventory_limits_activation
  (id, activation_key, activated_at, gacha_history_watermark) VALUES (1, 'activation-1', 100, 0)`)

// Objects returned from the transpiled module live in another vm realm.
const plain = value => JSON.parse(JSON.stringify(value))
const same = (actual, expected) =>
  assert.deepStrictEqual(plain(actual), plain(expected))


test('activation follows 008: missing table or empty table stay inactive', async t => {
  const missing = openDatabase({ activationTable: false })
  t.after(async () => { missing.database.close(); await rm(missing.dir, { recursive: true, force: true }) })
  assert.equal(await capacity.areInventoryLimitsActive(adapter(missing.database)), false)

  const empty = openDatabase()
  t.after(async () => { empty.database.close(); await rm(empty.dir, { recursive: true, force: true }) })
  assert.equal(await capacity.areInventoryLimitsActive(adapter(empty.database)), false)
  activate(empty.database)
  assert.equal(await capacity.areInventoryLimitsActive(adapter(empty.database)), true)
})

test('spaces: 24 allows a new combination, 25 compensates it, existing keys still grow', async t => {
  const { database, dir } = openDatabase({ activated: true })
  t.after(async () => { database.close(); await rm(dir, { recursive: true, force: true }) })
  const tx = adapter(database)
  for (let i = 1; i <= 24; i++) insertRow(database, 'outfit', 'o' + i)

  const first = await capacity.grantInventoryReward(tx, {
    userId: USER, itemType: 'outfit', itemKey: 'new', limitsActive: true,
  })
  same(first, { status: 'granted' })
  assert.equal(count(database, 'SELECT COUNT(*) AS c FROM (SELECT DISTINCT item_type, item_key FROM user_inventory)'), 25)

  const second = await capacity.grantInventoryReward(tx, {
    userId: USER, itemType: 'outfit', itemKey: 'another', limitsActive: true,
  })
  same(second, { status: 'compensated', reason: 'spaces' })

  // An existing combination needs no extra space even at 25.
  const extra = await capacity.grantInventoryReward(tx, {
    userId: USER, itemType: 'outfit', itemKey: 'o1', limitsActive: true,
  })
  same(extra, { status: 'granted' })
})

test('outfits: copies 1-5 allowed, the sixth copy compensated', async t => {
  const { database, dir } = openDatabase({ activated: true })
  t.after(async () => { database.close(); await rm(dir, { recursive: true, force: true }) })
  const tx = adapter(database)
  for (let i = 0; i < 4; i++) insertRow(database, 'outfit', 'dress')

  same(await capacity.grantInventoryReward(tx, {
    userId: USER, itemType: 'outfit', itemKey: 'dress', limitsActive: true,
  }), { status: 'granted' })
  same(await capacity.grantInventoryReward(tx, {
    userId: USER, itemType: 'outfit', itemKey: 'dress', limitsActive: true,
  }), { status: 'compensated', reason: 'outfit_copies' })
  assert.equal(count(database, `SELECT COUNT(*) AS c FROM user_inventory WHERE item_type = 'outfit'`), 5)
})

test('tokens share the category limit across different keys', async t => {
  const { database, dir } = openDatabase({ activated: true })
  t.after(async () => { database.close(); await rm(dir, { recursive: true, force: true }) })
  const tx = adapter(database)
  for (let i = 0; i < 9; i++) insertRow(database, 'photo_token', 'level_34')

  same(await capacity.grantInventoryReward(tx, {
    userId: USER, itemType: 'photo_token', itemKey: 'level_34', limitsActive: true,
  }), { status: 'granted' })
  same(await capacity.grantInventoryReward(tx, {
    userId: USER, itemType: 'photo_token', itemKey: 'level_34', limitsActive: true,
  }), { status: 'compensated', reason: 'category' })
  same(await capacity.grantInventoryReward(tx, {
    userId: USER, itemType: 'photo_token', itemKey: 'gacha', limitsActive: true,
  }), { status: 'compensated', reason: 'category' })
  same(await capacity.grantInventoryReward(tx, {
    userId: USER, itemType: 'audio_token', itemKey: 'free', limitsActive: true,
  }), { status: 'granted' })
})

test('NULL, empty string and real keys are different spaces', async t => {
  const { database, dir } = openDatabase({ activated: true })
  t.after(async () => { database.close(); await rm(dir, { recursive: true, force: true }) })
  const tx = adapter(database)
  insertRow(database, 'photo_token', null)
  insertRow(database, 'photo_token', '')
  insertRow(database, 'photo_token', 'level_34')

  const snapshot = await capacity.readCapacitySnapshot(tx, USER, 'photo_token', null)
  same(snapshot, { spaces: 3, categoryUnits: 3, keyUnits: 1 })
  same(await capacity.grantInventoryReward(tx, {
    userId: USER, itemType: 'photo_token', itemKey: null, limitsActive: true,
  }), { status: 'granted' })
  assert.equal(count(database, 'SELECT COUNT(*) AS c FROM user_inventory WHERE item_key IS NULL'), 2)
  assert.equal(count(database, `SELECT COUNT(*) AS c FROM user_inventory WHERE item_key = ''`), 1)
})

test('characters and pending reservations count as specified', async t => {
  const { database, dir } = openDatabase({ activated: true })
  t.after(async () => { database.close(); await rm(dir, { recursive: true, force: true }) })
  const tx = adapter(database)
  insertRow(database, 'gacha_character', 'succubus')
  assert.equal((await capacity.readCapacitySnapshot(tx, USER, 'outfit', 'dress')).spaces, 0,
    'unlocked characters never occupy inventory spaces')

  database.prepare(`INSERT INTO inventory_consumption_reservations
    (user_id, item_type, item_key, status) VALUES (?, 'photo_token', 'level_34', 'pending')`).run(USER)
  database.prepare(`INSERT INTO inventory_consumption_reservations
    (user_id, item_type, item_key, status) VALUES (?, 'photo_token', 'level_34', 'refunded')`).run(USER)
  insertRow(database, 'photo_token', 'level_34')
  same(await capacity.readCapacitySnapshot(tx, USER, 'photo_token', 'level_34'),
    { spaces: 1, categoryUnits: 2, keyUnits: 2 })
})


test('inactive limits preserve the legacy insert, including restorations', async t => {
  const { database, dir } = openDatabase({ activated: false })
  t.after(async () => { database.close(); await rm(dir, { recursive: true, force: true }) })
  const tx = adapter(database)
  for (let i = 0; i < 10; i++) insertRow(database, 'photo_token', 'level_34')

  const restored = await capacity.grantInventoryReward(tx, {
    userId: USER, itemType: 'photo_token', itemKey: 'level_34', limitsActive: false,
    legacy: legacy('photo_token', 'level_34'),
  })
  same(restored, { status: 'granted' })
  assert.equal(count(database, 'SELECT COUNT(*) AS c FROM user_inventory'), 11,
    'inactive limits never block a legacy insert')
})

test('compensation grants exactly 40 chat messages and never touches gems', async t => {
  const { database, dir } = openDatabase({ activated: true })
  t.after(async () => { database.close(); await rm(dir, { recursive: true, force: true }) })
  database.prepare(`INSERT INTO users (telegram_id, purchased_gems, gems, bonus_gems)
    VALUES (?, 500, 500, 0)`).run(USER)

  await capacity.compensateInventoryOverflow(adapter(database), USER)
  const user = database.prepare('SELECT gems, purchased_gems, bonus_gems FROM users WHERE telegram_id = ?').get(USER)
  same({ ...user }, { gems: 500, purchased_gems: 500, bonus_gems: 40 })

  const reward = capacity.overflowCompensation('category')
  assert.equal(reward.rewardType, 'bonus_gems')
  assert.equal(reward.itemKey, '40')
  assert.match(reward.rewardDetails, /40 Mensajes de Chat/)
  assert.doesNotMatch(reward.rewardDetails, /gemas/i)
  assert.equal(capacity.overflowCompensation('spaces').itemKey, '40')
  assert.equal(capacity.overflowCompensation('outfit_copies').itemKey, '40')
})

test('multi-unit prize is all-or-nothing and a failed unit rolls everything back', async t => {
  const { database, dir } = openDatabase({ activated: true })
  t.after(async () => { database.close(); await rm(dir, { recursive: true, force: true }) })
  for (let i = 0; i < 8; i++) insertRow(database, 'audio_token', 'free')
  database.prepare(`INSERT INTO users (telegram_id, purchased_gems, gems, bonus_gems)
    VALUES (?, 500, 500, 0)`).run(USER)

  // 8 + 2 = 10 units still fit.
  database.exec('BEGIN IMMEDIATE')
  const first = await capacity.grantInventoryReward(adapter(database), {
    userId: USER, itemType: 'audio_token', itemKey: 'free', units: 2, limitsActive: true,
  })
  same(first, { status: 'granted' })
  database.exec('ROLLBACK')
  assert.equal(count(database, 'SELECT COUNT(*) AS c FROM user_inventory'), 8)

  // 9 + 2 = 11 does not fit: compensate without granting anything.
  insertRow(database, 'audio_token', 'free')
  same(await capacity.grantInventoryReward(adapter(database), {
    userId: USER, itemType: 'audio_token', itemKey: 'free', units: 2, limitsActive: true,
  }), { status: 'compensated', reason: 'category' })
  assert.equal(count(database, 'SELECT COUNT(*) AS c FROM user_inventory'), 9)

  // A failure on the second unit must revert the first one and the debit.
  database.exec(`DELETE FROM user_inventory WHERE item_type = 'audio_token'`)
  for (let i = 0; i < 8; i++) insertRow(database, 'audio_token', 'free')
  database.exec('BEGIN IMMEDIATE')
  database.prepare('UPDATE users SET gems = gems - 50, purchased_gems = purchased_gems - 50 WHERE telegram_id = ?').run(USER)
  const failing = adapter(database, { failOnCall: 3 })
  await assert.rejects(capacity.grantInventoryReward(failing, {
    userId: USER, itemType: 'audio_token', itemKey: 'free', units: 2, limitsActive: true,
  }), /inventory_capacity_race/)
  database.exec('ROLLBACK')
  assert.equal(count(database, 'SELECT COUNT(*) AS c FROM user_inventory'), 8)
  const user = database.prepare('SELECT gems, purchased_gems FROM users WHERE telegram_id = ?').get(USER)
  same({ ...user }, { gems: 500, purchased_gems: 500 })
})

test('two real connections cannot both take the last space', async t => {
  const { database, dir } = openDatabase({ activated: true })
  const file = path.join(dir, 'test.db')
  const other = new DatabaseSync(file)
  t.after(async () => {
    try { other.close() } catch {}
    try { database.close() } catch {}
    await rm(dir, { recursive: true, force: true })
  })
  for (let i = 1; i <= 24; i++) insertRow(database, 'outfit', 'o' + i)

  database.exec('BEGIN IMMEDIATE')
  const granted = await capacity.grantInventoryReward(adapter(database), {
    userId: USER, itemType: 'outfit', itemKey: 'last', limitsActive: true,
  })
  same(granted, { status: 'granted' })
  assert.throws(() => other.exec('BEGIN IMMEDIATE'), /locked|busy/i)
  database.exec('COMMIT')

  other.exec('BEGIN IMMEDIATE')
  const second = await capacity.grantInventoryReward(adapter(other), {
    userId: USER, itemType: 'outfit', itemKey: 'other', limitsActive: true,
  })
  other.exec('ROLLBACK')
  same(second, { status: 'compensated', reason: 'spaces' })
  assert.equal(count(database,
    'SELECT COUNT(*) AS c FROM (SELECT DISTINCT item_type, item_key FROM user_inventory)'), 25)
})

const ROUTE_SCHEMA = `
CREATE TABLE subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT, plan TEXT,
  stars_paid INTEGER, telegram_charge_id TEXT, started_at TEXT, expires_at TEXT, status TEXT);
CREATE TABLE gacha_history (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, cost_gems INTEGER,
  reward_tier TEXT, reward_details TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE gem_transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT, amount INTEGER,
  transaction_type TEXT, description TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE user_characters (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT, character_name TEXT,
  gender TEXT, archetype TEXT, personality TEXT, equipped_outfit TEXT,
  owned_outfits TEXT DEFAULT '[]', is_active INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE gacha_outfits (id TEXT PRIMARY KEY, name TEXT, rarity TEXT, prompt_tag TEXT);
`

// Rare tier, then photo-token branch (rareRoll < 33).
const PHOTO_TOKEN_RNG = [0.10, 0.10]

function routeHarness(options = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'c1-route-'))
  const database = new DatabaseSync(path.join(dir, 'route.db'))
  database.exec(SCHEMA)
  if (options.activationTable !== false) database.exec(ACTIVATION)
  database.exec(ROUTE_SCHEMA)
  if (options.activated) activate(database)
  database.prepare(`INSERT INTO users (telegram_id, purchased_gems, gems, bonus_gems, interested_in, language, first_name)
    VALUES (?, 500, 500, 0, 'female', 'es', 'Test')`).run(USER)
  for (let i = 0; i < (options.tokens || 0); i++) insertRow(database, 'photo_token', 'level_34')

  const rng = [...(options.rng || PHOTO_TOKEN_RNG)]
  const scriptedMath = Object.create(Math)
  Object.defineProperty(scriptedMath, 'random', {
    value() {
      assert.ok(rng.length > 0, 'unexpected RNG call')
      return rng.shift()
    },
  })

  const deps = {
    'next/server': { NextResponse: { json: (body, init) => Response.json(body, init) } },
    '@/lib/turso': {
      db: { async transaction() { database.exec('BEGIN IMMEDIATE'); return adapter(database) } },
      execute: async () => ({ rowsAffected: 0, lastInsertRowid: 0 }),
    },
    '@/lib/db-queries': {
      ensureUser: async () => ({
        language: 'es', gems: 500, purchased_gems: 500, bonus_gems: 0,
        interested_in: 'female', first_name: 'Test',
      }),
      insertGemTransaction: async () => {},
    },
    '@/lib/constants': {
      CHARACTER_NAMES_FEMALE: Object.freeze({}), CHARACTER_NAMES_MALE: Object.freeze({}),
      PERSONALITIES: Object.freeze({}),
    },
    '@/lib/telegram-auth': { authenticateTelegramRequest: async () => ({ ok: true, telegramId: USER }) },
    '@/lib/inventory-capacity': capacity,
  }
  deps['@/lib/gacha-rewards'] = loadTs('lib/gacha-rewards.ts',deps,{Math:scriptedMath})
  const route = loadTs('app/api/gacha/spin/route.ts', deps, { Math: scriptedMath })
  return {
    database, dir,
    post: () => route.POST(new Request('https://local.invalid/api', { method: 'POST', body: '{}' })),
  }
}

test('activated limits compensate the 40 messages inside the real spin transaction', async t => {
  const h = routeHarness({ activated: true, tokens: 10 })
  t.after(async () => { h.database.close(); await rm(h.dir, { recursive: true, force: true }) })
  const res = await h.post()
  assert.equal(res.status, 200)
  const body = await res.json()

  assert.equal(body.reward_type, 'bonus_gems')
  assert.equal(body.item_key, '40')
  assert.match(body.reward_details, /40 Mensajes de Chat/)
  assert.doesNotMatch(body.reward_details, /gemas/i)

  const user = h.database.prepare('SELECT gems, purchased_gems, bonus_gems FROM users WHERE telegram_id = ?').get(USER)
  same({ ...user }, { gems: 450, purchased_gems: 450, bonus_gems: 40 })
  assert.equal(count(h.database, 'SELECT COUNT(*) AS c FROM user_inventory'), 10)

  const history = h.database.prepare('SELECT cost_gems, reward_tier, reward_details FROM gacha_history ORDER BY id DESC LIMIT 1').get()
  assert.equal(history.cost_gems, 50)
  assert.equal(history.reward_tier, 'rare')
  assert.match(history.reward_details, /^bonus_gems:/)
  const ledger = h.database.prepare('SELECT amount FROM gem_transactions').all()
  same(ledger.map(row => row.amount), [-50])
  assert.equal(body.remaining_gems, 450)
})

test('limits stay inactive without an authorized activation row', async t => {
  for (const options of [{ activationTable: false, tokens: 10 }, { tokens: 10 }]) {
    const h = routeHarness(options)
    t.after(async () => { h.database.close(); await rm(h.dir, { recursive: true, force: true }) })
    const res = await h.post()
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.reward_type, 'photo_token')
    assert.equal(count(h.database, 'SELECT COUNT(*) AS c FROM user_inventory'), 11)
    const user = h.database.prepare('SELECT bonus_gems FROM users WHERE telegram_id = ?').get(USER)
    assert.equal(user.bonus_gems, 0)
  }
})
