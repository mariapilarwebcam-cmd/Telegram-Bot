// Handlers reales transpilados; dependencias simuladas, sin .env, DB ni red.
// No prueba la criptografia del middleware ni sustituye integracion SQL.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const { inertHttp, inertOperations } = require('./helpers/inventory-operations-stubs.cjs')
const TID = '123456'
const CHAR = 7
const imageSource = readFileSync(path.resolve(__dirname, '../app/api/generate-image/route.ts'), 'utf8')
const equipSource = readFileSync(path.resolve(__dirname, '../app/api/outfits/equip/route.ts'), 'utf8')
const next = { NextResponse: { json: (body, init) => new Response(JSON.stringify(body), init) } }
const request = (body, authenticated = true) => new Request('https://local.invalid/api', {
  method: 'POST', headers: { 'content-type': 'application/json', ...(authenticated ? { 'x-telegram-id-validated': TID } : {}) },
  body: JSON.stringify(body),
})

function load(source, dependencies) {
  const exports = {}
  const errors = []
  const compiled = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS,
  } }).outputText
  vm.runInNewContext(compiled, {
    exports, Buffer, Set, Date, Math,
    require(name) {
      if(name==='@/lib/multimedia-context'&&!Object.hasOwn(dependencies,name))return require('./helpers/multimedia-context-fixture.cjs')
      if(name==='@/lib/visual-wardrobe'&&!Object.hasOwn(dependencies,name))return require('./helpers/narrative-memory-harness.cjs').loader()('lib/visual-wardrobe.ts');if(name==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs');if(name==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};
      if(name==='@/lib/image-provider-admission'){
        const policy={}
        const code=ts.transpileModule(readFileSync(path.resolve(__dirname,'../lib/image-provider-admission.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
        vm.runInNewContext(code,{exports:policy,process:{env:{}},AbortSignal,Error,require(id){if(id==='@/lib/character-image-composition')return require('./helpers/narrative-memory-harness.cjs').loader()('lib/character-image-composition.ts');assert.ok(Object.hasOwn(dependencies,id),'Unexpected admission dependency '+id);return dependencies[id]}})
        return policy
      }
      if(name==='@/lib/image-prompt')return require('./helpers/image-prompt.cjs').loadImagePrompt(dependencies)
      if(name==='@/lib/character-catalog'||name==='./character-catalog')return require('./helpers/character-catalog.cjs')
      if(name === '@/lib/commercial-events'||name === '@/lib/commercial-runtime')return require('./helpers/commercial-disabled.cjs')
      if(name === '@/lib/photo-rights') return {photoRightsSchemaPresent:async()=>false,registerPublishedPhoto:async()=>{}}

      if(!Object.hasOwn(dependencies,name)&&['@/lib/turbo-visual-context','@/lib/character-image-composition','@/lib/multimedia-context','@/lib/audio-preparation-protocol','@/lib/multimedia-personality'].includes(name))return require('./helpers/narrative-memory-harness.cjs').loader()(name.slice(2)+'.ts');assert.ok(Object.hasOwn(dependencies, name), `Unexpected import ${name}`)
      return dependencies[name]
    },
    process: { env: { NEXT_PUBLIC_R2_PUBLIC_URL: 'https://images.invalid' } },
    console: { log() {}, warn() {}, error(...args) { errors.push(args) } },
    fetch() { assert.fail('Network forbidden') },
  })
  assert.equal(typeof exports.POST, 'function', 'Real route must export POST')
  return { post: exports.POST, errors }
}

function imageHarness(options = {}) {
  const calls = []
  let tokenConsumed = false
  const spy = (name, fn) => async (...args) => { calls.push({ name, args }); return fn(...args) }
  const dbQueries = {
    ensureUser: () => ({ language: 'es', gems: 100, purchased_gems: 100 }),
    getCharacter: (id, tid) => id === CHAR && tid === TID && !options.missingCharacter
      ? { gender: 'female', archetype: 'model', character_name: 'Test', equipped_outfit: null } : null,
    countUserMessages: () => 20,
    getActiveSubscription: () => options.vip ? { id: 1 } : null,
    getSeenR2Indices: () => new Set(), getSpendState: () => null, getUserTopTags: () => [],
    getTurboUserTopTags: () => [], getAvailableTurboPoolImage: () => null,
    getAvailablePoolImage: () => null, markPoolImageViewed: () => {},
    incrementPoolImageUse: () => {}, insertPoolImage: () => {},
    insertGemTransaction: () => {}, updateSpendState: () => {}, markImageSeen: () => {},
    insertImageGeneration: () => {}, insertMessage: () => ({ id: 91 }), saveContentTags: () => {},
  }
  const deps = {
    'next/server': next,
    '@/lib/inventory-operations': inertOperations(),
    '@/lib/inventory-operations-http': inertHttp(),
    sharp: () => { throw new Error('Unexpected sharp invocation') },
    'node:crypto': { randomUUID: () => 'synthetic-key' },
    '@/lib/db-queries': Object.fromEntries(Object.entries(dbQueries).map(([name, fn]) => [name, spy(name, fn)])),
    '@/lib/constants': {
      MAX_GENERATIONS_PER_CONTEXT_PER_USER: 10, VIP_LIMITS: {},
      getCharacterFace: () => 'synthetic face', getCharacterImageUrl: () => 'https://images.invalid/seed.webp',
    },
    '@/lib/levels': {
      getLevelFromMessages: n => ({ level: n === 999 ? 5 : 3 }), getImageCost: () => 10,
      getFaceVisibility: () => 'full', getClothingLevel: () => 'clothed',
    },
    // Backend provider selection is now composed through the real factory.
    // Tests keep the legacy/R2 path: the factory fails loudly if it is reached
    // without a generation branch, and Turbo composition must never run here.
    '@/lib/image-provider-factory': {
      createImageProvider: spy('factory', () => ({
        providerId: 'wiro', modelId: 'synthetic-wiro',
        capabilities: { referenceImages:true,characterLora:false,architecture:'seedream' },
        // Un token de foto ya no puede servirse desde R2 estatico ni del pool:
        // Stage 3.2 exige generacion real, por eso aqui se simula el proveedor.
        provider: {
          generate: options.token
            ? spy('provider', () => ({ imageUrl: 'https://images.invalid/generated.webp' }))
            : spy('provider', () => { throw new Error('synthetic provider failure') }),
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
      storeGeneratedImage: options.token
        ? spy('storage', () => ({
            imageUrl: 'https://images.invalid/generated.webp',
            r2Key: 'generated/o.webp', blurR2Key: 'generated/blur.webp',
          }))
        : spy('storage', () => assert.fail('Unexpected storage')),
    },
    '@/lib/r2-upload': {
      r2Available: false, buildTagKey: () => 'synthetic-tag',
      uploadToR2: spy('upload', () => assert.fail('Unexpected upload')),
      downloadImage: spy('download', () => assert.fail('Unexpected download')),
    },
    '@/lib/turso': {
      queryOne: spy('queryOne', (sql,args) => {
        if(sql === "SELECT id FROM user_inventory WHERE user_id = ? AND item_type = 'photo_token' ORDER BY id LIMIT 1"){
          assert.deepEqual([...args],[TID])
          return options.token&&!tokenConsumed?{id:11}:null
        }
        if (sql.includes('DELETE FROM user_inventory') && sql.includes("item_type = 'photo_token'")) {
          assert.deepEqual([...args],[11,TID])
          // Atomic consumption: a second attempt returns no row.
          if (!options.token || tokenConsumed) return null
          tokenConsumed = true
          return { id: 11, item_key: 'level_34' }
        }
        if (sql.includes("item_type = 'fantasy_pass'")) return options.pass ? { id: 12 } : null
        if (sql.includes('COUNT(*) AS c')) return { c: options.first ? 0 : 2 }
        if (sql.includes('SELECT photo_tokens,')) return { photo_tokens: 2, photo_tokens_at: Math.floor(Date.now() / 1000) }
        if (sql.includes('UPDATE users SET purchased_gems')) return { purchased_gems: 90, gems: 90 }
        if (sql.includes('SELECT id FROM photo_offers')) return { id: 42 }
        assert.fail(`Unexpected queryOne ${sql}`)
      }),
      execute: spy('execute', sql => {
        assert.match(sql, /DELETE FROM user_inventory|INSERT INTO generated_images|INSERT INTO image_generations|UPDATE image_generations|INSERT OR IGNORE INTO photo_offers|UPDATE photo_offers|UPDATE generated_images|UPDATE users SET photo_tokens|DELETE FROM image_generations|INSERT INTO user_inventory/)
        return { rowsAffected: 1, lastInsertRowid: 55, rows: [] }
      }),
      query: spy('query', () => assert.fail('Unexpected query')),
    },
  }
  return { ...load(imageSource, deps), calls }
}

function equipHarness(owned = [], exists = true) {
  const calls = []
  const tx = {
    async execute(stmt) {
      calls.push({ name: 'execute', sql: stmt.sql, args: [...stmt.args] })
      if (stmt.sql.includes('sqlite_schema'))return {rows:[]}
      if (stmt.sql.includes('SELECT equipped_outfit')) {
        assert.deepEqual([...stmt.args], [CHAR, TID])
        return { rows: exists ? [{ owned_outfits: JSON.stringify(owned), equipped_outfit: 'previous',gender:'female' }] : [] }
      }
      assert.match(stmt.sql, /^UPDATE user_characters SET equipped_outfit = \? WHERE id = \? AND telegram_id = \?$/)
      return { rowsAffected: 1 }
    },
    async commit() { calls.push({ name: 'commit' }) },
    async rollback() { calls.push({ name: 'rollback' }) },
    async close() {},
  }
  // Real route modules now compose provider profiles and gift events. Both stay
  // untouched while gifting is disabled; only compatibility is consulted.
  class GiftError extends Error {
    constructor(code) { super(code); this.code = code }
  }
  const route = load(equipSource, {
    'next/server': next,
    '@/lib/turso': { db: {
      async transaction(mode) { assert.equal(mode, 'write'); calls.push({ name: 'transaction' }); return tx },
    } },
    '@/lib/gift-events': {
      GiftError,
      createGiftEventService: () => assert.fail('Gift service must not compose while suspended'),
    },
    '@/lib/outfits': { getOutfitCompatibilityError: () => null },
  })
  return { ...route, calls }
}

for (const extra of [{}, { is_direct_request: true }, { is_fantasy_pass: true },
  { is_direct_request: true, is_fantasy_pass: true, gift_event_id: 99, outfit_key: 'forged' },
  { character_id: 999, description: 'custom', recent_messages: ['caliente!'] }]) {
  test(`gift flag rejected before ALL dependencies: ${JSON.stringify(extra)}`, async () => {
    const h = imageHarness({ token: true, pass: true, vip: true })
    const res = await h.post(request({ character_id: CHAR, is_gift_photo: true, ...extra }))
    assert.equal(res.status, 403)
    const data = await res.json()
    assert.equal(data.error, 'gift_photo_temporarily_unavailable')
    assert.equal(data.image_url, undefined)
    assert.deepEqual(h.calls, [])
    assert.deepEqual(h.errors, [])
  })
}

test('image authentication remains first and unauthenticated request has no effects', async () => {
  const h = imageHarness()
  assert.equal((await h.post(request({ is_gift_photo: true }, false))).status, 401)
  assert.deepEqual(h.calls, [])
})

test('normal image retains character ownership validation', async () => {
  const h = imageHarness({ missingCharacter: true })
  assert.equal((await h.post(request({ character_id: 999 }))).status, 404)
  assert.deepEqual(h.calls.map(c => c.name), ['getCharacter'])
  assert.deepEqual([...h.calls[0].args], [999, TID])
})

const variants = [undefined, false, 'true', 1, {}, [true], null]
for (const flag of variants) {
  test(`non-boolean gift flag does not grant free image: ${JSON.stringify(flag)}`, async () => {
    const h = imageHarness()
    const body = { character_id: CHAR, gift_event_id: 99 }
    if (flag !== undefined) body.is_gift_photo = flag
    const res = await h.post(request(body))
    assert.equal(res.status, 200)
    const data = await res.json()
    assert.equal(data.gift_photo_used, false)
    assert.equal(data.free, false)
    assert.equal(data.is_locked, true)
    assert.equal(data.image_url, undefined)
    assert.deepEqual(h.errors, [])
  })
}

for (const [name, options, body, expected] of [
  ['first image', { first: true }, {}, { free: true, is_locked: false, cost: 0 }],
  ['inventory photo token', { token: true }, {}, { free: true, photo_token_used: true, is_locked: false }],
  ['paid direct image', {}, { is_direct_request: true }, { free: false, cost: 10, is_locked: false }],
  ['VIP photo quota', { vip: true }, {}, { vip_quota: true, cost: 0, is_locked: false }],
]) {
  test(`normal regression: ${name}`, async () => {
    const h = imageHarness(options)
    const res = await h.post(request({ character_id: CHAR, ...body }))
    assert.equal(res.status, 200)
    const data = await res.json()
    for (const [key, value] of Object.entries(expected)) assert.equal(data[key], value, key)
    assert.equal(data.gift_photo_used, false)
    assert.ok(data.image_url)
    if (options.token) assert.ok(h.calls.some(c => c.name === 'queryOne' &&
      c.args[0].includes('DELETE FROM user_inventory') && c.args[0].includes("item_type = 'photo_token'")))
    if (options.vip) assert.ok(h.calls.some(c => c.name === 'execute' && c.args[0].includes('photo_tokens = photo_tokens - 1')))
    if (body.is_direct_request) assert.ok(h.calls.some(c => c.name === 'insertGemTransaction'))
    assert.deepEqual(h.errors, [])
  })
}

test('fantasy pass still requires actual inventory pass', async () => {
  const h = imageHarness()
  const res = await h.post(request({ character_id: CHAR, is_fantasy_pass: true }))
  assert.equal(res.status, 403)
  assert.equal((await res.json()).error, 'No tienes Pases de Fantasía')
  assert.equal(h.calls.some(c => ['execute', 'provider'].includes(c.name)), false)
})

test('fantasy pass consumption and provider failure refund remain unchanged', async () => {
  const h = imageHarness({ pass: true })
  const res = await h.post(request({ character_id: CHAR, is_fantasy_pass: true }))
  assert.equal(res.status, 500)
  assert.equal(h.calls.filter(c => c.name === 'provider').length, 1)
  assert.ok(h.calls.some(c => c.name === 'execute' && c.args[0].includes('DELETE FROM user_inventory') && c.args[1][0] === 12))
  assert.ok(h.calls.some(c => c.name === 'execute' && c.args[0].includes("VALUES (?, 'fantasy_pass', 'level_5')")))
  assert.equal(h.calls.some(c => c.name === 'insertGemTransaction'), false)
})

for (const extra of [{}, { is_new: true, is_gift_photo: false }, { gift_event_id: 1, force: true, owned_outfits: ['new'] }]) {
  test(`new gift suspension ignores forged client authorization: ${JSON.stringify(extra)}`, async () => {
    const h = equipHarness(['old'])
    for (let i = 0; i < 2; i++) {
      const res = await h.post(request({ character_id: CHAR, outfit_key: 'new', ...extra }))
      assert.equal(res.status, 403)
      const data = await res.json()
      assert.equal(data.error, 'outfit_gifting_temporarily_unavailable')
      assert.equal(data.is_new, undefined)
      assert.equal(data.success, undefined)
    }
    assert.equal(h.calls.filter(c => c.name === 'rollback').length, 2)
    assert.equal(h.calls.some(c => c.name === 'commit'), false)
    assert.ok(h.calls.filter(c => c.name === 'execute').every(c => c.sql.startsWith('SELECT equipped_outfit')||/^SELECT\b/.test(c.sql)&&c.sql.includes('sqlite_schema')))
    assert.deepEqual(h.errors, [])
  })
}

test('already delivered outfit can still be alternated without reward or inventory mutation', async () => {
  const h = equipHarness(['old', 'other'])
  const res = await h.post(request({ character_id: CHAR, outfit_key: 'old' }))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { success: true, message: 'Outfit alternado' })
  assert.deepEqual(h.calls.map(c => c.name), ['transaction', 'execute', 'execute', 'execute','commit'])
  assert.deepEqual(h.calls[2].args, ['old', CHAR, TID])
  assert.deepEqual(h.errors, [])
})

test('equip preserves authentication, required parameters and character ownership checks', async () => {
  for (const [body, auth, exists, status] of [
    [{ character_id: CHAR, outfit_key: 'old' }, false, true, 401],
    [{ character_id: CHAR }, true, true, 400],
    [{ character_id: CHAR, outfit_key: 'old' }, true, false, 404],
  ]) {
    const h = equipHarness(['old'], exists)
    assert.equal((await h.post(request(body, auth))).status, status)
    if (status !== 404) assert.deepEqual(h.calls, [])
    else assert.deepEqual(h.calls.map(c => c.name), ['transaction', 'execute', 'rollback'])
  }
})