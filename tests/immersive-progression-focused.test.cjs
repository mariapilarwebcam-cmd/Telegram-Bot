'use strict'

const assert=require('node:assert/strict')
const {test}=require('node:test')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const load=loader()
const {immersiveStage}=load('lib/immersive-progression.ts')
const {buildSystemPrompt,getIntensity}=load('lib/ai.ts')
const {audioCharacterPrompt}=load('lib/multimedia-personality.ts')
const {composeCharacterPersonality,CHARACTER_PERSONALITIES}=load('lib/character-personalities.ts')
const {CHARACTER_IMAGE_PROFILES}=load('lib/character-image-profiles.ts')
const {composeWardrobePhoto}=load('lib/image-presentation-selection.ts')
const {NATURAL_CONVERSATION_ENABLED}=load('lib/conversation-style.ts')

test('all 72 personalities use the same five-stage progression in dialogue, voice notes and eligible portraits',async()=>{
 const profiles=Object.entries(CHARACTER_IMAGE_PROFILES)
 assert.equal(profiles.length,72)
 assert.equal(NATURAL_CONVERSATION_ENABLED,false)
 const noWardrobe={execute:async()=>({rows:[]})}
 for(const [key,profile] of profiles){
  const [gender,...role]=key.split('_')
  const archetype=role.join('_')
  for(const [index,threshold] of [0,5,15,40,90].entries()){
   const level=index+1
   const stage=immersiveStage(level)
   for(const [language,languageIndex] of [['es',0],['en',1]]){
    const identity={gender,archetype,language,level,name:'Test'}
    const expected=CHARACTER_PERSONALITIES[key][language].identity
    const text=buildSystemPrompt(language,getIntensity(threshold),level,composeCharacterPersonality({...identity,channel:'chat'}))
    const audio=audioCharacterPrompt({...identity,immersiveLevel:level})
    assert.ok(text.includes(expected)&&text.includes(stage[language]),key)
    assert.ok(audio.includes(expected)&&audio.includes(stage.audio[languageIndex]),key)
   }
   const {composition,quotaComposition}=await composeWardrobePhoto(noWardrobe,'u',{id:1},{characterKey:key,profile,gender,level,photoStyle:'immersive'})
   assert.ok(stage.portrait.flat().some(expression=>composition.prompt.includes(expression)),key)
   assert.equal(composition.poolMatch.level,level)
   assert.equal(composition.compositorVersion,quotaComposition.compositorVersion)
  }
 }
})

test('a reduced content ceiling still governs the portrait and newer direction has priority',async()=>{
 const key='female_nurse'
 const {composition}=await composeWardrobePhoto({execute:async()=>({rows:[]})},'u',{id:1},{
  characterKey:key,profile:CHARACTER_IMAGE_PROFILES[key],gender:'female',level:5,maximumLevel:1,photoStyle:'immersive',
  hint:'no smiling',semanticFields:{expression:'warm amused expression'},semanticScope:'fixture',
 })
 assert.equal(composition.poolMatch.level,1)
 assert.match(composition.prompt,/composed serious expression/)
 assert.doesNotMatch(composition.prompt,/warm amused expression|tender, /)
})
