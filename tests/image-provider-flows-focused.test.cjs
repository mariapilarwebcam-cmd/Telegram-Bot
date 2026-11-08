// Real backend modules, synthetic environment, in-memory SQLite and simulated HTTP/R2.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const { open, initialize } = require('./helpers/outfit-sqlite.cjs')
const root = path.resolve(__dirname, '..')
function loader(dependencies, env = {}, globals = {}) {
  const cache = new Map()
  return function load(name) {
    if (Object.hasOwn(dependencies, name)) return dependencies[name]
    if (cache.has(name)) return cache.get(name)
    assert.ok(name.startsWith('@/'), `Unexpected dependency ${name}`)
    const exports = {}
    cache.set(name, exports)
    const source = readFileSync(path.join(root, name.slice(2) + '.ts'), 'utf8')
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
      target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    } }).outputText, {
      exports, require: dep => load(dep.startsWith('.') ? path.posix.normalize(path.posix.dirname(name) + '/' + dep) : dep), process: { env }, Buffer, URL, Error, AggregateError,
      Set, Map, WeakMap, Date, Math, AbortController, setTimeout, clearTimeout,
      console: { log() {}, warn() {}, error() {} },
      fetch() { assert.fail('Network forbidden') }, ...globals,
    }, { filename: name })
    return exports
  }
}
const next = { NextResponse: { json: (body, init) => Response.json(body, init) } }
const stored = { r2Key: 'orig/test.webp', blurR2Key: 'blur/test.webp', imageUrl: 'https://images.invalid/orig/test.webp' }

function normal(options = {}) {
  const calls = []
  const spy = (name, fn) => async (...args) => { calls.push({ name, args }); return fn(...args) }
  const dbQueries = {
    ensureUser: () => ({ language: 'es', gems: 100, purchased_gems: 100 }),
    getCharacter: () => options.missing ? null : ({ gender: 'male', archetype: 'actor', character_name: 'Sol', equipped_outfit: null }),
    countUserMessages: () => 20, getActiveSubscription: () => null,
    getSeenR2Indices: () => new Set(options.static ? [] : [1, 2, 3, 4]),
    getSpendState: () => null, getUserTopTags: () => [],
    getAvailablePoolImage: () => options.pool ? { id: 3, r2_key: 'orig/pool.webp', blur_r2_key: 'blur/pool.webp' } : null,
    insertGemTransaction() {}, updateSpendState() {}, markImageSeen() {}, markPoolImageViewed() {}, incrementPoolImageUse() {},
    insertImageGeneration() {}, insertMessage: () => ({ id: 91 }), saveContentTags() {},
  }
  const deps = {
    'next/server': next,
    '@/lib/db-queries': Object.fromEntries(Object.entries(dbQueries).map(([key, fn]) => [key, spy(key, fn)])),
    '@/lib/constants': { MAX_GENERATIONS_PER_CONTEXT_PER_USER: 10, VIP_LIMITS: {},
      getCharacterFace: () => 'adult male', getCharacterImageUrl: () => 'https://images.invalid/male.webp' },
    '@/lib/levels': { getLevelFromMessages: () => ({ level: 3 }), getImageCost: () => 10,
      getFaceVisibility: () => 'full', getClothingLevel: () => 'clothed' },
    '@/lib/r2-upload': { r2Available: true, buildTagKey: () => 'tag' },
    '@/lib/image-provider-factory': { createImageProvider: spy('factory', settings => {
      if (options.configFailure) throw new Error('synthetic config failure')
      return { providerId: options.provider || 'runware', modelId: 'synthetic-model', provider: {
        generate: spy('provider', request => {
          if (options.providerFailure) throw new Error('synthetic provider failure')
          assert.equal(request.referenceImageUrl, 'https://images.invalid/male.webp')
          assert.ok(settings.signal instanceof AbortSignal)
          return { imageUrl: 'https://provider.invalid/image' }
        }),
      } }
    }) },
    '@/lib/image-storage': { storeGeneratedImage: spy('storage', (url, signal) => {
      assert.equal(signal.aborted, false)
      if (options.storageFailure) throw new Error('synthetic storage failure')
      return stored
    }) },
    '@/lib/turso': {
      queryOne: spy('queryOne', sql => {
        if (sql.includes("item_type = 'photo_token'")) return options.token ? { id: 11 } : null
        if (sql.includes("item_type = 'fantasy_pass'")) return options.pass ? { id: 12 } : null
        if (sql.includes('COUNT(*) AS c')) return { c: 2 }
        if (sql.includes('SELECT photo_tokens,')) return { photo_tokens: 2, photo_tokens_at: Math.floor(Date.now() / 1000) }
        if (sql.includes('UPDATE users SET purchased_gems')) return { purchased_gems: 90, gems: 90 }
        if (sql.includes('SELECT id FROM photo_offers')) return { id: 42 }
        assert.fail(`Unexpected queryOne ${sql}`)
      }),
      execute: spy('execute', sql => ({ rowsAffected: options.limit && sql.includes('INSERT INTO image_generations') ? 0 : 1, lastInsertRowid: 55, rows: [] })),
      query: spy('query', () => []),
    },
  }
  const load = loader(deps, { NEXT_PUBLIC_R2_PUBLIC_URL: 'https://images.invalid' })
  const post = load('@/app/api/generate-image/route').POST
  return { calls, post: (body = {}, auth = true, signal) => post(new Request('https://local.invalid/api', {
    method: 'POST', signal, headers: { 'content-type': 'application/json', ...(auth ? { 'x-telegram-id-validated': 'u' } : {}) },
    body: JSON.stringify({ character_id: 1, recent_messages: ['sonrisa'], ...body }),
  })) }
}

for (const provider of ['runware', 'wiro']) {
  test(`normal generated branch uses ${provider}, correct labels and bounded storage signal`, async () => {
    const h = normal({ provider })
    const response = await h.post({ is_direct_request: true, provider: 'forged' })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.provider, provider)
    assert.equal(body.model, 'synthetic-model')
    for (const name of ['factory', 'provider', 'storage']) assert.equal(h.calls.filter(c => c.name === name).length, 1)
    const label = h.calls.find(c => c.name === 'execute' && c.args[0].startsWith('UPDATE image_generations SET model'))
    assert.equal(label.args[1][0], `${provider}:synthetic-model`)
    const settings = h.calls.find(c => c.name === 'factory').args[0]
    assert.ok(settings.deadlineAt <= Date.now() + 30000)
  })
}
for (const branch of ['static', 'pool']) {
  test(`${branch} branch never selects or invokes a provider or storage`, async () => {
    const h = normal({ [branch]: true })
    const response = await h.post()
    assert.equal(response.status, 200)
    assert.equal((await response.json()).source, branch === 'static' ? 'r2_static' : 'pool')
    assert.equal(h.calls.some(c => ['factory', 'provider', 'storage'].includes(c.name)), false)
  })
}
for (const failure of ['configFailure', 'providerFailure', 'storageFailure']) {
  test(`existing direct refund boundary preserved on ${failure}, without retry`, async () => {
    const h = normal({ [failure]: true })
    assert.equal((await h.post({ is_direct_request: true })).status, 500)
    const refunds = h.calls.filter(c => c.name === 'insertGemTransaction' && c.args[0].transaction_type === 'refund')
    assert.equal(refunds.length, 1)
    assert.equal(h.calls.filter(c => c.name === 'provider').length, failure === 'configFailure' ? 0 : 1)
    assert.ok(h.calls.some(c => c.name === 'execute' && c.args[0].includes('DELETE FROM image_generations')))
  })
}
for (const item of ['token', 'pass']) {
  test(`${item} restored after provider failure without a second generation`, async () => {
    const h = normal({ [item]: true, providerFailure: true })
    assert.equal((await h.post(item === 'pass' ? { is_fantasy_pass: true } : {})).status, 500)
    assert.equal(h.calls.filter(c => c.name === 'provider').length, 1)
    assert.ok(h.calls.some(c => c.name === 'execute' && c.args[0].includes(`'${item === 'pass' ? 'fantasy_pass' : 'photo_token'}'`) && c.args[0].includes('INSERT INTO user_inventory')))
  })
}
test('authentication, suspended gift flag, ownership and context limit guard provider access', async () => {
  for (const [options, body, auth, status] of [[{}, {}, false, 401], [{}, { is_gift_photo: true }, true, 403],
    [{ missing: true }, {}, true, 404], [{ limit: true }, { is_direct_request: true }, true, 429]]) {
    const h = normal(options)
    assert.equal((await h.post(body, auth)).status, status)
    assert.equal(h.calls.some(c => ['factory', 'provider', 'storage'].includes(c.name)), false)
  }
})
test('aborted normal request cannot start a generation and retains refund handling', async () => {
  const h = normal()
  assert.equal((await h.post({ is_direct_request: true }, true, AbortSignal.abort())).status, 500)
  assert.equal(h.calls.some(c => c.name === 'factory'), false)
  assert.equal(h.calls.filter(c => c.name === 'insertGemTransaction' && c.args[0].transaction_type === 'refund').length, 1)
})

function giftHarness(db, options = {}) {
  const calls = []
  const deps = {
    'node:crypto': require('node:crypto'),
    '@/lib/constants': { getCharacterImageUrl: () => 'https://images.invalid/reference.webp' },
    '@/lib/image-provider-factory': { async createImageProvider(settings) {
      calls.push({ name: 'factory', settings })
      return { providerId: options.provider || 'runware', modelId: 'synthetic-model', provider: {
        async generate(request) {
          calls.push({ name: 'provider', request })
          if (options.onGenerate) await options.onGenerate()
          if (options.failure) throw new Error('synthetic provider failure')
          return { imageUrl: 'https://provider.invalid/image' }
        },
      } }
    } },
    '@/lib/image-storage': { async storeGeneratedImage(url, signal) {
      calls.push({ name: 'storage', signal })
      assert.equal(signal.aborted, false)
      if (options.storageFailure) throw new Error('synthetic storage failure')
      return stored
    } },
  }
  const load = loader(deps, { GIFT_EVENTS_ENABLED: options.disabled ? 'false' : 'true' })
  return { calls, core: load('@/lib/gift-events').createGiftEventService(db, {
    env: { GIFT_EVENTS_ENABLED: 'true' }, generate: async () => { throw new Error('Fixture must use real worker') },
  }),
    worker: load('@/lib/gift-photo-worker').createGiftPhotoWorker(db, { deadlineAt: Date.now() + 10000 }) }
}
async function giftFixture(t, options = {}) {
  const db = open(':memory:')
  t.after(() => db.close())
  initialize(db)
  await db.execute("INSERT INTO gacha_outfits(id,name,prompt_tag,rarity) VALUES ('outfit_maid_sexy','Maid','adult maid outfit','rare')")
  await db.execute("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES ('u','outfit','outfit_maid_sexy')")
  const h = giftHarness(db, options)
  const delivered = await h.core.public.create({ userId: 'u', characterId: 1, outfitKey: 'outfit_maid_sexy', idempotencyKey: 'stage2-gift-key' })
  return { ...h, db, identity: { userId: 'u', characterId: 1, eventId: delivered.event.id } }
}
for (const provider of ['runware', 'wiro']) {
  test(`B1 ${provider}: ready replay never generates again, inventory consumed only by delivery`, async t => {
    const h = await giftFixture(t, { provider })
    assert.equal((await h.worker.process(h.identity)).kind, 'ready')
    assert.equal((await h.worker.process(h.identity)).kind, 'ready')
    assert.deepEqual(h.calls.map(c => c.name), ['factory', 'provider', 'storage'])
    assert.equal(h.calls[1].request.level, 1)
    assert.match(h.calls[1].request.prompt, /fully clothed/)
    assert.equal((await h.db.execute('SELECT count(*) AS n FROM user_inventory')).rows[0].n, 0)
    assert.equal((await h.db.execute('SELECT count(*) AS n FROM generated_images')).rows[0].n, 1)
  })
}
for (const failure of ['failure', 'storageFailure']) {
  test(`B1 ${failure}: persisted failure, no finalize, no automatic retry or inventory mutation`, async t => {
    const h = await giftFixture(t, { [failure]: true })
    await assert.rejects(h.worker.process(h.identity), /synthetic/)
    assert.equal(h.calls.filter(c => c.name === 'provider').length, 1)
    assert.equal((await h.db.execute('SELECT photo_status FROM gift_events')).rows[0].photo_status, 'failed')
    assert.equal((await h.db.execute('SELECT count(*) AS n FROM generated_images')).rows[0].n, 0)
    assert.equal((await h.db.execute('SELECT count(*) AS n FROM user_inventory')).rows[0].n, 0)
  })
}
test('B1 active lease returns busy before factory selection', async t => {
  const h = await giftFixture(t)
  await h.core.worker.claim(h.identity, 240)
  assert.equal((await h.worker.process(h.identity)).kind, 'busy')
  assert.deepEqual(h.calls, [])
})
test('B1 overlapping invocation sees active claim, never starts another provider', async t => {
  let release, entered
  const gate = new Promise(resolve => { release = resolve })
  const started = new Promise(resolve => { entered = resolve })
  const h = await giftFixture(t, { onGenerate: async () => { entered(); await gate } })
  const pending = h.worker.process(h.identity)
  await started
  try {
    assert.equal((await h.worker.process(h.identity)).kind, 'busy')
    assert.equal(h.calls.filter(c => c.name === 'provider').length, 1)
  } finally { release() }
  assert.equal((await pending).kind, 'ready')
})
test('B1 claim lost during generation prevents publication and does not retry', async t => {
  const h = await giftFixture(t)
  const altered = giftHarness(h.db, { onGenerate: async () => {
    await h.db.execute("UPDATE gift_events SET claim_token='replacement',attempt_count=attempt_count+1 WHERE id=" + h.identity.eventId)
  } })
  await assert.rejects(altered.worker.process(h.identity), /claim_lost/)
  assert.equal(altered.calls.filter(c => c.name === 'provider').length, 1)
  assert.equal((await h.db.execute('SELECT count(*) AS n FROM generated_images')).rows[0].n, 0)
})
test('B1 disabled worker does not select a provider', async t => {
  const db = open(':memory:'); t.after(() => db.close()); initialize(db)
  const h = giftHarness(db, { disabled: true })
  await assert.rejects(h.worker.process({ userId: 'u', characterId: 1, eventId: 1 }), /gift_events_disabled/)
  assert.deepEqual(h.calls, [])
})

function storageHarness(options = {}) {
  const calls = []
  const raw = Buffer.from('synthetic JPEG bytes')
  const original = Buffer.from('synthetic encoded WebP original')
  const blur = Buffer.from('synthetic encoded WebP blur')
  const load = loader({
    'node:crypto': { randomUUID: () => 'synthetic' },
    sharp(input) {
      const entry = { name: 'sharp', input, steps: [] }; calls.push(entry)
      const chain = Object.fromEntries(['resize', 'blur', 'webp'].map(method => [method, (...args) => { entry.steps.push([method, ...args]); return chain }]))
      chain.toBuffer = async () => {
        if (options.conversionFailure) throw new Error('conversion failed')
        return input === raw ? original : blur
      }
      return chain
    },
    '@/lib/r2-upload': {
      async downloadImage(url, signal) { calls.push({ name: 'download', signal }); return { buffer: raw, contentType: 'image/jpeg' } },
      async uploadToR2(key, bytes, mime, signal) {
        calls.push({ name: 'upload', key, bytes, mime, signal })
        if (options.uploadFailure && key.startsWith('orig/')) throw new Error('upload failed')
        return 'https://images.invalid/' + key
      },
    },
  }, { NEXT_PUBLIC_R2_PUBLIC_URL: 'https://images.invalid/' })
  return { store: load('@/lib/image-storage').storeGeneratedImage, calls, raw, original, blur }
}
test('storage converts original before blur and uploads both as WebP with shared cancellation', async () => {
  for (const signal of [undefined, new AbortController().signal]) {
    const h = storageHarness()
    const result = await h.store('https://provider.invalid/image', signal)
    const transforms = h.calls.filter(c => c.name === 'sharp')
    assert.equal(transforms[0].input, h.raw)
    assert.deepEqual(JSON.parse(JSON.stringify(transforms[0].steps)), [['webp', { quality: 90 }]])
    assert.equal(transforms[1].input, h.original)
    const uploads = h.calls.filter(c => c.name === 'upload')
    assert.equal(uploads[0].bytes, h.original)
    assert.equal(uploads[1].bytes, h.blur)
    for (const upload of uploads) { assert.equal(upload.mime, 'image/webp'); assert.equal(upload.signal, signal) }
    assert.equal(result.imageUrl, 'https://images.invalid/orig/synthetic.webp')
  }
})
test('storage abort, conversion failure and partial upload cannot return success', async () => {
  const aborted = storageHarness()
  await assert.rejects(aborted.store('https://provider.invalid/image', AbortSignal.abort()))
  assert.deepEqual(aborted.calls, [])
  const conversion = storageHarness({ conversionFailure: true })
  await assert.rejects(conversion.store('https://provider.invalid/image'), /conversion failed/)
  assert.equal(conversion.calls.some(c => c.name === 'upload'), false)
  const upload = storageHarness({ uploadFailure: true })
  await assert.rejects(upload.store('https://provider.invalid/image', new AbortController().signal), /upload failed/)
  assert.equal(upload.calls.filter(c => c.name === 'upload').length, 2)
})

test('real sharp converts synthetic JPEG, PNG and WebP into matching WebP bytes/MIME, without R2 access', async () => {
  const sharp = require('sharp')
  for (const format of ['jpeg', 'png', 'webp']) {
    const input = await sharp({ create: { width: 48, height: 64, channels: 3, background: '#407080' } })[format]().toBuffer()
    const uploads = []
    const load = loader({ sharp, 'node:crypto': require('node:crypto'), '@/lib/r2-upload': {
      async downloadImage() { return { buffer: input, contentType: `image/${format}` } },
      async uploadToR2(key, bytes, mime) { uploads.push({ key, bytes, mime }); return key },
    } }, { NEXT_PUBLIC_R2_PUBLIC_URL: 'https://images.invalid' })
    await load('@/lib/image-storage').storeGeneratedImage('https://provider.invalid/image')
    assert.equal(uploads.length, 2)
    for (const upload of uploads) {
      assert.equal(upload.mime, 'image/webp')
      assert.equal((await sharp(upload.bytes).metadata()).format, 'webp')
    }
    const original = await sharp(uploads[0].bytes).metadata()
    const blurred = await sharp(uploads[1].bytes).metadata()
    assert.equal(original.width, 48)
    assert.equal(original.height, 64)
    assert.equal(blurred.width, 24)
    assert.equal(blurred.height, 35)
  }
})