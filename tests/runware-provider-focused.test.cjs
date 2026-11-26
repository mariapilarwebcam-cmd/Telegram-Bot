// Real modules transpiled in an isolated VM: synthetic env and HTTP, never .env or providers.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const MODEL = 'civitai:101055@128078'
const IMAGE = 'https://im.runware.ai/image/synthetic.webp'
const REFERENCE = 'https://images.example.invalid/characters/male.webp'
const request = { prompt: 'Adult male character wearing a blue outfit', referenceImageUrl: REFERENCE, level: 1 }

function harness(overrides = {}, respond) {
  const env = {
    RUNWARE_API_KEY: 'synthetic-key', RUNWARE_MODEL: MODEL,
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
      exports, require: dep => dep === 'node:crypto' ? require('node:crypto') : load(dep),
      process: { env }, URL, Buffer, Error, AbortController, Date, setTimeout, clearTimeout,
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

test('default factory selects Runware lazily, snapshots configuration, and returns model metadata', async () => {
  const h = harness()
  const { createImageProvider } = h.load('@/lib/image-provider-factory')
  assert.equal(h.calls.length, 0)
  const selected = await createImageProvider()
  assert.equal(selected.providerId, 'runware')
  assert.equal(selected.modelId, MODEL)
  assert.equal(selected.capabilities.architecture, 'sdxl')
  assert.equal(selected.capabilities.characterLora, false)
  assert.ok(Object.isFrozen(selected.capabilities))
  assert.equal(h.calls.length, 0)
  assert.ok(!h.imports.includes('@/lib/wiro-image-provider'))
  h.env.RUNWARE_API_KEY = 'changed'
  assert.equal((await selected.provider.generate(request)).imageUrl, IMAGE)
  const { payload, options } = h.calls[0]
  assert.equal(options.headers.Authorization, 'Bearer synthetic-key')
  assert.equal(options.redirect, 'error')
  assert.equal(payload.model, MODEL)
  assert.equal(payload.numberResults, 1)
  assert.equal(payload.outputFormat, 'WEBP')
  assert.equal(payload.deliveryMethod, 'sync')
  assert.equal(payload.ipAdapters[0].model, 'runware:55@3')
  assert.deepEqual(payload.ipAdapters[0].guideImages, [REFERENCE])
  assert.equal(payload.ipAdapters[0].weight, 0.7)
  assert.match(payload.taskUUID, /^[0-9a-f-]{36}$/)
  assert.equal(payload.seedImage, undefined)
  assert.equal(payload.strength, undefined)
  assert.equal(payload.lora, undefined)
  assert.doesNotMatch(payload.negativePrompt, /\bmale\b|\bman\b/)
})

test('female references and all valid levels retain the same neutral provider contract', async () => {
  const h = harness()
  const provider = h.load('@/lib/runware-image-provider').createRunwareImageProvider(undefined, h.env)
  for (let level = 1; level <= 5; level++) {
    const result = await provider.generate({ ...request, level, referenceImageUrl: REFERENCE.replace('male.webp', 'female.webp') })
    assert.equal(result.imageUrl, IMAGE)
  }
  assert.equal(h.calls.length, 5)
  assert.equal(new Set(h.calls.map(c => c.payload.taskUUID)).size, 5)
})

for (const [overrides, message] of [
  [{ IMAGE_PROVIDER: 'invalid' }, 'image_provider_invalid'],
  [{ IMAGE_PROVIDER: '' }, 'image_provider_invalid'],
  [{ RUNWARE_API_KEY: '' }, 'runware_api_key_missing_or_invalid'],
  [{ RUNWARE_MODEL: '' }, 'runware_model_not_reviewed'],
  [{ RUNWARE_MODEL: 'stability:sdxl@1' }, 'runware_model_not_reviewed'],
  [{ RUNWARE_MODEL: 'runware:100@1' }, 'runware_model_not_reviewed'],
  [{ RUNWARE_IP_ADAPTER_MODEL: 'runware:55@8' }, 'runware_ip_adapter_incompatible'],
  [{ RUNWARE_LORA_MODEL: 'taboorealm:10011@1' }, 'runware_lora_not_reviewed'],
  [{ NEXT_PUBLIC_ASSETS_BASE_URL: 'http://127.0.0.1' }, 'runware_invalid_url'],
]) {
  test(`configuration rejects before HTTP: ${message} ${JSON.stringify(overrides)}`, async () => {
    const h = harness(overrides)
    await assert.rejects(h.load('@/lib/image-provider-factory').createImageProvider(), { message })
    assert.equal(h.calls.length, 0)
  })
}

for (const referenceImageUrl of [
  'https://evil.invalid/characters/a.webp', 'https://images.example.invalid/characters2/a.webp',
  'http://images.example.invalid/characters/a.webp', 'https://images.example.invalid/characters/../a.webp',
  'https://user:pass@images.example.invalid/characters/a.webp', 'https://images.example.invalid/characters/',
  'https://images.example.invalid/characters/%2fsecret',
]) {
  test(`reference rejected before HTTP: ${referenceImageUrl}`, async () => {
    const h = harness()
    const client = h.load('@/lib/runware').createRunwareClient(undefined, h.env)
    await assert.rejects(client.generate(request.prompt, referenceImageUrl, 1), /runware_invalid_/)
    assert.equal(h.calls.length, 0)
  })
}

test('invalid prompt/level and already aborted/expired requests never send HTTP', async () => {
  const h = harness()
  const { createRunwareClient } = h.load('@/lib/runware')
  const client = createRunwareClient(undefined, h.env)
  for (const [prompt, level] of [['x', 1], ['x'.repeat(3001), 1], [request.prompt, 0], [request.prompt, 1.5]]) {
    await assert.rejects(client.generate(prompt, REFERENCE, level), /runware_invalid_request/)
  }
  for (const options of [{ deadlineAt: Date.now() - 1 }, { signal: AbortSignal.abort() }]) {
    await assert.rejects(createRunwareClient(options, h.env).generate(request.prompt, REFERENCE, 1), /operation_deadline_exceeded/)
  }
  assert.throws(() => createRunwareClient({ deadlineAt: NaN }, h.env), /invalid_operation_deadline/)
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
    const { provider } = await h.load('@/lib/image-provider-factory').createImageProvider()
    await assert.rejects(provider.generate(request), { message })
    assert.equal(h.calls.length, 1)
    assert.ok(!h.imports.includes('@/lib/wiro-image-provider'))
  })
}

test('deadline and parent abort propagate to the mocked HTTP request, without retry', async () => {
  for (const useParent of [false, true]) {
    const controller = new AbortController()
    const h = harness({}, (p, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }))
    const client = h.load('@/lib/runware').createRunwareClient({
      deadlineAt: Date.now() + (useParent ? 1000 : 40), signal: controller.signal,
    }, h.env)
    const pending = client.generate(request.prompt, REFERENCE, 1)
    if (useParent) controller.abort()
    await assert.rejects(pending, /operation_deadline_exceeded/)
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

test('legacy Runware function signature still delegates using the isolated environment', async () => {
  const h = harness()
  const result = await h.load('@/lib/runware').generateRunwareImage(request.prompt, REFERENCE, 1)
  assert.equal(result, IMAGE)
  assert.equal(h.calls.length, 1)
})

test('SDXL accepts reference identity and rejects unsupported identity before HTTP', async () => {
  const h = harness()
  const provider = h.load('@/lib/runware-image-provider').createRunwareImageProvider(undefined, h.env)
  const identity = { characterKey: 'male_actor', version: 1, mode: 'reference', referenceImageUrl: REFERENCE }
  assert.equal((await provider.generate({ ...request, identity })).imageUrl, IMAGE)
  for (const change of [{ mode: 'identity_lora' }, { mode: 'unknown' }, { version: 0 }, { referenceImageUrl: 'https://different.invalid' }]) {
    await assert.rejects(provider.generate({ ...request, identity: { ...identity, ...change } }), /identity_(invalid|unsupported)/)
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
test('Runware never falls back to the commercial base when the assets base is absent',()=>{
 const h=harness({NEXT_PUBLIC_ASSETS_BASE_URL:undefined,NEXT_PUBLIC_R2_PUBLIC_URL:'https://commercial.example.invalid'})
 assert.throws(()=>h.load('@/lib/runware').createRunwareClient(undefined,h.env),/runware_invalid_url/)
 assert.equal(h.calls.length,0)
})
test('Runware references use the assets origin while the commercial origin remains separate',async()=>{
 const h=harness({NEXT_PUBLIC_R2_PUBLIC_URL:'https://commercial.example.invalid'})
 const client=h.load('@/lib/runware').createRunwareClient(undefined,h.env)
 await client.generate(request.prompt,REFERENCE,1)
 assert.deepEqual(h.calls[0].payload.ipAdapters[0].guideImages,[REFERENCE])
 await assert.rejects(client.generate(request.prompt,'https://commercial.example.invalid/characters/male.webp',1),/runware_invalid_reference/)
 assert.equal(h.calls.length,1)
})
