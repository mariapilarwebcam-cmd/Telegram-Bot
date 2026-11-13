// Fase 1: SQL real en libSQL/SQLite exclusivamente en memoria, sin .env/red.
// No importa rutas, lib/turso ni servicios. No demuestra el esquema productivo
// ni ejecucion unica de un proveedor externo. Las consultas de claim/finalizacion
// son ejemplos ejecutables del contrato futuro, NO implementacion de rutas.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { spawnSync } = require('node:child_process')
const { createClient } = require('@libsql/client/sqlite3')
const TRANSACTION_CHILD = process.env.INVENTORY_LEDGER_TRANSACTION_CHILD === '1'
const TRANSACTION_TEST = 'photo message and ready result can commit atomically; lost claim rolls message back'

const migrationPath = path.resolve(__dirname, '../migrations/007_inventory_gift_ledger.sql')
const MIGRATION = readFileSync(migrationPath, 'utf8')
const README = readFileSync(path.resolve(__dirname, '../README.md'), 'utf8')
// Usa las definiciones documentadas reales, no un esquema legacy inventado.
const LEGACY_TABLES = [
  'users', 'user_characters', 'conversation_history', 'gacha_outfits',
  'gacha_history', 'user_inventory', 'photo_offers', 'generated_images',
  'subscriptions', 'gem_transactions', 'star_purchases', 'support_conversations',
]
const BASE_SCHEMA = LEGACY_TABLES.map(name => {
  const match = README.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\([\\s\\S]*?\\n\\);`))
  assert.ok(match, `Missing documented schema: ${name}`)
  return match[0]
}).join('\n')

async function withDb(callback) {
  // transaction() entrega su conexion al objeto tx y el cliente abre otra despues.
  // Solo el escenario transaccional usa cache compartida, en un proceso aislado.
  const db = createClient({ url: TRANSACTION_CHILD ? 'file::memory:?cache=shared' : 'file::memory:' })
  try {
    await db.executeMultiple(BASE_SCHEMA)
    await callback(db)
  } finally {
    db.close()
  }
}

async function withMigrated(callback) {
  await withDb(async db => {
    await db.executeMultiple(MIGRATION)
    await callback(db)
  })
}

const gift = (overrides = {}) => ({
  user_id: 'user-1', character_id: 1, outfit_key: 'outfit-1',
  idempotency_key: 'request-1', consumed_inventory_id: 1, thank_you_message_id: 1,
  ...overrides,
})

async function insertGift(db, values = {}) {
  const row = gift(values)
  return db.execute({
    sql: `INSERT INTO gift_events (${Object.keys(row).join(', ')})
          VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
    args: Object.values(row),
  })
}

const getGift = async db => (await db.execute('SELECT * FROM gift_events WHERE id = 1')).rows[0]
const rejectConstraint = promise => assert.rejects(promise, /constraint|gift .*|invalid gift/i)

// Tokens elegidos por el servidor. Tiempo sintetico: no depende del reloj real.
const claim = (db, token, now, user = 'user-1') => db.execute({
  sql: `UPDATE gift_events SET photo_status = 'generating', claim_token = ?,
          lease_until = ?, attempt_count = attempt_count + 1, last_error = NULL
        WHERE id = 1 AND user_id = ? AND (
          photo_status IN ('pending', 'failed') OR
          (photo_status = 'generating' AND lease_until <= ? AND claim_token <> ?)
        ) RETURNING id`,
  args: [token, now + 30, user, now, token],
})

const finish = (executor, token, now, user = 'user-1', image = 101, message = 201) => executor.execute({
  sql: `UPDATE gift_events SET photo_status = 'ready', image_id = ?,
          photo_message_id = ?, completed_at = ?, claim_token = NULL, lease_until = NULL
        WHERE id = 1 AND user_id = ? AND photo_status = 'generating'
          AND claim_token = ? AND lease_until > ? RETURNING id`,
  args: [image, message, now, user, token, now],
})

async function legacySnapshot(db) {
  const schema = (await db.execute(`SELECT type, name, tbl_name, sql FROM sqlite_master
    WHERE tbl_name NOT IN ('gift_events', 'outfit_receipt_tracking')
    ORDER BY type, name`)).rows.map(row => ({ ...row }))
  const data = {}
  for (const table of [...LEGACY_TABLES, 'sqlite_sequence']) {
    data[table] = (await db.execute(`SELECT * FROM ${table} ORDER BY rowid`)).rows.map(row => ({ ...row }))
  }
  // Nuevas tablas AUTOINCREMENT vacias no crean entradas en sqlite_sequence.
  return { schema, data }
}

test('migration and reapplication preserve all documented legacy schema/data and create no entitlements', async () => {
  await withDb(async db => {
    // Sembrar TODAS las tablas legacy, incluidos saldos, armarios, pagos y fotos.
    for (const table of LEGACY_TABLES) {
      const columns = (await db.execute(`PRAGMA table_info(${table})`)).rows
      const names = columns.map(c => c.name)
      const args = columns.map(c => c.type === 'INTEGER' ? 7 : `legacy-${c.name}`)
      await db.execute({
        sql: `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, args,
      })
    }
    const before = await legacySnapshot(db)
    await db.executeMultiple(MIGRATION)
    assert.deepEqual(await legacySnapshot(db), before)
    await db.executeMultiple(MIGRATION)
    assert.deepEqual(await legacySnapshot(db), before)
    for (const table of ['gift_events', 'outfit_receipt_tracking']) {
      assert.equal((await db.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n, 0)
    }
  })
})

test('reapplication preserves live new-ledger rows as well as indexes and triggers', async () => {
  await withMigrated(async db => {
    await insertGift(db)
    const before = await getGift(db)
    const schema = (await db.execute('SELECT * FROM sqlite_master ORDER BY name')).rows
    await db.executeMultiple(MIGRATION)
    assert.deepEqual(await getGift(db), before)
    assert.deepEqual((await db.execute('SELECT * FROM sqlite_master ORDER BY name')).rows, schema)
  })
})

test('gift uniqueness covers recipient/outfit, per-user idempotency, consumed copy and thank-you', async () => {
  await withMigrated(async db => {
    await insertGift(db)
    await rejectConstraint(insertGift(db, { idempotency_key: 'other', consumed_inventory_id: 2, thank_you_message_id: 2 }))
    await rejectConstraint(insertGift(db, { character_id: 2, consumed_inventory_id: 2, thank_you_message_id: 2 }))
    await rejectConstraint(insertGift(db, { character_id: 2, idempotency_key: 'other', thank_you_message_id: 2 }))
    await rejectConstraint(insertGift(db, { character_id: 2, idempotency_key: 'other', consumed_inventory_id: 2 }))
    // Otra copia del mismo outfit para otro personaje si es un regalo distinto.
    await insertGift(db, { character_id: 2, idempotency_key: 'other', consumed_inventory_id: 2, thank_you_message_id: 2 })
    // El mismo request key es valido para otro usuario, no comparte copia/mensaje.
    await insertGift(db, { user_id: 'user-2', character_id: 3, consumed_inventory_id: 3, thank_you_message_id: 3 })
    assert.equal((await db.execute('SELECT COUNT(*) AS n FROM gift_events')).rows[0].n, 3)
  })
})

test('invalid identities, initial states, counters and incomplete leases/results are rejected', async () => {
  await withMigrated(async db => {
    const invalid = [
      { user_id: '' }, { user_id: null }, { outfit_key: '  ' }, { idempotency_key: '' },
      { character_id: 0 }, { character_id: 1.5 }, { consumed_inventory_id: -1 },
      { thank_you_message_id: 0 }, { photo_status: 'unknown' }, { photo_status: 'failed' },
      { photo_status: 'ready', image_id: 1, photo_message_id: 2, completed_at: 100 },
      { photo_status: 'generating', claim_token: 'a', lease_until: 130, attempt_count: 1 },
      { attempt_count: -1 }, { attempt_count: 0.5 }, { attempt_count: 1 },
      { claim_token: 'orphan' }, { lease_until: 100 }, { image_id: 10 },
      { photo_message_id: 20 }, { completed_at: 100 },
    ]
    for (const row of invalid) await rejectConstraint(insertGift(db, row))
    await insertGift(db)
    for (const update of [
      `photo_status = 'generating', attempt_count = 1`,
      `photo_status = 'generating', attempt_count = 1, claim_token = '', lease_until = 130`,
      `photo_status = 'generating', attempt_count = 1, claim_token = 'a', lease_until = 0`,
      `photo_status = 'generating', attempt_count = 2, claim_token = 'a', lease_until = 130`,
      `photo_status = 'ready', image_id = 1, photo_message_id = 2, completed_at = 100`,
    ]) await rejectConstraint(db.execute(`UPDATE gift_events SET ${update} WHERE id = 1`))
    assert.equal((await getGift(db)).photo_status, 'pending')
  })
})

test('gift identity cannot be changed or deleted to bypass permanent idempotency', async () => {
  await withMigrated(async db => {
    await insertGift(db)
    for (const update of [
      'id = 2', "user_id = 'other'", 'character_id = 2', "outfit_key = 'other'",
      "idempotency_key = 'other'", 'consumed_inventory_id = 2',
      'thank_you_message_id = 2', "created_at = 'other'",
    ]) await rejectConstraint(db.execute(`UPDATE gift_events SET ${update} WHERE id = 1`))
    await rejectConstraint(db.execute('DELETE FROM gift_events WHERE id = 1'))
    assert.equal((await getGift(db)).id, 1)
  })
})

test('atomic claim excludes competing requests and wrong user; expired takeover fences stale results', async () => {
  await withMigrated(async db => {
    await insertGift(db)
    // RETURNING: las filas devueltas son la evidencia del claim/finalizacion.
    assert.equal((await claim(db, 'wrong', 100, 'user-2')).rows.length, 0)
    assert.equal((await claim(db, 'attempt-a', 100)).rows.length, 1)
    assert.equal((await claim(db, 'attempt-b', 101)).rows.length, 0)
    assert.equal((await finish(db, 'attempt-a', 131)).rows.length, 0)
    assert.equal((await claim(db, 'attempt-b', 131)).rows.length, 1)
    assert.equal((await finish(db, 'attempt-a', 132)).rows.length, 0)
    assert.equal((await finish(db, 'attempt-b', 132, 'user-2')).rows.length, 0)
    assert.equal((await finish(db, 'attempt-b', 132)).rows.length, 1)
    assert.equal((await getGift(db)).attempt_count, 2)
    assert.equal((await finish(db, 'attempt-b', 133)).rows.length, 0)
    assert.equal((await claim(db, 'attempt-c', 200)).rows.length, 0)
    await rejectConstraint(db.execute("UPDATE gift_events SET photo_status = 'pending' WHERE id = 1"))
    await rejectConstraint(db.execute('UPDATE gift_events SET image_id = 999 WHERE id = 1'))
  })
})

test('failed generation can retry; lease renewal does not increment the attempt; illegal transitions fail', async () => {
  await withMigrated(async db => {
    await insertGift(db)
    await claim(db, 'attempt-a', 100)
    await db.execute("UPDATE gift_events SET lease_until = 140 WHERE id = 1")
    assert.equal((await getGift(db)).attempt_count, 1)
    await rejectConstraint(db.execute('UPDATE gift_events SET attempt_count = 0 WHERE id = 1'))
    await rejectConstraint(db.execute("UPDATE gift_events SET photo_status = 'pending', attempt_count = 0, claim_token = NULL, lease_until = NULL WHERE id = 1"))
    const failure = token => db.execute({
      sql: `UPDATE gift_events SET photo_status = 'failed', claim_token = NULL,
            lease_until = NULL, last_error = 'synthetic failure'
            WHERE id = 1 AND user_id = 'user-1' AND photo_status = 'generating'
              AND claim_token = ? AND lease_until > 110`, args: [token],
    })
    assert.equal((await failure('wrong')).rowsAffected, 0)
    assert.equal((await failure('attempt-a')).rowsAffected, 1)
    assert.equal((await claim(db, 'attempt-b', 111)).rows.length, 1)
    assert.equal((await getGift(db)).attempt_count, 2)
    assert.equal((await getGift(db)).last_error, null)
    await rejectConstraint(db.execute(`UPDATE gift_events SET photo_status = 'ready',
      claim_token = NULL, lease_until = NULL, image_id = 101, completed_at = 112 WHERE id = 1`))
    await rejectConstraint(finish(db, 'attempt-b', 112, 'user-1', 101, 1))
    await finish(db, 'attempt-b', 112)
  })
})

test('ready requires unique photo/image references across gifts', async () => {
  await withMigrated(async db => {
    await insertGift(db)
    await claim(db, 'a', 100)
    await finish(db, 'a', 101)
    await insertGift(db, { character_id: 2, idempotency_key: 'second', consumed_inventory_id: 2, thank_you_message_id: 2 })
    await db.execute(`UPDATE gift_events SET photo_status = 'generating', claim_token = 'b',
      lease_until = 140, attempt_count = 1 WHERE id = 2`)
    const complete = (image, message) => db.execute({
      sql: `UPDATE gift_events SET photo_status = 'ready', claim_token = NULL,
        lease_until = NULL, image_id = ?, photo_message_id = ?, completed_at = 110 WHERE id = 2`,
      args: [image, message],
    })
    await rejectConstraint(complete(101, 202))
    await rejectConstraint(complete(102, 201))
    await complete(102, 202)
  })
})

test(TRANSACTION_TEST, async () => {
  if (!TRANSACTION_CHILD) {
    const env = { ...process.env, INVENTORY_LEDGER_TRANSACTION_CHILD: '1' }
    // No heredar el canal interno del runner: el hijo es un runner independiente.
    delete env.NODE_TEST_CONTEXT
    const child = spawnSync(process.execPath, [
      '--test', '--test-reporter=tap', `--test-name-pattern=^${TRANSACTION_TEST}$`, __filename,
    ], {
      env,
      encoding: 'utf8', timeout: 15000,
    })
    assert.ifError(child.error)
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`)
    assert.match(child.stdout, /# pass 1\b/)
    return
  }
  await withMigrated(async db => {
    await insertGift(db)
    await claim(db, 'owner', 100)
    async function publish(token) {
      const tx = await db.transaction('write')
      try {
        const message = await tx.execute(`INSERT INTO conversation_history
          (telegram_id, character_id, role, content) VALUES ('user-1', 1, 'assistant', 'synthetic photo')`)
        const result = await finish(tx, token, 101, 'user-1', 101, Number(message.lastInsertRowid))
        if (result.rows.length !== 1) throw new Error('lost claim')
        await tx.commit()
      } catch (error) {
        await tx.rollback()
        throw error
      } finally {
        tx.close()
      }
    }
    // ID 1 esta reservado por el agradecimiento: usa el esquema legacy real.
    await db.execute(`INSERT INTO conversation_history
      (id, telegram_id, character_id, role, content) VALUES (1, 'user-1', 1, 'assistant', 'thanks')`)
    await assert.rejects(publish('stale'), /lost claim/)
    assert.equal((await db.execute('SELECT COUNT(*) AS n FROM conversation_history')).rows[0].n, 1)
    assert.equal((await getGift(db)).photo_status, 'generating')
    await publish('owner')
    assert.equal((await db.execute('SELECT COUNT(*) AS n FROM conversation_history')).rows[0].n, 2)
    assert.equal((await getGift(db)).photo_message_id, 2)
    assert.equal((await getGift(db)).photo_status, 'ready')
  })
})

const tracking = (db, overrides = {}) => {
  const row = { user_id: 'user-1', outfit_key: 'outfit-1', tracking_started_at: '2026-11-05T00:00:00Z', ...overrides }
  return db.execute({
    sql: `INSERT INTO outfit_receipt_tracking (${Object.keys(row).join(', ')})
      VALUES (${Object.keys(row).map(() => '?').join(', ')})`, args: Object.values(row),
  })
}

test('receipt tracking defaults to unknown history, separates evidence, and never becomes available stock', async () => {
  await withMigrated(async db => {
    await tracking(db)
    const row = (await db.execute('SELECT * FROM outfit_receipt_tracking')).rows[0]
    assert.equal(row.recorded_received, 0)
    assert.equal(row.legacy_received_minimum, 0)
    assert.equal(row.legacy_history_complete, 0)
    assert.equal(row.legacy_evidence, null)
    assert.ok(!Object.hasOwn(row, 'available'))
    await rejectConstraint(tracking(db))
    await db.execute(`UPDATE outfit_receipt_tracking SET recorded_received = 2,
      legacy_received_minimum = 3, legacy_evidence = 'synthetic partial evidence'`)
    assert.equal((await db.execute('SELECT legacy_history_complete FROM outfit_receipt_tracking')).rows[0].legacy_history_complete, 0)
    assert.equal((await db.execute('SELECT COUNT(*) AS n FROM user_inventory')).rows[0].n, 0)
    assert.equal((await db.execute('SELECT COUNT(*) AS n FROM gift_events')).rows[0].n, 0)
    await tracking(db, { outfit_key: 'known', legacy_history_complete: 1, legacy_received_minimum: 4, legacy_evidence: 'synthetic complete evidence' })
  })
})

test('receipt tracking rejects invalid counters and unsupported claims of historical certainty', async () => {
  await withMigrated(async db => {
    for (const row of [
      { user_id: '' }, { outfit_key: '' }, { tracking_started_at: '' },
      { recorded_received: -1 }, { recorded_received: 0.5 },
      { legacy_received_minimum: -1 }, { legacy_received_minimum: 1.5 },
      { legacy_history_complete: 2 }, { legacy_history_complete: null },
      { legacy_history_complete: 1 }, { legacy_received_minimum: 3 },
      { legacy_received_minimum: 3, legacy_evidence: ' ' },
    ]) await rejectConstraint(tracking(db, row))
  })
})