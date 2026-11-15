// Etapa 3.1: utilidades HTTP/publicaciÃ³n sobre SQLite real. Sin .env ni red.
const assert = require('node:assert/strict')
const { readFileSync, mkdtempSync } = require('node:fs')
const { rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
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

function runModule(file, dependencies = {}) {
  const exports = {}
  const compiled = ts.transpileModule(read(file), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(compiled, {
    exports, require: name => {
      if(name === '@/lib/commercial-events'||name === '@/lib/commercial-runtime')return require('./helpers/commercial-disabled.cjs')
      if (name === '@/lib/photo-rights') return {photoRightsSchemaPresent:async()=>false,registerPublishedPhoto:async()=>{}}
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected import ${name}`)
      return dependencies[name]
    },
    process, console: { log() {}, warn() {}, error() {} }, Buffer, URL, setTimeout, clearTimeout,
    Math, Date, Number, Object, Array, JSON, Set, Map, Promise, Error, String, Boolean, BigInt,
  }, { filename: file })
  return exports
}

const capacity = runModule('lib/inventory-capacity.ts')
const operations = runModule('lib/inventory-operations.ts', { 'node:crypto': require('node:crypto') })

// Stub de @/lib/turso: delega en la base SQLite de la sala activa. Cada
// transacción abre BEGIN IMMEDIATE, igual que el contrato real del módulo.
let active = null
const turso = {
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

function openDb() {
  const dir = mkdtempSync(path.join(tmpdir(), 's31-'))
  const file = path.join(dir, 'ops.db')
  const db = new DatabaseSync(file)
  db.exec(LEGACY)
  for (const migration of migrations) db.exec(migration)
  const insertCharacter = db.prepare(`INSERT INTO user_characters
    (id, telegram_id, character_name, gender, archetype, personality) VALUES (?, ?, ?, ?, ?, ?)`)
  insertCharacter.run(CHARACTER, USER, 'Test', 'female', 'model', 'kind')
  insertCharacter.run(FOREIGN_CHARACTER, OTHER_USER, 'Other', 'female', 'model', 'kind')
  db.exec(`CREATE TABLE IF NOT EXISTS inventory_limits_activation (id INTEGER PRIMARY KEY,
    activation_key TEXT NOT NULL, activated_at INTEGER NOT NULL, gacha_history_watermark INTEGER NOT NULL)`)
  active = db
  return { db, dir, file }
}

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

async function inTx(db, work) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = await work(adapter(db))
    db.exec('COMMIT')
    return result
  } catch (error) {
    try { db.exec('ROLLBACK') } catch {}
    throw error
  }
}

const count = (db, sql) => Number(db.prepare(sql).get().c)
const plain = value => JSON.parse(JSON.stringify(value))
const same = (actual, expected) => assert.deepEqual(plain(actual), plain(expected))
const addToken = (db, key = 'level_34') =>
  db.prepare('INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, ?, ?)')
    .run(USER, 'photo_token', key)
const addAudioToken = db =>
  db.prepare('INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, ?, ?)')
    .run(USER, 'audio_token', 'free')
const activate = db => db.exec(`INSERT INTO inventory_limits_activation
  (id, activation_key, activated_at, gacha_history_watermark) VALUES (1, 'k', 1, 0)`)

async function preparedOperation(db, kind = 'image', options = {}) {
  if (options.token !== false) {
    if (kind === 'audio') addAudioToken(db)
    else addToken(db)
  }
  const started = await inTx(db, tx => operations.startOperation(tx, {
    userId: USER, kind, requestId: randomUUID(), fingerprint: `fp-${kind}`, characterId: CHARACTER,
  }))
  const operationId = started.operation.id
  if (options.token !== false) {
    await inTx(db, tx => operations.consumeForOperation(tx, {
      operationId, userId: USER, itemType: kind === 'audio' ? 'audio_token' : 'photo_token',
    }))
  }
  await inTx(db, tx => operations.markProviderStarted(tx, operationId))
  await inTx(db, tx => operations.markProviderFinished(tx, { operationId }))
  await inTx(db, tx => operations.markGenerated(tx, operationId))
  await inTx(db, tx => operations.markStored(tx, kind === 'audio'
    ? { operationId, audio: { audioR2Key: 'audio/voice.wav' } }
    : {
        operationId,
        image: { imageUrl: 'https://images.invalid/o.webp', r2Key: 'orig/o.webp', blurR2Key: 'blur/o.webp' },
      }))
  return operationId
}

const imageInput = (operationId, overrides = {}) => ({
  operationId, telegramId: USER, characterId: CHARACTER,
  image: {
    tagKey: 'tag', archetype: 'model', gender: 'female', mood: 'warm', levelBucket: 'sfw',
    r2Key: 'orig/o.webp', blurR2Key: 'blur/o.webp', characterKey: 'model_female',
    maxLevel: 3, imageUrl: 'https://images.invalid/o.webp', promptUsed: 'prompt', firstUserId: USER,
  },
  offer: null,
  messageContent: 'Test te envÃ­a una foto\n\n![Selfie](https://images.invalid/o.webp)',
  ...overrides,
})

const room = t => {
  const opened = openDb()
  t.after(async () => { opened.db.close(); await rm(opened.dir, { recursive: true, force: true }) })
  return opened
}

process.env.NEXT_PUBLIC_R2_PUBLIC_URL = 'https://images.invalid'

test('el interruptor de operaciones depende de la activaciÃ³n Ãºnica', async t => {
  const { db } = room(t)
  assert.equal(await inTx(db, tx => http.isInventoryOperationsEnabled(tx)), false)
  activate(db)
  assert.equal(await inTx(db, tx => http.isInventoryOperationsEnabled(tx)), true)
})

test('replay: estados no publicados devuelven 409 sin inventar campos', async t => {
  const { db } = room(t)

  const pending = await inTx(db, tx => operations.startOperation(tx, {
    userId: USER, kind: 'image', requestId: randomUUID(), fingerprint: 'fp', characterId: CHARACTER,
  }))
  same(http.replayForOperation(pending.operation), { status: 409, body: { error: 'operation_in_progress' } })

  await inTx(db, tx => operations.markReview(tx, { operationId: pending.operation.id, reason: 'delivery_unconfirmed' }))
  const reviewed = await inTx(db, tx => operations.getOperation(tx, pending.operation.id))
  same(http.replayForOperation(reviewed), { status: 409, body: { error: 'operation_under_review' } })

  const failedStart = await inTx(db, tx => operations.startOperation(tx, {
    userId: USER, kind: 'image', requestId: randomUUID(), fingerprint: 'fp2', characterId: CHARACTER,
  }))
  await inTx(db, tx => operations.failOperation(tx, {
    operationId: failedStart.operation.id, resolutionCode: 'non_delivery_refund', externalOutcome: 'not_invoked',
  }))
  const failed = await inTx(db, tx => operations.getOperation(tx, failedStart.operation.id))
  same(http.replayForOperation(failed), { status: 409, body: { error: 'operation_failed', refunded: false } })
})

test('replay de imagen publicada: solo campos persistidos e id de mensaje', async t => {
  const { db } = room(t)
  const operationId = await preparedOperation(db)
  const published = await inTx(db, tx => http.publishImageOperation(tx, imageInput(operationId)))
  assert.equal(published.kind, 'published')

  const operation = await inTx(db, tx => operations.getOperation(tx, operationId))
  const replay = http.replayForOperation(operation)
  assert.equal(replay.status, 200)
  assert.equal(replay.body.replay, true)
  assert.equal(replay.body.is_locked, false)
  assert.equal(replay.body.image_url, 'https://images.invalid/o.webp')
  assert.equal(replay.body.message_id, published.messageId)
  assert.equal(replay.body.offer_id, null)
  for (const absent of ['level', 'cost', 'free', 'remaining_gems', 'provider', 'model']) {
    assert.equal(Object.hasOwn(replay.body, absent), false, `replay must not invent ${absent}`)
  }
})

test('replay de imagen bloqueada expone oferta y blur, no la original', async t => {
  const { db } = room(t)
  const operationId = await preparedOperation(db)
  const published = await inTx(db, tx => http.publishImageOperation(tx,
    imageInput(operationId, { offer: { priceGems: 10, source: 'generated' } })))
  assert.equal(published.locked, true)

  const operation = await inTx(db, tx => operations.getOperation(tx, operationId))
  const replay = http.replayForOperation(operation)
  assert.equal(replay.status, 200)
  assert.equal(replay.body.is_locked, true)
  assert.equal(replay.body.offer_id, published.offerId)
  assert.equal(replay.body.blur_url, 'https://images.invalid/blur/o.webp')
  assert.equal(replay.body.image_url, undefined)
})

test('respuestas de conflicto y traducciÃ³n de errores', async () => {
  same(http.repetitionConflictResponse(), { status: 409, body: { error: 'idempotency_conflict' } })
  same(http.operationErrorResponse(new operations.InventoryOperationError('operation_not_found')),
    { status: 404, body: { error: 'operation_not_found' } })
  same(http.operationErrorResponse(new operations.InventoryOperationError('operation_not_owned')),
    { status: 403, body: { error: 'operation_not_owned' } })
  same(http.operationErrorResponse(new operations.InventoryOperationError('character_not_owned')),
    { status: 403, body: { error: 'character_not_owned' } })
  same(http.operationErrorResponse(new operations.InventoryOperationError('invalid_request_id')),
    { status: 400, body: { error: 'invalid_request_id' } })
  same(http.operationErrorResponse(new operations.InventoryOperationError('reservation_not_pending')),
    { status: 409, body: { error: 'reservation_not_pending' } })
  same(http.operationErrorResponse(new Error('boom')),
    { status: 500, body: { error: 'inventory_operation_failed' } })
})

test('publicaciÃ³n de imagen: artefactos, operaciÃ³n y reserva en una transacciÃ³n', async t => {
  const { db } = room(t)
  const operationId = await preparedOperation(db)
  const result = await inTx(db, tx => http.publishImageOperation(tx, imageInput(operationId)))
  assert.equal(result.kind, 'published')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM generated_images'), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM conversation_history'), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM photo_offers'), 0)

  const operation = await inTx(db, tx => operations.getOperation(tx, operationId))
  assert.equal(operation.status, 'succeeded')
  assert.equal(operation.resolution_code, 'published')
  assert.equal(operation.message_id, result.messageId)
  assert.equal(db.prepare('SELECT status FROM inventory_consumption_reservations').get().status, 'succeeded')
})

test('publicaciÃ³n con oferta: bloqueada y gratuita', async t => {
  const { db } = room(t)
  const lockedOp = await preparedOperation(db)
  const locked = await inTx(db, tx => http.publishImageOperation(tx,
    imageInput(lockedOp, { offer: { priceGems: 10, source: 'generated' } })))
  const lockedOffer = db.prepare('SELECT state, price_gems FROM photo_offers WHERE id = ?').get(locked.offerId)
  assert.equal(locked.locked, true)
  assert.equal(lockedOffer.state, 'locked')
  assert.equal(lockedOffer.price_gems, 10)

  const freeOp = await preparedOperation(db)
  const free = await inTx(db, tx => http.publishImageOperation(tx,
    imageInput(freeOp, { offer: { priceGems: 0, source: 'generated' } })))
  const freeOffer = db.prepare('SELECT state, unlocked_at FROM photo_offers WHERE id = ?').get(free.offerId)
  assert.equal(free.locked, false)
  assert.equal(freeOffer.state, 'unlocked')
  assert.ok(freeOffer.unlocked_at > 0)
})

test('reintento de publicaciÃ³n no duplica artefactos', async t => {
  const { db } = room(t)
  const operationId = await preparedOperation(db)
  await inTx(db, tx => http.publishImageOperation(tx, imageInput(operationId)))
  const again = await inTx(db, tx => http.publishImageOperation(tx, imageInput(operationId)))
  assert.equal(again.kind, 'already_published')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM generated_images'), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM conversation_history'), 1)
})

test('propiedad, personaje y tipo se validan antes de insertar', async t => {
  const { db } = room(t)
  const operationId = await preparedOperation(db)

  await assert.rejects(inTx(db, tx => http.publishImageOperation(tx,
    imageInput(operationId, { telegramId: OTHER_USER }))), /operation_not_owned/)
  await assert.rejects(inTx(db, tx => http.publishImageOperation(tx,
    imageInput(operationId, { characterId: FOREIGN_CHARACTER }))), /character_mismatch/)

  // Personaje persistido correcto pero inexistente para el usuario: no_owned.
  const unowned = await inTx(db, tx => operations.startOperation(tx, {
    userId: OTHER_USER, kind: 'image', requestId: randomUUID(), fingerprint: 'fp-unowned', characterId: 999,
  }))
  await assert.rejects(inTx(db, tx => http.publishImageOperation(tx,
    imageInput(unowned.operation.id, { telegramId: OTHER_USER, characterId: 999 }))), /character_not_owned/)

  const audioId = await preparedOperation(db, 'audio')
  await assert.rejects(inTx(db, tx => http.publishImageOperation(tx,
    imageInput(audioId))), /operation_kind_mismatch/)

  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM generated_images'), 0)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM conversation_history'), 0)
})

test('un fallo a mitad revierte todos los artefactos', async t => {
  const { db } = room(t)
  const operationId = await preparedOperation(db)
  db.prepare('UPDATE inventory_operation_results SET stored_at = NULL WHERE id = ?').run(operationId)

  await assert.rejects(inTx(db, tx => http.publishImageOperation(tx, imageInput(operationId))),
    /invalid_phase_transition/)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM generated_images'), 0)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM conversation_history'), 0)
  const operation = await inTx(db, tx => operations.getOperation(tx, operationId))
  assert.equal(operation.status, 'pending')
  assert.equal(db.prepare('SELECT status FROM inventory_consumption_reservations').get().status, 'pending')
})

test('concurrencia: el segundo escritor no publica ni duplica', async t => {
  const { db, dir, file } = openDb()
  const other = new DatabaseSync(file)
  t.after(async () => {
    try { other.close() } catch {}
    try { db.close() } catch {}
    await rm(dir, { recursive: true, force: true })
  })
  const operationId = await preparedOperation(db)

  db.exec('BEGIN IMMEDIATE')
  try {
    const published = await http.publishImageOperation(adapter(db), imageInput(operationId))
    assert.equal(published.kind, 'published')
    assert.throws(() => other.exec('BEGIN IMMEDIATE'), /locked|busy/i)
    db.exec('COMMIT')
  } finally {
    try { db.exec('ROLLBACK') } catch {}
  }

  other.exec('BEGIN IMMEDIATE')
  let second
  try {
    second = await http.publishImageOperation(adapter(other), imageInput(operationId))
  } finally {
    try { other.exec('ROLLBACK') } catch {}
  }
  assert.equal(second.kind, 'already_published')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM generated_images'), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM conversation_history'), 1)
})

test('audio: publicaciÃ³n Ãºnica y replay con URL persistida', async t => {
  const { db } = room(t)
  const operationId = await preparedOperation(db, 'audio')
  const published = await inTx(db, tx => http.publishAudioOperation(tx, {
    operationId, telegramId: USER, characterId: CHARACTER,
    audioR2Key: 'audio/voice.wav',
    messageContent: 'Test te envÃ­a una nota de voz\n\n[[audio:https://images.invalid/audio/voice.wav]]',
  }))
  assert.equal(published.kind, 'published')

  const row = db.prepare('SELECT content, character_id FROM conversation_history').get()
  assert.match(row.content, /\[\[audio:https:\/\/images\.invalid\/audio\/voice\.wav\]\]/)
  assert.equal(row.character_id, CHARACTER)

  const repeat = await inTx(db, tx => http.publishAudioOperation(tx, {
    operationId, telegramId: USER, characterId: CHARACTER,
    audioR2Key: 'audio/voice.wav',
    messageContent: 'Test te envÃ­a una nota de voz\n\n[[audio:https://images.invalid/audio/voice.wav]]',
  }))
  assert.equal(repeat.kind, 'already_published')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM conversation_history'), 1)

  const operation = await inTx(db, tx => operations.getOperation(tx, operationId))
  const replay = http.replayForOperation(operation)
  assert.equal(replay.status, 200)
  assert.equal(replay.body.audio_url, '/api/audio-operations/content?operation_id=' + operationId)
  assert.equal(replay.body.message_id, published.messageId)
})
