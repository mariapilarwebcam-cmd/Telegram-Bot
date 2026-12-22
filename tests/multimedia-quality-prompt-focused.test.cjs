'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const load=loader()
const registry=load('lib/character-image-profiles.ts')
const {composeTurboPrompt}=load('lib/runware-turbo-compositor.ts')
const {resolveVisualPresentation}=load('lib/turbo-visual-context.ts')
const {getLevelFromMessages}=load('lib/levels.ts')
const {immersiveFamiliarity}=load('lib/immersive-progression.ts')
const people=['female_nurse','female_singer','female_best_friends_gf','male_writer','male_actor']
const fields=(key,level,extra={})=>{
 const gender=key.slice(0,key.indexOf('_'))
 return JSON.parse(composeTurboPrompt({characterKey:key,gender,profile:registry.CHARACTER_IMAGE_PROFILES[key],level,...extra}).presentationSignature).fields
}
test('the five visual levels have distinct, gradual fallback vocabularies across personalities',()=>{
 for(const key of people){
  const levels=[1,2,3,4,5].map(level=>fields(key,level))
  assert.equal(new Set(levels.map(value=>JSON.stringify(value))).size,5,key)
  for(const value of levels)for(const slot of ['scene','pose','expression','clothing','lighting','camera'])assert.ok(value[slot],key+' '+slot)
  for(const value of levels.slice(3))assert.notEqual(value.scene,'uncluttered portrait background',key)
 }
 assert.ok(new Set(people.map(key=>fields(key,4).scene)).size>1)
 assert.ok(new Set(people.map(key=>fields(key,5).pose)).size>1)
 assert.ok(new Set(people.map(key=>fields(key,4).clothing)).size>1)
})
test('established narrative scene and explicit user choices remain authoritative at advanced levels',()=>{
 for(const level of [4,5]){
  const current=resolveVisualPresentation({characterKey:'female_nurse',gender:'female',level,photoStyle:'immersive',semantic:true,
   contextTurns:[{role:'user',content:'Estamos en la biblioteca.'}]})
  assert.equal(current.sourceScene,'library with bookshelves')
  assert.equal(current.fields.scene,'library with bookshelves')
  assert.notEqual(current.fields.camera,undefined)
 }
 const chosen=fields('male_writer',4,{hint:'cafeteria, seated, smiling, blue jeans, daylight, three-quarter'})
 assert.equal(chosen.scene,'cafe interior');assert.equal(chosen.clothing,'blue denim jeans')
 assert.equal(chosen.expression,'gentle smile');assert.equal(chosen.camera,'three-quarter camera angle')
})
test('advanced fallbacks remain identity-safe and avoid generic neutral portraits',()=>{
 for(const key of ['female_nurse','male_writer']){
  const profile=registry.CHARACTER_IMAGE_PROFILES[key]
  const input={characterKey:key,gender:key.split('_')[0],profile,level:4}
  const first=composeTurboPrompt(input)
  assert.match(first.prompt,new RegExp(profile.identity.trigger))
  assert.match(first.prompt,/Preserve the character's original anatomy/)
  assert.match(first.prompt,/Maximum content: non-explicit/)
  assert.doesNotMatch(first.prompt,/genitals?[^;]{0,20}(visible|exposed) sex|explicit sexual acts allowed/)
  const next=composeTurboPrompt({...input,recentPresentation:[JSON.parse(first.presentationSignature).fields]})
  assert.notDeepEqual(JSON.parse(next.presentationSignature).fields,JSON.parse(first.presentationSignature).fields)
 }
 const prior=fields('female_nurse',4)
 for(const level of [5])assert.notDeepEqual(fields('female_nurse',level),prior)
 assert.equal(getLevelFromMessages(78).level,4)
 assert.equal(getLevelFromMessages(90).level,5)
})
test('Maya changes visual direction at 40, 78 and 90 messages using editorial progress only',()=>{
 const at=count=>{
  const level=getLevelFromMessages(count).level
  const visualProgress=immersiveFamiliarity(level,count)
  return {level,visualProgress,fields:fields('female_nurse',level,{visualProgress})}
 }
 const early=at(40),late=at(78),next=at(90)
 assert.equal(early.level,4);assert.equal(late.level,4);assert.equal(next.level,5)
 assert.equal(early.visualProgress,0);assert.equal(late.visualProgress,76)
 assert.notDeepEqual(early.fields,late.fields)
 assert.notDeepEqual(late.fields,next.fields)
})

test('level 1 night lighting keeps the original rotation without changing other levels or explicit light',()=>{
 const at=(level,previous=[],hint)=>fields('female_nurse',level,{
  contextTurns:[{role:'user',content:'Ya es de noche.'}],hint,recentPresentation:previous,
 }).lighting
 const soft='soft evening light',side='soft evening light with gentle side illumination'
 assert.equal(at(1),soft)
 assert.equal(at(1,[{lighting:soft}]),side)
 assert.equal(at(1,[{lighting:side}]),soft)
 for(const level of [2,3])assert.equal(at(level,[{lighting:soft}]),soft)
 for(const level of [4,5])assert.equal(at(level,[{lighting:soft}]),'warm lamplight with gentle shadows')
 assert.equal(at(1,[{lighting:soft}],'moonlight'),'soft moonlight')
})
