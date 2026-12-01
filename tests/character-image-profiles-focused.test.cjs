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

function harness(env = {}, delivery = { [KEY]: { deliveryEnabled: true } }) {
  let productionRegistry
  const cache = new Map()
  const imports = []
  const calls = []
  function forbidden(action) {
    calls.push(action)
    assert.fail(`Offline boundary violated: ${action}`)
  }
  function load(name) {
    if (name === './levels') name = '@/lib/levels'
    assert.ok([REGISTRY, RESOLVER, '@/lib/constants', '@/lib/levels', '@/lib/character-image-composition','@/lib/content-policy'].includes(name), `Unexpected dependency: ${name}`)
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
    if (name === REGISTRY) {
      productionRegistry = { ...exports }
      if (delivery !== null) exports.CHARACTER_IMAGE_DELIVERY = delivery
    }
    return exports
  }
  const registry = load(REGISTRY).CHARACTER_IMAGE_PROFILES
  const resolver = load(RESOLVER)
  return { registry, ...resolver, imports, calls, productionRegistry, constants:load('@/lib/constants') }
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
  assert.equal(Object.keys(h.registry).length, 72)
  assert.ok(Object.hasOwn(h.registry, KEY))
  assert.deepEqual(profile(), {
    version: 1, architecture: 'z_image_turbo', model: 'runware:z-image@turbo',
    identity: { model: 'taboorealm:100@1001', trigger: 'fbgfchar', weight: 1 },
    steps: 8, CFGScale: 1, width: 768, height: 1024,
    appearance: 'adult anime woman, long voluminous wavy dark brown hair, warm brown eyes, soft feminine facial features',
  })
})

test('registry, profile, identity and allowlist are frozen against mutation', () => {
  for (const object of [h.registry, h.registry[KEY], h.registry[KEY].identity, h.CHARACTER_IMAGE_PROFILE_ALLOWLIST]) {
    assert.ok(Object.isFrozen(object))
    assert.throws(() => { object.injected = true }, TypeError)
  }
  assert.throws(() => { h.registry[KEY].identity.weight = 0.5 }, TypeError)
  assert.deepEqual(Array.from(h.CHARACTER_IMAGE_PROFILE_ALLOWLIST).sort(), Object.keys(h.registry).sort())
})

test('default empty configuration cannot reactivate retired SDXL', () => {
  assert.throws(()=>resolve(pilot),/turbo_profile_required/)
})

for (const flag of [undefined, 'false', ' false ']) {
  test(`disabled flag ${JSON.stringify(flag)} never reads identity or profiles`, () => {
    const options = { env: { CHARACTER_IMAGE_PROFILES_ENABLED: flag } }
    Object.defineProperty(options, 'profiles', { get() { assert.fail('Registry accessed while disabled') } })
    assert.throws(()=>resolve(null, options),/turbo_profile_required/)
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
    assert.throws(() => resolve({ gender: 'male', archetype: 'actor' }, {
      env: { ...enabled, IMAGE_PROVIDER: provider, CHARACTER_IMAGE_PROFILES_ENABLED: 'invalid' },
    }), {message:'character_image_profiles_flag_invalid'})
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
    assert.throws(() => resolve(character, { env: enabled, profiles: { [key]: profile() } }), {
      message:h.CHARACTER_IMAGE_PROFILE_ALLOWLIST.includes(key) ? 'character_image_profile_not_authorized' : 'character_image_identity_invalid',
    })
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

test('only profile/resolver and immutable constants/levels load, with zero network or logging calls', () => {
  assert.deepEqual([...new Set(h.imports)].sort(), [REGISTRY, RESOLVER, '@/lib/constants', '@/lib/levels', '@/lib/character-image-composition','@/lib/content-policy'].sort())
  assert.deepEqual(h.calls, [])
  assert.throws(() => harness().resolveImageGenerationProfile(pilot, { env: enabled, profiles: { [KEY]: undefined } }),
    { message: 'character_image_profile_invalid' })
})
// Exact owner-authorized original export, embedded so this suite is independent of personal paths.
const SOURCE_EXPORT = [
  {
    "nombre": "Caballero - Z Image Turbo - 1500 pasos",
    "trigger": "male_knight",
    "air": "taboorealm:915003@1"
  },
  {
    "nombre": "Cantante - Z Image Turbo - 1500 pasos",
    "trigger": "female_singer",
    "air": "taboorealm:915002@1"
  },
  {
    "nombre": "Elusarca Anime Style",
    "trigger": "Elusarca",
    "air": "taboorealm:10011@1"
  },
  {
    "nombre": "Enfermera - Z Image Turbo - 1500 pasos",
    "trigger": "female_nurse",
    "air": "taboorealm:915005@1"
  },
  {
    "nombre": "Female Best Friends GF - 1500",
    "trigger": "fbgfchar",
    "air": "taboorealm:100@1001"
  },
  {
    "nombre": "female_actor",
    "trigger": "factrchar",
    "air": "taboorealm:935008@1"
  },
  {
    "nombre": "female_best_friends_sister",
    "trigger": "fbfschar",
    "air": "taboorealm:935009@1"
  },
  {
    "nombre": "female_boss",
    "trigger": "fbosschar",
    "air": "taboorealm:935010@1"
  },
  {
    "nombre": "female_chef",
    "trigger": "fchefchar",
    "air": "taboorealm:925001@1"
  },
  {
    "nombre": "female_cyborg_assassin",
    "trigger": "fcyachar",
    "air": "taboorealm:925002@1"
  },
  {
    "nombre": "female_doctor",
    "trigger": "fdocchar",
    "air": "taboorealm:925003@1"
  },
  {
    "nombre": "female_elf",
    "trigger": "felfchar",
    "air": "taboorealm:925004@1"
  },
  {
    "nombre": "female_fallen_angel",
    "trigger": "ffachar",
    "air": "taboorealm:925005@1"
  },
  {
    "nombre": "female_foot_fetish_girl",
    "trigger": "fffgchar",
    "air": "taboorealm:925006@1"
  },
  {
    "nombre": "female_goth_dom",
    "trigger": "fgdchar",
    "air": "taboorealm:925007@1"
  },
  {
    "nombre": "female_hairdresser",
    "trigger": "fhdrchar",
    "air": "taboorealm:925008@1"
  },
  {
    "nombre": "female_kitsune",
    "trigger": "fkitchar",
    "air": "taboorealm:925009@1"
  },
  {
    "nombre": "female_maid",
    "trigger": "fmaidchar",
    "air": "taboorealm:925010@1"
  },
  {
    "nombre": "female_model",
    "trigger": "fmodchar",
    "air": "taboorealm:925011@1"
  },
  {
    "nombre": "female_model_student",
    "trigger": "fmstchar",
    "air": "taboorealm:980010@1"
  },
  {
    "nombre": "female_musician",
    "trigger": "fmuscchar",
    "air": "taboorealm:925012@1"
  },
  {
    "nombre": "female_neighbor",
    "trigger": "fneichar",
    "air": "taboorealm:980011@1"
  },
  {
    "nombre": "female_nun_fantasy",
    "trigger": "fnunchar",
    "air": "taboorealm:925013@1"
  },
  {
    "nombre": "female_psycho",
    "trigger": "fpsychchar",
    "air": "taboorealm:935001@1"
  },
  {
    "nombre": "female_schoolmate",
    "trigger": "fschmchar",
    "air": "taboorealm:935002@1"
  },
  {
    "nombre": "female_stepmom",
    "trigger": "fstmchar",
    "air": "taboorealm:935003@1"
  },
  {
    "nombre": "female_stepsister",
    "trigger": "fstschchar",
    "air": "taboorealm:935004@1"
  },
  {
    "nombre": "female_trainer",
    "trigger": "female_trainer",
    "air": "taboorealm:980001@1"
  },
  {
    "nombre": "female_tsundere",
    "trigger": "ftsunchar",
    "air": "taboorealm:935005@1"
  },
  {
    "nombre": "female_vampire_lady",
    "trigger": "vylmora",
    "air": "taboorealm:970001@1"
  },
  {
    "nombre": "female_werewolf_f",
    "trigger": "wlvaryn",
    "air": "taboorealm:970002@1"
  },
  {
    "nombre": "female_witch",
    "trigger": "viorvex",
    "air": "taboorealm:970003@1"
  },
  {
    "nombre": "female_yandere",
    "trigger": "ynravi",
    "air": "taboorealm:970004@1"
  },
  {
    "nombre": "female_yoga_instructor",
    "trigger": "yogavya",
    "air": "taboorealm:970005@1"
  },
  {
    "nombre": "Luchador MMA - Z Image Turbo - 1500 pasos",
    "trigger": "mmmafighterchar",
    "air": "taboorealm:915009@1"
  },
  {
    "nombre": "male_actor",
    "trigger": "actriven",
    "air": "taboorealm:970006@1"
  },
  {
    "nombre": "male_angel_m",
    "trigger": "aelvorn",
    "air": "taboorealm:970007@1"
  },
  {
    "nombre": "male_artist",
    "trigger": "artvian",
    "air": "taboorealm:970008@1"
  },
  {
    "nombre": "male_barber",
    "trigger": "mbarberchar",
    "air": "taboorealm:980009@1"
  },
  {
    "nombre": "male_basketball_player",
    "trigger": "male_basketball_player",
    "air": "taboorealm:970009@1"
  },
  {
    "nombre": "male_best_friends_bf",
    "trigger": "male_best_friends_bf",
    "air": "taboorealm:970010@1"
  },
  {
    "nombre": "male_best_friends_brother",
    "trigger": "male_best_friends_brother",
    "air": "taboorealm:970011@1"
  },
  {
    "nombre": "male_bodyguard",
    "trigger": "male_bodyguard",
    "air": "taboorealm:970012@1"
  },
  {
    "nombre": "male_boss",
    "trigger": "male_boss",
    "air": "taboorealm:970013@1"
  },
  {
    "nombre": "male_ceo",
    "trigger": "male_ceo",
    "air": "taboorealm:970014@1"
  },
  {
    "nombre": "male_chef",
    "trigger": "mchefchar",
    "air": "taboorealm:935006@1"
  },
  {
    "nombre": "male_childhood_friend",
    "trigger": "male_childhood_friend",
    "air": "taboorealm:970015@1"
  },
  {
    "nombre": "male_dark_hunter",
    "trigger": "male_dark_hunter",
    "air": "taboorealm:970016@1"
  },
  {
    "nombre": "male_demon_lord",
    "trigger": "male_demon_lord",
    "air": "taboorealm:970017@1"
  },
  {
    "nombre": "male_doctor",
    "trigger": "male_doctor",
    "air": "taboorealm:970018@1"
  },
  {
    "nombre": "male_dragon_lord",
    "trigger": "male_dragon_lord",
    "air": "taboorealm:970019@1"
  },
  {
    "nombre": "male_elf_prince",
    "trigger": "male_elf_prince",
    "air": "taboorealm:970020@1"
  },
  {
    "nombre": "male_firefighter",
    "trigger": "mfirechar",
    "air": "taboorealm:935007@1"
  },
  {
    "nombre": "male_incubus_lord",
    "trigger": "male_incubus_lord",
    "air": "taboorealm:980007@1"
  },
  {
    "nombre": "male_neighbor",
    "trigger": "male_neighbor",
    "air": "taboorealm:980006@1"
  },
  {
    "nombre": "male_oni_male",
    "trigger": "male_oni_male",
    "air": "taboorealm:980008@1"
  },
  {
    "nombre": "male_psycho",
    "trigger": "male_psycho",
    "air": "taboorealm:980002@1"
  },
  {
    "nombre": "male_schoolmate",
    "trigger": "male_schoolmate",
    "air": "taboorealm:980003@1"
  },
  {
    "nombre": "male_stepbrother",
    "trigger": "male_stepbrother",
    "air": "taboorealm:980004@1"
  },
  {
    "nombre": "male_stepdad",
    "trigger": "male_stepdad",
    "air": "taboorealm:980005@1"
  },
  {
    "nombre": "male_surfer_m",
    "trigger": "male_surfer_m",
    "air": "taboorealm:925014@1"
  },
  {
    "nombre": "male_tattoo_artist",
    "trigger": "male_tattoo_artist",
    "air": "taboorealm:925015@1"
  },
  {
    "nombre": "male_teacher",
    "trigger": "male_teacher",
    "air": "taboorealm:925016@1"
  },
  {
    "nombre": "male_trainer",
    "trigger": "male_trainer",
    "air": "taboorealm:925017@1"
  },
  {
    "nombre": "male_vampire_lord",
    "trigger": "male_vampire_lord",
    "air": "taboorealm:925018@1"
  },
  {
    "nombre": "male_werewolf_m",
    "trigger": "male_werewolf_m",
    "air": "taboorealm:925019@1"
  },
  {
    "nombre": "male_writer",
    "trigger": "male_writer",
    "air": "taboorealm:925020@1"
  },
  {
    "nombre": "Musico - Z Image Turbo - 1500 pasos",
    "trigger": "male_musician",
    "air": "taboorealm:915004@1"
  },
  {
    "nombre": "Profesora - Z Image Turbo - 1500 pasos",
    "trigger": "fteachchar",
    "air": "taboorealm:915006@1"
  },
  {
    "nombre": "Rapero - Z Image Turbo - 1500 pasos",
    "trigger": "mrapperchar",
    "air": "taboorealm:915010@1"
  },
  {
    "nombre": "Secretaria - Z Image Turbo - 1500 pasos",
    "trigger": "female_secretary",
    "air": "taboorealm:915001@1"
  },
  {
    "nombre": "Sucubo - Z Image Turbo - 1500 pasos",
    "trigger": "fsuccchar",
    "air": "taboorealm:915007@1"
  },
  {
    "nombre": "Surfista - Z Image Turbo - 1500 pasos",
    "trigger": "fsurfchar",
    "air": "taboorealm:915008@1"
  }
]
const SOURCE_ALIASES = {
  "Caballero - Z Image Turbo - 1500 pasos": "male_knight",
  "Cantante - Z Image Turbo - 1500 pasos": "female_singer",
  "Enfermera - Z Image Turbo - 1500 pasos": "female_nurse",
  "Female Best Friends GF - 1500": "female_best_friends_gf",
  "Luchador MMA - Z Image Turbo - 1500 pasos": "male_mma_fighter",
  "Musico - Z Image Turbo - 1500 pasos": "male_musician",
  "Profesora - Z Image Turbo - 1500 pasos": "female_teacher",
  "Rapero - Z Image Turbo - 1500 pasos": "male_rapper",
  "Secretaria - Z Image Turbo - 1500 pasos": "female_secretary",
  "Sucubo - Z Image Turbo - 1500 pasos": "female_succubus",
  "Surfista - Z Image Turbo - 1500 pasos": "female_surfer_f"
}

test('owner export maps exactly 72 identities, 36 per gender, with literal original AIR/triggers', () => {
  const source=h.productionRegistry,keys=Object.keys(h.registry),identities=SOURCE_EXPORT.filter(r=>r.nombre!=='Elusarca Anime Style')
  assert.equal(SOURCE_EXPORT.length,73);assert.equal(identities.length,72)
  assert.equal(new Set(SOURCE_EXPORT.map(r=>r.air)).size,73);assert.equal(new Set(SOURCE_EXPORT.map(r=>r.trigger)).size,73)
  const expected=identities.map(r=>[SOURCE_ALIASES[r.nombre]||r.nombre,r])
  assert.equal(new Set(expected.map(([key])=>key)).size,72)
  assert.deepEqual(keys.slice().sort(),expected.map(([key])=>key).sort())
  assert.equal(keys.filter(k=>k.startsWith('female_')).length,36);assert.equal(keys.filter(k=>k.startsWith('male_')).length,36)
  for(const [key,r]of expected){
    assert.deepEqual(plain(source.CHARACTER_IMAGE_CATALOG[key]),{sourceName:r.nombre,air:r.air,trigger:r.trigger})
    assert.equal(h.registry[key].identity.model,r.air);assert.equal(h.registry[key].identity.trigger,r.trigger)
    assert.equal(h.registry[key].identity.weight,1)
    assert.equal(source.CHARACTER_IMAGE_AVAILABILITY[key].state,'available')
    assert.equal(source.CHARACTER_IMAGE_DELIVERY[key].deliveryEnabled,true)
    for(const object of [h.registry[key],h.registry[key].identity,source.CHARACTER_IMAGE_CATALOG[key],source.CHARACTER_IMAGE_AVAILABILITY[key],source.CHARACTER_IMAGE_DELIVERY[key]])assert(Object.isFrozen(object))
  }
})
test('common owner-confirmed architecture is provenance, not individual or remote certification', () => {
  const p=h.productionRegistry.CHARACTER_IMAGE_CATALOG_PROVENANCE
  assert.equal(p.sha256,'a3e17da8880ed7156a1b2a6863c26eee81d0077ddee75a4f5a1007978720854a')
  assert.equal(p.architectureBasis,'owner_and_training_agent_project_confirmation');assert.equal(p.individualValidation,'pending');assert.equal(p.remoteCompatibilityCertified,false)
  assert.equal(p.trainingModel,'Tongyi-MAI/Z-Image-Turbo');assert.equal(p.trainingArchitecture,'zimage')
  assert.equal(p.trainingAdapter,'ostris/zimage_turbo_training_adapter');assert.equal(p.surfTraining,'female_surfer_f_dual1500_b2_v1')
  for(const [key,p]of Object.entries(h.registry)){
    assert.equal(p.architecture,'z_image_turbo');assert.equal(p.model,'runware:z-image@turbo')
    assert.equal(p.steps,8);assert.equal(p.CFGScale,1);assert.equal(p.width,768);assert.equal(p.height,1024)
    if(key!==KEY){assert.equal(p.appearance,h.constants.CHARACTER_FACES[key]);assert.notEqual(p.appearance,h.registry[KEY].appearance)}
    h.validateCharacterImageProfile(p)
  }
})
test('actual production permissions enable exactly the 72 owner-approved deliveries with explicit environment opt-in', () => {
  const real=harness({},null),env={CHARACTER_IMAGE_PROFILES_ENABLED:'true',CHARACTER_IMAGE_PROFILE_ALLOWLIST:Object.keys(real.registry).join(',')}
  for(const key of Object.keys(real.registry)){
    const split=key.indexOf('_'),character={gender:key.slice(0,split),archetype:key.slice(split+1)}
    const selection=real.resolveImageGenerationProfile(character,{env});assert.equal(selection.mode,'identity_lora');assert.equal(selection.characterKey,key);assert.equal(selection.profile.identity.weight,1);assert.equal(selection.profile.model,'runware:z-image@turbo')
  }
  assert.equal(real.calls.length,0)
})
test('only explicit confirmed absence with no conflicting profile selects Wiro', () => {
  const actor={gender:'male',archetype:'actor'},env={CHARACTER_IMAGE_PROFILES_ENABLED:'true',IMAGE_PROVIDER:'runware'}
  const absence={male_actor:{state:'confirmed_absent'}}
  legacy(resolve(actor,{env,profiles:{},availability:absence}),'wiro','confirmed_lora_absent')
  assert.throws(()=>resolve(actor,{env,availability:absence}),{message:'character_image_availability_conflict'})
  for(const availability of [{},null,[],{male_actor:{state:'unknown'}},{male_actor:{state:'unavailable'}},{male_actor:Object.create({state:'confirmed_absent'})},Object.create(absence)]){
    assert.throws(()=>resolve(actor,{env,profiles:{},availability}),{message:'character_image_availability_unverified'})
  }
  assert.throws(()=>resolve(actor,{env,profiles:{},availability:{male_actor:{state:'available'}}}),{message:'character_image_profile_missing'})
})
test('environment opt-in and separately owned delivery permission are both required', () => {
  for(const delivery of [{},{[KEY]:{deliveryEnabled:false}},Object.create({[KEY]:{deliveryEnabled:true}}),{[KEY]:Object.create({deliveryEnabled:true})}]){
    assert.throws(()=>resolve(pilot,{env:enabled,delivery}),{message:'character_image_profile_not_authorized'})
  }
  assert.throws(()=>resolve(pilot,{env:{...enabled,CHARACTER_IMAGE_PROFILE_ALLOWLIST:''},delivery:{[KEY]:{deliveryEnabled:true}}}),{message:'character_image_profile_not_authorized'})
  assert.equal(resolve(pilot,{env:enabled,delivery:{[KEY]:{deliveryEnabled:true}}}).mode,'identity_lora')
})
test('Elusarca is separate and disabled; Ruby remains historical; Nova and Lilith never alias', () => {
  const styles=h.productionRegistry.CHARACTER_IMAGE_STYLES
  assert.deepEqual(plain(styles.elusarcaAnimeStyle),{name:'Elusarca Anime Style',air:'taboorealm:10011@1',trigger:'Elusarca',enabled:false})
  assert(Object.isFrozen(styles));assert(Object.isFrozen(styles.elusarcaAnimeStyle))
  assert(!Object.hasOwn(h.registry,'female_demon_girl'));assert(!Object.hasOwn(h.registry,'Elusarca'));assert(!Object.hasOwn(h.registry,'elusarcaAnimeStyle'))
  for(const p of Object.values(h.registry)){assert.notEqual(p.identity.model,styles.elusarcaAnimeStyle.air);assert.notEqual(p.identity.trigger,styles.elusarcaAnimeStyle.trigger)}
  assert.equal(h.registry.female_cyborg_assassin.identity.model,'taboorealm:925002@1')
  assert.equal(h.registry.female_succubus.identity.model,'taboorealm:915007@1')
  assert.notEqual(h.registry.female_cyborg_assassin.identity.trigger,h.registry.female_succubus.identity.trigger)
  assert.equal(h.registry.female_surfer_f.identity.model,'taboorealm:915008@1');assert.equal(h.registry.female_surfer_f.identity.trigger,'fsurfchar')
  assert.throws(()=>resolve({gender:'female',archetype:'demon_girl'},{env:enabled}),{message:'character_image_identity_invalid'})
})
