// Fase 1: migración 009 sobre SQLite real. Sin .env, Turso ni red.
// Comprueba compatibilidad con 007/008, identidades únicas y ausencia de derechos.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { DatabaseSync } = require('node:sqlite')

const root = path.resolve(__dirname, '..')
const seven = readFileSync(path.join(root, 'migrations/007_inventory_gift_ledger.sql'), 'utf8')
const eight = readFileSync(path.join(root, 'migrations/008_inventory_consumption_reservations.sql'), 'utf8')
const nine = readFileSync(path.join(root, 'migrations/009_inventory_operation_results.sql'), 'utf8')
const results = 'inventory_operation_results'
const goodwill = 'inventory_goodwill_grants'

function withDb(run) {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(seven)
    db.exec(eight)
    db.exec(nine)
    return run(db)
  } finally {
    db.close()
  }
}

const KEY = '3f2c1a9e-7b4d-4c8a-9f10-8d2e5b6c7a01'

function insertResult(db, overrides = {}) {
  const row = {
    user_id: 'u', operation_kind: 'image', operation_key: KEY,
    operation_source: 'client', request_fingerprint: 'fp-1', ...overrides,
  }
  const columns = Object.keys(row)
  db.prepare(`INSERT INTO ${results} (${columns.join(',')})
    VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map(column => row[column]))
}

function insertReservation(db, overrides = {}) {
  const row = {
    user_id: 'u', operation_kind: 'image', operation_key: KEY,
    consumed_inventory_id: 1, item_type: 'photo_token', item_key: 'level_34', ...overrides,
  }
  const columns = Object.keys(row)
  db.prepare(`INSERT INTO inventory_consumption_reservations (${columns.join(',')})
    VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map(column => row[column]))
}

const reject = (fn, pattern) => assert.throws(fn, pattern)

test('007, 008 and 009 apply together and create no entitlements', () => withDb(db => {
  const objects = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name)
  for (const name of ['gift_events', 'outfit_receipt_tracking',
    'inventory_consumption_reservations', 'inventory_limits_activation',
    'inventory_user_creation_evidence', results, goodwill]) {
    assert.ok(objects.includes(name), `missing ${name}`)
  }
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${results}`).get().n, 0)
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${goodwill}`).get().n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM inventory_consumption_reservations').get().n, 0)
}))

test('009 reapplication is idempotent and preserves rows and 007/008 DDL', () => withDb(db => {
  const ddl = () => db.prepare('SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name').all()
  insertResult(db)
  const before = ddl()
  db.exec(nine)
  db.exec(nine)
  const after = ddl()
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${results}`).get().n, 1)
  const legacy = rows => rows.filter(row => !row.name.startsWith(results) && !row.name.startsWith(goodwill))
  assert.deepEqual(legacy(after), legacy(before))
}))

test('identity (user, kind, key) is unique per operation kind', () => withDb(db => {
  insertResult(db)
  reject(() => insertResult(db), /UNIQUE|constraint/i)
  insertResult(db, { operation_kind: 'audio' })
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${results}`).get().n, 2)
  // La clave corta es válida por longitud; el esquema no impone formato UUID.
  insertResult(db, { operation_key: 'corto' })
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${results}`).get().n, 3)
  reject(() => insertResult(db, { operation_key: 'corto' }), /UNIQUE|constraint/i)
}))

test('a reservation links to at most one result', () => withDb(db => {
  insertReservation(db)
  insertResult(db)
  db.prepare(`UPDATE ${results} SET inventory_reservation_id = 1`).run()
  assert.equal(db.prepare(`SELECT inventory_reservation_id AS id FROM ${results}`).get().id, 1)

  insertResult(db, { operation_key: 'aaaaaaaa-1111-4222-8333-444444444444' })
  reject(() => db.prepare(`UPDATE ${results} SET inventory_reservation_id = 1
    WHERE operation_key = 'aaaaaaaa-1111-4222-8333-444444444444'`).run(), /UNIQUE|constraint/i)
  // La permanencia de la asociación (NULL -> id una sola vez) se impone en
  // lib/inventory-operations.ts durante la Fase 2; el esquema solo garantiza 1:1.
}))

test('published message identifiers are unique', () => withDb(db => {
  insertResult(db, { message_id: 500 })
  reject(() => insertResult(db,
    { operation_key: 'bbbbbbbb-1111-4222-8333-444444444444', message_id: 500 }), /UNIQUE|constraint/i)
  insertResult(db, { operation_kind: 'audio', operation_key: 'cccccccc-1111-4222-8333-444444444444',
    audio_message_id: 501 })
  reject(() => insertResult(db, { operation_kind: 'audio', operation_key: 'dddddddd-1111-4222-8333-444444444444',
    audio_message_id: 501 }), /UNIQUE|constraint/i)
}))

test('invalid enumerations and counters are rejected', () => withDb(db => {
  reject(() => insertResult(db, { status: 'pending2' }), /constraint/i)
  reject(() => insertResult(db, { operation_kind: 'video' }), /constraint/i)
  reject(() => insertResult(db, { operation_source: 'unknown' }), /constraint/i)
  reject(() => insertResult(db, { user_id: '   ' }), /constraint/i)
  reject(() => insertResult(db, { operation_key: '' }), /constraint/i)
  reject(() => insertResult(db, { request_fingerprint: '' }), /constraint/i)
  reject(() => insertResult(db, { attempt_count: -1 }), /constraint/i)
  reject(() => insertResult(db, { refunded: 2 }), /constraint/i)
  insertResult(db, { resolution_code: 'published' })
  reject(() => insertResult(db, { operation_key: 'eeeeeeee-1111-4222-8333-444444444444',
    resolution_code: 'invented' }), /constraint/i)
}))

test('image and audio payloads cannot be mixed', () => withDb(db => {
  reject(() => insertResult(db, { audio_r2_key: 'audio/x.wav' }), /constraint/i)
  reject(() => insertResult(db, { audio_message_id: 9 }), /constraint/i)
  reject(() => insertResult(db, { operation_kind: 'audio', r2_key: 'orig/x.webp' }), /constraint/i)
  reject(() => insertResult(db, { operation_kind: 'audio', message_id: 10 }), /constraint/i)
  insertResult(db, { image_url: 'https://images.invalid/x.webp', r2_key: 'orig/x.webp', locked: 1 })
}))

test('pending claims and audited review resolution are allowed', () => withDb(db => {
  insertResult(db, { claim_token: 'claim-1', lease_until: 2000, attempt_count: 1 })
  db.prepare(`UPDATE ${results} SET status='review', review_reason='provider_outcome_unknown',
    review_deadline=3000, provider_started_at=1000`).run()
  db.prepare(`UPDATE ${results} SET status='failed', reviewed_at=3100, reviewed_by='operator-1',
    resolution_code='operator_rejected'`).run()
  const row = db.prepare(`SELECT status, reviewed_by FROM ${results}`).get()
  assert.equal(row.status, 'failed')
  assert.equal(row.reviewed_by, 'operator-1')

  // Estados y fases no se restringen en el esquema: la lógica vive en la Fase 2.
  insertResult(db, { operation_key: 'ffffffff-1111-4222-8333-444444444444', status: 'succeeded',
    published_at: 4000, delivered_at: 4001 })
}))

test('goodwill grants allow one replacement per user every 30 days', () => withDb(db => {
  const grant = (userId, resultId, at) => db.prepare(`INSERT INTO ${goodwill}
    (user_id, operation_result_id, item_type, item_key, granted_at, reason)
    VALUES (?, ?, 'photo_token', 'level_34', ?, 'ambiguous_review_deadline')`).run(userId, resultId, at)

  grant('u', 1, 1000)
  reject(() => grant('u', 2, 1000 + 100), /goodwill window active/i)
  reject(() => grant('u', 3, 1000 + 2591999), /goodwill window active/i)
  grant('u', 4, 1000 + 2592000)
  grant('other', 5, 1000 + 100)
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${goodwill}`).get().n, 3)

  reject(() => grant('third', 4, 1), /UNIQUE|constraint/i)
  reject(() => db.prepare(`UPDATE ${goodwill} SET item_key='other' WHERE id=1`).run(), /immutable/i)
  reject(() => db.prepare(`DELETE FROM ${goodwill} WHERE id=1`).run(), /immutable/i)
}))
