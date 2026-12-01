// Ruta real transpilada; BD simulada sin .env, red ni generaciones reales.
// Comprueba el consumo atómico del token de foto y el reembolso con su clave exacta.
// La exclusión real entre peticiones la aporta la sentencia SQL; este arnés verifica
// que la ruta emite UNA sola sentencia condicional y distingue fila devuelta de nulo.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const { inertHttp, inertOperations } = require('./helpers/inventory-operations-stubs.cjs')

const TID = '123456'
const CHAR = 7
const source = readFileSync(path.resolve(__dirname, '../app/api/generate-image/route.ts'), 'utf8')
const next = { NextResponse: { json: (body, init) => new Response(JSON.stringify(body), init) } }
const request = body => new Request('https://local.invalid/api', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-telegram-id-validated': TID },
  body: JSON.stringify(body),
})

function load(dependencies) {
  const exports = {}
  const errors = []
  const modules = new Map()
  function moduleFrom(file) {
  if(modules.has(file))return modules.get(file)
  const exports={}
  modules.set(file,exports)
  const compiled = ts.transpileModule(readFileSync(path.resolve(__dirname,'..',file),'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(compiled, {
    exports, Buffer, Set, Map, WeakMap, Date, Math, Error, AbortController, AbortSignal, setTimeout, clearTimeout,
    require(name) {
        if(name==='@/lib/multimedia-context'&&!Object.hasOwn(dependencies,name))return require('./helpers/multimedia-context-fixture.cjs')
      if(name==='@/lib/constants')return {...require('./helpers/character-catalog.cjs').constants,...dependencies[name]}
      if(!Object.hasOwn(dependencies,name)&&['@/lib/image-provider-admission','@/lib/image-generation-profile','@/lib/character-image-profiles'].includes(name))return moduleFrom(name.slice(2)+'.ts')
      if(name==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs');if(name==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};
      if(name==='@/lib/image-prompt')return require('./helpers/image-prompt.cjs').loadImagePrompt(dependencies)
      if(name==='@/lib/character-catalog'||name==='./character-catalog')return require('./helpers/character-catalog.cjs')
      if(name === '@/lib/commercial-events'||name === '@/lib/commercial-runtime')return require('./helpers/commercial-disabled.cjs')
      if (name === '@/lib/photo-rights') return {photoRightsSchemaPresent:async()=>false,registerPublishedPhoto:async()=>{}}
      if(!Object.hasOwn(dependencies,name)&&['@/lib/turbo-visual-context','@/lib/character-image-composition','@/lib/multimedia-context','@/lib/audio-preparation-protocol','@/lib/multimedia-personality'].includes(name))return require('./helpers/narrative-memory-harness.cjs').loader()(name.slice(2)+'.ts');assert.ok(Object.hasOwn(dependencies, name), `Unexpected import ${name}`)
      return dependencies[name]
    },
    process: { env: { NEXT_PUBLIC_R2_PUBLIC_URL: 'https://images.invalid' } },
    console: { log() {}, warn() {}, error(...args) { errors.push(args) } },
    fetch() { assert.fail('Network forbidden') },
  })
  return exports
  }
  Object.assign(exports,moduleFrom('app/api/generate-image/route.ts'))
  assert.equal(typeof exports.POST, 'function', 'Real route must export POST')
  return { post: exports.POST, errors }
}


function harness(options = {}) {
  const calls = []
  const inventory = new Map((options.tokens || [])
    .map(token => [token.id, { user_id:TID, item_type: 'photo_token', item_key: token.item_key }]))
  const refunds = []
  const removed = []
  const spy = (name, fn) => async (...args) => { calls.push({ name, args }); return fn(...args) }

  const deps = {
    'next/server': next,
    '@/lib/inventory-operations': inertOperations(),
    '@/lib/inventory-operations-http': inertHttp(),
    '@/lib/db-queries': {
      ensureUser: () => ({ language: 'es', gems: 100, purchased_gems: 100 }),
      getCharacter: () => ({ gender: 'female', archetype: 'model', character_name: 'Test', equipped_outfit: null }),
      countUserMessages: () => options.lowLevel ? 1 : 20,
      getActiveSubscription: () => {
        if (options.subscriptionFailure) throw new Error('synthetic subscription failure')
        return null
      },
      getSeenR2Indices: () => new Set([1, 2, 3, 4]), getSpendState: () => null, getUserTopTags: () => [],
      getTurboUserTopTags: () => [], getAvailableTurboPoolImage: () => null, getAvailablePoolImage: () => null,
      markImageSeen() {}, markPoolImageViewed() {}, incrementPoolImageUse() {}, insertPoolImage() {},
      insertImageGeneration() {}, insertMessage: () => ({ id: 91 }), saveContentTags() {},
      insertGemTransaction() {}, updateSpendState() {},
    },
    '@/lib/constants': {
      MAX_GENERATIONS_PER_CONTEXT_PER_USER: 10, VIP_LIMITS: {},
      getCharacterFace: () => 'synthetic face', getCharacterImageUrl: () => 'https://images.invalid/seed.webp',
    },
    '@/lib/levels': {
      getLevelFromMessages: n => {
        if (options.boostFailure && removed.length) throw new Error('synthetic boost failure')
        return { level: n === 1 ? 1 : n === 999 ? 5 : 3 }
      }, getImageCost: () => 10,
      getFaceVisibility: () => 'full', getClothingLevel: () => 'clothed',
    },
    '@/lib/image-provider-factory': {
      createImageProvider: spy('factory', () => ({
        providerId: 'wiro', modelId: 'synthetic-model',
        capabilities: { architecture: 'legacy' },
        provider: {
          generate: spy('provider', () => {
            if (options.providerFailure) throw new Error('synthetic provider failure')
            return { imageUrl: 'https://provider.invalid/image' }
          }),
        },
      })),
    },
    '@/lib/image-generation-profile': {
      resolveImageGenerationProfile: () => Object.freeze({
        mode: 'legacy', providerId: 'wiro', reason: 'character_not_enabled',
      }),
      resolveCharacterImageIdentity: () => Object.freeze({ mode: 'reference' }),
      isCharacterImageDeliveryEnabled: () => false,
    },
    '@/lib/runware-turbo-compositor': {
      composeTurboPrompt: () => { throw new Error('Turbo composition unused for legacy characters') },
    },
    '@/lib/runware-turbo-pool': {
      buildTurboPoolKey: () => { throw new Error('Turbo pool unused for legacy characters') },
    },
    '@/lib/operation-budget': {
      createOperationBudget: () => ({ check() {}, signal: undefined, dispose() {} }),
    },
    '@/lib/image-storage': {
      storeGeneratedImage: spy('storage', () => ({
        r2Key: 'orig/test.webp', blurR2Key: 'blur/test.webp', imageUrl: 'https://images.invalid/orig/test.webp',
      })),
    },
    '@/lib/r2-upload': { r2Available: false, buildTagKey: () => 'synthetic-tag' },
    '@/lib/turso': {
      queryOne: spy('queryOne', async (sql,args=[]) => {
        if(sql.startsWith('SELECT id FROM user_inventory')&&sql.includes("item_type = 'photo_token'")){
          assert.deepEqual([...args],[TID]);
          const entry=[...inventory.entries()].filter(([,r])=>r.user_id===args[0]&&r.item_type==='photo_token').sort((a,b)=>a[0]-b[0])[0];
          return entry?{id:entry[0]}:null
        }
        if (sql.includes('DELETE FROM user_inventory') && sql.includes("item_type = 'photo_token'")) {
          // Forces both requests to meet at the delete, as concurrent HTTP calls would.
          if (options.delayDelete) await new Promise(resolve => setImmediate(resolve))
          assert.ok(sql.includes("WHERE id = ? AND user_id = ? AND item_type = 'photo_token'"))
          assert.equal(args[1],TID)
          const entry=inventory.get(args[0])
          if(!entry||entry.user_id!==args[1]||entry.item_type!=='photo_token')return null
          inventory.delete(args[0]);removed.push(args[0])
          return {id:args[0],item_key:entry.item_key}
        }
        if (sql.includes("item_type = 'fantasy_pass'")) return options.pass ? { id: 12 } : null
        if (sql.includes('COUNT(*) AS c')) return { c: 2 }
        if (sql.includes('SELECT photo_tokens,')) return { photo_tokens: 2, photo_tokens_at: Math.floor(Date.now() / 1000) }
        if (sql.includes('UPDATE users SET purchased_gems')) return { purchased_gems: 90, gems: 90 }
        if (sql.includes('SELECT id FROM photo_offers')) return { id: 42 }
        assert.fail(`Unexpected queryOne ${sql}`)
      }),
      execute: spy('execute', (sql, args) => {
        if (options.offerFailure && sql.includes('INSERT OR IGNORE INTO photo_offers')) {
          throw new Error('synthetic offer persistence failure')
        }
        if (sql.includes('INSERT INTO user_inventory')) {
          refunds.push({ sql, args })
          if (options.refundFailure) throw new Error('synthetic refund failure')
          inventory.set(100 + inventory.size, { user_id:args[0], item_type: 'photo_token', item_key: args[1] })
        }
        return {
          rowsAffected: options.limit && sql.includes('INSERT INTO image_generations') ? 0 : 1,
          lastInsertRowid: 55, rows: [],
        }
      }),
      query: spy('query', () => []),
    },
  }

  return { ...load(deps), calls, inventory, refunds, removed }
}

test('subscription failure after legacy consumption restores the exact key once', async () => {
  for (const item_key of ['level_34', 'gacha', '', null]) {
    const h = harness({ tokens: [{ id: 11, item_key }], subscriptionFailure: true })
    assert.equal((await h.post(request({ character_id: CHAR }))).status, 500)
    assert.deepEqual(h.removed, [11])
    assert.equal(h.refunds.length, 1)
    assert.deepEqual([...h.refunds[0].args], [TID, item_key])
    assert.equal(h.inventory.size, 1)
    assert.equal(h.calls.some(c => ['provider', 'storage'].includes(c.name)), false)
  }
})

test('subscription failure without consumption never creates a token', async () => {
  const h = harness({ subscriptionFailure: true })
  assert.equal((await h.post(request({ character_id: CHAR }))).status, 500)
  assert.equal(h.refunds.length, 0)
  assert.equal(h.inventory.size, 0)
})

test('failure immediately after legacy consumption reaches recovery', async () => {
  const h = harness({ tokens: [{ id: 11, item_key: 'gacha' }], lowLevel: true, boostFailure: true })
  assert.equal((await h.post(request({ character_id: CHAR }))).status, 500)
  assert.equal(h.refunds.length, 1)
  assert.equal(h.inventory.size, 1)
  assert.equal(h.calls.some(c => c.name === 'provider'), false)
})

test('legacy persistence failure after image insertion does not refund', async () => {
  const h = harness({ tokens: [{ id: 11, item_key: 'gacha' }], offerFailure: true })
  assert.equal((await h.post(request({ character_id: CHAR }))).status, 500)
  assert.equal(h.calls.filter(c => c.name === 'execute' && c.args[0].includes('INSERT INTO generated_images')).length, 1)
  assert.equal(h.refunds.length, 0)
  assert.equal(h.inventory.size, 0)
})

test('legacy refund database failure is controlled without duplicate INSERT attempts', async () => {
  for (const failure of [{ subscriptionFailure: true }, { limit: true }]) {
    const h = harness({ tokens: [{ id: 11, item_key: 'gacha' }], refundFailure: true, ...failure })
    assert.equal((await h.post(request({ character_id: CHAR }))).status, 500)
    assert.equal(h.refunds.length, 1)
    assert.equal(h.inventory.size, 0)
    assert.ok(h.errors.some(args => String(args[0]).includes('operation resolution failed')))
  }
})

test('normal consumption deletes exactly one token and never refunds', async () => {
  const h = harness({ tokens: [{ id: 11, item_key: 'level_34' }] })
  const res = await h.post(request({ character_id: CHAR }))
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.equal(data.photo_token_used, true)
  assert.equal(data.free, true)
  assert.equal(data.is_locked, false)
  assert.ok(data.image_url)
  assert.deepEqual(h.removed, [11])
  assert.equal(h.inventory.size, 0)
  assert.equal(h.refunds.length, 0)
  assert.deepEqual(h.errors, [])
})

test('two concurrent requests compete for a single token: only one free image', async () => {
  const h = harness({ tokens: [{ id: 11, item_key: 'level_34' }], delayDelete: true })
  const [first, second] = await Promise.all([
    h.post(request({ character_id: CHAR })),
    h.post(request({ character_id: CHAR })),
  ])
  const bodies = await Promise.all([first.json(), second.json()])
  assert.equal(first.status, 200)
  assert.equal(second.status, 409)
  assert.equal(bodies[1].error,'inventory_selection_changed')
  assert.equal(bodies[1].retry_safe,false)
  assert.equal(h.calls.filter(c=>c.name==='provider').length,1)
  assert.equal(bodies.filter(body => body.photo_token_used === true).length, 1)
  assert.equal(bodies.filter(body => body.free === true).length, 1)
  assert.deepEqual(h.removed, [11])
  assert.equal(h.inventory.size, 0)
  assert.equal(h.refunds.length, 0)
})

test('no available token means no consumption and no free generation', async () => {
  const h = harness({ tokens: [] })
  const res = await h.post(request({ character_id: CHAR }))
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.equal(data.photo_token_used, false)
  assert.equal(data.free, false)
  assert.equal(data.is_locked, true)
  assert.equal(data.image_url, undefined)
  assert.deepEqual(h.removed, [])
  assert.deepEqual(h.refunds, [])
})

test('generation failure restores the token with its exact original key', async () => {
  for (const itemKey of ['level_34', 'gacha', '', null]) {
    const h = harness({ tokens: [{ id: 11, item_key: itemKey }], providerFailure: true })
    const res = await h.post(request({ character_id: CHAR }))
    assert.equal(res.status, 500)
    assert.equal(h.calls.filter(c => c.name === 'provider').length, 1)
    assert.equal(h.refunds.length, 1)
    assert.deepEqual([...h.refunds[0].args], [TID, itemKey])
    assert.match(h.refunds[0].sql, /'photo_token'/)
    const rows = [...h.inventory.values()].filter(row => row.item_type === 'photo_token')
    assert.equal(rows.length, 1)
    assert.equal(rows[0].item_key, itemKey)
  }
})

test('a request refunds at most once and restored tokens never accumulate', async () => {
  const success = harness({ tokens: [{ id: 11, item_key: 'level_34' }] })
  assert.equal((await success.post(request({ character_id: CHAR }))).status, 200)
  assert.equal(success.refunds.length, 0)

  const limited = harness({ tokens: [{ id: 11, item_key: 'level_34' }], limit: true })
  assert.equal((await limited.post(request({ character_id: CHAR }))).status, 429)
  assert.equal(limited.calls.filter(c => c.name === 'provider').length, 0)
  assert.equal(limited.refunds.length, 1)
  assert.deepEqual([...limited.refunds[0].args], [TID, 'level_34'])
  assert.equal([...limited.inventory.values()].length, 1)

  const failing = harness({ tokens: [{ id: 11, item_key: 'level_34' }], providerFailure: true })
  assert.equal((await failing.post(request({ character_id: CHAR }))).status, 500)
  assert.equal(failing.refunds.length, 1)
  assert.equal([...failing.inventory.values()].length, 1)
  assert.equal((await failing.post(request({ character_id: CHAR }))).status, 500)
  assert.equal(failing.refunds.length, 2)
  assert.equal([...failing.inventory.values()].length, 1)
  assert.deepEqual(failing.removed, [11, 100])
})

test('only the oldest token is consumed and each key is refunded on its own', async () => {
  const h = harness({
    tokens: [{ id: 11, item_key: 'gacha' }, { id: 12, item_key: 'level_34' }],
    providerFailure: true,
  })
  assert.equal((await h.post(request({ character_id: CHAR }))).status, 500)
  assert.deepEqual(h.removed, [11])
  assert.equal(h.refunds.length, 1)
  assert.deepEqual([...h.refunds[0].args], [TID, 'gacha'])
  assert.equal(h.inventory.get(12).item_key, 'level_34')
  const refunded = [...h.inventory.entries()].filter(([id]) => id !== 12)
  assert.equal(refunded.length, 1)
  assert.equal(refunded[0][1].item_key, 'gacha')
  assert.equal([...h.inventory.keys()].includes(12), true)
})
