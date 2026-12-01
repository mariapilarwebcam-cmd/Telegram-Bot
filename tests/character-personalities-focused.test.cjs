const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path')
const {CHARACTER_PERSONALITIES:catalog,composeCharacterPersonality:compose}=require('./helpers/character-personalities.cjs')
const constants=require('./helpers/character-catalog.cjs').constants
const {loadPresentationModule}=require('./helpers/content-policy.cjs'),ai=loadPresentationModule('lib/ai.ts'),policy=loadPresentationModule('lib/content-policy.ts')
const canonical=[...Object.keys(constants.ARCHETYPES_FEMALE.es).map(k=>'female_'+k),...Object.keys(constants.ARCHETYPES_MALE.es).map(k=>'male_'+k)].sort()
test('canonical catalog exact coverage, immutable individual identity and five distinct stages',()=>{
 assert.equal(canonical.length,72);assert.deepEqual(Object.keys(catalog).sort(),canonical)
 for(const lang of ['es','en']){
  const identities=new Set()
  for(const key of canonical){const entry=catalog[key][lang];assert.equal(entry.stages.length,5,key);assert.equal(new Set(entry.stages).size,5,key)
   assert(Object.isFrozen(entry));assert(Object.isFrozen(entry.stages));assert(!identities.has(entry.identity),key);identities.add(entry.identity)
   assert(entry.identity.length>100);assert(entry.identity.length<650);assert(entry.stages.every(s=>s.length>12&&s.length<150))
  }
 }
})
for(const key of canonical)for(const level of [1,2,3,4,5])for(const language of ['es','en']){
 test(key+' L'+level+' '+language,()=>{
  const split=key.indexOf('_'),input={gender:key.slice(0,split),archetype:key.slice(split+1),level,language,name:'Configured-Name-72'}
  const output=compose(input),entry=catalog[key][language]
  assert(output.includes(JSON.stringify(input.name)));assert(output.includes(entry.identity));assert(output.includes(entry.stages[level-1]))
  for(let n=0;n<5;n++)if(n!==level-1)assert(!output.includes(entry.stages[n]),'inactive stage leaked')
  assert.equal(compose({...input,name:'Renamed-Character'}).replace('"Renamed-Character"','"Configured-Name-72"'),output)
  assert(output.length<1300)
  const prompt=ai.buildSystemPrompt(language,policy.resolveContentPolicy(level).intensity,level,output)
  assert.match(prompt,language==='es'?/TECHO/:/CEILING/)
  if(level<=3)assert.match(prompt,/SFW/)
  if(language==='en')assert.doesNotMatch(entry.identity+' '+entry.stages[level-1],/\b(Eres|comparte|conserva|cercan[i?]a|habla de)\b/)
  else assert.doesNotMatch(entry.identity+' '+entry.stages[level-1],/\b(You are|share a|choose|discuss|without demanding)\b/)
  assert.doesNotMatch(entry.stages[level-1],/^(exige|amenaza|a[i?]sla|vigila|demands?|threaten|isolate|monitor)\b/i)
 })
}
test('controlled invalid inputs and no profile fallback',()=>{
 const input={gender:'female',archetype:'witch',level:1,language:'en',name:'Custom'}
 for(const change of [{gender:'other'},{archetype:'ruby'},{level:0},{level:6},{level:1.5},{language:'fr'},{name:''},{name:'x'.repeat(101)},{name:'bad\u0000name'}])assert.throws(()=>compose({...input,...change}),/personality_/)
})
test('lower intensity preserves identity and selects only the softer stage',()=>{
 for(const key of canonical){const i=key.indexOf('_'),effective=policy.resolveContentPolicy(5,{latestText:'solo amistad'})
  const output=compose({gender:key.slice(0,i),archetype:key.slice(i+1),name:'Custom',level:effective.effectiveLevel,language:'en'})
  assert(output.includes(catalog[key].en.identity));assert(output.includes(catalog[key].en.stages[0]));assert(!output.includes(catalog[key].en.stages[4]))
 }
})
test('phase7 protected economic, LoRA, visual, pool and recovery modules remain exact',()=>{
 const approved=require('./fixtures/phase7-approved-production-sha256.json');assert.equal(approved.commit,'2b15ed8e754c05a80431bf5a3fad0427929add21')
 for(const file of ['lib/chat-operations.ts','lib/audio-legacy-operations.ts','lib/audio-operations.ts','lib/image-operations.ts','lib/image-prompt.ts','lib/runware-turbo-compositor.ts','lib/character-image-profiles.ts','lib/content-policy.ts','lib/commercial-opportunities.ts','lib/photo-pool-delivery.ts','package.json','package-lock.json'])
 assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(__dirname,'..',file))).digest('hex'),approved.files[file],file)
})
