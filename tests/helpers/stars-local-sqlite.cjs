'use strict'
// Test-only ownership of physical connections. SQL and transactions run in the
// UNMODIFIED installed libSQL SDK. No global loader/cache patch, fake driver or retries.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { Module, createRequire } = require('node:module')
const NativeDatabase = require('libsql')
const sdkFile = require.resolve('@libsql/client/sqlite3')
const sdkRequire = createRequire(sdkFile)
const sdkSource = fs.readFileSync(sdkFile, 'utf8')
const sdkVersion = JSON.parse(fs.readFileSync(path.join(path.dirname(sdkFile), '../package.json'), 'utf8')).version

function createStarsSqliteScope() {
  // This seam depends on the reviewed SDK's constructor import. Re-review on upgrade.
  if (sdkVersion !== '0.14.0') throw Error('Review Stars physical connection ownership for this SDK version')
  const physical = new Set(), clients = new Set(), activeCalls = new WeakMap()
  let pending = 0, disposed = false, opened = 0, importCount = 0
  class OwnedDatabase extends NativeDatabase {
    constructor(...args) {
      super(...args)
      physical.add(this)
      opened++
    }
  }
  const isolated = new Module(sdkFile, module)
  isolated.filename = sdkFile
  isolated.paths = Module._nodeModulePaths(path.dirname(sdkFile))
  isolated.require = id => {
    if (id === 'libsql') { importCount++; return OwnedDatabase }
    return sdkRequire(id)
  }
  isolated._compile(sdkSource, sdkFile)
  if (importCount !== 1) throw Error('Unrecognized SDK native constructor import')
  const sdk = isolated.exports

  function assertIdle() {
    if (pending) throw Error('stars_fixture_operations_active')
    for (const db of physical) {
      if (db.open && db.inTransaction) throw Error('stars_fixture_transaction_active')
    }
  }
  function wrap(target, transaction = false) {
    const methods = transaction
      ? new Set(['execute', 'batch', 'executeMultiple', 'commit', 'rollback'])
      : new Set(['execute', 'batch', 'executeMultiple', 'migrate', 'sync', 'transaction'])
    return new Proxy(target, {
      get(object, key) {
        const value = Reflect.get(object, key, object)
        if (key === 'close') return () => {
          if (transaction) {
            // Ending a transaction is SDK rollback, NOT physical connection closure.
            // Never interrupt an outstanding async operation.
            if (activeCalls.get(object)) throw Error('stars_fixture_operations_active')
            return value.call(object)
          }
          assertIdle()
          if (!object.closed) return value.call(object)
        }
        if (methods.has(key)) return (...args) => {
          if (disposed) return Promise.reject(Error('stars_fixture_closed'))
          pending++
          activeCalls.set(object, (activeCalls.get(object) || 0) + 1)
          const finish = () => { pending--; activeCalls.set(object, activeCalls.get(object) - 1) }
          let result
          try { result = value.apply(object, args) }
          catch (error) { finish(); throw error }
          return Promise.resolve(result)
            .then(output => key === 'transaction' ? wrap(output, true) : output)
            .finally(finish)
        }
        return typeof value === 'function' ? value.bind(object) : value
      },
    })
  }
  return {
    createClient(config) {
      if (disposed) throw Error('stars_fixture_closed')
      if (!config || Object.keys(config).some(key => key !== 'url') ||
          typeof config.url !== 'string' || !config.url.startsWith('file:')) throw Error('Only synthetic local file fixtures are permitted')
      const file = config.url.slice(5), temp = path.resolve(os.tmpdir())
      const relative = path.relative(temp, path.resolve(file))
      if (!path.isAbsolute(file) || !relative || relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Fixture must be inside isolated TEMP')
      const root = path.resolve(__dirname, '../..')
      const localTemp = path.relative(root, temp)
      if (!localTemp || localTemp.startsWith('..') || path.isAbsolute(localTemp)) throw Error('TEMP must be isolated inside repository')
      let current = path.parse(path.resolve(file)).root
      for (const part of path.resolve(file).slice(current.length).split(path.sep)) {
        current = path.join(current, part)
        if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw Error('Fixture symlink/junction rejected')
      }
      const client = sdk.createClient(config)
      clients.add(client)
      return wrap(client)
    },
    stats() {
      let open = 0, transactions = 0
      for (const db of physical) if (db.open) { open++; if (db.inTransaction) transactions++ }
      return { opened, retained: physical.size, open, transactions, pending, disposed }
    },
    close() {
      if (disposed) return
      // Preflight ALL resources before closing ANY; failure permits explicit recovery.
      assertIdle()
      for (const client of clients) if (!client.closed) client.close()
      for (const db of physical) if (db.open) db.close()
      // Release references only after successful physical closure.
      physical.clear()
      clients.clear()
      disposed = true
    },
  }
}
module.exports = { createStarsSqliteScope }
