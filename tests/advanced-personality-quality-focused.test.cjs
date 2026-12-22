'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const load=loader()
const {composeCharacterPersonality}=load('lib/character-personalities.ts')
const {immersivePersonalInterests}=load('lib/immersive-personal-interests.ts')
const {buildSystemPrompt,getIntensity}=load('lib/ai.ts')
const {getLevelFromMessages}=load('lib/levels.ts')
const {resolveContentPolicy}=load('lib/content-policy.ts')
const {immersiveAdvancedIntensityInstruction}=load('lib/immersive-progression.ts')
const counts=[40,55,78,89,90,110,180,390]
const countsByLevel={4:[40,55,78,89],5:[90,110,180,390]}
function prompt(key,count,language='es'){
 const division=key.indexOf('_'),gender=key.slice(0,division),archetype=key.slice(division+1),level=getLevelFromMessages(count).level
 const identity=composeCharacterPersonality({gender,archetype,name:'Fixture',language,level,channel:'immersive',evidenceDirected:true,
  personalInterests:immersivePersonalInterests(key,language)})
 return buildSystemPrompt(language,getIntensity(count),level,identity,count,'',true)
}
test('four bands are distinguishable at level 4 and level 5 in both languages for female and male identities',()=>{
 const marks={4:['Nivel 4 inicial','Nivel 4 medio','Nivel 4 alto','Nivel 4 casi umbral'],5:['Nivel 5 inicial','Nivel 5 medio','Nivel 5 alto','Nivel 5 profundo']}
 const english={4:['Early level 4','Mid level 4','High level 4','Level 4 near the threshold'],5:['Early level 5','Mid level 5','High level 5','Deep level 5']}
 for(const key of ['female_nurse','male_writer','female_best_friends_gf','male_actor'])for(const language of ['es','en'])for(const level of [4,5]){
  const prompts=countsByLevel[level].map(count=>prompt(key,count,language))
  assert.equal(new Set(prompts).size,4,key+' '+language+' level '+level)
  prompts.forEach((text,index)=>{
   assert.ok(text.includes((language==='es'?marks:english)[level][index]),key+' '+language+' band '+index)
   assert.ok(text.includes(language==='es'?'Sello propio aquí':'Own signature here'))
   assert.match(text,language==='es'?/no prueba intimidad ni obliga/:/never proves intimacy or obliges/)
   assert.match(text,language==='es'?/si el turno es cotidiano, no lo conviertas en seducción/:/if the moment is everyday, let it stay everyday/)
   assert.doesNotMatch(text,/[\u{1F300}-\u{1FAFF}]/u)
  })
  if(level===5)assert.ok(prompts[0].includes(language==='es'?'un paso más cálida y libre que el nivel 4':'a warmer freer step beyond level 4'))
 }
})
test('level 5 is explicitly warmer than level 4 while staying non-explicit and consent-bound',()=>{
 for(const language of ['es','en']){
  const instruction=immersiveAdvancedIntensityInstruction(5,90,language)
  assert.match(instruction,language==='es'?/un paso más cálida y libre que el nivel 4/:/a warmer freer step beyond level 4/)
  assert.doesNotMatch(instruction,/genital|penetrat|explicit sexual act|nude|desnud[oa]/i)
  for(const count of [90,110,180,390])assert.match(instruction,/^(?:Intensidad disponible|Available intensity)/)
 }
 const safe=buildSystemPrompt('es',resolveContentPolicy(5,{latestText:'Solo amistad'}).intensity,5,
  composeCharacterPersonality({gender:'female',archetype:'nurse',name:'Maya',language:'es',level:5,channel:'immersive',evidenceDirected:true}),90,'',true)
 assert.doesNotMatch(safe,/Intensidad disponible/);assert.match(safe,/Mantener SFW/)
})
test('levels 1-3 stay outside advanced guidance while all configured counts remain in the intended level',()=>{
 for(const count of counts)assert.ok(String(prompt('female_nurse',count)).length<5000)
 for(const count of [15,30,39])assert.doesNotMatch(prompt('female_nurse',count),/Intensidad disponible/)
 for(const count of [40,55,78,89])assert.equal(getLevelFromMessages(count).level,4)
 for(const count of [90,110,180,390])assert.equal(getLevelFromMessages(count).level,5)
})
