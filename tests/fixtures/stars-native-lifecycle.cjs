'use strict'
// Standalone local subprocess. "raw" is a diagnostic baseline, not a skipped test.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const assert = require('node:assert/strict')
async function main() {
  assert.equal(typeof global.gc, 'function', 'Run with --expose-gc')
  const mode = process.argv[2]
  assert(['managed', 'raw'].includes(mode))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stars-native-lifecycle-'))
  const file = path.join(dir, 'test.db')
  const scope = mode === 'managed' ? require('../helpers/stars-local-sqlite.cjs').createStarsSqliteScope() : null
  const factory = scope || require('@libsql/client/sqlite3')
  const client = factory.createClient({ url: 'file:' + file })
  await client.execute('PRAGMA journal_mode=WAL')
  for (let i = 0; i < 300; i++) {
    const tx = await client.transaction('write')
    await tx.execute('SELECT 1')
    await tx.commit()
    tx.close()
  }
  client.close()
  if (scope) {
    assert.equal(scope.stats().open, 300, 'Observe SDK detached connections before disposal')
    scope.close()
    assert.equal(scope.stats().open, 0)
    assert.equal(scope.stats().retained, 0)
  }
  console.log('BEFORE_GC')
  global.gc()
  await new Promise(resolve => setImmediate(resolve))
  global.gc()
  await new Promise(resolve => setImmediate(resolve))
  console.log('AFTER_GC')
  if (scope) {
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true })
    fs.rmdirSync(dir)
    console.log('PHYSICAL_CLOSE_AND_CLEANUP_OK')
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
