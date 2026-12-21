'use strict'
const assert=require('node:assert/strict')
const {test}=require('node:test')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const load=loader()
const {CHARACTER_PERSONALITIES:catalog,composeCharacterPersonality:compose}=load('lib/character-personalities.ts')
const {immersivePersonalInterests}=load('lib/immersive-personal-interests.ts')
const {buildSystemPrompt,getIntensity}=load('lib/ai.ts')
const {getLevelFromMessages}=load('lib/levels.ts')
const {resolveContentPolicy}=load('lib/content-policy.ts')
const {immersiveStage,immersiveFamiliarity,immersiveDirectorProgress}=load('lib/immersive-progression.ts')
const {planImmersiveDirection}=load('lib/immersive-director.ts')

const subject=(key,level,language,evidenceDirected=true)=>{
 const divider=key.indexOf('_'),gender=key.slice(0,divider),archetype=key.slice(divider+1)
 return compose({gender,archetype,name:'Fixture',language,level,channel:'immersive',evidenceDirected,
  personalInterests:immersivePersonalInterests(key,language)})
}
const prompt=(key,count,language='es')=>{
 const level=getLevelFromMessages(count).level
 return buildSystemPrompt(language,getIntensity(count),level,subject(key,level,language),count,'',true)
}

test('all 72 individual identities keep their own ES/EN nuance in advanced evidence-directed prompts',()=>{
 const keys=Object.keys(catalog);assert.equal(keys.length,72)
 for(const language of ['es','en']){
  for(const level of [4,5])assert.equal(new Set(keys.map(key=>catalog[key][language].stages[level-1])).size,72)
  for(const key of keys){
   const entry=catalog[key][language]
   for(const level of [1,2,3]){
    const text=subject(key,level,language)
    assert.ok(text.includes(entry.identity))
    assert.equal(entry.stages.some(stage=>text.includes(stage)),false,key+' L'+level)
   }
   for(const level of [4,5]){
    const text=subject(key,level,language)
    assert.ok(text.includes(entry.identity),key+' identity')
    assert.ok(text.includes(entry.stages[level-1]),key+' own advanced nuance')
    assert.equal(entry.stages.some((stage,index)=>index!==level-1&&text.includes(stage)),false,key+' stage isolation')
    assert.ok(text.includes(immersivePersonalInterests(key,language)),key+' interest')
    assert.ok(text.length<1300,key+' length')
   }
  }
 }
})

test('Maya progresses at 15, 40, 78 and 90 messages without changing the established level thresholds',()=>{
 const counts=[15,40,78,90],levels=counts.map(count=>getLevelFromMessages(count).level)
 assert.deepEqual(levels,[3,4,4,5])
 const prompts=counts.map(count=>prompt('female_nurse',count))
 assert.doesNotMatch(prompts[0],/Intensidad disponible/)
 assert.match(prompts[1],/Intensidad disponible — Nivel 4 inicial/)
 assert.match(prompts[2],/Intensidad disponible — Nivel 4 alto/)
 assert.match(prompts[3],/Intensidad disponible — Nivel 5 inicial/)
 assert.equal(prompts[1].includes(immersiveStage(4).es),false,'unified mode must not reintroduce old earned-relationship stage')
 assert.notEqual(prompts[1].split('Intensidad disponible')[1],prompts[2].split('Intensidad disponible')[1])
 assert.notEqual(prompts[2].split('Intensidad disponible')[1],prompts[3].split('Intensidad disponible')[1])
 assert.ok(prompts[3].includes('Sello propio aquí'))
 assert.ok(prompts[3].includes(catalog.female_nurse.es.stages[4]))
 assert.deepEqual(counts.map(count=>immersiveFamiliarity(getLevelFromMessages(count).level,count)),[0,0,76,0])
})

test('the advanced ceiling remains optional and a requested lower intensity removes the guidance',()=>{
 const zh=resolveContentPolicy(5,{latestText:'Solo amistad'})
 const identity=subject('female_nurse',5,'es')
 const safe=buildSystemPrompt('es',zh.intensity,5,identity,90,'',true)
 assert.doesNotMatch(safe,/Intensidad disponible/)
 assert.match(safe,/Mantener SFW/)
 const en=prompt('male_writer',78,'en')
 assert.match(en,/Available intensity — High level 4/)
 assert.match(en,/own voice, identity and context/)
 assert.match(en,/a boundary or lower intensity prevails/)
})

test('messages select available intensity but never become evidence of trust in the unified director',()=>{
 assert.equal(immersiveDirectorProgress(true,4,78,0),0)
 assert.equal(immersiveDirectorProgress(true,4,78,2),60)
 assert.equal(immersiveDirectorProgress(false,4,78,0),76)
 const context=stageProgress=>({seed:'synthetic',language:'es',message:'Hola.',
  history:[],personality:'Atenta, serena y de humor suave.',stageProgress,familiarity:0,
  establishedScene:false,changedScene:false,recall:false})
 assert.equal(planImmersiveDirection(context(0)).initiative,'follow')
 assert.equal(planImmersiveDirection(context(76)).initiative,'offer')
 assert.equal(planImmersiveDirection({...context(76),personality:'Reservada y callada.'}).initiative,'follow')
 assert.equal(planImmersiveDirection({...context(76),message:'No quiero seguir.'}).initiative,'respect')
})
