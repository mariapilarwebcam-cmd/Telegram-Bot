'use strict'

// Real TypeScript modules, transpiled only in memory. No .env, providers or network.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const REGISTRY = '@/lib/character-image-profiles'
const RESOLVER = '@/lib/image-generation-profile'
const KEY = 'female_best_friends_gf'
const pilot = Object.freeze({ gender: 'female', archetype: 'best_friends_gf' })
const enabled = Object.freeze({ CHARACTER_IMAGE_PROFILES_ENABLED: 'true', CHARACTER_IMAGE_PROFILE_ALLOWLIST: KEY })
const plain = value => JSON.parse(JSON.stringify(value))

function harness(env = {}) {
  const cache = new Map()
  const imports = []
  const calls = []
  function forbidden(action) {
    calls.push(action)
    assert.fail(`Offline boundary violated: ${action}`)
  }
  function load(name) {
    assert.ok([REGISTRY, RESOLVER].includes(name), `Unexpected dependency: ${name}`)
    imports.push(name)
    if (cache.has(name)) return cache.get(name)
    const source = readFileSync(path.join(root, `${name.slice(2)}.ts`), 'utf8')
    const result = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
      reportDiagnostics: true,
    })
    assert.equal((result.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
    const exports = {}
    cache.set(name, exports)
    vm.runInNewContext(result.outputText, {
      exports, require: load, process: { env: Object.freeze({ ...env }) }, Error,
      fetch() { return forbidden('fetch') },
      console: {
        log() { forbidden('console.log') },
        warn() { forbidden('console.warn') },
        error() { forbidden('console.error') },
      },
    }, { filename: name, timeout: 1000 })
    return exports
  }
  const registry = load(REGISTRY).CHARACTER_IMAGE_PROFILES
  const resolver = load(RESOLVER)
  return { registry, ...resolver, imports, calls }
}

const h = harness()
test('reference identity is versioned by catalog key, independent of user row and name', () => {
  const reference = 'https://images.invalid/reference.jpg?v=8'
  const first = h.resolveCharacterImageIdentity({ ...pilot, id: 1, character_name: 'One' }, reference)
  const second = h.resolveCharacterImageIdentity({ ...pilot, id: 2, character_name: 'Two' }, reference)
  assert.deepEqual(plain(first), { characterKey: KEY, version: 1, mode: 'reference', referenceImageUrl: reference })
  assert.deepEqual(plain(first), plain(second))
  assert.ok(Object.isFrozen(first))
  assert.notEqual(h.resolveCharacterImageIdentity({ gender: 'male', archetype: pilot.archetype }, reference).characterKey, KEY)
  for (const character of [null, {}, { ...pilot, gender: 'other' }, { ...pilot, archetype: '../x' }]) {
    assert.throws(() => h.resolveCharacterImageIdentity(character, reference), /character_image_identity_invalid/)
  }
  assert.throws(() => h.resolveCharacterImageIdentity(pilot, ''), /character_image_identity_invalid/)
})
const resolve = h.resolveImageGenerationProfile
const profile = () => plain(h.registry[KEY])
const select = value => resolve(pilot, { env: enabled, profiles: { [KEY]: value } })
const legacy = (result, providerId, reason) => {
  assert.deepEqual(plain(result), { mode: 'legacy', providerId, reason })
  assert.ok(Object.isFrozen(result))
}

test('registry preserves the owner-confirmed pilot parameters', () => {
  assert.deepEqual(Object.keys(h.registry), [KEY])
  assert.deepEqual(profile(), {
    version: 1, architecture: 'z_image_turbo', model: 'runware:z-image@turbo',
    identity: { model: 'taboorealm:100@1001', trigger: 'fbgfchar', weight: 1 },
    steps: 8, CFGScale: 1, width: 768, height: 1024,
    appearance: 'adult anime woman, long voluminous wavy dark brown hair, warm brown eyes, soft feminine facial features, curvy natural body proportions',
  })
})

test('registry, profile, identity and allowlist are frozen against mutation', () => {
  for (const object of [h.registry, h.registry[KEY], h.registry[KEY].identity, h.CHARACTER_IMAGE_PROFILE_ALLOWLIST]) {
    assert.ok(Object.isFrozen(object))
    assert.throws(() => { object.injected = true }, TypeError)
  }
  assert.throws(() => { h.registry[KEY].identity.weight = 0.5 }, TypeError)
  assert.deepEqual(Array.from(h.CHARACTER_IMAGE_PROFILE_ALLOWLIST), [KEY])
})

test('default options use an empty synthetic process.env and remain disabled', () => {
  legacy(resolve(pilot), 'runware', 'disabled')
})

for (const flag of [undefined, 'false', ' false ']) {
  test(`disabled flag ${JSON.stringify(flag)} never reads identity or profiles`, () => {
    const options = { env: { CHARACTER_IMAGE_PROFILES_ENABLED: flag } }
    Object.defineProperty(options, 'profiles', { get() { assert.fail('Registry accessed while disabled') } })
    legacy(resolve(null, options), 'runware', 'disabled')
  })
}

for (const flag of ['', ' ', 'TRUE', 'False', '1', '0', 'yes']) {
  test(`invalid flag ${JSON.stringify(flag)} throws explicitly`, () => {
    assert.throws(() => resolve(pilot, { env: { ...enabled, CHARACTER_IMAGE_PROFILES_ENABLED: flag } }),
      { message: 'character_image_profiles_flag_invalid' })
  })
}

for (const provider of [undefined, 'runware', ' runware ']) {
  test(`Runware selection ${JSON.stringify(provider)} resolves the server catalog identity`, () => {
    const result = resolve(pilot, { env: { ...enabled, IMAGE_PROVIDER: provider, CHARACTER_IMAGE_PROFILES_ENABLED: ' true ' } })
    assert.equal(result.mode, 'identity_lora')
    assert.equal(result.providerId, 'runware')
    assert.equal(result.characterKey, KEY)
    assert.deepEqual(plain(result.profile), profile())
  })
}

for (const provider of ['', ' ', 'unknown', 'RUNWARE', 'WIRO']) {
  test(`invalid provider ${JSON.stringify(provider)} errors even with the flag off`, () => {
    assert.throws(() => resolve(pilot, { env: { IMAGE_PROVIDER: provider } }), { message: 'image_provider_invalid' })
  })
}

for (const provider of ['wiro', ' wiro ']) {
  test(`Wiro default ${JSON.stringify(provider)} permits authorized character override only`, () => {
    legacy(resolve(pilot, { env: { IMAGE_PROVIDER: provider } }), 'wiro', 'disabled')
    assert.equal(resolve(pilot, { env: { ...enabled, IMAGE_PROVIDER: provider } }).mode, 'identity_lora')
    legacy(resolve({ gender: 'male', archetype: 'actor' }, {
      env: { ...enabled, IMAGE_PROVIDER: provider, CHARACTER_IMAGE_PROFILES_ENABLED: 'invalid' },
    }), 'wiro', 'character_not_enabled')
  })
}

test('allowlist is independent of registry entries and never normalizes historical keys', () => {
  for (const character of [
    { gender: 'female', archetype: 'model' },
    { gender: 'male', archetype: 'best_friends_gf' },
    { gender: 'female', archetype: KEY },
    { gender: 'female', archetype: 'constructor' },
    { gender: 'female', archetype: 'prototype' },
  ]) {
    const key = `${character.gender}_${character.archetype}`
    legacy(resolve(character, { env: enabled, profiles: { [key]: profile() } }), 'runware', 'character_not_enabled')
  }
})

for (const [index, character] of [
  null, undefined, [], {}, { id: 123 },
  { ...pilot, gender: 'Female' }, { ...pilot, gender: 'other' },
  { ...pilot, archetype: '' }, { ...pilot, archetype: '__proto__' },
  { ...pilot, archetype: ' best_friends_gf' }, { ...pilot, archetype: 'best-friends-gf' },
  { ...pilot, archetype: 123 }, { ...pilot, archetype: 'a'.repeat(81) },
].entries()) {
  test(`invalid server identity ${index} throws, never falls back`, () => {
    assert.throws(() => resolve(character, { env: enabled }), { message: 'character_image_identity_invalid' })
  })
}

test('model and AIR fields attached to identity or environment cannot override the registry', () => {
  const result = resolve({ ...pilot, model: 'untrusted', identity: { model: 'untrusted' } }, {
    env: { ...enabled, RUNWARE_MODEL: 'untrusted', RUNWARE_LORA_MODEL: 'untrusted' },
  })
  assert.deepEqual(plain(result.profile), profile())
})

test('own-property lookup rejects inherited profiles and accepts a null-prototype registry', () => {
  for (const profiles of [{}, Object.create({ [KEY]: profile() }), []]) {
    assert.throws(() => resolve(pilot, { env: enabled, profiles }), { message: 'character_image_profile_missing' })
  }
  const profiles = Object.assign(Object.create(null), { [KEY]: profile() })
  assert.equal(resolve(pilot, { env: enabled, profiles }).mode, 'identity_lora')
  assert.equal(Object.prototype[KEY], undefined)
})

test('selected profile is a deeply frozen snapshot of the injected server registry', () => {
  const input = profile()
  const result = select(input)
  assert.notEqual(result.profile, input)
  assert.notEqual(result.profile.identity, input.identity)
  for (const object of [result, result.profile, result.profile.identity]) assert.ok(Object.isFrozen(object))
  input.identity.weight = 0.25
  input.appearance = 'changed'
  assert.equal(result.profile.identity.weight, 1)
  assert.deepEqual(plain(result.profile), profile())
})

for (const [label, mutate] of [
  ['undefined', () => undefined], ['null', () => null], ['array', () => []],
  ['missing field', p => { delete p.width; return p }],
  ['extra field', p => ({ ...p, seed: 123 })],
  ['symbol field', p => ({ ...p, [Symbol('extra')]: true })],
  ['inherited fields', p => Object.create(p)],
  ['identity null', p => ({ ...p, identity: null })],
  ['identity array', p => ({ ...p, identity: [] })],
  ['identity missing field', p => { delete p.identity.trigger; return p }],
  ['identity extra field', p => { p.identity.style = true; return p }],
  ['identity symbol', p => { p.identity[Symbol('extra')] = true; return p }],
]) {
  test(`invalid profile shape: ${label}; no silent fallback`, () => {
    assert.throws(() => select(mutate(profile())), { message: 'character_image_profile_invalid' })
  })
}

const invalidFields = {
  version: [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1'],
  architecture: ['sdxl', '', null], model: ['civitai:101055@128078', '', null],
  steps: [0, 51, 1.5, NaN, Infinity, '8'], CFGScale: [0, 2, NaN, Infinity, '1'],
  width: [127, 129, 2064, 768.5, NaN, Infinity, '768'],
  height: [127, 129, 2064, 1024.5, NaN, Infinity, '1024'],
  appearance: ['', ' ', ' adult woman', 'adult woman ', 'adult\nwoman', 'adult\u007fwoman', 'a'.repeat(1001), null],
  'identity.model': ['', '10011@1', 'taboorealm:100', 'https://invalid', ' taboorealm:100@1001', 'a'.repeat(201), null],
  'identity.trigger': ['', ' ', ' fbgfchar', 'fbgfchar\n', 'fbgf\u0085char', 'a'.repeat(201), null],
  'identity.weight': [0, -1, 2.01, NaN, Infinity, -Infinity, '1', null],
}
for (const [field, values] of Object.entries(invalidFields)) {
  for (const [index, value] of values.entries()) {
    test(`invalid profile value ${field}[${index}] errors instead of legacy fallback`, () => {
      const input = profile()
      if (field.startsWith('identity.')) input.identity[field.slice(9)] = value
      else input[field] = value
      assert.throws(() => select(input), { message: 'character_image_profile_invalid' })
    })
  }
}

test('reviewed local numeric boundaries are accepted', () => {
  for (const overrides of [
    { version: Number.MAX_SAFE_INTEGER, steps: 1, width: 128, height: 2048 },
    { steps: 50, width: 2048, height: 128 },
  ]) assert.equal(select({ ...profile(), ...overrides }).mode, 'identity_lora')
  for (const weight of [0.01, 2]) {
    const input = profile()
    input.identity.weight = weight
    assert.equal(select(input).profile.identity.weight, weight)
  }
})

test('only the two real modules load, with zero network or logging calls', () => {
  assert.deepEqual([...new Set(h.imports)].sort(), [REGISTRY, RESOLVER].sort())
  assert.deepEqual(h.calls, [])
  assert.throws(() => harness().resolveImageGenerationProfile(pilot, { env: enabled, profiles: { [KEY]: undefined } }),
    { message: 'character_image_profile_invalid' })
})