// C2.1: entrega y consumo del inventario. Rutas reales transpiladas, BD simulada,
// proveedores externos simulados. Sin .env, Turso, red ni llamadas pagadas.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const { inertHttp, inertOperations } = require('./helpers/inventory-operations-stubs.cjs')

const TID = '123456'
const CHAR = 7
const root = path.resolve(__dirname, '..')
const next = { NextResponse: { json: (body, init) => new Response(JSON.stringify(body), init) } }
const request = body => new Request('https://local.invalid/api', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-telegram-id-validated': TID },
  body: JSON.stringify(body),
})

function loadRoute(file, dependencies) {
  const errors = []
  const modules = new Map()
  function load(moduleFile) {
    if (modules.has(moduleFile)) return modules.get(moduleFile)
    const exports = {}
    modules.set(moduleFile, exports)
    const source = readFileSync(path.join(root, moduleFile), 'utf8')
    const compiled = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText
    vm.runInNewContext(compiled, {
      exports, Buffer, Set, Map, WeakMap, Date, Math, Error,
      AbortController, AbortSignal, setTimeout, clearTimeout,
      require(name) {
        if(name==='@/lib/multimedia-context'&&!Object.hasOwn(dependencies,name))return require('./helpers/multimedia-context-fixture.cjs')
        if(name==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs')
        if(name==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})}
        if(name==='@/lib/image-provider-admission')return load('lib/image-provider-admission.ts')
        if(name==='@/lib/image-prompt')return require('./helpers/image-prompt.cjs').loadImagePrompt(dependencies)
        if(name==='@/lib/character-catalog'||name==='./character-catalog')return require('./helpers/character-catalog.cjs')
        if(name === '@/lib/commercial-events'||name === '@/lib/commercial-runtime')return require('./helpers/commercial-disabled.cjs')
        if(name === '@/lib/photo-rights')return {photoRightsSchemaPresent:async()=>false,registerPublishedPhoto:async()=>{}}

        if(!Object.hasOwn(dependencies,name)&&['@/lib/turbo-visual-context','@/lib/character-image-composition','@/lib/multimedia-context','@/lib/audio-preparation-protocol','@/lib/multimedia-personality'].includes(name))return require('./helpers/narrative-memory-harness.cjs').loader()(name.slice(2)+'.ts');assert.ok(Object.hasOwn(dependencies, name), `Unexpected import ${name}`)
        return dependencies[name]
      },
      process: { env: { NEXT_PUBLIC_R2_PUBLIC_URL: 'https://images.invalid' } },
      console: { log() {}, warn() {}, error(...args) { errors.push(args) } },
      fetch() { assert.fail('Network forbidden') },
    }, { filename: moduleFile })
    return exports
  }
  const exports = load(file)
  assert.equal(typeof exports.POST, 'function')
  return { post: exports.POST, errors }
}


function imageHarness(options = {}) {
  const calls = []
  const inventory = new Map((options.tokens || [])
    .map(token => [token.id, {
      user_id: token.user_id ?? TID,
      item_type: 'photo_token',
      item_key: token.item_key,
    }]))
  const removed = []
  const refunds = []
  let nextRefundId = 100
  const spy = (name, fn) => async (...args) => { calls.push({ name, args }); return fn(...args) }

  const deps = {
    'next/server': next,
    '@/lib/inventory-operations': inertOperations(),
    '@/lib/inventory-operations-http': inertHttp(),
    '@/lib/db-queries': {
      ensureUser: () => ({ language: 'es', gems: 100, purchased_gems: 100 }),
      getCharacter: () => ({ gender: 'female', archetype: 'model', character_name: 'Test', equipped_outfit: null }),
      countUserMessages: () => 20,
      getActiveSubscription: () => { if (options.dbFailure) throw new Error('synthetic db failure'); return null },
      getSeenR2Indices: () => new Set([1, 2, 3, 4]),
      getSpendState: () => options.restMode ? { level: 'rest' } : null,
      getUserTopTags: () => [], getTurboUserTopTags: () => [],
      getAvailableTurboPoolImage: () => null, getAvailablePoolImage: () => null,
      markImageSeen() {}, markPoolImageViewed() {}, incrementPoolImageUse() {}, insertPoolImage() {},
      insertImageGeneration() {}, insertMessage: () => ({ id: 91 }), saveContentTags() {},
      insertGemTransaction() {}, updateSpendState() {},
    },
    '@/lib/constants': {
      MAX_GENERATIONS_PER_CONTEXT_PER_USER: 10, VIP_LIMITS: {},
      getCharacterFace: () => 'synthetic face', getCharacterImageUrl: () => 'https://images.invalid/seed.webp',
    },
    '@/lib/levels': {
      getLevelFromMessages: n => ({ level: n === 999 ? 5 : 3 }), getImageCost: () => 10,
      getFaceVisibility: () => 'full', getClothingLevel: () => 'clothed',
    },
    '@/lib/image-provider-factory': {
      createImageProvider: spy('factory', () => ({
        providerId: 'wiro', modelId: 'synthetic-model', capabilities: { architecture: 'legacy' },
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
    '@/lib/runware-turbo-compositor': { composeTurboPrompt: () => { throw new Error('unused') } },
    '@/lib/runware-turbo-pool': { buildTurboPoolKey: () => { throw new Error('unused') } },
    '@/lib/operation-budget': { createOperationBudget: () => ({ check() {}, signal: undefined, dispose() {} }) },
    '@/lib/image-storage': {
      storeGeneratedImage: spy('storage', () => ({
        r2Key: 'orig/test.webp', blurR2Key: 'blur/test.webp', imageUrl: 'https://images.invalid/orig/test.webp',
      })),
    },
    '@/lib/r2-upload': { r2Available: false, buildTagKey: () => 'synthetic-tag' },
    '@/lib/turso': {
      queryOne: spy('queryOne', async (sql, args = []) => {
        if (sql === "SELECT id FROM user_inventory WHERE user_id = ? AND item_type = 'photo_token' ORDER BY id LIMIT 1") {
          assert.deepEqual(Array.from(args), [TID])
          const entry = [...inventory.entries()]
            .filter(([, row]) =>
              row.user_id === args[0] && row.item_type === 'photo_token')
            .sort(([a], [b]) => a - b)[0]
          return entry ? { id: entry[0] } : null
        }
        if (sql.includes('DELETE FROM user_inventory') && sql.includes("item_type = 'photo_token'")) {
          assert.ok(sql.includes("WHERE id = ? AND user_id = ? AND item_type = 'photo_token'"))
          assert.equal(args.length, 2)
          assert.equal(args[1], TID)
          if (options.delayDelete) await tick()
          const row = inventory.get(args[0])
          if (!row || row.user_id !== args[1] || row.item_type !== 'photo_token') return null
          inventory.delete(args[0])
          removed.push(args[0])
          return { id: args[0], item_key: row.item_key }
        }
        if (sql.includes("item_type = 'fantasy_pass'")) return null
        if (sql.includes('COUNT(*) AS c')) return { c: 2 }
        if (sql.includes('SELECT photo_tokens,')) return { photo_tokens: 0, photo_tokens_at: Math.floor(Date.now() / 1000) }
        if (sql.includes('UPDATE users SET purchased_gems')) return { purchased_gems: 90, gems: 90 }
        if (sql.includes('SELECT id FROM photo_offers')) return { id: 42 }
        assert.fail(`Unexpected queryOne ${sql}`)
      }),
      execute: spy('execute', (sql, args) => {
        if (sql.includes('INSERT INTO user_inventory')) {
          refunds.push({ sql, args })
          inventory.set(nextRefundId++, {
            user_id: args[0],
            item_type: 'photo_token',
            item_key: args[1],
          })
        }
        return { rowsAffected: 1, lastInsertRowid: 55, rows: [] }
      }),
      query: spy('query', () => []),
    },
  }
  return { ...loadRoute('app/api/generate-image/route.ts', deps), calls, inventory, removed, refunds }
}


function audioHarness(options = {}) {
  const calls = []
  const inventory = new Map((options.tokens || [])
    .map(token => [token.id, { item_type: 'audio_token', item_key: token.item_key }]))
  const removed = []
  const refunds = []
  let nextRefundId = 100
  const spy = (name, fn) => async (...args) => { calls.push({ name, args }); return fn(...args) }

  const deps = {
    'next/server': next,
    '@/lib/db-queries': {
      ensureUser: () => ({ language: 'es', first_name: 'Test', purchased_gems: 100, gems: 100 }),
      getCharacter: () => ({ gender: 'female', archetype: 'model', character_name: 'Test' }),
      countUserMessages: () => 20,
      insertGemTransaction() {},
      getActiveSubscription: () => null,
      ensureAudioTokensRefilled: () => 0,
    },
    '@/lib/turso': {
      queryOne: spy('queryOne', async (sql, args) => {
        if (sql.includes("SELECT id FROM user_inventory WHERE user_id = ? AND item_type = 'audio_token'")) {
          const entry = [...inventory].find(([, row]) => row.item_type === 'audio_token')
          return entry ? { id: entry[0] } : null
        }
        if (sql.includes('DELETE FROM user_inventory WHERE id = ? RETURNING')) {
          if (options.delayDelete) await tick()
          // Honour the id the route actually selected.
          const row = inventory.get(args[0])
          if (!row || row.item_type !== 'audio_token') return null
          inventory.delete(args[0])
          removed.push(args[0])
          return { id: args[0], item_key: row.item_key }
        }
        if (sql.includes('UPDATE users SET audio_tokens')) return null
        if (sql.includes('UPDATE users') && sql.includes('purchased_gems')) return null
        assert.fail(`Unexpected queryOne ${sql}`)
      }),
      execute: spy('execute', (sql, args) => {
        if (sql.includes('INSERT INTO user_inventory')) {
          refunds.push({ sql, args })
          inventory.set(nextRefundId++, { item_type: 'audio_token', item_key: args[1] })
        }
        return { rowsAffected: 1, lastInsertRowid: 60, rows: [] }
      }),
    },
    '@/lib/audio-operations': {
      audioContext: body=>Array.isArray(body.recent_messages)?body.recent_messages:[{role:'user',content:'...'}],
      audioFingerprint: ()=> 'legacy-harness',
      lookupAudio: async()=>null, prepareAudio: async()=>({kind:'disabled'}),
    },
    '@/lib/ai': {
      generateShortAudioLine: spy('line', () => {
        if (options.lineFailure !== false) throw new Error('synthetic ai failure')
        return { text: 'hola', emotion: 'neutral', exaggeration: 0.5 }
      }),
      generateAudio: spy('audio', () => 'AAAA'),
    },
    '@/lib/levels': { getLevelFromMessages: () => ({ level: 3 }), getAudioCost: () => 5 },
    '@/lib/constants': { getLevelPersonality: () => 'synthetic personality' },
  }
  return { ...loadRoute('app/api/generate-audio/route.ts', deps), calls, inventory, removed, refunds }
}


test('E1: rest mode never consumes the photo token', async () => {
  const h = imageHarness({ restMode: true, tokens: [{ id: 11, item_key: 'level_34' }] })
  const res = await h.post(request({ character_id: CHAR }))
  assert.equal(res.status, 429)
  assert.deepEqual(h.removed, [])
  assert.equal(h.inventory.size, 1)
  assert.equal(h.refunds.length, 0)
  assert.equal(h.calls.some(c => c.name === 'provider'), false)
})

test('normal photo token delivery consumes exactly one unit', async () => {
  const h = imageHarness({ tokens: [{ id: 11, item_key: 'level_34' }] })
  const res = await h.post(request({ character_id: CHAR }))
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.photo_token_used, true)
  assert.deepEqual(h.removed, [11])
  assert.equal(h.inventory.size, 0)
  assert.equal(h.refunds.length, 0)
})

test('two simultaneous requests cannot consume the same photo token', async () => {
  const h = imageHarness({ tokens: [{ id: 11, item_key: 'level_34' }], delayDelete: true })
  const [first, second] = await Promise.all([
    h.post(request({ character_id: CHAR })),
    h.post(request({ character_id: CHAR })),
  ])
  const bodies = await Promise.all([first.json(), second.json()])
  assert.equal(bodies.filter(body => body.photo_token_used === true).length, 1)
  assert.deepEqual(h.removed, [11])
  assert.equal(h.inventory.size, 0)
  assert.equal(h.refunds.length, 0)
})

test('failed generation restores the photo token with its original key', async () => {
  const h = imageHarness({ tokens: [{ id: 11, item_key: 'level_34' }], providerFailure: true })
  assert.equal((await h.post(request({ character_id: CHAR }))).status, 500)
  assert.equal(h.refunds.length, 1)
  assert.deepEqual([...h.refunds[0].args], [TID, 'level_34'])
  assert.equal([...h.inventory.values()][0].item_key, 'level_34')
})

test('retries consume the restored unit once and never duplicate it', async () => {
  const h = imageHarness({ tokens: [{ id: 11, item_key: 'level_34' }], providerFailure: true })
  assert.equal((await h.post(request({ character_id: CHAR }))).status, 500)
  assert.equal((await h.post(request({ character_id: CHAR }))).status, 500)
  assert.equal(h.refunds.length, 2)
  assert.equal(h.inventory.size, 1)
  assert.deepEqual(h.removed, [11, 100])
})

test('S32-01 subscription failure after consumption restores the exact token once', async () => {
  const h = imageHarness({ tokens: [{ id: 11, item_key: 'level_34' }], dbFailure: true })
  assert.equal((await h.post(request({ character_id: CHAR }))).status, 500)
  assert.deepEqual(h.removed, [11])
  assert.equal(h.inventory.size, 1)
  assert.equal(h.refunds.length, 1)
  assert.deepEqual([...h.refunds[0].args], [TID, 'level_34'])
  assert.equal([...h.inventory.values()][0].item_key, 'level_34')
})

test('E2: safe queued audio recovery retains exact original keys; NULL stock is never consumed', async t => {
 const {room}=require('./helpers/audio-operations-harness.cjs')
 for(const itemKey of ['free','legacy-key']){
  const h=await room(t);h.token(itemKey)
  const prepared=await h.audio.prepareAudio({...h.input,snapshot:h.snapshot});assert.equal(prepared.kind,'prepared')
  assert.equal(h.database.prepare('SELECT count(*) n FROM user_inventory').get().n,0)
  h.database.exec("UPDATE inventory_operation_results SET created_at=datetime('now','-901 seconds')")
  await h.reconcile();await h.reconcile()
  const rows=h.database.prepare('SELECT item_type,item_key FROM user_inventory').all().map(row=>({...row}))
  assert.deepEqual(rows,[{item_type:'audio_token',item_key:itemKey}]);assert.equal(h.database.prepare('SELECT refunded FROM inventory_operation_results').get().refunded,1);assert.deepEqual(h.calls,[])
 }
 const h=await room(t);h.token(null);const response=await h.post({audio_token_only:true});assert.equal(response.status,409);assert.equal((await response.json()).error,'inventory_legacy_invalid');assert.equal(h.database.prepare('SELECT item_key FROM user_inventory').get().item_key,null);assert.equal(h.database.prepare('SELECT count(*) n FROM inventory_operation_results').get().n,0);assert.deepEqual(h.calls,[])
})
test('audio: concurrent failed TTS cannot consume the same token twice or refund an uncertain result', async t => {
 const h=await require('./helpers/audio-operations-harness.cjs').room(t,{ttsFailure:true});h.token('free')
 const [first,second]=await Promise.all([h.post({audio_token_only:true}),h.post({audio_token_only:true,request_id:require('node:crypto').randomUUID()})])
 assert.deepEqual([first.status,second.status].sort(),[402,409])
 assert.equal(h.database.prepare('SELECT count(*) n FROM inventory_consumption_reservations').get().n,1);assert.equal(h.database.prepare('SELECT count(*) n FROM user_inventory').get().n,0);assert.equal(h.database.prepare('SELECT status,refunded FROM inventory_operation_results').get().refunded,0);assert.equal(h.database.prepare('SELECT status FROM inventory_operation_results').get().status,'review');assert.equal(h.database.prepare("SELECT gems FROM users WHERE telegram_id='123456'").get().gems,100);assert.equal(h.calls.filter(x=>x==='tts').length,1)
 assert.equal((await h.reconcile()).status,409);assert.equal(h.calls.filter(x=>x==='tts').length,1);assert.equal(h.database.prepare('SELECT refunded FROM inventory_operation_results').get().refunded,0)
})

const tick = () => new Promise(resolve => setImmediate(resolve))
