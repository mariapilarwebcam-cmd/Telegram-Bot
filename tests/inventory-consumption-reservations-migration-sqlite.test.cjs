// SQL real local. Sin .env, rutas, Turso ni proveedores. No prueba permisos
// productivos: las consultas son ejemplos del contrato futuro, no handlers.
const assert = require('node:assert/strict')
const { readFileSync, mkdtempSync, existsSync } = require('node:fs')
const { rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const sqlite = require('node:sqlite')
const Database = sqlite.Database || sqlite.DatabaseSync
assert.equal(typeof Database, 'function', `Node ${process.version}: node:sqlite Database API required`)
const root = path.resolve(__dirname, '..')
const migration = readFileSync(path.join(root, 'migrations/008_inventory_consumption_reservations.sql'), 'utf8')
const seven = readFileSync(path.join(root, 'migrations/007_inventory_gift_ledger.sql'), 'utf8')
const readme = readFileSync(path.join(root, 'README.md'), 'utf8')
const legacy = ['users', 'user_characters', 'conversation_history', 'gacha_outfits',
  'gacha_history', 'user_inventory', 'photo_offers', 'generated_images',
  'subscriptions', 'gem_transactions', 'star_purchases', 'support_conversations']
const schema = legacy.map(name => {
  const match = readme.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\([\\s\\S]*?\\n\\);`))
  assert.ok(match, `Missing documented schema: ${name}`)
  return match[0]
}).join('\n')
const reservationTable = 'inventory_consumption_reservations'
const identity = { user_id: 'u', operation_kind: 'image', operation_key: 'request-1',
  consumed_inventory_id: 1, item_type: 'photo_token', item_key: 'level_34' }
const evidence = { user_id: 'new', activation_key: 'activation-1', creation_operation_key: 'creation-1',
  source: 'typescript', first_created_at: 101, creation_evidence: 'synthetic verified creation',
  seen_registry_evidence: 'synthetic independently verified complete registry' }
const insert = (db, table, row, verb = 'INSERT') => db.execute({
  sql: `${verb} INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`,
  args: Object.values(row),
})
const reserve = (db, overrides = {}, verb) => insert(db, reservationTable, { ...identity, ...overrides }, verb)
const attest = (db, overrides = {}, verb) => insert(db, 'inventory_user_creation_evidence', { ...evidence, ...overrides }, verb)
const reject = p => assert.rejects(p, /constraint|reservation|activation|creation evidence/i)
const activate = db => db.execute(`INSERT INTO inventory_limits_activation
  (id,activation_key,activated_at,gacha_history_watermark)
  SELECT 1,'activation-1',100,COALESCE(MAX(id),0) FROM gacha_history`)
const row = async db => (await db.execute(`SELECT * FROM ${reservationTable} WHERE id=1`)).rows[0]
const resolve = (db, status, refund = null) => db.execute({
  sql: `UPDATE ${reservationTable} SET status=?,resolved_at=CURRENT_TIMESTAMP,refunded_inventory_id=?
    WHERE user_id='u' AND operation_kind='image' AND operation_key='request-1'
      AND status='pending' RETURNING id`, args: [status, refund],
})

// SOLO tests: SQLite real, no verifica el ciclo de conexiones de produccion libSQL.
// Node 22 has no Statement.close: connection.close owns final release.
// Verify invalidation and file removal at teardown, without relying on GC.
// Exigir capacidades reales, no presumir
// compatibilidad por version. Una conexion propia por prueba, sin GC ni monkeypatch.
function createTestClient(filename) {
  const native = new Database(filename)
  try {
    assert.equal(typeof native.exec, 'function')
    assert.equal(typeof native.close, 'function')
    assert.equal(typeof native.isOpen, 'boolean')
    assert.equal(typeof native.isTransaction, 'boolean')
    const probe = native.prepare('SELECT 1')
    try {
      for (const method of ['columns', 'all', 'run']) {
        assert.equal(typeof probe[method], 'function', `Node ${process.version}: Statement.${method} required`)
      }
    } finally { if (typeof probe.close === 'function') probe.close() }
  } catch (error) { native.close(); throw error }

  const execute = async input => {
    const sql = typeof input === 'string' ? input : input.sql
    const args = typeof input === 'string' ? [] : (input.args || [])
    const statement = native.prepare(sql)
    try {
      if (statement.columns().length) return { rows: statement.all(...args).map(r => ({ ...r })) }
      const result = statement.run(...args)
      return { rows: [], rowsAffected: result.changes, lastInsertRowid: result.lastInsertRowid }
    } finally { if(typeof statement.close==='function')statement.close() }
  }
  return {
    execute,
    async executeMultiple(sql) { native.exec(sql) },
    async transaction(mode) {
      assert.equal(mode, 'write')
      assert.equal(native.isTransaction, false)
      native.exec('BEGIN IMMEDIATE')
      assert.equal(native.isTransaction, true)
      let closed = false
      return {
        get closed() { return closed },
        async execute(input) { assert.equal(closed, false); return execute(input) },
        async commit() {
          assert.equal(closed, false)
          native.exec('COMMIT'); closed = true
          assert.equal(native.isTransaction, false)
        },
        async rollback() {
          assert.equal(closed, false)
          native.exec('ROLLBACK'); closed = true
          assert.equal(native.isTransaction, false)
        },
        close() {
          if (!closed) { native.exec('ROLLBACK'); closed = true }
          assert.equal(native.isTransaction, false)
        },
      }
    },
    close() {
      const teardownProbe=native.prepare('SELECT 1')
      const leaked = native.isTransaction
      try { if (leaked) native.exec('ROLLBACK') }
      finally { native.close() }
      assert.equal(native.isOpen, false)
      assert.throws(()=>teardownProbe.get(),{code:'ERR_INVALID_STATE'})
      assert.throws(() => native.prepare('SELECT 1'), { code: 'ERR_INVALID_STATE' })
      assert.equal(leaked, false, 'Transaction leaked at teardown')
    },
  }
}

async function withDb(fn, migrate = true) {
  // Base temporal independiente; limpiar tambien si falla la apertura.
  const dir = mkdtempSync(path.join(tmpdir(), 'inventory008-'))
  let db
  try {
    db = createTestClient(path.join(dir, 'test.db'))
    await db.executeMultiple(schema)
    await db.executeMultiple(seven)
    if (migrate) await db.executeMultiple(migration)
    await fn(db)
  } finally {
    try { if (db) db.close() }
    finally {
      // Sin reintentos: un handle retenido debe fallar, no quedar oculto.
      await rm(dir, { recursive: true, force: true })
      assert.equal(existsSync(dir), false)
    }
  }
}
async function atomic(db, fn) {
  const tx = await db.transaction('write')
  try { const result = await fn(tx); await tx.commit(); return result }
  catch (e) { if (!tx.closed) await tx.rollback(); throw e }
  finally { tx.close() }
}
async function snapshot(db) {
  const objects = (await db.execute(`SELECT type,name,tbl_name,sql FROM sqlite_master
    WHERE tbl_name NOT IN ('inventory_consumption_reservations',
      'inventory_limits_activation', 'inventory_user_creation_evidence')
    ORDER BY type,name`)).rows.map(r => ({ ...r }))
  const data = {}
  for (const name of [...legacy, 'gift_events', 'outfit_receipt_tracking', 'sqlite_sequence']) {
    data[name] = (await db.execute(`SELECT * FROM ${name} ORDER BY rowid`)).rows.map(r => ({ ...r }))
  }
  return { objects, data }
}

test('008 and reapplication preserve all legacy/007 schema and data; no automatic activation or evidence', async () => {
  await withDb(async db => {
    for (const table of legacy) {
      const columns = (await db.execute(`PRAGMA table_info(${table})`)).rows
      await insert(db, table, Object.fromEntries(columns.map(c => [c.name, c.type === 'INTEGER' ? 7 : `legacy-${c.name}`])))
    }
    await db.execute(`INSERT INTO outfit_receipt_tracking (user_id,outfit_key,tracking_started_at)
      VALUES ('u','legacy','synthetic')`)
    await db.execute(`INSERT INTO gift_events (user_id,character_id,outfit_key,idempotency_key,
      consumed_inventory_id,thank_you_message_id) VALUES ('u',7,'legacy','old',7,7)`)
    const before = await snapshot(db)
    await db.executeMultiple(migration)
    await db.executeMultiple(migration)
    assert.deepEqual(await snapshot(db), before)
    for (const table of [reservationTable, 'inventory_limits_activation', 'inventory_user_creation_evidence']) {
      assert.equal((await db.execute(`SELECT COUNT(*) n FROM ${table}`)).rows[0].n, 0)
    }
  }, false)
})

test('normal inserts allocate IDs; inventory AUTOINCREMENT never reuses deleted committed copy', async () => {
  await withDb(async db => {
    await db.execute("INSERT INTO user_inventory (user_id,item_type,item_key) VALUES ('u','photo_token','level_34')")
    await atomic(db, async tx => {
      await reserve(tx)
      assert.equal((await tx.execute("DELETE FROM user_inventory WHERE id=1 AND user_id='u' RETURNING id")).rows.length, 1)
    })
    const next = await db.execute("INSERT INTO user_inventory (user_id,item_type,item_key) VALUES ('u','audio_token','free')")
    assert.equal(Number(next.lastInsertRowid), 2)
    await reserve(db, { operation_kind: 'audio', operation_key: 'request-2', consumed_inventory_id: 2, item_type: 'audio_token', item_key: 'free' })
    assert.deepEqual((await db.execute(`SELECT id FROM ${reservationTable} ORDER BY id`)).rows.map(r => r.id), [1, 2])
  })
})

test('retries compare complete identity; conflicting identity, mutation, deletion and REPLACE fail', async () => {
  await withDb(async db => {
    async function retry(candidate) {
      return atomic(db, async tx => {
        const prior = (await tx.execute({ sql: `SELECT * FROM ${reservationTable}
          WHERE user_id=? AND operation_kind=? AND operation_key=?`,
        args: [candidate.user_id,candidate.operation_kind,candidate.operation_key] })).rows[0]
        if (prior) {
          for (const key of Object.keys(identity)) assert.equal(prior[key], candidate[key], `identity conflict: ${key}`)
          return prior.id
        }
        return Number((await insert(tx, reservationTable, candidate)).lastInsertRowid)
      })
    }
    assert.equal(await retry(identity), 1)
    assert.equal(await retry(identity), 1)
    for (const change of [{ item_key: 'gacha' }, { item_type: 'fantasy_pass' }, { consumed_inventory_id: 2 }]) {
      await assert.rejects(retry({ ...identity, ...change }), /identity conflict/)
    }
    await reject(reserve(db, { operation_key: 'different' }))
    await reject(reserve(db, { consumed_inventory_id: 2 }))
    await reject(reserve(db, { item_key: 'changed' }, 'INSERT OR REPLACE'))
    for (const change of ["id=9", "user_id='other'", "operation_kind='audio'", "operation_key='other'",
      'consumed_inventory_id=9', "item_type='fantasy_pass'", "item_key='other'", "created_at='other'"]) {
      await reject(db.execute(`UPDATE ${reservationTable} SET ${change} WHERE id=1`))
    }
    await reject(db.execute(`DELETE FROM ${reservationTable}`))
    assert.equal((await row(db)).item_key, identity.item_key)
  })
})

test('invalid identities, initial states and inconsistent resolutions are rejected', async () => {
  await withDb(async db => {
    for (const invalid of [{ user_id: '' }, { user_id: null }, { operation_key: ' ' },
      { consumed_inventory_id: 0 }, { consumed_inventory_id: 1.5 }, { item_key: '' },
      { item_type: 'outfit' }, { operation_kind: 'audio' }, { operation_kind: 'unknown' },
      { status: 'unknown' }, { status: 'succeeded', resolved_at: 'now' },
      { status: 'refunded', resolved_at: 'now', refunded_inventory_id: 2 },
      { resolved_at: 'now' }, { refunded_inventory_id: 2 }]) await reject(reserve(db, invalid))
    await reserve(db)
    for (const change of ["status='pending'", "status='refunded',resolved_at='now'",
      "status='succeeded'", "status='succeeded',resolved_at=' '",
      "status='succeeded',resolved_at='now',refunded_inventory_id=3",
      "status='refunded',resolved_at='now',refunded_inventory_id=1",
      "status='refunded',resolved_at='now',refunded_inventory_id=0"]) {
      await reject(db.execute(`UPDATE ${reservationTable} SET ${change} WHERE id=1`))
    }
    assert.equal((await row(db)).status, 'pending')
  })
})

test('success is terminal: conditional retries are no-op and contradictory resolution fails', async () => {
  await withDb(async db => {
    await reserve(db)
    assert.equal((await resolve(db, 'succeeded')).rows.length, 1)
    assert.equal((await resolve(db, 'succeeded')).rows.length, 0)
    assert.equal((await resolve(db, 'refunded', 2)).rows.length, 0)
    await reject(db.execute(`UPDATE ${reservationTable} SET status='refunded',refunded_inventory_id=2 WHERE id=1`))
    await reject(db.execute(`UPDATE ${reservationTable} SET status='pending',resolved_at=NULL WHERE id=1`))
    await reject(db.execute(`UPDATE ${reservationTable} SET resolved_at='changed' WHERE id=1`))
  })
})

test('failed consumption rolls back reservation and deletion in a real write transaction', async () => {
  await withDb(async db => {
    await db.execute("INSERT INTO user_inventory (user_id,item_type,item_key) VALUES ('u','photo_token','level_34')")
    await assert.rejects(atomic(db, async tx => {
      await reserve(tx)
      await tx.execute('DELETE FROM user_inventory WHERE id=1')
      throw new Error('synthetic failure')
    }), /synthetic/)
    assert.equal((await db.execute(`SELECT COUNT(*) n FROM ${reservationTable}`)).rows[0].n, 0)
    assert.equal((await db.execute('SELECT COUNT(*) n FROM user_inventory')).rows[0].n, 1)
  })
})

test('refund is atomic, restores original key once, and retry after committed result cannot duplicate it', async () => {
  await withDb(async db => {
    await db.execute("INSERT INTO user_inventory (user_id,item_type,item_key) VALUES ('u','photo_token','level_34')")
    await atomic(db, async tx => { await reserve(tx); await tx.execute('DELETE FROM user_inventory WHERE id=1') })
    async function refund(fail) {
      return atomic(db, async tx => {
        const current = await row(tx)
        if (current.status === 'refunded') return current.refunded_inventory_id
        assert.equal(current.status, 'pending')
        const restored = await insert(tx, 'user_inventory', { user_id: current.user_id, item_type: current.item_type, item_key: current.item_key })
        const id = Number(restored.lastInsertRowid)
        assert.equal((await resolve(tx, 'refunded', id)).rows.length, 1)
        if (fail) throw new Error('synthetic refund failure')
        return id
      })
    }
    await assert.rejects(refund(true), /synthetic refund/)
    assert.equal((await row(db)).status, 'pending')
    assert.equal((await db.execute('SELECT COUNT(*) n FROM user_inventory')).rows[0].n, 0)
    assert.equal(await refund(false), 2)
    assert.equal(await refund(false), 2)
    const restored = (await db.execute('SELECT * FROM user_inventory')).rows
    assert.equal(restored.length, 1)
    assert.equal(restored[0].item_key, 'level_34')
    assert.equal((await resolve(db, 'succeeded')).rows.length, 0)
    await reject(db.execute(`UPDATE ${reservationTable} SET status='succeeded',refunded_inventory_id=NULL WHERE id=1`))
  })
})

test('pending holds unit and slot capacity; success releases it and refund transfers it without increase', async () => {
  await withDb(async db => {
    for (let i=0; i<10; i++) await db.execute("INSERT INTO user_inventory (user_id,item_type,item_key) VALUES ('u','photo_token','level_34')")
    const capacity = async () => (await db.execute(`WITH held AS (
      SELECT item_type,item_key FROM user_inventory WHERE user_id='u'
      UNION ALL SELECT item_type,item_key FROM ${reservationTable} WHERE user_id='u' AND status='pending'
    ) SELECT COUNT(*) units,(SELECT COUNT(*) FROM (SELECT DISTINCT item_type,item_key FROM held)) slots FROM held`)).rows[0]
    await atomic(db, async tx => { await reserve(tx); await tx.execute('DELETE FROM user_inventory WHERE id=1') })
    assert.deepEqual({ ...await capacity() }, { units: 10, slots: 1 })
    await resolve(db, 'succeeded')
    assert.equal((await capacity()).units, 9)
    await reserve(db, { operation_key: 'other', consumed_inventory_id: 99, item_key: 'legacy-alias' })
    assert.deepEqual({ ...await capacity() }, { units: 10, slots: 2 })
    await atomic(db, async tx => {
      const restored = await dbRowInsert(tx)
      await tx.execute({ sql: `UPDATE ${reservationTable} SET status='refunded',resolved_at=CURRENT_TIMESTAMP,
        refunded_inventory_id=? WHERE operation_key='other' AND status='pending'`, args: [restored] })
    })
    assert.deepEqual({ ...await capacity() }, { units: 10, slots: 2 })
    async function dbRowInsert(tx) {
      return Number((await insert(tx, 'user_inventory', { user_id: 'u', item_type: 'photo_token', item_key: 'legacy-alias' })).lastInsertRowid)
    }
  })
})

test('activation is explicit, singleton and immutable, including REPLACE; reapplication preserves it', async () => {
  await withDb(async db => {
    assert.equal((await db.execute('SELECT COUNT(*) n FROM inventory_limits_activation')).rows[0].n, 0)
    await db.execute("INSERT INTO gacha_history (user_id,reward_details) VALUES ('old','legacy')")
    await activate(db)
    const before = (await db.execute('SELECT * FROM inventory_limits_activation')).rows
    assert.equal(before[0].gacha_history_watermark, 1)
    assert.equal(before[0].activated_at, 100)
    await reject(activate(db))
    await reject(db.execute("INSERT OR REPLACE INTO inventory_limits_activation VALUES (1,'other',200,2)"))
    await reject(db.execute('UPDATE inventory_limits_activation SET activated_at=200'))
    await reject(db.execute('DELETE FROM inventory_limits_activation'))
    await db.executeMultiple(migration)
    assert.deepEqual((await db.execute('SELECT * FROM inventory_limits_activation')).rows, before)
    assert.equal((await db.execute('SELECT COUNT(*) n FROM outfit_receipt_tracking')).rows[0].n, 0)
  })
})

test('activation rejects invalid singleton, dates, keys and watermarks', async () => {
  await withDb(async db => {
    for (const changes of [{ id: 2 }, { activated_at: 0 }, { activated_at: 1.5 },
      { gacha_history_watermark: -1 }, { gacha_history_watermark: 0.5 }, { activation_key: ' ' }]) {
      await reject(insert(db, 'inventory_limits_activation', { id: 1, activated_at: 100,
        activation_key: 'activation-1', gacha_history_watermark: 0, ...changes }))
    }
  })
})

test('creation attestation requires matching prior activation and explicit evidence, never absence', async () => {
  await withDb(async db => {
    await reject(attest(db))
    await activate(db)
    for (const changes of [{ first_created_at: 99 }, { activation_key: 'other' },
      { creation_evidence: '' }, { seen_registry_evidence: '' }, { source: 'client' },
      { user_id: '' }, { creation_operation_key: ' ' }]) await reject(attest(db, changes))
    await db.execute("INSERT INTO users (telegram_id) VALUES ('unproven')")
    assert.equal((await db.execute('SELECT COUNT(*) n FROM inventory_user_creation_evidence')).rows[0].n, 0)
    await attest(db)
    await attest(db, { user_id: 'python-user', source: 'python', creation_operation_key: 'python-creation' })
    assert.equal((await db.execute('SELECT COUNT(*) n FROM outfit_receipt_tracking')).rows[0].n, 0)
  })
})

test('attestations cannot be overwritten, reused or deleted, and survive user deletion/recreation', async () => {
  await withDb(async db => {
    await activate(db)
    await attest(db)
    const before = (await db.execute('SELECT * FROM inventory_user_creation_evidence')).rows
    await reject(attest(db))
    await reject(attest(db, { user_id: 'other' }))
    await reject(attest(db, { creation_evidence: 'different' }, 'INSERT OR REPLACE'))
    await reject(db.execute("UPDATE inventory_user_creation_evidence SET creation_evidence='changed'"))
    await reject(db.execute('DELETE FROM inventory_user_creation_evidence'))
    await db.execute("INSERT INTO users (telegram_id) VALUES ('new')")
    await db.execute("DELETE FROM users WHERE telegram_id='new'")
    await db.execute("INSERT INTO users (telegram_id) VALUES ('new')")
    await db.executeMultiple(migration)
    assert.deepEqual((await db.execute('SELECT * FROM inventory_user_creation_evidence')).rows, before)
  })
})