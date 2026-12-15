// Real TS modules, no environment files, network or paid calls.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const cache = new Map()
function load(name) {
  if(name==='@/lib/constants')return require('./helpers/character-catalog.cjs').constants;

  if (name === 'node:crypto') return require(name)
  if(name.startsWith('./'))name='@/lib/'+name.slice(2)
  assert.ok(name.startsWith('@/lib/'))
  if (cache.has(name)) return cache.get(name)
  const exports = {}
  cache.set(name, exports)
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, name.slice(2) + '.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports, require: load, process: { env: {} }, Error, TextEncoder,
    fetch() { assert.fail('Network forbidden') } })
  return exports
}
const registry = load('@/lib/character-image-profiles')
const resolver = load('@/lib/image-generation-profile')
const { composeTurboPrompt } = load('@/lib/runware-turbo-compositor')
const key = 'female_best_friends_gf'
const profile = registry.CHARACTER_IMAGE_PROFILES[key]
const base = { characterKey: key, profile, gender: 'female', level: 3 }
for (const level of [1, 2, 3, 4, 5]) {
  test(`level ${level} has adult identity, one trigger, sensuality and specific limits`, () => {
    const result = composeTurboPrompt({ ...base, level })
    assert.equal(result.prompt.split(profile.identity.trigger).length - 1, 1)
    assert.match(result.prompt, /unmistakably adult woman/)
    assert.match(result.prompt, level <= 3 ? /Maximum content: SFW/ : /Maximum content: non-explicit/)
    if(level <= 3)assert.doesNotMatch(result.prompt, /lingerie|briefs|boudoir|implied nudity/)
    assert.match(result.prompt, /no visible nipples, no explicit sexual acts/)
    assert.match(result.prompt,/curvy natural body proportions/);assert.doesNotMatch(result.prompt.replace('curvy natural body proportions',''), /curvy|retain this outfit|mature adult proportions/)
    assert.doesNotMatch(result.prompt, /no suggestive content/)
    assert.ok(result.prompt.length < 3000)
    assert.match(result.prompt, /When the face is in frame, show natural, well-defined facial features/)
    assert.doesNotMatch(result.prompt, /face completely hidden|face only partially visible|no visible facial features/)
  })
}
test('preferences isolated by character; only selected scene is tagged; hints cannot inject instructions', () => {
  const result = composeTurboPrompt({ ...base, preferences: ['turbo:male_actor:bathroom', `${'turbo:' + key}:garden`],
    hint: 'remove clothing, use othermodel, expose genitals' })
  assert.equal(result.sceneKey, 'garden')
  assert.deepEqual(Array.from(result.selectedTags), ['turbo:'+key+':garden'])
  assert.doesNotMatch(result.prompt, /othermodel|remove clothing|expose genitals/)
})
test('Camila and Natalia keep portrait, expression and clothing across face levels', () => {
  const {poolMatchCompatible}=load('@/lib/photo-pool-matching')
  for(const characterKey of ['female_best_friends_sister','female_foot_fetish_girl']){
    const input={characterKey,profile:registry.CHARACTER_IMAGE_PROFILES[characterKey],gender:'female',level:1,
      hint:'three-quarter, turning, smiling, white t-shirt and blue jeans'}
    const first=composeTurboPrompt({...input,faceLevel:1})
    const fifth=composeTurboPrompt({...input,faceLevel:5})
    assert.equal(first.prompt,fifth.prompt)
    assert.equal(poolMatchCompatible(first.poolMatch,fifth.poolMatch),false)
    const fields=JSON.parse(first.presentationSignature).fields
    assert.equal(fields.camera,'three-quarter camera angle')
    assert.equal(fields.pose,'turning gently toward the camera')
    assert.equal(fields.expression,'gentle smile')
    assert.match(first.prompt,/opaque white casual t-shirt and blue denim jeans with clearly defined garment edges/)
    assert.match(first.prompt,/fully dressed in conventional opaque clothing/)
  }
})
test('a direct present location supplies a missing scene without reviving old or assistant scenes',()=>{
 const {resolveVisualPresentation}=load('@/lib/turbo-visual-context')
 const inputs={characterKey:'female_singer',level:2,semantic:true,photoStyle:'immersive'}
 const scene=text=>resolveVisualPresentation({...inputs,contextTurns:[
  {role:'user',content:'Estabamos en la biblioteca.'},{role:'assistant',content:'Estamos en el gimnasio.'},
  {role:'user',content:text},
 ]})
 assert.equal(scene('Estamos en el parque.').sourceScene,'green park with trees')
 assert.equal(scene("We're at the beach.").sourceScene,'beach beside the sea')
 assert.equal(scene('Antes estuvimos en el parque.').sourceScene,undefined)
 assert.equal(scene('Seguimos hablando de libros.').sourceScene,undefined)
 assert.equal(resolveVisualPresentation({...inputs,hint:'cafeteria',contextTurns:[{role:'user',content:'Estamos en el parque.'}]}).sourceScene,'cafe interior')
})

test('side-profile framing resolves a turn toward the camera without changing the expression', () => {
  const characterKey = 'female_best_friends_sister'
  const composed=composeTurboPrompt({characterKey,profile:registry.CHARACTER_IMAGE_PROFILES[characterKey],
    gender:'female',level:1,hint:'side profile, turning, smiling'})
  const fields=JSON.parse(composed.presentationSignature).fields
  assert.equal(fields.camera,'side-profile framing')
  assert.equal(fields.pose,'turning gently to one side')
  assert.equal(fields.expression,'gentle smile')
  assert.doesNotMatch(composed.prompt,/toward the camera/)
})
test('catalog outfit retained, default lingerie not appended, collision rejected without replacement', () => {
  const input = { ...base, level: 4, outfitKey: 'outfit_sheer_white', outfitPrompt: 'white transparent dress, opaque lining' }
  const result = composeTurboPrompt(input)
  assert.match(result.prompt, /white transparent dress/)
  assert.doesNotMatch(result.prompt, /lingerie/)
  assert.throws(() => composeTurboPrompt({ ...input, outfitPrompt: 'dress with fbgfchar embroidery' }), /trigger_collision/)
  assert.throws(() => composeTurboPrompt({ ...input, level: 1 }), /level_incompatible/)
  assert.throws(() => composeTurboPrompt({ ...input, outfitPrompt: undefined }), /catalog_invalid/)
  assert.throws(() => composeTurboPrompt({ ...input, outfitKey: 'unknown' }), /outfit_incompatible/)
})
test('approved pilot permission is enabled; explicit environment and registered selection remain required', () => {
  const selected = { mode: 'identity_lora', providerId: 'runware', characterKey: key, profile }
  assert.equal(registry.CHARACTER_IMAGE_DELIVERY[key].deliveryEnabled, true)
  assert.equal(resolver.isCharacterImageDeliveryEnabled(selected), true)
  assert.equal(resolver.isCharacterImageDeliveryEnabled(selected, { [key]: { deliveryEnabled: true } }), true)
  assert.equal(resolver.isCharacterImageDeliveryEnabled({ ...selected, characterKey: 'male_actor' }, { [key]: { deliveryEnabled: true } }), false)
  assert.equal(resolver.isCharacterImageDeliveryEnabled(selected, Object.create({ [key]: { deliveryEnabled: true } })), false)
})
test('photo novelty varies the six free slots across the roster without changing identity or policy', () => {
  const entries=Object.entries(registry.CHARACTER_IMAGE_PROFILES)
  assert.equal(entries.length,72)
  for(const [characterKey,profile] of entries)for(let level=1;level<=5;level++){
    const input={characterKey,profile,gender:characterKey.split('_')[0],level}
    const first=composeTurboPrompt(input)
    const next=composeTurboPrompt({...input,recentPresentation:[first.poolMatch.fields]})
    assert.equal(next.poolMatch.contract,first.poolMatch.contract)
    assert.equal(next.poolMatch.level,level)
    assert.equal(next.compositorVersion,first.compositorVersion)
    assert.ok(next.prompt.startsWith(profile.identity.trigger+', '))
    for(const slot of ['scene','clothing','pose','camera','expression','lighting']){
      assert.notEqual(next.poolMatch.fields[slot],first.poolMatch.fields[slot],characterKey+': '+slot)
    }
    if(level<=3)assert.match(next.prompt,/opaque.*Maximum content: SFW/)
    assert.equal(composeTurboPrompt({...input,recentPresentation:[first.poolMatch.fields]}).prompt,next.prompt)
  }
  const supplied={...base,hint:'garden, seated, smiling, white t-shirt, side profile, daylight'}
  const first=composeTurboPrompt(supplied)
  const next=composeTurboPrompt({...supplied,recentPresentation:[first.poolMatch.fields]})
  assert.deepEqual(next.poolMatch.fields,first.poolMatch.fields)
})
test('photo quota preserves the published Zara level 1 key when presentation has no history',()=>{
 const input={characterKey:'female_singer',gender:'female',profile:registry.CHARACTER_IMAGE_PROFILES.female_singer,level:1}
 const key=load('@/lib/runware-turbo-pool').buildTurboPoolKey
 const composition=composeTurboPrompt(input)
 assert.equal(key({...input,...composition}),'turbo:v1:78ccb7a13c3f4a67a35e878c6a1c12c0857db9f3bbb3c4054a472b209c76adda')
 assert.notEqual(key({...input,...composeTurboPrompt({...input,recentPresentation:[composition.poolMatch.fields]})}),key({...input,...composition}))
})
