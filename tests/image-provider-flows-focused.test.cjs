// Real backend modules, synthetic environment, in-memory SQLite and simulated HTTP/R2.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const { open, initialize } = require('./helpers/outfit-sqlite.cjs')
const { inertHttp, inertOperations } = require('./helpers/inventory-operations-stubs.cjs')
const root = path.resolve(__dirname, '..')
function loader(dependencies, env = {}, globals = {}) {
  const cache = new Map()
  return function load(name) {
    if(name==='@/lib/constants')return {...require('./helpers/character-catalog.cjs').constants,...dependencies[name]};
    if(name==='@/lib/character-catalog'||name==='./character-catalog')return require('./helpers/character-catalog.cjs')
    if (Object.hasOwn(dependencies, name)) return dependencies[name]
    if (name === '@/lib/photo-rights') return {photoRightsSchemaPresent:async()=>false,registerPublishedPhoto:async()=>{}}
    if(name === '@/lib/commercial-events'||name === '@/lib/commercial-runtime')return require('./helpers/commercial-disabled.cjs')
    // B1 transport fixtures have no commercial schema; production DB must never load here.
    if(name === '@/lib/turso')return {db:{}}
    if (cache.has(name)) return cache.get(name)
    assert.ok(name.startsWith('@/'), `Unexpected dependency ${name}`)
    const exports = {}
    cache.set(name, exports)
    const source = readFileSync(path.join(root, name.slice(2) + '.ts'), 'utf8')
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
      target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    } }).outputText, {
      exports, require: dep => {if(dep==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs');if(dep==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};return load(dep.startsWith('.') ? path.posix.normalize(path.posix.dirname(name) + '/' + dep) : dep)}, process: { env }, Buffer, URL, Error, AggregateError,
      Set, Map, WeakMap, Date, Math, AbortController, AbortSignal, setTimeout, clearTimeout,
      console: { log() {}, warn() {}, error() {} },
      fetch() { assert.fail('Network forbidden') }, ...globals,
    }, { filename: name })
    return exports
  }
}
const next = { NextResponse: { json: (body, init) => Response.json(body, init) } }
const stored = { r2Key: 'orig/test.webp', blurR2Key: 'blur/test.webp', imageUrl: 'https://images.invalid/orig/test.webp' }
// Photo tokens are consumed with one atomic DELETE through queryOne;
// fantasy passes keep their existing execute-based DELETE.
const consumptions = h => h.calls.filter(c => (c.name === 'queryOne' || c.name === 'execute') &&
  c.args[0].includes('DELETE FROM user_inventory')).length

function normal(options = {}) {
  const calls = []
  const inventory = new Map([
    ...(options.token ? [[11, 'photo_token']] : []),
    ...(options.pass ? [[12, 'fantasy_pass']] : []),
  ])
  const inventoryKeys = new Map([
    ...(options.token ? [[11, 'level_34']] : []),
    ...(options.pass ? [[12, 'level_5']] : []),
  ])
  const spy = (name, fn) => async (...args) => { calls.push({ name, args }); return fn(...args) }
  const dbQueries = {
    ensureUser: () => ({ language: 'es', gems: 100, purchased_gems: 100 }),
    getCharacter: () => options.missing ? null : (options.character || { gender: 'male', archetype: 'actor', character_name: 'Sol', equipped_outfit: null }),
    countUserMessages: () => 20,
    getActiveSubscription: () => {options.afterReservation?.(env);return options.vip ? { status: 'active' } : null},
    getSeenR2Indices: () => new Set(options.static ? [] : [1, 2, 3, 4]),
    getSpendState: () => null, getUserTopTags: () => [],
    getTurboUserTopTags: () => {
      if (options.preparationFailure) throw new Error('synthetic preparation failure')
      return options.preferences || []
    },
    getAvailableTurboPoolImage: () => {
      if (options.poolAbort) options.poolAbort.abort()
      if (options.poolFailure) throw new Error('synthetic pool failure')
      return options.turboPool ? { id: 3, r2_key: 'orig/turbo.webp', blur_r2_key: 'blur/turbo.webp', prompt_used: 'original' } : null
    },
    getAvailablePoolImage: () => options.pool ? { id: 3, r2_key: 'orig/pool.webp', blur_r2_key: 'blur/pool.webp' } : null,
    insertGemTransaction() {options.onDebit?.(env)}, updateSpendState() {}, markImageSeen() {},
    markPoolImageViewed() { if (options.markAbort) options.markAbort.abort() }, incrementPoolImageUse() {},
    insertImageGeneration() {}, insertMessage: () => ({ id: 91 }), saveContentTags() {},
  }
  const deps = {
    'next/server': next,
    '@/lib/inventory-operations': inertOperations(),
    '@/lib/inventory-operations-http': inertHttp(),
    '@/lib/db-queries': Object.fromEntries(Object.entries(dbQueries).map(([key, fn]) => [key, spy(key, fn)])),
    '@/lib/narrative-memory': {readMemory:async()=>null,readMemoryPrivacy:async()=>null,filterRecentMemory:(_s,rows)=>rows},
    '@/lib/constants': { MAX_GENERATIONS_PER_CONTEXT_PER_USER: 10, VIP_LIMITS: {},
      getCharacterFace: () => 'adult male', getCharacterImageUrl: () => 'https://images.invalid/male.webp' },
    '@/lib/levels': { getLevelFromMessages: () => ({ level: options.level || 3 }), getImageCost: () => 10,
      getFaceVisibility: () => options.visibility || 'full', getClothingLevel: () => 'clothed' },
    '@/lib/r2-upload': { r2Available: true, buildTagKey: () => 'tag' },
    '@/lib/image-provider-factory': { createImageProvider: spy('factory', async (settings,character) => {
      if(settings===undefined) await options.beforeFactory?.(inventory)
      if (options.configFailure) throw new Error('synthetic config failure')
      const providerId=options.provider||'runware',identity=providerId==='runware'?load('@/lib/image-generation-profile').resolveImageGenerationProfile(character):undefined
      return {providerId,modelId:identity?.profile.model??'synthetic-model',...(identity?{identityProfile:identity}:{}),capabilities:identity?{referenceImages:false,characterLora:true,architecture:'z_image_turbo'}:{referenceImages:true,characterLora:false,architecture:'seedream'},provider: {
        generate: spy('provider', request => {
          if (options.providerFailure) throw new Error('synthetic provider failure')
          assert.equal(request.referenceImageUrl, 'https://images.invalid/male.webp')
          assert.ok(settings.signal instanceof AbortSignal)
          return { imageUrl: 'https://provider.invalid/image' }
        }),
      } }
    }) },
    '@/lib/image-storage': { storeGeneratedImage: spy('storage', (url, signal, context, storageOptions) => {
      assert.equal(storageOptions?.providerId,options.turbo?'runware':options.provider||'runware')
      assert.equal(signal.aborted, false)
      if (options.downloadError) throw new Error(options.downloadError)
      if (options.storageFailure) throw new Error('synthetic storage failure')
      return options.privatePhotos ? {r2Key:'private-photos/v1/original/11111111-1111-4111-8111-111111111111.webp',
        blurR2Key:'private-photos/v1/preview/separate.webp',
        imageUrl:'/api/photos/content?photo_id=11111111-1111-4111-8111-111111111111&variant=original'} : stored
    }) },
    '@/lib/turso': {
      queryOne: spy('queryOne', (sql,args) => {
        if (sql.startsWith("SELECT id FROM user_inventory") && sql.includes("'photo_token'")) {const entry=[...inventory].filter(([,type])=>type==='photo_token').sort((a,b)=>a[0]-b[0])[0];return entry?{id:entry[0]}:null}
        if (sql.includes('SELECT prompt_tag')) return options.outfitPrompt ? { prompt_tag: options.outfitPrompt } : null
        if (sql.includes('DELETE FROM user_inventory') && sql.includes("item_type = 'photo_token'")) {
          assert.doesNotMatch(sql,/SELECT/i)
          assert.equal(args[1],'u')
          const entry = [...inventory].find(([id, type]) => id===args[0] && type === 'photo_token')
          if (!entry) return null
          inventory.delete(entry[0])
          return { id: entry[0], item_key: inventoryKeys.get(entry[0]) ?? null }
        }
        if (sql.includes("item_type = 'fantasy_pass'")) return options.pass ? { id: 12 } : null
        if (sql.includes('COUNT(*) AS c')) return { c: 2 }
        if (sql.includes('SELECT photo_tokens,')) return { photo_tokens: 2, photo_tokens_at: Math.floor(Date.now() / 1000) }
        if (sql.includes('UPDATE users SET purchased_gems')) return { purchased_gems: 90, gems: 90 }
        if (sql.includes('SELECT id FROM photo_offers')) return { id: 42 }
        assert.fail(`Unexpected queryOne ${sql}`)
      }),
      execute: spy('execute', (sql, args) => {
        if (options.cleanupFailure && sql.includes('DELETE FROM image_generations')) {
          throw new Error('synthetic cleanup failure')
        }
        if (sql.includes('DELETE FROM user_inventory')) assert.equal(inventory.delete(args[0]), true)
        if (sql.includes('INSERT INTO user_inventory')) {
          inventory.set(100 + inventory.size, sql.includes("'fantasy_pass'") ? 'fantasy_pass' : 'photo_token')
        }
        return { rowsAffected: options.limit && sql.includes('INSERT INTO image_generations') ? 0 : 1, lastInsertRowid: 55, rows: [] }
      }),
      query: spy('query', () => []),
    },
  }
  if(options.guardPool){
    deps['@/lib/commercial-events']={...require('./helpers/commercial-disabled.cjs'),
      commercialPhotoPoolEnabled:()=>true,
      beginPhotoPoolGeneration:spy('beginPhotoPoolGeneration',()=>({synthetic:true}))}
  }
  if (options.turbo) {
    delete deps['@/lib/image-provider-factory']
    deps['node:crypto'] = require('node:crypto')
    {
      const registry = loader({})('@/lib/character-image-profiles')
      deps['@/lib/character-image-profiles'] = { ...registry,
        CHARACTER_IMAGE_DELIVERY: { female_best_friends_gf: { deliveryEnabled: options.enabled===true } } }
    }
  }
  // Pool key construction is pure crypto, also imported by the legacy route.
  deps['node:crypto'] = require('node:crypto')
  if (options.mismatch) {
    const registry = deps['@/lib/character-image-profiles']
    deps['@/lib/image-provider-factory'] = { createImageProvider: spy('factory', () => ({
      providerId: 'runware', modelId: 'runware:z-image@turbo', capabilities:{referenceImages:true,characterLora:true,architecture:'z_image_turbo'},
      identityProfile: { mode: 'identity_lora', providerId: 'runware', characterKey: 'female_best_friends_gf',
        profile: { ...registry.CHARACTER_IMAGE_PROFILES.female_best_friends_gf, version: 99 } },
      provider: { generate() { assert.fail('Mismatched selection must not generate') } },
    })) }
  }
  if(options.privatePhotos){
    deps['@/lib/photo-r2']={privatePhotoStorageReady:()=>true}
    deps['@/lib/photo-catalog']={requirePhotoSchema:spy('photoSchema',()=>{}),linkPhotoDelivery:spy('photoGrant',()=>{})}
    // Complete 013 contract: private generation publishes through the canonical transaction hook, not the retired no-rights bridge.
    deps['@/lib/photo-rights']={photoRightsSchemaPresent:async()=>true,registerPublishedPhoto:async(_tx,input)=>{calls.push({name:'photoGrant',args:[input]})}}
    deps['@/lib/photo-pool-delivery']={findReusablePhoto:async()=>null}
    deps['@/lib/turso'].db={transaction:async()=>({execute:async q=>{assert(q.sql.includes('INSERT INTO conversation_history'));calls.push({name:'insertMessage',args:[{content:q.args[2]}]});return {rows:[{id:91}],rowsAffected:1}},commit:async()=>{},rollback:async()=>{}})}

  }
  deps['@/lib/turso'].db={...deps['@/lib/turso'].db,execute:spy('serverConversation',q=>{if(/sqlite_schema|sqlite_master/.test(q.sql))return {rows:[]};if(q.sql==='SELECT * FROM users WHERE telegram_id=?'){assert.deepEqual(Array.from(q.args),['u']);return {rows:[{conversation_style:options.photoStyle}]}}if(q.sql.startsWith('SELECT 1 AS active FROM subscriptions'))return {rows:options.vip?[{active:1}]:[]};assert.match(q.sql,/SELECT h.id,h.role,h.content(?:,c.gender,c.archetype)? FROM conversation_history/);assert.deepEqual(Array.from(q.args),['u',1]);const character=options.character??{gender:'male',archetype:'actor'};return {rows:[{id:1,role:'user',content:'sonrisa',gender:character.gender,archetype:character.archetype}]}})}
  const env = { IMAGE_PROVIDER:options.provider||'runware',CHARACTER_IMAGE_PROFILES_ENABLED:options.provider==='wiro'?'false':'true',CHARACTER_IMAGE_PROFILE_ALLOWLIST:'male_actor,female_model,female_best_friends_gf', IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED:options.restrictive, ...(options.privatePhotos?{PHOTO_PRIVATE_DELIVERY_ENABLED:'true'}:{}), NEXT_PUBLIC_R2_PUBLIC_URL: 'https://images.invalid',
    ...(options.turbo ? { IMAGE_PROVIDER: 'wiro', WIRO_API_KEY: 'synthetic', RUNWARE_API_KEY: 'synthetic',
      CHARACTER_IMAGE_PROFILES_ENABLED: 'true', CHARACTER_IMAGE_PROFILE_ALLOWLIST: 'female_best_friends_gf' } : {}),
  }
  const load = loader(deps, env, options.turbo ? { async fetch(url, settings) {
    assert.equal(url, 'https://api.runware.ai/v1')
    const payload = JSON.parse(settings.body)[0]
    calls.push({ name: 'http', args: [payload] })
    if (options.httpFailure) return new Response('', { status: 503 })
    return Response.json({ data: [{ taskType: 'imageInference', taskUUID: payload.taskUUID,
      imageURL: 'https://im.runware.ai/synthetic.webp' }] })
  } } : {})
  const post = load('@/app/api/generate-image/route').POST
  return { calls, inventory, env, post: (body = {}, auth = true, signal) => post(new Request('https://local.invalid/api', {
    method: 'POST', signal, headers: { 'content-type': 'application/json', ...(auth ? { 'x-telegram-id-validated': 'u' } : {}) },
    body: JSON.stringify({ character_id: 1, recent_messages: ['sonrisa'], ...body }),
  })) }
}

for (const [level, visibility] of [[1, 'hidden'], [2, 'hidden'], [3, 'partial'], [4, 'full'], [5, 'full']]) {
  test(`Turbo route level ${level}: disabled before consumption, HTTP or storage`, async () => {
    const h = normal({ turbo: true, level, visibility,
      character: { gender: 'female', archetype: 'best_friends_gf', character_name: 'Pilot', equipped_outfit: null } })
    const response = await h.post({ is_direct_request: true, identity: { mode: 'reference' },
      model: 'forged', lora: 'forged', description: 'fbgfchar sunset garden', recent_messages: ['sonrisa'] })
    assert.equal(response.status, 403)
    const http = h.calls.filter(c => c.name === 'http')
    assert.equal(http.length, 0)
    assert.equal(h.calls.some(c => ['provider', 'storage', 'insertMessage', 'saveContentTags'].includes(c.name)), false)
    assert.equal(h.calls.some(c => c.name === 'execute' && /INSERT INTO generated_images|INSERT OR IGNORE INTO photo_offers/.test(c.args[0])), false)
    assert.equal(h.calls.some(c => ['execute', 'insertGemTransaction', 'queryOne'].includes(c.name)), false)
  })
}

for (const provider of ['runware', 'wiro']) {
  test(`normal generated branch uses ${provider}, correct labels and bounded storage signal`, async () => {
    const h = normal({ provider })
    const response = await h.post({ is_direct_request: true, provider: 'forged',
      identity: { characterKey: 'female_forged', version: 99, mode: 'identity_lora' },
      RUNWARE_LORA_MODEL: 'forged' })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.provider, provider)
    assert.equal(body.model,provider==='runware'?'runware:z-image@turbo':'synthetic-model')
    const identity = h.calls.find(c => c.name === 'provider').args[0].identity
    if(provider==='runware'){const expected=require('./helpers/narrative-memory-harness.cjs').loader()('lib/character-image-profiles.ts').CHARACTER_IMAGE_PROFILES.male_actor;assert.deepEqual(JSON.parse(JSON.stringify(identity)),{characterKey:'male_actor',version:expected.version,mode:'identity_lora',referenceImageUrl:'https://images.invalid/male.webp',profile:JSON.parse(JSON.stringify(expected))})}else assert.deepEqual(JSON.parse(JSON.stringify(identity)),{characterKey:'male_actor',version:1,mode:'reference',referenceImageUrl:'https://images.invalid/male.webp'})
    assert.ok(Object.isFrozen(identity))
    assert.equal(h.calls.filter(c => c.name === 'factory').length,2)
    for (const name of ['provider','storage']) assert.equal(h.calls.filter(c => c.name === name).length, 1)
    const label = h.calls.find(c => c.name === 'execute' && c.args[0].startsWith('UPDATE image_generations SET model'))
    assert.equal(label.args[1][0],provider+':'+(provider==='runware'?'runware:z-image@turbo':'synthetic-model'))
    const settings = h.calls.filter(c => c.name === 'factory').at(-1).args[0]
    assert.ok(settings.deadlineAt <= Date.now() + 30000)
  })
}
for (const branch of ['static', 'pool']) {
  test(`${branch} branch never selects or invokes a provider or storage`, async () => {
    const h = normal({ [branch]: true,provider:'wiro' })
    const response = await h.post()
    assert.equal(response.status, 200)
    assert.equal((await response.json()).source, branch === 'static' ? 'r2_static' : 'pool')
    assert.equal(h.calls.some(c => ['factory', 'provider', 'storage'].includes(c.name)), false)
  })
}
for (const failure of ['providerFailure', 'storageFailure']) {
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
for (const resource of ['gems', 'vip', 'token', 'pass']) {
  test(`S32-02 cleanup failure preserves legacy ${resource} consumption and refund`, async () => {
    const h = normal({
      providerFailure: true,
      cleanupFailure: true,
      ...(resource === 'gems' ? {} : { [resource]: true }),
    })
    const body = resource === 'gems' ? { is_direct_request: true }
      : resource === 'pass' ? { is_fantasy_pass: true } : {}

    const response = await h.post(body)
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), {
      error: 'Error al generar la imagen',
    })
    assert.equal(h.calls.filter(c => c.name === 'provider').length, 1)
    assert.equal(h.calls.filter(c => c.name === 'storage').length, 0)

    const cleanup = h.calls.filter(c =>
      c.name === 'execute' &&
      c.args[0].includes('DELETE FROM image_generations'))
    assert.equal(cleanup.length, 1)

    const debits = h.calls.filter(c => {
      if (resource === 'gems') {
        return c.name === 'queryOne' &&
          c.args[0].includes('SET purchased_gems = purchased_gems -')
      }
      if (resource === 'vip') {
        return c.name === 'execute' &&
          c.args[0].includes('SET photo_tokens = photo_tokens - 1')
      }
      if (resource === 'token') {
        return c.name === 'queryOne' &&
          c.args[0].includes('DELETE FROM user_inventory') &&
          c.args[0].includes("item_type = 'photo_token'")
      }
      return c.name === 'execute' &&
        c.args[0].includes('DELETE FROM user_inventory') &&
        c.args[1][0] === 12
    })
    assert.equal(debits.length, 1)

    const refunds = h.calls.filter(c => {
      if (resource === 'gems') {
        return c.name === 'execute' &&
          c.args[0].includes('SET purchased_gems = purchased_gems +')
      }
      if (resource === 'vip') {
        return c.name === 'execute' &&
          c.args[0].includes('SET photo_tokens = photo_tokens + 1')
      }
      return c.name === 'execute' &&
        c.args[0].includes('INSERT INTO user_inventory') &&
        c.args[0].includes(
          resource === 'pass' ? "'fantasy_pass'" : "'photo_token'",
        )
    })
    assert.equal(refunds.length, 1)
    assert.ok(h.calls.indexOf(debits[0]) < h.calls.indexOf(cleanup[0]))
    assert.ok(h.calls.indexOf(cleanup[0]) < h.calls.indexOf(refunds[0]))

    const gemTransactions = h.calls.filter(c => c.name === 'insertGemTransaction')
    if (resource === 'gems') {
      assert.deepEqual([...debits[0].args[1]], [10, 10, 'u', 10])
      assert.deepEqual([...refunds[0].args[1]], [10, 10, 'u'])
      assert.deepEqual(
        gemTransactions.map(c => [c.args[0].transaction_type, c.args[0].amount]),
        [['image', -10], ['refund', 10]],
      )
    } else {
      assert.equal(gemTransactions.length, 0)
      assert.equal(h.calls.some(c =>
        c.name === 'queryOne' &&
        c.args[0].includes('SET purchased_gems = purchased_gems -')), false)
    }

    if (resource === 'vip') {
      assert.deepEqual([...debits[0].args[1]], ['u'])
      assert.deepEqual([...refunds[0].args[1]], ['u'])
    } else {
      assert.equal(h.calls.some(c =>
        c.name === 'execute' &&
        c.args[0].includes('SET photo_tokens = photo_tokens - 1')), false)
    }

    const itemRefunds = h.calls.filter(c =>
      c.name === 'execute' &&
      c.args[0].includes('INSERT INTO user_inventory'))
    assert.equal(itemRefunds.length, resource === 'token' || resource === 'pass' ? 1 : 0)

    if (resource === 'token' || resource === 'pass') {
      const type = resource === 'token' ? 'photo_token' : 'fantasy_pass'
      assert.deepEqual([...h.inventory.values()], [type])
      if (resource === 'token') {
        assert.deepEqual([...refunds[0].args[1]], ['u', 'level_34'])
      } else {
        assert.ok(refunds[0].args[0].includes("'level_5'"))
        assert.deepEqual([...refunds[0].args[1]], ['u'])
      }
    }
  })
}

test('authentication, suspended gift flag, ownership and context limit guard provider access', async () => {
  for (const [options, body, auth, status] of [[{}, {}, false, 401], [{}, { is_gift_photo: true }, true, 403],
    [{ missing: true }, {}, true, 404], [{ limit: true }, { is_direct_request: true }, true, 429]]) {
    const h = normal(options)
    assert.equal((await h.post(body, auth)).status, status)
    assert.equal(h.calls.some(c => ['provider', 'storage'].includes(c.name)), false)
    assert.equal(h.calls.filter(c=>c.name==='factory').length,options.limit?1:0)
  }
})
test('aborted normal request cannot start a generation and retains refund handling', async () => {
  const h = normal()
  assert.equal((await h.post({ is_direct_request: true }, true, AbortSignal.abort())).status, 500)
  assert.equal(h.calls.filter(c => c.name === 'factory').length,1)
  assert.equal(h.calls.filter(c => c.name === 'insertGemTransaction' && c.args[0].transaction_type === 'refund').length, 1)
})

test('retired review action returns 410 before all economic and provider dependencies', async () => {
  const h = normal()
  assert.equal((await h.post({ action: 'review_image_pilot', is_direct_request: true })).status, 410)
  assert.equal(h.calls.length, 0)
})

for (const item of ['token', 'pass']) {
  test(`Turbo preparation failure restores ${item} once without HTTP or publication`, async () => {
    const h = normal({ turbo: true, enabled: true, preparationFailure: true, [item]: true,
      character: { gender: 'female', archetype: 'best_friends_gf', equipped_outfit: null } })
    assert.equal((await h.post(item === 'pass' ? { is_fantasy_pass: true } : {})).status, 500)
    assert.equal(h.calls.filter(c => c.name === 'execute' && c.args[0].includes('INSERT INTO user_inventory') &&
      c.args[0].includes(`'${item === 'pass' ? 'fantasy_pass' : 'photo_token'}'`)).length, 1)
    assert.equal(consumptions(h), 1)
    assert.deepEqual([...h.inventory.values()], [item === 'pass' ? 'fantasy_pass' : 'photo_token'])
    assert.equal(h.calls.some(c => ['http', 'provider', 'storage', 'insertMessage'].includes(c.name)), false)
  })
}

for (const branch of ['static', 'pool']) {
  test(`authorized LoRA pilot excludes legacy ${branch} and generates Turbo`, async () => {
    const h = normal({ turbo: true, enabled: true, [branch]: true,
      character: { gender: 'female', archetype: 'best_friends_gf', equipped_outfit: null } })
    const response = await h.post()
    assert.equal(response.status, 200)
    assert.equal((await response.json()).source, 'generated')
    assert.equal(h.calls.filter(c => c.name === 'http').length, 1)
    assert.equal(h.calls.some(c => ['getAvailablePoolImage', 'markImageSeen'].includes(c.name)), false)
  })
}

const pilotCharacter = { gender: 'female', archetype: 'best_friends_gf', equipped_outfit: null }
for (const level of [1, 2, 3, 4, 5]) {
  test(`enabled synthetic pilot level ${level} persists exact submitted prompt and separate keys`, async () => {
    const h = normal({ turbo: true, enabled: true, level, character: pilotCharacter })
    const response = await h.post({ is_direct_request: true, model: 'forged', outfitPrompt: 'forged' })
    assert.equal(response.status, 200)
    const payload = h.calls.find(c => c.name === 'http').args[0]
    const insertion = h.calls.find(c => c.name === 'execute' && c.args[0].includes('INSERT INTO generated_images'))
    assert.equal(insertion.args[1][10], payload.positivePrompt)
    assert.match(insertion.args[1][0], /^turbo:v1:[a-f0-9]{64}$/)
    assert.equal(insertion.args[1][7], 'best_friends_gf_female')
    assert.equal(insertion.args[1][8], level)
    const reservation = h.calls.find(c => c.name === 'execute' && c.args[0].includes('INSERT INTO image_generations'))
    assert.equal(reservation.args[1][2], 'tag')
    assert.equal((payload.positivePrompt.match(/fbgfchar/g) || []).length, 1)
    assert.doesNotMatch(payload.positivePrompt, /forged|safe for work/)
    const tags = h.calls.find(c => c.name === 'saveContentTags')?.args[1] ?? []
    assert.ok(tags.every(tag => tag.startsWith('turbo:female_best_friends_gf:')))
  })
}
test('legacy natural requests bypass unclassified static photos and use server-side phone composition',async()=>{
  const h=normal({static:true,pool:true,provider:'wiro',photoStyle:'natural'})
  const response=await h.post({photoStyle:'immersive'})
  assert.equal(response.status,200)
  assert.equal((await response.json()).source,'generated')
  assert.match(h.calls.find(c=>c.name==='provider').args[0].prompt,/handheld smartphone/)
  assert.equal(h.calls.find(c=>c.name==='storage').args[2].metadata.photoStyle,'natural')
  assert.equal(h.calls.some(c=>['getAvailablePoolImage','markImageSeen'].includes(c.name)),false)
})

test('Turbo pool lookup and insertion share exact compatibility values; reuse does not add tags', async () => {
  const generated = normal({ turbo: true, enabled: true, character: pilotCharacter })
  assert.equal((await generated.post()).status, 200)
  const lookup = generated.calls.find(c => c.name === 'getAvailableTurboPoolImage').args
  const inserted = generated.calls.find(c => c.name === 'execute' && c.args[0].includes('INSERT INTO generated_images')).args[1]
  assert.deepEqual([inserted[0], inserted[7], inserted[8]], [lookup[0], lookup[2], lookup[3]])
  const reused = normal({ turbo: true, enabled: true, turboPool: true, pool: true, static: true, character: pilotCharacter })
  const response = await reused.post()
  assert.equal(response.status, 200)
  assert.equal((await response.json()).source, 'pool')
  assert.equal(reused.calls.some(c => ['http', 'storage', 'saveContentTags', 'getAvailablePoolImage', 'markImageSeen'].includes(c.name)), false)
})
for (const failure of ['preparationFailure', 'poolFailure', 'httpFailure', 'storageFailure']) {
  test(`Turbo ${failure} refunds once without fallback or publication`, async () => {
    const h = normal({ turbo: true, enabled: true, [failure]: true, character: pilotCharacter })
    assert.equal((await h.post({ is_direct_request: true })).status, 500)
    assert.equal(h.calls.filter(c => c.name === 'insertGemTransaction' && c.args[0].transaction_type === 'refund').length, 1)
    assert.equal(h.calls.some(c => c.name === 'insertMessage'), false)
    assert.equal(h.calls.some(c => c.name === 'execute' && c.args[0].includes('INSERT INTO generated_images')), false)
    assert.ok(h.calls.filter(c => c.name === 'http').length <= 1)
  })
}
test('cancellation during Turbo pool lookup never delivers or generates and compensates once', async () => {
  const controller = new AbortController()
  const h = normal({ turbo: true, enabled: true, turboPool: true, poolAbort: controller, character: pilotCharacter })
  assert.equal((await h.post({ is_direct_request: true }, true, controller.signal)).status, 500)
  assert.equal(h.calls.some(c => ['http', 'storage', 'insertMessage', 'saveContentTags'].includes(c.name)), false)
  assert.equal(h.calls.filter(c => c.name === 'insertGemTransaction' && c.args[0].transaction_type === 'refund').length, 1)
})
test('equipped Turbo outfit comes only from catalog and keeps its garment', async () => {
  const h = normal({ turbo: true, enabled: true, level: 4, character: { ...pilotCharacter, equipped_outfit: 'outfit_sheer_white' },
    outfitPrompt: 'white transparent dress with opaque intimate lining' })
  assert.equal((await h.post({ outfitPrompt: 'forged lingerie', is_direct_request: true })).status, 200)
  const prompt = h.calls.find(c => c.name === 'http').args[0].positivePrompt
  assert.match(prompt, /white transparent dress/)
  assert.doesNotMatch(prompt, /forged|wearing.*lingerie/)
})

for (const resource of ['token', 'pass']) {
  for (const failure of ['poolFailure', 'httpFailure', 'storageFailure']) {
    test(failure === 'poolFailure'
      ? `Turbo ${resource} bypasses pool lookup and consumes once without refund`
      : `Turbo ${failure} restores exactly one ${resource} with final inventory unchanged`, async () => {
      const h = normal({ turbo: true, enabled: true, [resource]: true, [failure]: true, character: pilotCharacter })
      // Both photo tokens and fantasy passes intentionally bypass the pool.
      const expectedSuccess = failure === 'poolFailure'
      const response = await h.post(resource === 'pass' ? { is_fantasy_pass: true } : {})
      assert.equal(response.status, expectedSuccess ? 200 : 500)
      if (expectedSuccess) {
        assert.equal((await response.json()).source, 'generated')
        assert.equal(h.calls.some(c =>
          ['getAvailableTurboPoolImage', 'getAvailablePoolImage'].includes(c.name)), false)
        assert.equal(consumptions(h), 1)
        assert.equal(h.calls.filter(c => c.name === 'http').length, 1)
        assert.equal(h.calls.filter(c => c.name === 'execute' &&
          c.args[0].includes('INSERT INTO user_inventory')).length, 0)
        assert.equal(h.inventory.size, 0)
      } else {
        assert.equal(consumptions(h), 1)
        assert.equal(h.calls.filter(c => c.name === 'execute' && c.args[0].includes('INSERT INTO user_inventory')).length, 1)
        assert.deepEqual([...h.inventory.values()], [resource === 'pass' ? 'fantasy_pass' : 'photo_token'])
        assert.equal(h.calls.some(c => ['insertMessage', 'saveContentTags'].includes(c.name)), false)
      }
    })
  }
}
test('cancelled pool bookkeeping cannot bypass compensation by marking poolHit too early', async () => {
  const controller = new AbortController()
  const h = normal({ turbo: true, enabled: true, turboPool: true, markAbort: controller, character: pilotCharacter })
  assert.equal((await h.post({ is_direct_request: true }, true, controller.signal)).status, 500)
  assert.equal(h.calls.some(c => ['http', 'storage', 'insertMessage'].includes(c.name)), false)
  assert.equal(h.calls.filter(c => c.name === 'insertGemTransaction' && c.args[0].transaction_type === 'refund').length, 1)
})
test('factory profile disagreement is compensated without generation', async () => {
  const h = normal({ turbo: true, enabled: true, mismatch: true, character: pilotCharacter })
  assert.equal((await h.post({ is_direct_request: true })).status, 500)
  assert.equal(h.calls.some(c => ['http', 'storage', 'insertMessage'].includes(c.name)), false)
  assert.equal(h.calls.filter(c => c.name === 'insertGemTransaction' && c.args[0].transaction_type === 'refund').length, 1)
})
test('real disabled pilot rejects tokens, passes, client activation and available legacy images before any write', async () => {
  for (const body of [{}, { is_fantasy_pass: true }, { deliveryEnabled: true }]) {
    const h = normal({ turbo: true, token: true, pass: true, static: true, pool: true, character: pilotCharacter })
    assert.equal((await h.post(body)).status, 403)
    assert.equal(h.calls.some(c => ['execute', 'queryOne', 'insertGemTransaction', 'http', 'storage'].includes(c.name)), false)
    assert.equal(h.inventory.size, 2)
  }
})

function giftHarness(db, options = {}) {
  const calls = []
  const deps = {
    'node:crypto': require('node:crypto'),
    '@/lib/constants': { getCharacterImageUrl: () => 'https://images.invalid/reference.webp' },
    '@/lib/image-provider-factory': { async createImageProvider(settings,character) {
      calls.push({ name: 'factory', settings })
      const providerId=options.provider||'runware',identity=providerId==='runware'?load('@/lib/image-generation-profile').resolveImageGenerationProfile(character):undefined
      return {providerId,modelId:identity?.profile.model??'synthetic-model',...(identity?{identityProfile:identity}:{}),capabilities:identity?{referenceImages:false,characterLora:true,architecture:'z_image_turbo'}:{referenceImages:true,characterLora:false,architecture:'seedream'},provider: {
        async generate(request) {
          calls.push({ name: 'provider', request })
          if (options.onGenerate) await options.onGenerate()
          if (options.failure) throw new Error('synthetic provider failure')
          return { imageUrl: 'https://provider.invalid/image' }
        },
      } }
    } },
    '@/lib/photo-r2': {privatePhotoStorageReady:()=>true,privatePhotoNamespace:()=> 'fixture/private'},
    '@/lib/photo-rights': {photoRightsSchemaPresent:async()=>true,registerPublishedPhoto:async()=>{}},
    '@/lib/image-storage': { async storeGeneratedImage(url, signal, context, storageOptions) {
      assert.equal(storageOptions?.providerId,options.provider||'runware')
      calls.push({ name: 'storage', signal })
      assert.equal(signal.aborted, false)
      if (options.storageFailure) throw new Error('synthetic storage failure')
      const id=storageOptions.identifiers.originalId,previewId=storageOptions.identifiers.previewId
      const r2Key='private-photos/v1/original/'+id+'.webp',blurR2Key='private-photos/v1/preview/'+previewId+'.webp'
      await storageOptions.onPrepared({key:r2Key,previewKey:blurR2Key,sha256:'a'.repeat(64),bytes:20,previewSha256:'b'.repeat(64),previewBytes:20,catalog:{id,characterKey:context.characterKey,category:'exclusive',reason:'server_generation_provenance',originalKey:r2Key,previewKey:blurR2Key,sha256:'a'.repeat(64),metadata:context.metadata}})
      return {r2Key,blurR2Key,imageUrl:'/api/photos/content?photo_id='+id+'&variant=original'}

    } },
  }

  const load = loader(deps, {GIFT_EVENTS_ENABLED:options.disabled?'false':'true',GIFT_PHOTO_OPERATIONS_ENABLED:'true',PHOTO_PRIVATE_DELIVERY_ENABLED:'true',NEXT_PUBLIC_ASSETS_BASE_URL:'https://images.invalid',IMAGE_PROVIDER:options.provider||'runware',CHARACTER_IMAGE_PROFILES_ENABLED:options.provider==='wiro'?'false':'true',CHARACTER_IMAGE_PROFILE_ALLOWLIST:'female_model,female_best_friends_gf'})
  return { calls, core: load('@/lib/gift-events').createGiftEventService(db, {
    assertAssignmentReady:async()=>{},env: { GIFT_EVENTS_ENABLED: 'true' }, generate: async () => { throw new Error('Fixture must use real worker') },
  }),
    worker: load('@/lib/gift-photo-worker').createGiftPhotoWorker(db, { deadlineAt: Date.now() + 10000 }) }
}
async function giftFixture(t, options = {}) {
  const db = open(':memory:')
  t.after(() => db.close())
  initialize(db)
  for(const [table,file]of [['chat_operations','018_chat_operations.sql'],['narrative_memories','029_narrative_memory.sql'],['visual_context_states','031_visual_context.sql']])if(!db.native.prepare('SELECT 1 FROM sqlite_schema WHERE name=?').get(table))db.native.exec(readFileSync(path.join(root,'migrations',file),'utf8'))
  db.native.exec(readFileSync(path.join(root,'migrations/024_gift_photo_operation_details.sql'),'utf8'))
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
    assert.deepEqual(h.calls.map(c => c.name), ['factory','factory','provider','storage'])
    assert.equal(h.calls.find(c=>c.name==='provider').request.level,1)
    assert.match(h.calls.find(c=>c.name==='provider').request.prompt,/Maximum content: SFW/);assert.match(h.calls.find(c=>c.name==='provider').request.prompt,/opaque/)
    assert.equal((await h.db.execute('SELECT count(*) AS n FROM user_inventory')).rows[0].n, 0)
    assert.equal((await h.db.execute('SELECT count(*) AS n FROM generated_images')).rows[0].n, 1)
  })
}
for (const failure of ['failure', 'storageFailure']) {
  test(`B1 ${failure}: persisted failure, no finalize, no automatic retry or inventory mutation`, async t => {
    const h = await giftFixture(t, { [failure]: true })
    await assert.rejects(h.worker.process(h.identity), /synthetic/)
    assert.equal(h.calls.filter(c => c.name === 'provider').length, 1)
    assert.equal((await h.db.execute('SELECT photo_status FROM gift_events')).rows[0].photo_status,'generating')
    assert.ok((await h.db.execute('SELECT review_reason FROM gift_photo_operation_details')).rows[0].review_reason)
    assert.equal((await h.db.execute('SELECT count(*) AS n FROM generated_images')).rows[0].n, 0)
    assert.equal((await h.db.execute('SELECT count(*) AS n FROM user_inventory')).rows[0].n, 0)
  })
}
test('B1 active lease returns busy without another provider selection',async t=>{let release,entered;const waiting=new Promise(r=>release=r),started=new Promise(r=>entered=r);const h=await giftFixture(t,{onGenerate:async()=>{entered();await waiting}});const processing=h.worker.process(h.identity);await started;const before=h.calls.length;try{assert.equal((await h.worker.process(h.identity)).kind,'busy');assert.equal(h.calls.length,before)}finally{release()}assert.equal((await processing).kind,'ready')})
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
    h.db.native.function('unixepoch',()=>Math.floor(Date.now()/1000)+1000)
  } })
  await assert.rejects(altered.worker.process(h.identity), /claim_lost/)
  assert.equal(altered.calls.filter(c => c.name === 'provider').length, 1)
  assert.equal((await h.db.execute('SELECT count(*) AS n FROM generated_images')).rows[0].n, 0)
})
test('B1 disabled worker does not select a provider for an unstarted gift',async t=>{const h=await giftFixture(t);const disabled=giftHarness(h.db,{disabled:true});await assert.rejects(disabled.worker.process(h.identity),/gift_photo_operations_disabled/);assert.deepEqual(disabled.calls,[])})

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

for(const direct of [false,true])test('commercial stage 1 private generated result uses internal references and correct access linkage direct='+direct,async()=>{
 const h=normal({privatePhotos:true}),r=await h.post({photo_protocol:1,is_direct_request:direct}),data=await r.json()
 assert.equal(r.status,200)
 assert.equal(data.is_locked,!direct)
 const reference=direct?data.image_url:data.blur_url
 assert.match(reference,/^\/api\/photos\/content\?photo_id=/)
 assert.equal(reference.endsWith(direct?'variant=original':'variant=preview'),true)
 assert(!JSON.stringify(data).includes('private-photos/'))
 const grant=h.calls.find(c=>c.name==='photoGrant');assert(grant);assert.equal(grant.args[0].unlocked,direct)
 const message=h.calls.find(c=>c.name==='insertMessage');assert(message);assert(!message.args[0].content.includes('https://images.invalid'))
 assert.equal(h.calls.filter(c=>c.name==='provider').length,1)
 assert.equal(h.calls.filter(c=>c.name==='storage').length,1)
})
test('commercial stage 1 gift private publication and ready replay preserve B1 schema and do not regenerate',async t=>{
 const h=await giftFixture(t,{privatePhotos:true})
 const result=await h.worker.process(h.identity);assert.equal(result.kind,'ready')
 const message=h.db.native.prepare("SELECT content FROM conversation_history WHERE id=(SELECT photo_message_id FROM gift_events WHERE id=1)").get()
 assert.match(message.content,/\/api\/photos\/content\?photo_id=/)
 const before=h.calls.filter(c=>c.name==='storage').length
 assert.equal((await h.worker.process(h.identity)).kind,'ready')
 assert.equal(h.calls.filter(c=>c.name==='storage').length,before)
})

test('A2.1 invalid configuration is rejected before any economic movement',async()=>{
 const h=normal({configFailure:true})
 assert.equal((await h.post({is_direct_request:true})).status,503)
 assert.equal(h.calls.filter(c=>c.name==='insertGemTransaction').length,0)
 assert.equal(consumptions(h),0)
 assert.equal(h.calls.some(c=>['provider','storage'].includes(c.name)),false)
})
for(const resource of ['gems','vip','token','pass'])test('A2.1 restricted Wiro denies before consumption: '+resource,async()=>{
 const h=normal({provider:'wiro',restrictive:'true',...(resource==='gems'?{}:{[resource]:true})})
 const body=resource==='gems'?{is_direct_request:true}:resource==='pass'?{is_fantasy_pass:true}:{}
 const response=await h.post(body)
 assert.equal(response.status,503);assert.equal((await response.json()).error,'image_provider_new_generation_denied')
 assert.equal(consumptions(h),0)
 assert.equal(h.calls.filter(c=>c.name==='insertGemTransaction').length,0)
 assert.equal(h.calls.some(c=>c.name==='execute'&&/UPDATE users|INSERT INTO image_generations/.test(c.args[0])),false)
 assert.equal(h.calls.some(c=>['provider','storage','insertMessage'].includes(c.name)),false)
 if(resource==='token'||resource==='pass')assert.deepEqual([...h.inventory.values()],[resource==='token'?'photo_token':'fantasy_pass'])
})
for(const branch of ['static','pool'])test('A2.1 restricted Wiro leaves existing '+branch+' available without admission',async()=>{
 const h=normal({provider:'wiro',restrictive:'true',[branch]:true})
 const response=await h.post();assert.equal(response.status,200)
 assert.equal((await response.json()).source,branch==='static'?'r2_static':'pool')
 assert.equal(h.calls.some(c=>['factory','provider','storage'].includes(c.name)),false)
})
test('A2.1 restriction enabled after gem debit revalidates before external start and compensates once',async()=>{
 const h=normal({provider:'wiro',restrictive:'false',onDebit:env=>{env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED='true'}})
 assert.equal((await h.post({is_direct_request:true})).status,500)
 assert.equal(h.calls.filter(c=>c.name==='factory').length,2)
 assert.equal(h.calls.filter(c=>c.name==='provider').length,0)
 assert.deepEqual(h.calls.filter(c=>c.name==='insertGemTransaction').map(c=>c.args[0].amount),[-10,10])
})
test('A2.1 provider change after token consumption never falls back or regenerates',async()=>{
 const options={provider:'runware',token:true};options.afterReservation=()=>{options.provider='wiro'}
 const h=normal(options)
 assert.equal((await h.post()).status,500)
 assert.equal(h.calls.filter(c=>c.name==='factory').length,2)
 assert.equal(h.calls.filter(c=>c.name==='provider').length,0)
 assert.equal(consumptions(h),1);assert.deepEqual([...h.inventory.values()],['photo_token'])
 assert.equal(h.calls.filter(c=>c.name==='execute'&&c.args[0].includes('INSERT INTO user_inventory')).length,1)
})
test('A2.1 restricted Runware uses the revalidated instance without a third selection',async()=>{
 const h=normal({provider:'runware',restrictive:'true'})
 assert.equal((await h.post({is_direct_request:true})).status,200)
 const construction=h.calls.filter(c=>c.name==='factory');assert.equal(construction.length,2)
 const invocation=h.calls.findIndex(c=>c.name==='provider');assert(h.calls.indexOf(construction[1])<invocation)
 assert.equal(h.calls.slice(invocation).filter(c=>c.name==='factory').length,0)
 assert.deepEqual(h.calls.filter(c=>c.name==='insertGemTransaction').map(c=>c.args[0].amount),[-10])
})


test('A2.1 lost legacy token candidate never consumes a replacement or changes funding',async()=>{
 const h=normal({token:true,beforeFactory:inventory=>{inventory.delete(11);inventory.set(22,'photo_token')}})
 const response=await h.post();assert.equal(response.status,409)
 assert.equal((await response.json()).error,'inventory_selection_changed')
 assert.deepEqual([...h.inventory.entries()],[[22,'photo_token']])
 assert.equal(h.calls.filter(c=>c.name==='insertGemTransaction').length,0)
 assert.equal(h.calls.filter(c=>c.name==='provider').length,0)
})
test('A2.1 concurrent legacy requests for the last token admit one delivery without funding fallback',async()=>{
 let arrived=0,release;const gate=new Promise(resolve=>{release=resolve})
 const h=normal({token:true,beforeFactory:async()=>{if(++arrived===2)release();await gate}})
 const replies=await Promise.all([h.post(),h.post()])
 assert.deepEqual(replies.map(r=>r.status).sort(),[200,409])
 assert.equal(h.inventory.size,0);assert.equal(h.calls.filter(c=>c.name==='provider').length,1)
 assert.equal(h.calls.filter(c=>c.name==='insertGemTransaction').length,0)
})


test('A2.1 legacy DELETE consumes exactly the admitted candidate without selecting again',async()=>{
 const h=normal({token:true,beforeFactory:inventory=>{inventory.set(5,'photo_token')}})
 const response=await h.post();assert.equal(response.status,200)
 const deletion=h.calls.find(c=>c.name==='queryOne'&&c.args[0].includes('DELETE FROM user_inventory'))
 assert.doesNotMatch(deletion.args[0],/SELECT/i)
 assert.match(deletion.args[0],/WHERE id = \? AND user_id = \? AND item_type = 'photo_token'/)
 assert.deepEqual([...deletion.args[1]],[11,'u'])
 assert.deepEqual([...h.inventory.entries()],[[5,'photo_token']])
 assert.equal(h.calls.filter(c=>c.name==='provider').length,1)
 assert.equal(h.calls.filter(c=>c.name==='insertGemTransaction').length,0)
})


for(const code of ['runware_download_dns_target_denied','runware_download_tls','runware_download_too_large','runware_download_timeout'])test('A3 legacy '+code+' preserves existing refund boundary without retry',async()=>{
 const h=normal({provider:'runware',downloadError:code}),response=await h.post({is_direct_request:true,providerId:'wiro',provider:'wiro'})
 assert.equal(response.status,500);assert.equal(h.calls.filter(c=>c.name==='provider').length,1);assert.equal(h.calls.filter(c=>c.name==='storage').length,1)
 assert.equal(h.calls.find(c=>c.name==='storage').args[3].providerId,'runware')
 assert.equal(h.calls.filter(c=>c.name==='insertGemTransaction'&&c.args[0].transaction_type==='refund').length,1)
})

// Authorization rejection is distinct from configuration failure; neither may consume.
test('denied private pilot creates no pool ticket or economic/provider effect',async()=>{
 const h=normal({turbo:true,privatePhotos:true,guardPool:true,token:true,pass:true,character:pilotCharacter})
 const r=await h.post({photo_protocol:1})
 assert.equal(r.status,403);assert.equal((await r.json()).error,'turbo_delivery_disabled')
 assert.equal(h.calls.some(c=>['beginPhotoPoolGeneration','execute','queryOne','insertGemTransaction','http','storage','provider'].includes(c.name)),false)
 assert.equal(h.inventory.size,2)
})
test('invalid profile configuration remains HTTP 500 rather than authorization 403',async()=>{
 const h=normal({turbo:true,character:pilotCharacter});h.env.CHARACTER_IMAGE_PROFILES_ENABLED='invalid'
 assert.equal((await h.post({is_direct_request:true})).status,500)
 assert.equal(h.calls.some(c=>['execute','insertGemTransaction','http','storage','provider'].includes(c.name)),false)
})

for(const turbo of [false,true]){
 test('L3 intimate outfit rejects before consumption or provider; turbo='+turbo,async()=>{
  const h=normal({turbo,enabled:true,level:3,character:{gender:'female',archetype:'best_friends_gf',equipped_outfit:'outfit_red_lace'},outfitPrompt:'red lace lingerie with opaque intimate panels'})
  const res=await h.post({is_direct_request:true}),body=await res.json()
  assert.equal(res.status,409,JSON.stringify(body))
  assert.equal(body.error,'image_outfit_level_incompatible')
  assert.equal(h.calls.some(c=>['http','provider','storage','insertGemTransaction','consumeVipPhotoToken','consumePhotoToken','insertImageGeneration'].includes(c.name)),false)
  assert.equal(h.calls.some(c=>c.name==='queryOne'&&/UPDATE users SET purchased_gems/.test(c.args[0])),false)
  assert.equal(h.calls.some(c=>c.name==='execute'&&/DELETE FROM user_inventory/.test(c.args[0])),false)
 })
}

test('Corrective legacy token late outfit error restores its original key once',async()=>{
 const h=normal({token:true,afterReservation(){throw new Error('image_outfit_level_incompatible')}})
 const response=await h.post({is_direct_request:true})
 assert.equal(response.status,500)
 const refunds=h.calls.filter(c=>c.name==='execute'&&/INSERT INTO user_inventory/.test(c.args[0]))
 assert.equal(refunds.length,1);assert.equal(refunds[0].args[1][1],'level_34')
 assert.equal(h.calls.filter(c=>c.name==='queryOne'&&/DELETE FROM user_inventory/.test(c.args[0])).length,1)
 assert.equal(h.inventory.size,1)
 assert.equal(h.calls.some(c=>['http','provider','storage'].includes(c.name)),false)
})
