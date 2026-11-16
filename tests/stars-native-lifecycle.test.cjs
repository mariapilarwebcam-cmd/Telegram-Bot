'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { spawnSync } = require('node:child_process')
const { createStarsSqliteScope } = require('./helpers/stars-local-sqlite.cjs')
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stars-owned-fixture-'))
  const scope = createStarsSqliteScope(), file = path.join(dir, 'test.db')
  // scripts/run-focused-tests.cjs deletes its own isolated TEMP after child exit.
  t.after(() => { scope.close(); assert.equal(scope.stats().open, 0) })
  const db = scope.createClient({ url: 'file:' + file })
  return { scope, db, file }
}
test('real SDK transaction connections stay owned until explicit physical disposal', async t => {
  const { scope, db } = fixture(t)
  for (let i = 0; i < 20; i++) {
    const tx = await db.transaction('write')
    await tx.execute('SELECT 1')
    await tx.commit()
    tx.close()
  }
  assert.equal(scope.stats().open, 20)
  assert.equal(scope.stats().transactions, 0)
  scope.close()
  assert.equal(scope.stats().open, 0)
  assert.equal(scope.stats().retained, 0)
  scope.close()
})
test('pending query or transaction acquisition prevents disposal without partial closure', async t => {
  const { scope, db } = fixture(t)
  const query = db.execute('SELECT 1 AS n')
  const open = scope.stats().open
  assert.throws(() => scope.close(), /operations_active/)
  assert.equal(scope.stats().open, open)
  assert.equal((await query).rows[0].n, 1)
  const acquiring = db.transaction('write')
  assert.throws(() => scope.close(), /operations_active/)
  const tx = await acquiring
  assert.throws(() => scope.close(), /transaction_active/)
  assert.equal(scope.stats().disposed, false)
  const busy = tx.execute('SELECT 2')
  assert.throws(() => tx.close(), /operations_active/)
  await busy
  await tx.rollback()
  tx.close()
  scope.close()
  assert.equal(scope.stats().open, 0)
})
test('commit, rollback, close rollback and error propagation remain real SDK behavior', async t => {
  const { scope, db } = fixture(t)
  await db.execute('CREATE TABLE values_test(id INTEGER PRIMARY KEY, value TEXT UNIQUE)')
  let tx = await db.transaction('write')
  await tx.execute("INSERT INTO values_test VALUES(1,'committed')")
  await tx.commit(); tx.close()
  tx = await db.transaction('write')
  await tx.execute("INSERT INTO values_test VALUES(2,'rolled_back')")
  await tx.rollback(); tx.close()
  tx = await db.transaction('write')
  await tx.execute("INSERT INTO values_test VALUES(3,'closed')")
  tx.close()
  assert.deepEqual((await db.execute('SELECT id,value FROM values_test')).rows.map(r => ({ ...r })), [{ id: 1, value: 'committed' }])
  await assert.rejects(db.execute("INSERT INTO values_test VALUES(4,'committed')"), error => error.code === 'SQLITE_CONSTRAINT_UNIQUE')
  assert.equal(scope.stats().pending, 0)
  scope.close()
  await assert.rejects(db.execute('SELECT 1'), /fixture_closed/)
})
test('two physical connections preserve isolation and real concurrent writer rejection', async t => {
  const { scope, db, file } = fixture(t)
  await db.execute('PRAGMA journal_mode=WAL')
  await db.execute('CREATE TABLE counter(id INTEGER PRIMARY KEY, n INTEGER)')
  await db.execute('INSERT INTO counter VALUES(1,0)')
  const other = scope.createClient({ url: 'file:' + file })
  const tx = await db.transaction('write')
  await tx.execute('UPDATE counter SET n=n+1 WHERE id=1')
  assert.equal((await other.execute('SELECT n FROM counter')).rows[0].n, 0)
  await assert.rejects(other.transaction('write'), error => error.code === 'SQLITE_BUSY')
  await tx.commit(); tx.close()
  assert.equal((await other.execute('SELECT n FROM counter')).rows[0].n, 1)
  const next = await other.transaction('write')
  await next.execute('UPDATE counter SET n=n+1 WHERE id=1')
  await next.rollback(); next.close()
  assert.equal((await db.execute('SELECT n FROM counter')).rows[0].n, 1)
})
test('scoped loading leaves installed SDK and native require cache exports unchanged', async t => {
  const native = require('libsql'), originalSDK = require('@libsql/client/sqlite3')
  const { db } = fixture(t)
  await db.execute('SELECT 1')
  assert.equal(require('libsql'), native)
  assert.equal(require('@libsql/client/sqlite3'), originalSDK)
})
test('scope rejects remote, credential-bearing and non-isolated fixture configurations', t => {
  const scope = createStarsSqliteScope()
  t.after(() => scope.close())
  for (const config of [{ url: 'https://example.invalid' }, { url: 'file:relative.db' },
    { url: 'file:' + path.join(os.tmpdir(), 'fake.db'), authToken: 'synthetic' },
    { url: 'file:C:/outside/test.db' }]) assert.throws(() => scope.createClient(config))
  assert.equal(scope.stats().opened, 0)
})
for (let round = 1; round <= 5; round++) {
  test('GC subprocess completes after 300 committed transactions and physical cleanup, round ' + round, () => {
    const result = spawnSync(process.execPath, ['--expose-gc', 'tests/fixtures/stars-native-lifecycle.cjs', 'managed'], {
      cwd: path.resolve(__dirname, '..'), env: process.env, encoding: 'utf8', timeout: 20000,
    })
    assert.ifError(result.error)
    assert.equal(result.signal, null)
    assert.equal(result.status, 0, result.stdout + '\n' + result.stderr)
    assert.match(result.stdout, /AFTER_GC/)
    assert.match(result.stdout, /PHYSICAL_CLOSE_AND_CLEANUP_OK/)
  })
}
