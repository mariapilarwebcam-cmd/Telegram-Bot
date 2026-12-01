// Real modules transpiled in an isolated VM: synthetic env and HTTP, never .env or providers.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const MODEL = 'runware:z-image@turbo'
const RETIRED_MODEL = 'civitai:101055@128078'
const CHARACTER = { gender: 'male', archetype: 'actor' }
const IMAGE = 'https://im.runware.ai/image/synthetic.webp'
const REFERENCE = 'https://images.example.invalid/characters/male.webp'
const request = { prompt: 'Adult male character wearing a blue outfit', referenceImageUrl: REFERENCE, level: 1 }

function harness(overrides = {}, respond) {
  const env = {
    RUNWARE_API_KEY: 'synthetic-key', RUNWARE_MODEL: RETIRED_MODEL,
    CHARACTER_IMAGE_PROFILES_ENABLED: 'true', CHARACTER_IMAGE_PROFILE_ALLOWLIST: 'male_actor,female_model',
    NEXT_PUBLIC_ASSETS_BASE_URL: 'https://images.example.invalid/characters', ...overrides,
  }
  const calls = []
  const imports = []
  const cache = new Map()
  const wiro = { generate: async () => { throw new Error('synthetic_wiro_failure') } }
  function load(name) {
  if(name==='@/lib/constants')return require('./helpers/character-catalog.cjs').constants;

    assert.ok(name.startsWith('@/lib/'), `Unexpected dependency: ${name}`)
    imports.push(name)
    if (name === '@/lib/wiro-image-provider') return {
      wiroImageProvider: wiro,
      createWiroImageProvider(options) { calls.push({ wiroOptions: options }); return wiro },
    }
    if (cache.has(name)) return cache.get(name)
    const source = readFileSync(path.join(root, `${name.slice(2)}.ts`), 'utf8')
    const exports = {}
    cache.set(name, exports)
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
      target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS,
    } }).outputText, {
      exports, require: dep => dep === 'node:crypto' ? require('node:crypto') : load(dep.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(name), dep)) : dep),
      process: { env }, URL, Buffer, Error, AbortController, AbortSignal, Date, setTimeout, clearTimeout,
      console: { log() { assert.fail('Logging forbidden') }, error() { assert.fail('Logging forbidden') } },
      async fetch(url, options) {
        assert.equal(url, 'https://api.runware.ai/v1')
        const payload = JSON.parse(options.body)[0]
        calls.push({ url, options, payload })
        if (respond) return respond(payload, options)
        return Response.json({ data: [{ taskType: 'imageInference', taskUUID: payload.taskUUID, imageURL: IMAGE }] })
      },
    }, { filename: name })
    return exports
  }
  return { load, calls, imports, env, wiro }
}

// Supply only the trusted identity. The real Turbo adapter validates and constructs HTTP requests.
function requestFor(selected, changes = {}) {
  const { characterKey, profile } = selected.identityProfile
  const input = { ...request, ...changes }
  return { ...input, identity: { mode: 'identity_lora', characterKey, version: profile.version,
    profile, referenceImageUrl: input.referenceImageUrl } }
}

test('default factory selects authorized Turbo lazily, snapshots configuration, and returns model metadata', async () => {
  const h = harness()
  const { createImageProvider } = h.load('@/lib/image-provider-factory')
  assert.equal(h.calls.length, 0)
  await assert.rejects(createImageProvider(), { message: 'runware_turbo_profile_required' })
  const selected = await createImageProvider(undefined, CHARACTER)
  assert.equal(selected.providerId, 'runware')
  assert.equal(selected.modelId, MODEL)
  assert.equal(selected.capabilities.architecture, 'z_image_turbo')
  assert.equal(selected.capabilities.characterLora, true)
  assert.equal(selected.capabilities.referenceImages, false)
  assert.ok(Object.isFrozen(selected.capabilities))
  assert.equal(h.calls.length, 0)
  assert.ok(!h.imports.includes('@/lib/wiro-image-provider'))
  assert.ok(!h.imports.includes('@/lib/runware-image-provider'))
  h.env.RUNWARE_API_KEY = 'changed'
  const input = requestFor(selected)
  assert.equal((await selected.provider.generate(input)).imageUrl, IMAGE)
  const { payload, options } = h.calls[0]
  assert.equal(options.headers.Authorization, 'Bearer synthetic-key')
  assert.equal(options.redirect, 'error')
  assert.equal(options.cache, 'no-store')
  assert.deepEqual(payload, {
    model: MODEL, positivePrompt: input.prompt, width: 768, height: 1024, steps: 8, CFGScale: 1,
    lora: [{ model: selected.identityProfile.profile.identity.model, weight: 1 }],
    taskType: 'imageInference', taskUUID: payload.taskUUID, numberResults: 1,
    deliveryMethod: 'sync', outputType: 'URL', outputFormat: 'WEBP',
  })
  assert.match(payload.taskUUID, /^[0-9a-f-]{36}$/)
  for (const key of ['inputs', 'ipAdapters', 'seedImage', 'strength', 'negativePrompt']) assert.equal(payload[key], undefined)
  assert(!JSON.stringify(payload).includes(REFERENCE))
})

test('female identities and all valid levels retain the admitted text-plus-LoRA provider contract', async () => {
  const h = harness()
  const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, { gender: 'female', archetype: 'model' })
  for (let level = 1; level <= 5; level++) {
    const input = requestFor(selected, { level, referenceImageUrl: REFERENCE.replace('male.webp', 'female.webp') })
    assert.equal((await selected.provider.generate(input)).imageUrl, IMAGE)
    const payload = h.calls.at(-1).payload
    assert.equal(payload.model, MODEL)
    assert.deepEqual(payload.lora, [{ model: selected.identityProfile.profile.identity.model, weight: 1 }])
    assert.equal(payload.inputs, undefined)
    assert.equal(payload.ipAdapters, undefined)
    assert(!JSON.stringify(payload).includes(input.referenceImageUrl))
  }
  assert.equal(h.calls.length, 5)
  assert.equal(new Set(h.calls.map(c => c.payload.taskUUID)).size, 5)
})

// Retired model/adapter knobs cannot authorize SDXL, a combined reference or a different identity.
for (const [overrides, kind, message] of [
  [{ IMAGE_PROVIDER: 'invalid' }, 'factory', 'image_provider_invalid'],
  [{ IMAGE_PROVIDER: '' }, 'factory', 'image_provider_invalid'],
  [{ RUNWARE_API_KEY: '' }, 'factory', 'runware_api_key_missing_or_invalid'],
  [{ RUNWARE_MODEL: '' }, 'model', 'runware_model_not_reviewed'],
  [{ RUNWARE_MODEL: 'stability:sdxl@1' }, 'model', 'runware_model_not_reviewed'],
  [{ RUNWARE_MODEL: 'runware:100@1' }, 'model', 'runware_model_not_reviewed'],
  [{ RUNWARE_IP_ADAPTER_MODEL: 'runware:55@8' }, 'adapter', 'runware_model_not_reviewed'],
  [{ RUNWARE_LORA_MODEL: 'taboorealm:10011@1' }, 'identity', 'character_image_identity_invalid'],
  [{ NEXT_PUBLIC_ASSETS_BASE_URL: 'http://127.0.0.1' }, 'reference', 'runware_reference_snapshot_changed'],
]) {
  test(`configuration rejects before HTTP: ${message} ${JSON.stringify(overrides)}`, async () => {
    const h = harness(overrides)
    if (kind === 'factory') {
      await assert.rejects(h.load('@/lib/image-provider-factory').createImageProvider(undefined, CHARACTER), { message })
    } else if (kind === 'model' || kind === 'adapter') {
      const api = h.load('@/lib/runware')
      assert.throws(() => api.createRunwareClient(undefined, h.env), { message: 'runware_sdxl_retired' })
      const inference = api.createRunwareInference(undefined, h.env)
      await assert.rejects(inference(kind === 'model' ? { model: h.env.RUNWARE_MODEL } : {
        model: MODEL, ipAdapters: [{ model: h.env.RUNWARE_IP_ADAPTER_MODEL }],
      }), { message })
    } else {
      const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, CHARACTER)
      const input = requestFor(selected)
      if (kind === 'identity') {
        await assert.rejects(selected.provider.generate({ ...input, identity: { ...input.identity,
          profile: { ...input.identity.profile, identity: { ...input.identity.profile.identity, model: h.env.RUNWARE_LORA_MODEL } },
        } }), { message })
      } else {
        assert.throws(() => h.load('@/lib/runware').createRunwareClient(undefined, h.env), { message: 'runware_sdxl_retired' })
        await assert.rejects(selected.provider.generate({ ...input, referenceContract: { source: h.env.NEXT_PUBLIC_ASSETS_BASE_URL } }), { message })
      }
    }
    assert.equal(h.calls.length, 0)
    assert.ok(!h.imports.includes('@/lib/wiro-image-provider'))
  })
}

for (const referenceImageUrl of [
  'https://evil.invalid/characters/a.webp', 'https://images.example.invalid/characters2/a.webp',
  'http://images.example.invalid/characters/a.webp', 'https://images.example.invalid/characters/../a.webp',
  'https://user:pass@images.example.invalid/characters/a.webp', 'https://images.example.invalid/characters/',
  'https://images.example.invalid/characters/%2fsecret',
]) {
  test(`retired reference channel rejects before HTTP: ${referenceImageUrl}`, async () => {
    const h = harness()
    assert.throws(() => h.load('@/lib/runware').createRunwareClient(undefined, h.env), { message: 'runware_sdxl_retired' })
    const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, CHARACTER)
    await assert.rejects(selected.provider.generate({ ...requestFor(selected, { referenceImageUrl }),
      referenceContract: { source: referenceImageUrl },
    }), { message: 'runware_reference_snapshot_changed' })
    assert.equal(h.calls.length, 0)
  })
}

test('invalid prompt/level and already aborted/expired requests never send HTTP', async () => {
  const h = harness()
  const factory = h.load('@/lib/image-provider-factory')
  const selected = await factory.createImageProvider(undefined, CHARACTER)
  for (const [prompt, level] of [['x', 1], ['x'.repeat(10001), 1], [request.prompt, 0], [request.prompt, 1.5]]) {
    await assert.rejects(selected.provider.generate(requestFor(selected, { prompt, level })), { message: 'runware_invalid_request' })
  }
  for (const options of [{ deadlineAt: Date.now() - 1 }, { signal: AbortSignal.abort() }]) {
    const bounded = await factory.createImageProvider(options, CHARACTER)
    await assert.rejects(bounded.provider.generate(requestFor(bounded)), { message: 'operation_deadline_exceeded' })
  }
  await assert.rejects(factory.createImageProvider({ deadlineAt: NaN }, CHARACTER), { message: 'invalid_operation_deadline' })
  assert.equal(h.calls.length, 0)
})

const invalidResponses = [
  ['HTTP failure', () => new Response('secret upstream details', { status: 429 }), 'runware_http_error'],
  ['non JSON', () => new Response('secret'), 'runware_invalid_response'],
  ['oversize', () => new Response('x'.repeat(65537)), 'runware_response_too_large'],
  ['errors', () => Response.json({ errors: [{ message: 'secret' }] }), 'runware_provider_error'],
  ['singular error', () => Response.json({ error: 'secret' }), 'runware_provider_error'],
  ['missing data', () => Response.json({}), 'runware_invalid_response'],
  ['async acknowledgment', p => Response.json({ data: [{ taskUUID: p.taskUUID, status: 'processing' }] }), 'runware_invalid_response'],
  ['wrong task', () => Response.json({ data: [{ taskType: 'imageInference', taskUUID: 'other', imageURL: IMAGE }] }), 'runware_invalid_response'],
  ['multiple outputs', p => Response.json({ data: [p, p] }), 'runware_invalid_response'],
  ['unsafe', p => Response.json({ data: [{ ...p, imageURL: IMAGE, NSFWContent: true }] }), 'runware_unsafe_output'],
  ['untrusted output', p => Response.json({ data: [{ ...p, imageURL: 'https://evil.invalid/a.webp' }] }), 'runware_invalid_output_url'],
  ['non HTTPS', p => Response.json({ data: [{ ...p, imageURL: 'http://im.runware.ai/a.webp' }] }), 'runware_invalid_url'],
  ['transport', () => { throw new Error('secret key and upstream details') }, 'runware_transport_error'],
]
for (const [name, respond, message] of invalidResponses) {
  test(`single attempt, controlled error and no fallback: ${name}`, async () => {
    const h = harness({}, respond)
    const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, CHARACTER)
    await assert.rejects(selected.provider.generate(requestFor(selected)), { message })
    assert.equal(h.calls.length, 1)
    assert.ok(!h.imports.includes('@/lib/wiro-image-provider'))
  })
}

test('deadline and parent abort propagate to the mocked HTTP request, without retry', async () => {
  for (const useParent of [false, true]) {
    const controller = new AbortController()
    const h = harness({}, (_payload, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }))
    const factory = h.load('@/lib/image-provider-factory')
    // Compile the real module graph before measuring the transport deadline.
    await factory.createImageProvider(undefined, CHARACTER)
    const selected = await factory.createImageProvider({
      deadlineAt: Date.now() + (useParent ? 1000 : 40), signal: controller.signal,
    }, CHARACTER)
    const pending = selected.provider.generate(requestFor(selected))
    if (useParent) controller.abort()
    await assert.rejects(pending, { message: 'operation_deadline_exceeded' })
    assert.equal(h.calls.length, 1)
    assert.equal(h.calls[0].options.signal.aborted, true)
  }
})

test('explicit Wiro selection preserves legacy adapter and bounded options without importing Runware', async () => {
  const h = harness({ IMAGE_PROVIDER: 'wiro', WIRO_API_KEY: 'synthetic-wiro-key', RUNWARE_API_KEY: '' })
  const { createImageProvider } = h.load('@/lib/image-provider-factory')
  const legacy = await createImageProvider()
  assert.equal(legacy.provider, h.wiro)
  assert.equal(legacy.providerId, 'wiro')
  assert.equal(legacy.modelId, 'bytedance/seedream-v4-5-uncensored')
  assert.equal(legacy.capabilities.architecture, 'seedream')
  assert.equal(legacy.capabilities.referenceImages, true)
  assert.equal(legacy.capabilities.characterLora, false)
  assert.equal(h.calls.length, 0)
  const signal = new AbortController().signal
  const deadlineAt = Date.now() + 10000
  await createImageProvider({ signal, deadlineAt })
  assert.equal(h.calls[0].wiroOptions.signal, signal)
  assert.equal(h.calls[0].wiroOptions.deadlineAt, deadlineAt)
  assert.equal(h.calls[0].wiroOptions.startTimeoutMs, 15000)
  assert.equal(h.calls[0].wiroOptions.waitTimeoutMs, 90000)
  assert.ok(!h.imports.includes('@/lib/runware'))
  await assert.rejects(legacy.provider.generate(request), /synthetic_wiro_failure/)
})

test('Wiro requires its own credential and invalid factory deadlines fail before imports', async () => {
  const h = harness({ IMAGE_PROVIDER: 'wiro' })
  const factory = h.load('@/lib/image-provider-factory')
  await assert.rejects(factory.createImageProvider(), /wiro_api_key_missing/)
  await assert.rejects(factory.createImageProvider({ deadlineAt: Infinity }), /invalid_operation_deadline/)
  assert.equal(h.calls.length, 0)
  assert.ok(!h.imports.includes('@/lib/wiro-image-provider'))
})

test('legacy Runware function signature rejects retired SDXL without HTTP', async () => {
  const h = harness()
  await assert.rejects(h.load('@/lib/runware').generateRunwareImage(request.prompt, REFERENCE, 1), { message: 'runware_sdxl_retired' })
  assert.throws(() => h.load('@/lib/runware').createRunwareClient(undefined, h.env), { message: 'runware_sdxl_retired' })
  assert.equal(h.calls.length, 0)
})

test('Turbo accepts its admitted identity and rejects forged identities; SDXL remains retired', async () => {
  const h = harness()
  assert.throws(() => h.load('@/lib/runware-image-provider').createRunwareImageProvider(undefined, h.env), { message: 'runware_sdxl_retired' })
  const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, CHARACTER)
  const input = requestFor(selected)
  assert.equal((await selected.provider.generate(input)).imageUrl, IMAGE)
  for (const change of [{ mode: 'reference' }, { mode: 'unknown' }, { version: 0 }, { referenceImageUrl: 'https://different.invalid' }]) {
    await assert.rejects(selected.provider.generate({ ...input, identity: { ...input.identity, ...change } }), { message: 'character_image_identity_invalid' })
  }
  assert.equal(h.calls.length, 1)
})

test('real Wiro adapters preserve arguments/options and reject LoRA before submission', async () => {
  const calls = []
  const cache = new Map()
  function load(name) {
    if (name === '@/lib/wiro') return { async generateWiroImage(...args) { calls.push(args); return IMAGE } }
    if (cache.has(name)) return cache.get(name)
    assert.ok(['@/lib/wiro-image-provider', '@/lib/image-provider'].includes(name))
    const exports = {}
    cache.set(name, exports)
    vm.runInNewContext(ts.transpileModule(readFileSync(path.join(root, name.slice(2) + '.ts'), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText, { exports, require: load, Error, fetch() { assert.fail('Network forbidden') } })
    return exports
  }
  const { wiroImageProvider, createWiroImageProvider } = load('@/lib/wiro-image-provider')
  const options = { deadlineAt: Date.now() + 10000, signal: new AbortController().signal, startTimeoutMs: 100, waitTimeoutMs: 100 }
  const identity = { characterKey: 'male_actor', version: 1, mode: 'reference', referenceImageUrl: REFERENCE }
  for (const [index, provider] of [wiroImageProvider, createWiroImageProvider(options)].entries()) {
    assert.equal((await provider.generate({ ...request, identity })).imageUrl, IMAGE)
    assert.deepEqual(calls[index].slice(0, 3), [request.prompt, REFERENCE, 1])
    assert.equal(calls[index].length, index === 0 ? 3 : 4)
    if (index === 1) assert.equal(calls[index][3], options)
    await assert.rejects(provider.generate({ ...request, identity: { ...identity, mode: 'identity_lora' } }), /image_provider_identity_unsupported/)
  }
  assert.equal(calls.length, 2)
})
test('Runware never falls back to the commercial base when the assets base is absent', async () => {
  const commercial = 'https://commercial.example.invalid'
  const h = harness({ NEXT_PUBLIC_ASSETS_BASE_URL: undefined, NEXT_PUBLIC_R2_PUBLIC_URL: commercial })
  assert.throws(() => h.load('@/lib/runware').createRunwareClient(undefined, h.env), { message: 'runware_sdxl_retired' })
  assert.equal(h.calls.length, 0)
  const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, CHARACTER)
  await selected.provider.generate(requestFor(selected))
  const payload = h.calls[0].payload
  assert.equal(payload.inputs, undefined)
  assert.equal(payload.ipAdapters, undefined)
  assert(!JSON.stringify(payload).includes(commercial))
  assert(!JSON.stringify(payload).includes(REFERENCE))
  assert.equal(h.calls.length, 1)
})
test('Runware text-plus-LoRA never submits assets or commercial reference origins', async () => {
  const commercial = 'https://commercial.example.invalid'
  const h = harness({ NEXT_PUBLIC_R2_PUBLIC_URL: commercial })
  const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, CHARACTER)
  await selected.provider.generate(requestFor(selected))
  const payload = h.calls[0].payload
  assert.equal(payload.model, MODEL)
  assert.deepEqual(payload.lora, [{ model: selected.identityProfile.profile.identity.model, weight: 1 }])
  for (const key of ['inputs', 'seedImage', 'strength', 'ipAdapters']) assert.equal(payload[key], undefined)
  assert(!JSON.stringify(payload).includes('images.example.invalid'))
  assert(!JSON.stringify(payload).includes(commercial))
  await assert.rejects(selected.provider.generate({ ...requestFor(selected, { referenceImageUrl: commercial + '/characters/male.webp' }),
    referenceContract: { source: commercial },
  }), { message: 'runware_reference_snapshot_changed' })
  assert.equal(h.calls.length, 1)
})
