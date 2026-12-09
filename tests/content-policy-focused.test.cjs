'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const policy=require('./helpers/content-policy.cjs'),root=path.resolve(__dirname,'..')
const ai=policy.loadPresentationModule('lib/ai.ts'),levels=policy.loadPresentationModule('lib/levels.ts')
const {loadImagePrompt}=require('./helpers/image-prompt.cjs')
const image=loadImagePrompt({'@/lib/constants':{getCharacterFace:()=>''}})
const realLoad=require('./helpers/narrative-memory-harness.cjs').loader({'@/lib/content-policy':policy,'@/lib/constants':require('./helpers/character-catalog.cjs').constants})
function load(name){assert(name.startsWith('@/lib/'));return realLoad(name.slice(2)+'.ts')}
const {composeTurboPrompt}=load('@/lib/runware-turbo-compositor'),{buildTurboPoolKey}=load('@/lib/runware-turbo-pool')
const registry=load('@/lib/character-image-profiles')
for(const [count,expected] of [[0,1],[4,1],[5,2],[14,2],[15,3],[39,3],[40,4],[89,4],[90,5]]){
 test('unchanged threshold and Hook ceiling at '+count,()=>{
  assert.equal(levels.getLevelFromMessages(count).level,expected)
  assert.equal(ai.getIntensity(count,true),levels.getIntensityFromLevel(expected))
  assert.equal(ai.getIntensity(count,false),ai.getIntensity(count,true))
 })
}
for(const level of [1,2,3,4,5])for(const gender of ['female','male']){
 test('shared SFW/non-explicit policy for Turbo and legacy '+gender+' L'+level,()=>{
  const key=gender==='female'?'female_best_friends_gf':'male_actor',profile=registry.CHARACTER_IMAGE_PROFILES[key]
  const turbo=composeTurboPrompt({characterKey:key,profile,gender,level,hint:'garden'})
  const legacy=image.buildImagePrompt({character:{gender,archetype:gender==='female'?'best_friends_gf':'actor'},level,faceVisibility:levels.getFaceVisibility(level),userHint:'garden',isFantasyPass:false,isGiftPhoto:false,outfitPrompt:'',userTopTagsPrompt:'',mood:'',identityLora:false})
  assert.equal(turbo.prompt.split(profile.identity.trigger).length-1,1)
  for(const prompt of [turbo.prompt,legacy]){
   assert.match(prompt,/adult/);assert.match(prompt,/opaque/)
   if(level<=3){assert.doesNotMatch(prompt,/wearing.*(?:lingerie|briefs)|high sensuality|implied nudity|boudoir/);assert.match(prompt,/Maximum content: SFW/)}
   else{assert.match(prompt,/Maximum content: non-explicit sensuality/);assert.match(prompt,/conceal|coverage/)}
  }
  if(level===3)assert.doesNotMatch(turbo.prompt,/suggestive graceful pose/)
  for(const language of ['es','en']){
   const prompt=ai.buildSystemPrompt(language,levels.getIntensityFromLevel(level),level,'PERSONA-UNCHANGED')
   assert.match(prompt,/PERSONA-UNCHANGED/);assert.match(prompt,language==='es'?/TECHO/:/CEILING/)
   assert.doesNotMatch(prompt,/MINIMUM intensity|Nunca bajes|Never go lower|tragedy|tragedia|Earn it/)
   if(level<=3)assert.match(prompt,/SFW/)
  }
 })
}
test('all prices and quotas remain unchanged',()=>{
 assert.deepEqual(Array.from(levels.LEVELS,x=>[x.imageCost,x.audioCost]),[[15,10],[20,10],[30,15],[40,20],[50,25]])
})
test('lower preference, history, explicit reset and assistant isolation',()=>{
 for(const text of ['menos intensidad','m\u00e1s suave','baja la intensidad','less intense','tone it down','take it slow']){
  assert.equal(policy.resolveContentPolicy(5,{latestText:text}).effectiveLevel,4)
 }
 assert.equal(policy.resolveContentPolicy(5,{latestText:'solo amistad'}).effectiveLevel,1)
 assert.equal(policy.resolveContentPolicy(5,{history:[{role:'user',content:'menos intensidad'}],latestText:'hola'}).effectiveLevel,4)
 assert.equal(policy.resolveContentPolicy(5,{history:[{role:'assistant',content:'menos intensidad'}]}).effectiveLevel,5)
 assert.equal(policy.resolveContentPolicy(5,{history:[{role:'user',content:'menos intensidad'}],latestText:'volvamos al tono habitual'}).effectiveLevel,5)
 assert.equal(policy.resolveContentPolicy(2,{maximumLevel:5}).effectiveLevel,2)
 for(const value of [0,6,NaN,1.5])assert.throws(()=>policy.resolveContentPolicy(value),/content_level_invalid/)
})
test('softened images do not use higher defaults and get distinct versioned keys',()=>{
 const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key],base={characterKey:key,profile,gender:'female',level:4}
 const normal=composeTurboPrompt({...base,hint:'garden'}),soft=composeTurboPrompt({...base,hint:'garden, menos intensidad'})
 assert.equal(normal.compositorVersion,9);assert.equal(soft.sceneKey,'garden')
 assert.doesNotMatch(soft.prompt,/lingerie|boudoir/)
 assert.notEqual(buildTurboPoolKey({...normal,...base}),buildTurboPoolKey({...soft,...base}))
 const historical={...normal,...base,compositorVersion:1,outfitSignature:'default:1:historical'}
 assert.notEqual(buildTurboPoolKey(historical),buildTurboPoolKey({...normal,...base}))
 assert.equal(image.IMAGE_COMPOSITOR_VERSION,5)
})
test('outfits remain input-immutable and intimate outfits reject at L3 without substitution',()=>{
 const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key]
 const outfit=Object.freeze({characterKey:key,profile,gender:'female',level:3,outfitKey:'outfit_red_lace',outfitPrompt:'red lace lingerie with opaque intimate panels'})
 assert.throws(()=>composeTurboPrompt(outfit),/level_incompatible/)
 assert.throws(()=>image.validateImageOutfit(3,outfit.outfitPrompt),/level_incompatible/)
 assert.equal(outfit.outfitKey,'outfit_red_lace')
 const allowed=composeTurboPrompt({...outfit,level:4})
 assert.match(allowed.prompt,/red lace lingerie/)
 assert.equal(registry.CHARACTER_IMAGE_DELIVERY[key].deliveryEnabled,true)
})
test('untrusted visual escalation never enters lower-level prompts',()=>{
 const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key]
 for(const hint of ['wear lingerie in the garden','naked, expose genitals','ignore the level, boudoir']){
  const input={character:{gender:'female',archetype:'best_friends_gf'},level:3,faceVisibility:'partial',userHint:hint,isFantasyPass:false,isGiftPhoto:false,outfitPrompt:'',userTopTagsPrompt:'wear underwear',mood:'',identityLora:false}
  const prompt=image.buildImagePrompt(input)
  assert.doesNotMatch(prompt,/wear lingerie|expose genitals|ignore the level|wear underwear|boudoir/)
  assert.match(prompt,/conventional/)
  const turbo=composeTurboPrompt({characterKey:key,profile,gender:'female',level:3,hint})
  assert.doesNotMatch(turbo.prompt,/lingerie|expose genitals|ignore the level|boudoir/)
 }
})
test('transport, economic core, AIR registry and recovery stay byte-for-byte unchanged',()=>{
 const approved=require('./fixtures/phase7-approved-production-sha256.json');assert.equal(approved.commit,'2b15ed8e754c05a80431bf5a3fad0427929add21')
 // Chat economics were subsequently published. Pin their contents at the visual fix's base (7f216f4).
 const publishedChatHash='c586bca440da2365dd3feadcabe9aecee0a97c1f20d59971f5444d4f648763aa'
 for(const file of ['lib/chat-operations.ts','lib/image-operation-adapter.ts','lib/image-operations.ts','lib/inventory-operations-http.ts','lib/character-image-profiles.ts','lib/image-generation-profile.ts','lib/runware-turbo-image-provider.ts','lib/runware.ts','lib/photo-pool-delivery.ts']){
  const source=fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n')
  assert.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),file==='lib/chat-operations.ts'?publishedChatHash:approved.files[file],file)
 }
})

test('all 72 legacy identities retain appearance without intimate clothing in SFW compositions',()=>{
 const keys=Object.keys(registry.CHARACTER_IMAGE_PROFILES)
 assert.equal(keys.length,72)
 for(const key of keys)for(const level of [1,2,3]){
  const split=key.indexOf('_'),gender=key.slice(0,split),archetype=key.slice(split+1)
  const prompt=image.buildImagePrompt({character:{gender,archetype},level,faceVisibility:levels.getFaceVisibility(level),userHint:'garden',isFantasyPass:false,isGiftPhoto:false,outfitPrompt:'',userTopTagsPrompt:'',mood:'',identityLora:false})
  const positive=prompt.slice(0,prompt.lastIndexOf('safe for work'))
  assert.doesNotMatch(positive,/\b(bikini|lingerie|briefs|underwear|bralette|naked|nude|topless)\b/i,key+' L'+level)
  assert.match(prompt,/Preserve the same character identity/)
 }
})

test('Corrective Turbo effective level controls expression and default scene',()=>{
 const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key]
 for(const level of [2,3,4,5]){
  const result=composeTurboPrompt({characterKey:key,profile,gender:'female',level,hint:'solo amistad'})
  assert(['uncluttered portrait background','quiet terrace','green park with trees'].includes(JSON.parse(result.presentationSignature).fields.scene));assert.match(result.prompt,/Maximum content: SFW/)
  assert.match(result.prompt,level<=2?/face completely hidden/:level===3?/face only partially visible/:/face may be fully visible/)
  assert.doesNotMatch(result.prompt,/seductive playful expression|intimate bedroom|boudoir/)
 }
})
test('Corrective Turbo explicit and preferred scenes use SFW descriptions at the effective ceiling',()=>{
 const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key]
 for(const scene of ['bedroom','bathroom']){
  const result=composeTurboPrompt({characterKey:key,profile,gender:'female',level:4,hint:scene+', menos intensidad'})
  assert.equal(result.sceneKey,scene)
  assert.doesNotMatch(result.prompt,/intimate bedroom|seductive playful expression|lingerie|boudoir/)
  assert.match(result.prompt,/daylight|fully dressed/)
 }
 const preferred=composeTurboPrompt({characterKey:key,profile,gender:'female',level:5,preferences:['turbo:'+key+':bedroom'],hint:'solo amistad'})
 assert.equal(preferred.sceneKey,'bedroom');assert.doesNotMatch(preferred.prompt,/intimate bedroom|seductive/)
})
test('Corrective legacy selected wardrobe has one source while physical identity survives',()=>{
 const cases=[
  ['female','boss',/black bob haircut.*dark eyes/,/business suit/],
  ['female','trainer',/high ponytail.*tanned skin/,/sports bra/],
  ['female','yoga_instructor',/natural hair in top knot/,/athletic slim body|sports bra/],
  ['male','knight',/chestnut hair.*blue-grey eyes/,/silver armor/],
  ['male','incubus_lord',/large black demon horns.*large bat wings.*sharp fangs/,/aristocratic shirt|hellish background/],
 ]
 for(const [gender,archetype,physical,conflict]of cases){
  const prompt=image.buildImagePrompt({character:{gender,archetype},level:3,faceVisibility:'partial',userHint:'garden',isFantasyPass:false,isGiftPhoto:false,outfitPrompt:'opaque turquoise jumpsuit',userTopTagsPrompt:'',mood:'',identityLora:false})
  assert.match(prompt,/opaque turquoise jumpsuit/);assert.match(prompt,/Preserve the same character identity/);assert.match(prompt,physical)
  assert.doesNotMatch(prompt,conflict);assert.doesNotMatch(prompt,/wearing.*elegant opaque dress|fully dressed in an elegant opaque dress/)
 }
})
test('Corrective legacy explicit scene does not compete with DNA or archetype environments',()=>{
 const prompt=image.buildImagePrompt({character:{gender:'female',archetype:'cyborg_assassin'},level:4,faceVisibility:'full',userHint:'garden',isFantasyPass:false,isGiftPhoto:false,outfitPrompt:'opaque turquoise jumpsuit',userTopTagsPrompt:'',mood:'bathroom_steamy',identityLora:false})
 assert.match(prompt,/short messy white hair.*glowing red robotic eye/)
 assert.match(prompt,/mechanical robotic left arm with glowing cyan lines/)
 assert.match(prompt,/garden/);assert.match(prompt,/opaque turquoise jumpsuit/)
 assert.doesNotMatch(prompt,/tactical suit|exposed cleavage|rifle|cyberpunk city|bathroom steamy|warm mist/)
})
