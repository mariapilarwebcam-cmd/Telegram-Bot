const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const UUID = '5a1c21d0-5b7b-41be-a317-f72e001c23e8'
const IMAGE = 'https://im.runware.ai/synthetic.webp'
const request = { prompt: 'Adult portrait in blue outfit', referenceImageUrl: 'https://assets.example.invalid/male_test.jpg', level: 1 }

function fixture({ run = { result: true, taskid: 'synthetic-task-1', socketaccesstoken: 'synthetic-secret-token' }, waitError, fetchError } = {}) {
  const events = [], cache = new Map()
  const env = { RUNWARE_API_KEY: 'synthetic-key', RUNWARE_MODEL: 'civitai:101055@128078', NEXT_PUBLIC_ASSETS_BASE_URL: 'https://assets.example.invalid', WIRO_API_KEY: 'synthetic-key' }
  const sdk = { WiroClient: class {
    async runModel(...args) { events.push(['start', ...args]); return run }
    async waitForTask(...args) { events.push(['wait', ...args]); if (waitError) throw waitError; return { tasklist: [{ pexit: '0', outputs: [{ url: IMAGE }] }] } }
  } }
  function load(name) {
  if(name==='@/lib/constants')return require('./helpers/character-catalog.cjs').constants;

    if (name === 'node:crypto') return require(name)
    if (name === '@wiro-ai/wiro-mcp/client') return sdk
    assert.ok(name.startsWith('@/lib/'), name)
    if (cache.has(name)) return cache.get(name)
    const exports = {}; cache.set(name, exports)
    const source = fs.readFileSync(path.join(root, name.slice(2) + '.ts'), 'utf8')
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
      exports, require: dep => load(dep.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(name), dep)) : dep), process: { env }, URL, Buffer, Error, Date, AbortController, AbortSignal, setTimeout, clearTimeout,
      console: { error() {}, log() {} },
      async fetch(url, options) { const payload = JSON.parse(options.body)[0]; events.push(['fetch', payload]); if (fetchError) throw fetchError; return Response.json({ data: [{ taskType: 'imageInference', taskUUID: payload.taskUUID, imageURL: IMAGE }] }) },
    }, { filename: name })
    return exports
  }
  // Preserve real Turbo validation/transport; only supply the trusted server identity.
  function turbo() {
    const characterKey = 'male_actor'
    const profile = load('@/lib/character-image-profiles').CHARACTER_IMAGE_PROFILES[characterKey]
    const provider = load('@/lib/runware-turbo-image-provider').createRunwareTurboImageProvider(
      { mode: 'identity_lora', providerId: 'runware', characterKey, profile }, undefined, env)
    return { provider, input: { ...request, identity: { mode: 'identity_lora', characterKey,
      version: profile.version, referenceImageUrl: request.referenceImageUrl, profile } } }
  }
  return { events, env, load, turbo }
}

for (const kind of ['runware', 'wiro']) {
  test(`${kind}: calls without a durable attempt preserve imageUrl-only response`, async () => {
    const h = fixture()
    const { provider, input } = kind === 'runware' ? h.turbo() : { provider: h.load('@/lib/wiro-image-provider').wiroImageProvider, input: request }
    const result = await provider.generate(input)
    assert.equal(result.imageUrl, IMAGE)
    assert.deepEqual(Object.keys(result), ['imageUrl'])
  })
  test(`${kind}: rejects malformed durable attempt before external start`, async () => {
    const h = fixture()
    const { provider, input } = kind === 'runware' ? h.turbo() : { provider: h.load('@/lib/wiro-image-provider').wiroImageProvider, input: request }
    for (const attemptId of ['', 'request-id', UUID + ' ', '00000000-0000-0000-0000-000000000000']) {
      await assert.rejects(provider.generate({ ...input, attempt: { attemptId } }), /image_provider_attempt_invalid/)
    }
    assert.equal(h.events.length, 0)
  })
}

test('Runware: persisted UUID is submitted unchanged after durable callback', async () => {
  const h = fixture()
  const { provider, input } = h.turbo()
  await provider.generate({ ...input, attempt: { attemptId: UUID, async onReference(ref) { h.events.push(['reference', ref]) } } })
  assert.equal(h.events[0][0], 'reference'); assert.equal(h.events[0][1], UUID)
  assert.equal(h.events[1][0], 'fetch'); assert.equal(h.events[1][1].taskUUID, UUID)
  assert.equal(h.events.filter(e => e[0] === 'fetch').length, 1)
})

test('Runware: failed durable callback prevents any external request', async () => {
  const h = fixture()
  const { provider, input } = h.turbo()
  await assert.rejects(provider.generate({ ...input, attempt: { attemptId: UUID, async onReference() { throw new Error('synthetic_db_failure') } } }))
  assert.equal(h.events.length, 0)
})

test('Runware: abort after durable UUID can prevent HTTP entirely', async () => {
  const h=fixture(), controller=new AbortController()
  const invoke=h.load('@/lib/runware').createRunwareInference({signal:controller.signal},h.env)
  await assert.rejects(invoke({model:'runware:z-image@turbo'},{attemptId:UUID,async onReference(reference){
    h.events.push(['reference',reference])
    controller.abort()
  },async onNotSent(reference){h.events.push(['not_sent',reference])},onTransportStage(){assert.fail('must not attempt HTTP')}}),/operation_deadline_exceeded/)
  assert.deepEqual(h.events,[['reference',UUID],['not_sent',UUID]])
})

test('Runware: ambiguous transport does not retry or invent another UUID', async () => {
  const h = fixture({ fetchError: new Error('lost response') })
  const { provider, input } = h.turbo()
  await assert.rejects(provider.generate({ ...input, attempt: { attemptId: UUID,
    async onNotSent(){assert.fail('a transport error cannot prove no dispatch')},
    onTransportStage(stage){h.events.push([stage])},
  } }), /runware_transport_error/)
  assert.equal(h.events.length, 2); assert.deepEqual(h.events[0],['http_attempted']); assert.equal(h.events[1][1].taskUUID, UUID)
})

test('Wiro: SDK taskid is persisted after start and before wait, never the socket credential', async () => {
  const h = fixture()
  await h.load('@/lib/wiro-image-provider').wiroImageProvider.generate({ ...request, attempt: { attemptId: UUID, async onReference(ref) { h.events.push(['reference', ref]) } } })
  assert.deepEqual(h.events.map(e => e[0]), ['start', 'reference', 'wait'])
  assert.equal(h.events[1][1], 'synthetic-task-1')
  assert.equal(h.events[2][1], 'synthetic-secret-token')
  assert.equal(h.events[0][2].attemptId, undefined)
})

test('Wiro: failed task-reference persistence stops before polling and never repeats start', async () => {
  const h = fixture()
  await assert.rejects(h.load('@/lib/wiro-image-provider').wiroImageProvider.generate({ ...request, attempt: { attemptId: UUID, async onReference() { throw new Error('synthetic_db_failure') } } }), /synthetic_db_failure/)
  assert.deepEqual(h.events.map(e => e[0]), ['start'])
})

for (const taskid of [undefined, '', 'synthetic-secret-token', 'https://provider.invalid/secret?token=x']) {
  test(`Wiro: unsafe or missing provider reference is never persisted (${String(taskid)})`, async () => {
    const h = fixture({ run: { result: true, taskid, socketaccesstoken: 'synthetic-secret-token' } })
    await assert.rejects(h.load('@/lib/wiro-image-provider').wiroImageProvider.generate({ ...request, attempt: { attemptId: UUID, async onReference() { assert.fail('must not persist invalid reference') } } }), /wiro_invalid_task_reference/)
    assert.deepEqual(h.events.map(e => e[0]), ['start'])
  })
}

test('Wiro: polling timeout preserves one submitted task, never automatically restarts', async () => {
  const h = fixture({ waitError: new Error('synthetic_timeout') })
  const refs = []
  await assert.rejects(h.load('@/lib/wiro-image-provider').wiroImageProvider.generate({ ...request, attempt: { attemptId: UUID, async onReference(ref) { refs.push(ref) } } }), /synthetic_timeout/)
  assert.deepEqual(refs, ['synthetic-task-1'])
  assert.deepEqual(h.events.map(e => e[0]), ['start', 'wait'])
})

for (const kind of ['runware', 'wiro']) {
  test(kind + ': null attempt cannot bypass validation', async () => {
    const h = fixture()
    const { provider, input } = kind === 'runware' ? h.turbo() : { provider: h.load('@/lib/wiro-image-provider').wiroImageProvider, input: request }
    await assert.rejects(provider.generate({ ...input, attempt: null }), /image_provider_attempt_invalid/)
    assert.equal(h.events.length, 0)
  })
}

test('Turbo: same durable UUID and callback are propagated to the single transport', async () => {
  const h = fixture()
  const key = 'female_best_friends_gf'
  const profile = h.load('@/lib/character-image-profiles').CHARACTER_IMAGE_PROFILES[key]
  const provider = h.load('@/lib/runware-turbo-image-provider').createRunwareTurboImageProvider({ mode: 'identity_lora', providerId: 'runware', characterKey: key, profile }, undefined, h.env)
  await provider.generate({ ...request, identity: { mode: 'identity_lora', characterKey: key, version: profile.version, referenceImageUrl: request.referenceImageUrl, profile }, attempt: { attemptId: UUID, async onReference(ref) { h.events.push(['reference', ref]) } } })
  assert.equal(h.events[0][1], UUID)
  assert.equal(h.events[1][1].taskUUID, UUID)
  assert.equal(h.events[1][1].model, 'runware:z-image@turbo')
})

test('retired SDXL entry points reject before any external request', async () => {
  const h = fixture()
  assert.throws(() => h.load('@/lib/runware-image-provider').createRunwareImageProvider(undefined, h.env), { message: 'runware_sdxl_retired' })
  assert.throws(() => h.load('@/lib/runware').createRunwareClient(undefined, h.env), { message: 'runware_sdxl_retired' })
  await assert.rejects(h.load('@/lib/runware').generateRunwareImage(request.prompt, request.referenceImageUrl, request.level), { message: 'runware_sdxl_retired' })
  assert.equal(h.events.length, 0)
})
