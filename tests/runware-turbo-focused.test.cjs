// Real backend modules, synthetic credentials and intercepted HTTP only. No .env.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const KEY = 'female_best_friends_gf'
const pilot = { gender: 'female', archetype: 'best_friends_gf' }
const IMAGE = 'https://im.runware.ai/synthetic.webp'
const REFERENCE = 'https://images.invalid/reference.jpg'
const enabled = { CHARACTER_IMAGE_PROFILES_ENABLED: 'true', CHARACTER_IMAGE_PROFILE_ALLOWLIST: KEY }

function harness(overrides = {}, respond, registry) {
  const env = { IMAGE_PROVIDER: 'runware', RUNWARE_API_KEY: 'synthetic-key',
    RUNWARE_MODEL: 'civitai:101055@128078', RUNWARE_IP_ADAPTER_MODEL: 'runware:55@3',
    NEXT_PUBLIC_ASSETS_BASE_URL: 'https://images.invalid', ...enabled, ...overrides }
  const cache = new Map()
  const calls = []
  const imports = []
  function load(name) {
    if (registry && name === '@/lib/character-image-profiles') return { CHARACTER_IMAGE_PROFILES: registry }
    if (name === 'node:crypto') return require(name)
    assert.ok(name.startsWith('@/lib/'), `Unexpected import ${name}`)
    imports.push(name)
    if (name === '@/lib/wiro-image-provider') return { wiroImageProvider: {
      async generate() { assert.fail('Wiro must not be called') },
    } }
    if (cache.has(name)) return cache.get(name)
    const exports = {}
    cache.set(name, exports)
    vm.runInNewContext(ts.transpileModule(readFileSync(path.join(root, name.slice(2) + '.ts'), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText, {
      exports, require: load, process: { env }, Error, URL, Buffer, Date, AbortController, setTimeout, clearTimeout,
      console: { log() { assert.fail('No logging') }, error() { assert.fail('No logging') } },
      async fetch(url, options) {
        assert.equal(url, 'https://api.runware.ai/v1')
        const payload = JSON.parse(options.body)[0]
        calls.push({ payload, options })
        return respond ? respond(payload, options) : Response.json({ data: [{
          taskType: 'imageInference', taskUUID: payload.taskUUID, imageURL: IMAGE,
        }] })
      },
    })
    return exports
  }
  return { load, calls, imports, env }
}

function requestFor(h, selected, level = 3) {
  const { profile, characterKey } = selected.identityProfile
  return { level, referenceImageUrl: REFERENCE,
    prompt: h.load('@/lib/image-generation-profile').composeCharacterImagePrompt(
      'variable scene: sunset garden, safe for work, no nudity, face partially visible', profile),
    identity: { characterKey, version: profile.version, mode: 'identity_lora', profile, referenceImageUrl: REFERENCE },
  }
}

test('Turbo payload matches the confirmed pilot and transmits the recorded prompt unchanged', async () => {
  const h = harness({ RUNWARE_LORA_MODEL: 'legacy:style@1', RUNWARE_IP_ADAPTER_MODEL: 'legacy-adapter' })
  const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, pilot)
  assert.equal(h.calls.length, 0)
  assert.equal(selected.capabilities.architecture, 'z_image_turbo')
  assert.equal(selected.capabilities.characterLora, true)
  assert.equal(selected.capabilities.referenceImages, false)
  const request = requestFor(h, selected)
  assert.equal((await selected.provider.generate(request)).imageUrl, IMAGE)
  const { payload, options } = h.calls[0]
  assert.deepEqual(payload, {
    taskType: 'imageInference', taskUUID: payload.taskUUID, model: 'runware:z-image@turbo',
    positivePrompt: request.prompt, numberResults: 1, deliveryMethod: 'sync', outputType: 'URL', outputFormat: 'WEBP',
    width: 768, height: 1024, steps: 8, CFGScale: 1, lora: [{ model: 'taboorealm:100@1001', weight: 1 }],
  })
  assert.match(payload.taskUUID, /^[0-9a-f-]{36}$/)
  assert.equal(options.redirect, 'error')
  assert.equal(options.cache, 'no-store')
  assert.equal(options.headers.Authorization, 'Bearer synthetic-key')
  assert.equal((payload.positivePrompt.match(/fbgfchar/g) || []).length, 1)
  assert.match(payload.positivePrompt, /sunset garden/)
  assert.match(payload.positivePrompt, /warm brown eyes/)
  assert.ok(!h.imports.includes('@/lib/runware-image-provider'))
})

test('flag and environment allowlist independently default to disabled', async () => {
  for (const overrides of [
    { CHARACTER_IMAGE_PROFILES_ENABLED: undefined }, { CHARACTER_IMAGE_PROFILES_ENABLED: 'false' },
    { CHARACTER_IMAGE_PROFILE_ALLOWLIST: undefined }, { CHARACTER_IMAGE_PROFILE_ALLOWLIST: '' },
  ]) {
    const h = harness(overrides)
    const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, pilot)
    assert.equal(selected.capabilities.architecture, 'sdxl')
    assert.equal(selected.identityProfile, undefined)
    assert.equal(h.calls.length, 0)
  }
})

test('nonpilot and calls without character retain SDXL; Wiro bypasses invalid Turbo configuration', async () => {
  for (const character of [undefined, { gender: 'male', archetype: 'actor' }]) {
    const h = harness()
    assert.equal((await h.load('@/lib/image-provider-factory').createImageProvider(undefined, character)).modelId, 'civitai:101055@128078')
  }
  const h = harness({ IMAGE_PROVIDER: 'wiro', WIRO_API_KEY: 'synthetic', CHARACTER_IMAGE_PROFILES_ENABLED: 'invalid', CHARACTER_IMAGE_PROFILE_ALLOWLIST: 'invalid' })
  assert.equal((await h.load('@/lib/image-provider-factory').createImageProvider(undefined, pilot)).providerId, 'wiro')
  assert.equal(h.calls.length, 0)
  assert.ok(!h.imports.includes('@/lib/runware-turbo-image-provider'))
})

test('invalid allowlist, profile and identity fail before submission without alternate provider', async () => {
  const bad = harness({ CHARACTER_IMAGE_PROFILE_ALLOWLIST: 'female_unknown' })
  await assert.rejects(bad.load('@/lib/image-provider-factory').createImageProvider(undefined,
    { gender: 'female', archetype: 'unknown' }), /profile_missing/)
  const h = harness()
  const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, pilot)
  const request = requestFor(h, selected)
  for (const changes of [{ characterKey: 'male_actor' }, { mode: 'reference' }, { version: 99 },
    { profile: { ...request.identity.profile, architecture: 'sdxl' } },
    { profile: { ...request.identity.profile, identity: { ...request.identity.profile.identity, weight: 0.5 } } }]) {
    await assert.rejects(selected.provider.generate({ ...request, identity: { ...request.identity, ...changes } }), /character_image_(identity|profile)_invalid/)
  }
  assert.throws(() => h.load('@/lib/runware-turbo-image-provider').createRunwareTurboImageProvider({
    ...selected.identityProfile, profile: { ...selected.identityProfile.profile, model: 'sdxl' },
  }), /profile_invalid/)
  assert.equal(h.calls.length, 0)
  assert.equal(bad.calls.length, 0)
})

test('composition strips repeated activation words without dropping variable scene', async () => {
  const h = harness()
  const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, pilot)
  const prompt = h.load('@/lib/image-generation-profile').composeCharacterImagePrompt(
    'fbgfchar garden FBGFCHAR, fully dressed, face NOT visible', selected.identityProfile.profile)
  assert.equal((prompt.match(/fbgfchar/gi) || []).length, 1)
  assert.match(prompt, /garden/)
  assert.match(prompt, /fully dressed, face NOT visible/)
})

test('Wiro general selection routes only the enabled pilot to Turbo, without HTTP on construction', async () => {
  const h = harness({ IMAGE_PROVIDER: 'wiro', WIRO_API_KEY: 'synthetic' })
  const factory = h.load('@/lib/image-provider-factory')
  const selected = await factory.createImageProvider(undefined, pilot)
  assert.equal(selected.capabilities.architecture, 'z_image_turbo')
  assert.equal(selected.identityProfile.characterKey, KEY)
  assert.equal((await factory.createImageProvider(undefined, { gender: 'male', archetype: 'actor' })).providerId, 'wiro')
  assert.equal((await factory.createImageProvider()).providerId, 'wiro')
  assert.equal(h.env.IMAGE_PROVIDER, 'wiro')
  assert.equal(h.calls.length, 0)
})

test('new authorized registry entry needs no factory or adapter character-specific edits', async () => {
  const profile = harness().load('@/lib/character-image-profiles').CHARACTER_IMAGE_PROFILES[KEY]
  const registry = { [KEY]: profile, male_actor: { ...profile, identity: {
    ...profile.identity, model: 'synthetic:200@1', trigger: 'actorchar',
  } } }
  const h = harness({ IMAGE_PROVIDER: 'wiro', CHARACTER_IMAGE_PROFILE_ALLOWLIST: 'male_actor' }, undefined, registry)
  const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, { gender: 'male', archetype: 'actor' })
  assert.equal(selected.identityProfile.characterKey, 'male_actor')
  assert.equal(selected.identityProfile.profile.identity.trigger, 'actorchar')
  assert.equal(selected.capabilities.architecture, 'z_image_turbo')
  assert.equal(h.calls.length, 0)
})

test('invalid selected profile or missing Turbo credential never falls back; unrelated characters keep Wiro', async () => {
  const h = harness({ IMAGE_PROVIDER: 'wiro', WIRO_API_KEY: 'synthetic' }, undefined, { [KEY]: { model: 'invalid' } })
  const factory = h.load('@/lib/image-provider-factory')
  await assert.rejects(factory.createImageProvider(undefined, pilot), /profile_invalid/)
  assert.equal((await factory.createImageProvider(undefined, { gender: 'male', archetype: 'actor' })).providerId, 'wiro')
  const missing = harness({ IMAGE_PROVIDER: 'wiro', WIRO_API_KEY: 'synthetic', RUNWARE_API_KEY: '' })
  await assert.rejects(missing.load('@/lib/image-provider-factory').createImageProvider(undefined, pilot), /api_key_missing_or_invalid/)
  assert.equal(h.calls.length + missing.calls.length, 0)
})

for (const [label, response, error] of [
  ['HTTP', () => new Response('', { status: 503 }), 'runware_http_error'],
  ['JSON', () => new Response('not json'), 'runware_invalid_response'],
  ['oversize', () => new Response('x'.repeat(65537)), 'runware_response_too_large'],
  ['provider error', () => Response.json({ errors: [{ message: 'synthetic' }] }), 'runware_provider_error'],
  ['uncertain acceptance', p => Response.json({ data: [{ taskUUID: p.taskUUID, status: 'processing' }] }), 'runware_invalid_response'],
  ['wrong UUID', () => Response.json({ data: [{ taskType: 'imageInference', taskUUID: 'other', imageURL: IMAGE }] }), 'runware_invalid_response'],
  ['unsafe', p => Response.json({ data: [{ taskType: p.taskType, taskUUID: p.taskUUID, imageURL: IMAGE, NSFWContent: true }] }), 'runware_unsafe_output'],
  ['untrusted URL', p => Response.json({ data: [{ taskType: p.taskType, taskUUID: p.taskUUID, imageURL: 'https://evil.invalid/a' }] }), 'runware_invalid_output_url'],
  ['transport', () => { throw new Error('connection lost') }, 'runware_transport_error'],
]) {
  test(`Turbo preserves transport rejection: ${label}; one attempt only`, async () => {
    const h = harness({}, response)
    const selected = await h.load('@/lib/image-provider-factory').createImageProvider(undefined, pilot)
    await assert.rejects(selected.provider.generate(requestFor(h, selected)), { message: error })
    assert.equal(h.calls.length, 1)
    assert.ok(!h.imports.includes('@/lib/wiro-image-provider'))
  })
}

test('expired deadline and prior cancellation cause zero submissions', async () => {
  const controller = new AbortController()
  controller.abort()
  for (const options of [{ deadlineAt: Date.now() - 1 }, { signal: controller.signal }]) {
    const h = harness()
    const selected = await h.load('@/lib/image-provider-factory').createImageProvider(options, pilot)
    await assert.rejects(selected.provider.generate(requestFor(h, selected)), /operation_deadline_exceeded/)
    assert.equal(h.calls.length, 0)
  }
})

test('in-flight deadline and parent cancellation abort the same HTTP request without retry', async () => {
  for (const parent of [false, true]) {
    const controller = new AbortController()
    const h = harness({}, (_, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('synthetic abort')), { once: true })
      if (parent) controller.abort()
    }))
    const selected = await h.load('@/lib/image-provider-factory').createImageProvider({
      deadlineAt: Date.now() + (parent ? 5000 : 100), signal: controller.signal,
    }, pilot)
    await assert.rejects(selected.provider.generate(requestFor(h, selected)), /operation_deadline_exceeded/)
    assert.equal(h.calls.length, 1)
    assert.equal(h.calls[0].options.signal.aborted, true)
  }
})