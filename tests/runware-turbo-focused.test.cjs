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

function harness(overrides = {}, respond, registry, policy = {}) {
  const env = { IMAGE_PROVIDER: 'runware', RUNWARE_API_KEY: 'synthetic-key',
    RUNWARE_MODEL: 'civitai:101055@128078', RUNWARE_IP_ADAPTER_MODEL: 'runware:55@3',
    NEXT_PUBLIC_ASSETS_BASE_URL: 'https://images.invalid', ...enabled, ...overrides }
  const cache = new Map()
  let originalDelivery
  const calls = []
  const imports = []
  function load(name) {
    if (name === './levels') name = '@/lib/levels'
    if (name === 'node:crypto') return require(name)
    assert.ok(name.startsWith('@/lib/'), `Unexpected import ${name}`)
    imports.push(name)
    if (name === '@/lib/wiro-image-provider') {
      const provider = {async generate() { assert.fail('Wiro must not be called') }}
      return {wiroImageProvider:provider, createWiroImageProvider:()=>provider}
    }
    if (cache.has(name)) return cache.get(name)
    const exports = {}
    cache.set(name, exports)
    vm.runInNewContext(ts.transpileModule(readFileSync(path.join(root, name.slice(2) + '.ts'), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText, {
      exports, require: load, process: { env }, Error, URL, Buffer, Date, AbortController, AbortSignal, setTimeout, clearTimeout,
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
    if (name === '@/lib/character-image-profiles') {
      originalDelivery=exports.CHARACTER_IMAGE_DELIVERY
      if (registry !== undefined) exports.CHARACTER_IMAGE_PROFILES = registry
      // Unit-only permissions. The real exported production registry remains all false.
      exports.CHARACTER_IMAGE_DELIVERY = policy.delivery ?? Object.fromEntries(
        (env.CHARACTER_IMAGE_PROFILE_ALLOWLIST || '').split(',').filter(Boolean).map(key=>[key,{deliveryEnabled:true}]))
      if (policy.availability !== undefined) exports.CHARACTER_IMAGE_AVAILABILITY = policy.availability
    }
    return exports
  }
  return { load, calls, imports, env, get originalDelivery(){return originalDelivery} }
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

test('flag OFF preserves legacy configuration; active profiles require environment authorization', async () => {
  for (const flag of [undefined, 'false']) {
    const h=harness({CHARACTER_IMAGE_PROFILES_ENABLED:flag})
    const selected=await h.load('@/lib/image-provider-factory').createImageProvider(undefined,pilot)
    assert.equal(selected.capabilities.architecture,'sdxl');assert.equal(selected.identityProfile,undefined);assert.equal(h.calls.length,0)
  }
  for (const allowed of [undefined,'']) {
    const h=harness({CHARACTER_IMAGE_PROFILE_ALLOWLIST:allowed})
    await assert.rejects(h.load('@/lib/image-provider-factory').createImageProvider(undefined,pilot),/profile_not_authorized/)
    assert.equal(h.calls.length,0);assert(!h.imports.includes('@/lib/runware-image-provider'));assert(!h.imports.includes('@/lib/wiro-image-provider'))
  }
})

test('calls without character retain SDXL/Wiro; active unrelated identities cannot bypass authorization', async () => {
  const h=harness();assert.equal((await h.load('@/lib/image-provider-factory').createImageProvider()).modelId,'civitai:101055@128078')
  await assert.rejects(h.load('@/lib/image-provider-factory').createImageProvider(undefined,{gender:'male',archetype:'actor'}),/profile_not_authorized/)
  const legacy=harness({IMAGE_PROVIDER:'wiro',WIRO_API_KEY:'synthetic',CHARACTER_IMAGE_PROFILES_ENABLED:'invalid',CHARACTER_IMAGE_PROFILE_ALLOWLIST:'invalid'})
  assert.equal((await legacy.load('@/lib/image-provider-factory').createImageProvider()).providerId,'wiro')
  await assert.rejects(legacy.load('@/lib/image-provider-factory').createImageProvider(undefined,pilot),/profiles_flag_invalid/)
  assert.equal(legacy.calls.length,0);assert(!legacy.imports.includes('@/lib/runware-turbo-image-provider'))
})

test('invalid allowlist, profile and identity fail before submission without alternate provider', async () => {
  const bad = harness({ CHARACTER_IMAGE_PROFILE_ALLOWLIST: 'female_unknown' })
  await assert.rejects(bad.load('@/lib/image-provider-factory').createImageProvider(undefined,
    { gender: 'female', archetype: 'unknown' }), /identity_invalid/)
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

test('Wiro global selection cannot bypass unrelated profile authorization; unscoped factory stays Wiro', async () => {
  const h = harness({ IMAGE_PROVIDER: 'wiro', WIRO_API_KEY: 'synthetic' })
  const factory = h.load('@/lib/image-provider-factory')
  const selected = await factory.createImageProvider(undefined, pilot)
  assert.equal(selected.capabilities.architecture, 'z_image_turbo')
  assert.equal(selected.identityProfile.characterKey, KEY)
  await assert.rejects(factory.createImageProvider(undefined, { gender: 'male', archetype: 'actor' }), /profile_not_authorized/)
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

test('invalid selected profile or missing Turbo credential never falls back; missing profile is not absence', async () => {
  const h = harness({ IMAGE_PROVIDER: 'wiro', WIRO_API_KEY: 'synthetic' }, undefined, { [KEY]: { model: 'invalid' } })
  const factory = h.load('@/lib/image-provider-factory')
  await assert.rejects(factory.createImageProvider(undefined, pilot), /profile_invalid/)
  await assert.rejects(factory.createImageProvider(undefined, { gender: 'male', archetype: 'actor' }), /profile_missing/)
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
test('all 72 profiles construct exact identity-only payloads with explicit unit permissions and zero real HTTP', async () => {
  const base=harness(),registry=base.load('@/lib/character-image-profiles').CHARACTER_IMAGE_PROFILES,keys=Object.keys(registry)
  const h=harness({CHARACTER_IMAGE_PROFILE_ALLOWLIST:keys.join(',')}),factory=h.load('@/lib/image-provider-factory')
  for(const key of keys){
    const split=key.indexOf('_'),character={gender:key.slice(0,split),archetype:key.slice(split+1)},selected=await factory.createImageProvider(undefined,character)
    assert.equal(selected.providerId,'runware');assert.equal(selected.identityProfile.characterKey,key)
    const request=requestFor(h,selected);await selected.provider.generate(request)
    const payload=h.calls[h.calls.length-1].payload
    assert.deepEqual(payload.lora,[{model:registry[key].identity.model,weight:1}]);assert.equal(payload.model,'runware:z-image@turbo')
    assert.equal(payload.width,768);assert.equal(payload.height,1024);assert.equal(payload.steps,8);assert.equal(payload.CFGScale,1)
    assert.equal(payload.positivePrompt.split(registry[key].identity.trigger).length-1,1)
    assert.equal(payload.positivePrompt,request.prompt);assert(!JSON.stringify(payload).includes('taboorealm:10011@1'));assert(!JSON.stringify(payload).includes('Elusarca'))
  }
  assert.equal(keys.length,72);assert.equal(h.calls.length,72);assert(!h.imports.includes('@/lib/wiro-image-provider'));assert(!h.imports.includes('@/lib/runware-image-provider'))
})
test('real production delivery map blocks preparation before any provider construction', async () => {
  const original=harness();original.load('@/lib/character-image-profiles')
  const keys=Object.keys(original.originalDelivery);assert.equal(keys.length,72);assert(Object.values(original.originalDelivery).every(p=>p.deliveryEnabled===false))
  const h=harness({CHARACTER_IMAGE_PROFILE_ALLOWLIST:keys.join(',')},undefined,undefined,{delivery:original.originalDelivery})
  const admission=h.load('@/lib/image-provider-admission')
  for(const key of keys){
    const split=key.indexOf('_')
    await assert.rejects(admission.prepareNewImageGenerationAdmission({character:{gender:key.slice(0,split),archetype:key.slice(split+1)}}),/image_provider_admission_configuration_invalid/)
  }
  assert.equal(h.calls.length,0)
  for(const name of ['@/lib/runware-turbo-image-provider','@/lib/runware-image-provider','@/lib/wiro-image-provider','@/lib/turso'])assert(!h.imports.includes(name))
})
test('confirmed per-character absence selects Wiro without changing global or unscoped factories', async () => {
  const h=harness({WIRO_API_KEY:'synthetic'},undefined,{}, {availability:{male_actor:{state:'confirmed_absent'}}}),factory=h.load('@/lib/image-provider-factory')
  const selected=await factory.createImageProvider(undefined,{gender:'male',archetype:'actor'})
  assert.equal(selected.providerId,'wiro');assert.equal(selected.identityProfile,undefined);assert.equal(h.env.IMAGE_PROVIDER,'runware')
  assert.equal((await factory.createImageProvider()).providerId,'runware');assert.equal(h.calls.length,0)
})
test('unknown, missing or contradictory availability cannot silently become Wiro', async () => {
  for(const [registry,availability,error]of [
    [{},{male_actor:{state:'unknown'}},/availability_unverified/],
    [{},{},/availability_unverified/],
    [{},{male_actor:{state:'available'}},/profile_missing/],
    [undefined,{male_actor:{state:'confirmed_absent'}},/availability_conflict/],
  ]){
    const h=harness({IMAGE_PROVIDER:'wiro',WIRO_API_KEY:'synthetic'},undefined,registry,{availability})
    await assert.rejects(h.load('@/lib/image-provider-factory').createImageProvider(undefined,{gender:'male',archetype:'actor'}),error)
    assert.equal(h.calls.length,0);assert(!h.imports.includes('@/lib/wiro-image-provider'));assert(!h.imports.includes('@/lib/runware-image-provider'))
  }
})
test('A1 restrictive policy still rejects confirmed-absence Wiro before external work', async () => {
  const h=harness({WIRO_API_KEY:'synthetic',IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED:'true'},undefined,{}, {availability:{male_actor:{state:'confirmed_absent'}}})
  await assert.rejects(h.load('@/lib/image-provider-admission').prepareNewImageGenerationAdmission({character:{gender:'male',archetype:'actor'}}),/image_provider_new_generation_denied/)
  assert.equal(h.calls.length,0);assert(!h.imports.includes('@/lib/turso'))
})
test('authorization changed after preparation prevents revalidation and submission', async () => {
  const h=harness(),admission=h.load('@/lib/image-provider-admission')
  const prepared=await admission.prepareNewImageGenerationAdmission({character:pilot})
  assert.equal(prepared.providerId,'runware');h.env.CHARACTER_IMAGE_PROFILE_ALLOWLIST=''
  await assert.rejects(admission.revalidateNewImageGenerationAdmission(prepared),/image_provider_admission_configuration_invalid/)
  assert.equal(h.calls.length,0)
})
test('captured profile is immutable and an updated registry cannot reinterpret it', async () => {
  const base=harness().load('@/lib/character-image-profiles').CHARACTER_IMAGE_PROFILES[KEY]
  const input=JSON.parse(JSON.stringify(base)),h=harness({},undefined,{[KEY]:input}),factory=h.load('@/lib/image-provider-factory')
  const old=await factory.createImageProvider(undefined,pilot),snapshot=JSON.stringify(old.identityProfile.profile)
  input.identity.model='synthetic:999@2';input.identity.trigger='newidentity';input.version=2
  assert.equal(JSON.stringify(old.identityProfile.profile),snapshot);assert(Object.isFrozen(old.identityProfile.profile));assert(Object.isFrozen(old.identityProfile.profile.identity))
  const request=requestFor(h,old);await old.provider.generate(request)
  assert.equal(h.calls[0].payload.lora[0].model,'taboorealm:100@1001')
  const next=await factory.createImageProvider(undefined,pilot);assert.equal(next.identityProfile.profile.version,2);assert.equal(next.identityProfile.profile.identity.model,'synthetic:999@2')
})
