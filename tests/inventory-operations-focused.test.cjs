// Fase 2: operaciones de inventario con SQLite real. Sin .env, Turso ni red.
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
const seven = readFileSync(path.join(root, 'migrations/007_inventory_gift_ledger.sql'), 'utf8')
const eight = readFileSync(path.join(root, 'migrations/008_inventory_consumption_reservations.sql'), 'utf8')
const nine = readFileSync(path.join(root, 'migrations/009_inventory_operation_results.sql'), 'utf8')

function loadModule() {
  const source = readFileSync(path.join(root, 'lib/inventory-operations.ts'), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  vm.runInNewContext(compiled, {
    exports, require: name => require(name), process, console: { log() {}, warn() {}, error() {} },
    Buffer, URL, setTimeout, clearTimeout, Math, Date, Number, Object, Array, JSON,
    Set, Map, Promise, Error, String, Boolean, BigInt,
  }, { filename: 'inventory-operations.ts' })
  return exports
}

const ops = loadModule()
const USER = 'u'
const KEY = () => randomUUID()

const LEGACY = `
CREATE TABLE user_inventory (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT,
  item_type TEXT, item_key TEXT);
CREATE TABLE generated_images (id INTEGER PRIMARY KEY AUTOINCREMENT, r2_url TEXT);
CREATE TABLE conversation_history (id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT,
  character_id INTEGER, role TEXT, content TEXT, reaction TEXT);
`

function openDb(options = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'f2-'))
  const file = path.join(dir, options.file || 'ops.db')
  const db = new DatabaseSync(file)
  db.exec(LEGACY)
  db.exec(seven)
  db.exec(eight)
  db.exec(nine)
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

const count = (db, sql, args = []) => Number(db.prepare(sql).get(...args).c)
const addItem = (db, type, key, n = 1) => {
  for (let i = 0; i < n; i++) {
    db.prepare('INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, ?, ?)')
      .run(USER, type, key)
  }
}

async function startOperation(db, overrides = {}) {
  return inTx(db, tx => ops.startOperation(tx, {
    userId: USER, kind: 'image', requestId: KEY(), fingerprint: 'fp-1', ...overrides,
  }))
}

async function consume(db, operationId, itemType = 'photo_token') {
  return inTx(db, tx => ops.consumeForOperation(tx, {
    operationId, userId: USER, itemType,
  }))
}

async function markStarted(db, operationId) {
  return inTx(db, tx => ops.markProviderStarted(tx, operationId))
}

async function toStored(db, operationId) {
  await inTx(db, tx => ops.markProviderFinished(tx, { operationId, reference: 'task-1' }))
  await inTx(db, tx => ops.markGenerated(tx, operationId))
  await inTx(db, tx => ops.markStored(tx, {
    operationId,
    image: { imageUrl: 'https://images.invalid/o.webp', r2Key: 'orig/o.webp', blurR2Key: 'blur/o.webp' },
  }))
}

const room = t => {
  const opened = openDb()
  t.after(async () => { opened.db.close(); await rm(opened.dir, { recursive: true, force: true }) })
  return opened
}

test('startOperation: idempotencia, conflicto y clientes antiguos', async t => {
  const { db } = room(t)
  const key = KEY()
  const started = await startOperation(db, { requestId: key })
  assert.equal(started.kind, 'started')
  assert.equal(started.operation.operation_source, 'client')
  assert.equal(started.operation.status, 'pending')

  const replay = await startOperation(db, { requestId: key })
  assert.equal(replay.kind, 'replay')
  assert.equal(replay.operation.id, started.operation.id)
  const conflict = await startOperation(db, { requestId: key, fingerprint: 'fp-2' })
  assert.equal(conflict.kind, 'conflict')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_operation_results'), 1)

  // VacÃ­o o invÃ¡lido se rechaza; no se sustituye por uno del servidor.
  await assert.rejects(startOperation(db, { requestId: '   ' }), /invalid_request_id/)
  await assert.rejects(startOperation(db, { requestId: 'corto' }), /invalid_request_id/)

  const legacy = await startOperation(db, { requestId: undefined })
  assert.equal(legacy.kind, 'started')
  assert.equal(legacy.operation.operation_source, 'server')
  assert.match(legacy.operation.operation_key,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
})

test('consume: una unidad, reserva con clave original y vÃ­nculo permanente', async t => {
  const { db } = room(t)
  addItem(db, 'photo_token', 'level_34', 2)
  const started = await startOperation(db)
  const operationId = started.operation.id

  const consumed = await consume(db, operationId)
  assert.equal(consumed.kind, 'consumed')
  assert.equal(consumed.itemKey, 'level_34')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM user_inventory'), 1)
  const reservation = db.prepare('SELECT * FROM inventory_consumption_reservations').get()
  assert.equal(reservation.status, 'pending')
  assert.equal(reservation.item_type, 'photo_token')
  assert.equal(reservation.item_key, 'level_34')
  assert.equal(reservation.consumed_inventory_id, 1)

  const linked = db.prepare('SELECT inventory_reservation_id AS id FROM inventory_operation_results').get()
  assert.equal(linked.id, reservation.id)

  await assert.rejects(consume(db, operationId), /operation_already_consumed/)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM user_inventory'), 1)
})

test('consume sin existencias no escribe nada', async t => {
  const { db } = room(t)
  const started = await startOperation(db)
  const result = await consume(db, started.operation.id)
  assert.equal(result.kind, 'unavailable')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_consumption_reservations'), 0)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM user_inventory'), 0)
})

test('rollback: un error tras consumir revierte unidad, reserva y operaciÃ³n', async t => {
  const { db } = room(t)
  addItem(db, 'photo_token', 'level_34')
  await assert.rejects(inTx(db, async tx => {
    const started = await ops.startOperation(tx, {
      userId: USER, kind: 'image', requestId: KEY(), fingerprint: 'fp-1',
    })
    await ops.consumeForOperation(tx, { operationId: started.operation.id, userId: USER, itemType: 'photo_token' })
    throw new Error('fallo simulado antes del commit')
  }), /fallo simulado/)

  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM user_inventory'), 1)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_consumption_reservations'), 0)
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_operation_results'), 0)
})

test('dos operaciones no pueden consumir la misma unidad', async t => {
  const { db } = room(t)
  addItem(db, 'photo_token', 'level_34')
  const first = await startOperation(db)
  const second = await startOperation(db)
  assert.equal((await consume(db, first.operation.id)).kind, 'consumed')
  assert.equal((await consume(db, second.operation.id)).kind, 'unavailable')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_consumption_reservations'), 1)
})

test('concurrencia real: el segundo escritor queda bloqueado y no consume', async t => {
  const { db, dir, file } = openDb()
  const other = new DatabaseSync(file)
  t.after(async () => {
    try { other.close() } catch {}
    try { db.close() } catch {}
    await rm(dir, { recursive: true, force: true })
  })

  addItem(db, 'photo_token', 'level_34')
  const first = await startOperation(db)
  const second = await startOperation(db)

  db.exec('BEGIN IMMEDIATE')
  const consumed = await ops.consumeForOperation(adapter(db), {
    operationId: first.operation.id, userId: USER, itemType: 'photo_token',
  })
  assert.equal(consumed.kind, 'consumed')
  assert.throws(() => other.exec('BEGIN IMMEDIATE'), /locked|busy/i)
  db.exec('COMMIT')

  other.exec('BEGIN IMMEDIATE')
  const blocked = await ops.consumeForOperation(adapter(other), {
    operationId: second.operation.id, userId: USER, itemType: 'photo_token',
  })
  other.exec('ROLLBACK')
  assert.equal(blocked.kind, 'unavailable')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_consumption_reservations'), 1)
})

async function publishFlow(db, itemType = 'photo_token', key = 'level_34') {
  addItem(db, itemType, key)
  const started = await startOperation(db)
  const operationId = started.operation.id
  await consume(db, operationId, itemType)
  await markStarted(db, operationId)
  await toStored(db, operationId)
  const imageId = db.prepare("INSERT INTO generated_images (r2_url) VALUES ('https://images.invalid/x.webp') RETURNING id").get().id
  const messageId = db.prepare("INSERT INTO conversation_history (telegram_id, role, content) VALUES (?, 'assistant', 'x') RETURNING id").get(USER).id
  const published = await inTx(db, tx => ops.publishOperation(tx, {
    operationId, image: { imageId, messageId, locked: false },
  }))
  return { operationId, imageId, messageId, published }
}

test('el intento del proveedor se registra una vez y bloquea reembolsos', async t => {
  const { db } = room(t)
  addItem(db, 'photo_token', 'level_34')
  const started = await startOperation(db)
  const operationId = started.operation.id
  await consume(db, operationId)

  assert.equal((await markStarted(db, operationId)).kind, 'started')
  assert.equal((await markStarted(db, operationId)).kind, 'already_started')

  await assert.rejects(inTx(db, tx => ops.failOperation(tx, {
    operationId, resolutionCode: 'non_delivery_refund', externalOutcome: 'not_invoked',
  })), /external_effect_unverified/)

  const review = await inTx(db, tx => ops.markReview(tx, { operationId, reason: 'provider_outcome_unknown' }))
  assert.equal(review.kind, 'review')
  assert.equal(db.prepare('SELECT status FROM inventory_operation_results').get().status, 'review')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM user_inventory'), 0)
})

test('las fases exigen orden y una operaciÃ³n abierta', async t => {
  const { db } = room(t)
  const started = await startOperation(db)
  const operationId = started.operation.id

  await assert.rejects(inTx(db, tx => ops.markGenerated(tx, operationId)), /invalid_phase_transition/)
  await assert.rejects(inTx(db, tx => ops.markStored(tx, {
    operationId, image: { imageUrl: 'u', r2Key: 'r', blurR2Key: 'b' },
  })), /invalid_phase_transition/)

  await markStarted(db, operationId)
  await assert.rejects(inTx(db, tx => ops.markGenerated(tx, operationId)), /invalid_phase_transition/)
  await inTx(db, tx => ops.markProviderFinished(tx, { operationId }))
  await inTx(db, tx => ops.markGenerated(tx, operationId))
  await assert.rejects(inTx(db, tx => ops.markStored(tx, {
    operationId, image: { imageUrl: '', r2Key: 'r', blurR2Key: 'b' },
  })), /missing_image_payload/)
})

test('publicaciÃ³n Ãºnica, identificadores vÃ¡lidos y reserva resuelta', async t => {
  const { db } = room(t)
  const flow = await publishFlow(db)
  assert.equal(flow.published.kind, 'published')

  const row = db.prepare('SELECT * FROM inventory_operation_results').get()
  assert.equal(row.status, 'succeeded')
  assert.equal(row.resolution_code, 'published')
  assert.ok(row.published_at > 0)
  assert.equal(db.prepare('SELECT status FROM inventory_consumption_reservations').get().status, 'succeeded')

  const again = await inTx(db, tx => ops.publishOperation(tx, {
    operationId: flow.operationId, image: { imageId: flow.imageId, messageId: flow.messageId, locked: false },
  }))
  assert.equal(again.kind, 'already_published')
  await assert.rejects(inTx(db, tx => ops.markStored(tx, {
    operationId: flow.operationId, image: { imageUrl: 'u', r2Key: 'r', blurR2Key: 'b' },
  })), /operation_not_pending/)
})

test('publish rechaza identificadores invÃ¡lidos', async t => {
  const { db } = room(t)
  const started = await startOperation(db)
  const operationId = started.operation.id
  await markStarted(db, operationId)
  await toStored(db, operationId)
  await assert.rejects(inTx(db, tx => ops.publishOperation(tx, {
    operationId, image: { imageId: 0, messageId: 1, locked: false },
  })), /invalid_publication_ids/)
  await assert.rejects(inTx(db, tx => ops.publishOperation(tx, {
    operationId, image: { imageId: 1, messageId: 1, offerId: -2, locked: false },
  })), /invalid_publication_ids/)
})

test('fallo sin efecto externo restaura la clave original una sola vez', async t => {
  const { db } = room(t)
  addItem(db, 'photo_token', 'gacha')
  const started = await startOperation(db)
  const operationId = started.operation.id
  await consume(db, operationId)

  const failed = await inTx(db, tx => ops.failOperation(tx, {
    operationId, resolutionCode: 'non_delivery_refund', externalOutcome: 'not_invoked',
  }))
  assert.deepEqual({ ...failed }, { kind: 'failed', refunded: true })

  const restored = db.prepare('SELECT item_type, item_key FROM user_inventory').all()
  assert.deepEqual(restored.map(row => ({ ...row })), [{ item_type: 'photo_token', item_key: 'gacha' }])
  const reservation = db.prepare('SELECT * FROM inventory_consumption_reservations').get()
  assert.equal(reservation.status, 'refunded')
  assert.ok(reservation.refunded_inventory_id > 0)

  const again = await inTx(db, tx => ops.failOperation(tx, {
    operationId, resolutionCode: 'non_delivery_refund', externalOutcome: 'not_invoked',
  }))
  assert.equal(again.kind, 'already_failed')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM user_inventory'), 1)
})

test('una reserva consumida no puede quedar pendiente al fallar', async t => {
  const { db } = room(t)
  addItem(db, 'photo_token', 'level_34')
  const started = await startOperation(db)
  const operationId = started.operation.id
  await consume(db, operationId)

  await assert.rejects(inTx(db, tx => ops.failOperation(tx, {
    operationId, resolutionCode: 'non_delivery_refund', externalOutcome: 'not_invoked', refund: false,
  })), /reservation_requires_resolution/)
  await assert.rejects(inTx(db, tx => ops.failOperation(tx, {
    operationId, resolutionCode: 'non_delivery_refund', externalOutcome: 'unknown',
  })), /ambiguous_requires_review/)
})

async function reviewOperation(db, operationId) {
  await inTx(db, tx => ops.markReview(tx, { operationId, reason: 'delivery_unconfirmed' }))
  db.prepare('UPDATE inventory_operation_results SET review_deadline = unixepoch() - 1 WHERE id = ?').run(operationId)
}

test('sustituciÃ³n de buena fe: solo tras el plazo o con operador autorizado', async t => {
  const first = room(t)
  addItem(first.db, 'photo_token', 'level_34')
  const started = await startOperation(first.db)
  const operationId = started.operation.id
  await consume(first.db, operationId)
  await markStarted(first.db, operationId)
  await inTx(first.db, tx => ops.markReview(tx, { operationId, reason: 'delivery_unconfirmed' }))

  await assert.rejects(inTx(first.db, tx => ops.grantGoodwillReplacement(tx, {
    operationId, reviewedBy: 'operator-1',
  })), /operator_not_authorized/)
  await assert.rejects(inTx(first.db, tx => ops.grantGoodwillReplacement(tx, {
    operationId, reviewedBy: 'operator-1', operatorAuthorized: () => false,
  })), /operator_not_authorized/)

  const early = await inTx(first.db, tx => ops.grantGoodwillReplacement(tx, {
    operationId, reviewedBy: 'operator-1', operatorAuthorized: () => true,
  }))
  assert.equal(early.kind, 'granted')
  assert.equal(early.resolutionCode, 'operator_refund')
  const grant = first.db.prepare('SELECT * FROM inventory_goodwill_grants').get()
  assert.equal(grant.reason, 'ambiguous_operator_override')
  assert.equal(count(first.db, 'SELECT COUNT(*) AS c FROM user_inventory'), 1)
  assert.equal(first.db.prepare('SELECT status FROM inventory_consumption_reservations').get().status, 'refunded')

  const second = room(t)
  addItem(second.db, 'photo_token', 'level_34')
  const secondStarted = await startOperation(second.db)
  const secondId = secondStarted.operation.id
  await consume(second.db, secondId)
  await markStarted(second.db, secondId)
  await reviewOperation(second.db, secondId)
  const automatic = await inTx(second.db, tx => ops.grantGoodwillReplacement(tx, {
    operationId: secondId, reviewedBy: 'auto_deadline',
  }))
  assert.equal(automatic.kind, 'granted')
  assert.equal(automatic.resolutionCode, 'goodwill_replacement')
  assert.equal(second.db.prepare('SELECT reason FROM inventory_goodwill_grants').get().reason,
    'ambiguous_review_deadline')

  addItem(second.db, 'photo_token', 'level_34')
  const thirdStarted = await startOperation(second.db)
  const thirdId = thirdStarted.operation.id
  await consume(second.db, thirdId)
  await markStarted(second.db, thirdId)
  await reviewOperation(second.db, thirdId)
  const blocked = await inTx(second.db, tx => ops.grantGoodwillReplacement(tx, {
    operationId: thirdId, reviewedBy: 'auto_deadline',
  }))
  assert.equal(blocked.kind, 'window_active')
  assert.equal(count(second.db, 'SELECT COUNT(*) AS c FROM user_inventory'), 1)
})

test('clasificaciÃ³n de recuperaciÃ³n segÃºn evidencia real', async t => {
  const { db } = room(t)
  const plain = await startOperation(db)
  assert.deepEqual({ ...(await inTx(db, tx => ops.classifyPendingOperation(tx, plain.operation.id))) },
    { action: 'refund', reason: 'never_invoked' })

  addItem(db, 'photo_token', 'level_34')
  const started = await startOperation(db)
  await consume(db, started.operation.id)
  await markStarted(db, started.operation.id)
  assert.deepEqual({ ...(await inTx(db, tx => ops.classifyPendingOperation(tx, started.operation.id))) },
    { action: 'review', reason: 'delivery_unconfirmed' })

  const published = await publishFlow(db)
  assert.deepEqual({ ...(await inTx(db, tx => ops.classifyPendingOperation(tx, published.operationId))) },
    { action: 'skip', reason: 'succeeded' })
})

test('clasificaciÃ³n detecta publicaciÃ³n sin artefactos', async t => {
  const { db } = room(t)
  addItem(db, 'photo_token', 'level_34')
  const started = await startOperation(db)
  const operationId = started.operation.id
  await consume(db, operationId)
  await markStarted(db, operationId)
  await toStored(db, operationId)
  db.prepare(`UPDATE inventory_operation_results SET status = 'pending', published_at = 123,
    image_id = 999, message_id = 999 WHERE id = ?`).run(operationId)
  assert.deepEqual({ ...(await inTx(db, tx => ops.classifyPendingOperation(tx, operationId))) },
    { action: 'review', reason: 'publication_inconsistent' })
})

test('claims: obsolescencia, plazo de revisiÃ³n y lease', async t => {
  const { db } = room(t)
  const fresh = await startOperation(db)
  assert.equal((await inTx(db, tx => ops.claimOperations(tx, {}))).length, 0)

  db.prepare("UPDATE inventory_operation_results SET created_at = datetime('now', '-20 minutes') WHERE id = ?")
    .run(fresh.operation.id)
  const first = await inTx(db, tx => ops.claimOperations(tx, {}))
  assert.equal(first.length, 1)
  assert.equal(first[0].attemptCount, 1)

  const again = await inTx(db, tx => ops.claimOperations(tx, {}))
  assert.equal(again.length, 0)
  db.prepare('UPDATE inventory_operation_results SET lease_until = unixepoch() - 1 WHERE id = ?').run(fresh.operation.id)
  const reclaimed = await inTx(db, tx => ops.claimOperations(tx, {}))
  assert.equal(reclaimed[0].attemptCount, 2)

  const reviewed = await startOperation(db)
  await inTx(db, tx => ops.markReview(tx, { operationId: reviewed.operation.id, reason: 'delivery_unconfirmed' }))
  assert.equal((await inTx(db, tx => ops.claimOperations(tx, {}))).length, 0)
  db.prepare('UPDATE inventory_operation_results SET review_deadline = unixepoch() - 1 WHERE id = ?')
    .run(reviewed.operation.id)
  const reviewClaim = await inTx(db, tx => ops.claimOperations(tx, {}))
  assert.equal(reviewClaim[0].operationId, reviewed.operation.id)

  await inTx(db, tx => ops.releaseClaim(tx, reviewClaim[0].operationId, reviewClaim[0].claimToken))
  db.prepare("UPDATE inventory_operation_results SET status = 'pending', created_at = datetime('now', '-20 minutes') WHERE id = ?")
    .run(reviewed.operation.id)
  const afterRelease = await inTx(db, tx => ops.claimOperations(tx, {}))
  assert.equal(afterRelease.length, 1)
  assert.equal(afterRelease[0].operationId, reviewed.operation.id)
})

// S32-03: define legacy-key policy before changing reservation selection.
for (const itemType of ['photo_token', 'audio_token', 'fantasy_pass']) {
  test(`S32-03 ${itemType}: skip invalid rows and preserve/refund exact valid key`, async t => {
    const { db } = room(t)
    for (const key of [null, '', '   ', ' original-key ', 'later']) addItem(db, itemType, key)
    const before = db.prepare('SELECT * FROM user_inventory ORDER BY id').all()
    const started = await startOperation(db, { kind: itemType === 'audio_token' ? 'audio' : 'image' })
    const result = await consume(db, started.operation.id, itemType)
    assert.equal(result.kind, 'consumed')
    assert.equal(result.itemKey, ' original-key ')
    const held = db.prepare('SELECT * FROM inventory_consumption_reservations').get()
    assert.equal(held.item_key, ' original-key ')
    assert.equal(held.consumed_inventory_id, before[3].id)
    assert.deepEqual(db.prepare('SELECT * FROM user_inventory ORDER BY id').all(),
      before.filter((_, index) => index !== 3))
    await inTx(db, tx => ops.failOperation(tx, {
      operationId: started.operation.id, resolutionCode: 'non_delivery_refund', externalOutcome: 'not_invoked',
    }))
    assert.equal(db.prepare('SELECT item_key FROM user_inventory ORDER BY id DESC').get().item_key, ' original-key ')
    assert.deepEqual(db.prepare('SELECT * FROM user_inventory WHERE id <= 3 ORDER BY id').all(), before.slice(0, 3))
  })

  test(`S32-03 ${itemType}: invalid-only is distinct from empty and never deletes legacy rows`, async t => {
    const { db } = room(t)
    for (const key of [null, '', '   ']) addItem(db, itemType, key)
    const before = db.prepare('SELECT * FROM user_inventory ORDER BY id').all()
    const started = await startOperation(db, { kind: itemType === 'audio_token' ? 'audio' : 'image' })
    assert.equal((await consume(db, started.operation.id, itemType)).kind, 'invalid_legacy')
    assert.deepEqual(db.prepare('SELECT * FROM user_inventory ORDER BY id').all(), before)
    assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_consumption_reservations'), 0)
    assert.equal(db.prepare('SELECT inventory_reservation_id FROM inventory_operation_results').get().inventory_reservation_id, null)
  })
}

for (const key of ['', '   ', 'missing', ' original-key ']) {
  test(`S32-03 explicit key ${JSON.stringify(key)} never substitutes another key`, async t => {
    const { db } = room(t)
    for (const itemKey of [null, '', '   ', ' original-key ', 'original-key']) addItem(db, 'photo_token', itemKey)
    const before = db.prepare('SELECT * FROM user_inventory ORDER BY id').all()
    const started = await startOperation(db)
    const result = await inTx(db, tx => ops.consumeForOperation(tx, {
      operationId: started.operation.id, userId: USER, itemType: 'photo_token', itemKey: key,
    }))
    assert.equal(result.kind, key === ' original-key ' ? 'consumed' : key === 'missing' ? 'unavailable' : 'invalid_legacy')
    if (result.kind === 'consumed') {
      assert.equal(result.itemKey, key)
      assert.equal(db.prepare('SELECT consumed_inventory_id FROM inventory_consumption_reservations').get().consumed_inventory_id, before[3].id)
    } else {
      assert.deepEqual(db.prepare('SELECT * FROM user_inventory ORDER BY id').all(), before)
      assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_consumption_reservations'), 0)
    }
  })
}

test('S32-03 invalid keys belonging to another user/category do not block empty fallback', async t => {
  const { db } = room(t)
  addItem(db, 'audio_token', null)
  db.prepare('INSERT INTO user_inventory (user_id,item_type,item_key) VALUES (?,?,?)').run('other', 'photo_token', '')
  const started = await startOperation(db)
  assert.equal((await consume(db, started.operation.id)).kind, 'unavailable')
})

test('S32-03 concurrent writers select the only valid token once behind invalid rows', async t => {
  const { db, dir, file } = openDb()
  const other = new DatabaseSync(file)
  t.after(async () => {
    other.close(); db.close()
    await rm(dir, { recursive: true, force: true })
  })
  for (const key of [null, '', '   ', ' valid ']) addItem(db, 'photo_token', key)
  const first = await startOperation(db)
  const second = await startOperation(db)
  db.exec('BEGIN IMMEDIATE')
  try {
    assert.equal((await ops.consumeForOperation(adapter(db), {
      operationId: first.operation.id, userId: USER, itemType: 'photo_token',
    })).kind, 'consumed')
    assert.throws(() => other.exec('BEGIN IMMEDIATE'), /locked|busy/i)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
  assert.equal((await inTx(other, tx => ops.consumeForOperation(tx, {
    operationId: second.operation.id, userId: USER, itemType: 'photo_token',
  }))).kind, 'invalid_legacy')
  assert.equal(count(db, 'SELECT COUNT(*) AS c FROM inventory_consumption_reservations'), 1)
  assert.deepEqual(db.prepare('SELECT item_key FROM user_inventory ORDER BY id').all().map(row => row.item_key), [null, '', '   '])
})