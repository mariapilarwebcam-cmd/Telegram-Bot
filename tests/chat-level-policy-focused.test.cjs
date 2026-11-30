'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const {setup:baseSetup,OWNER}=require('./helpers/chat-operations-harness.cjs')
const fs=require('node:fs'),path=require('node:path')
const gender=require('./helpers/narrative-memory-harness.cjs').loader()('lib/gender.ts')
async function setup(t,options){
 const h=await baseSetup(t,options)
 // D is active: this fixture needs its real schema to test earned intensity,
 // rather than the intentional conservative ceiling for unavailable memory.
 await h.db.executeMultiple(fs.readFileSync(path.resolve(__dirname,'../migrations/029_narrative_memory.sql'),'utf8'))
 return h
}
for(const [before,level,intensity] of [[4,2,'HIGH'],[14,3,'VERY_HIGH'],[39,4,'MAXIMUM'],[89,5,'ULTRA']]){
 test('actual chat uses one next counter for personality, intensity and response at '+before,async t=>{
  const h=await setup(t,{bonus:10})
  for(let n=0;n<before;n++)await h.db.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES(?,1,'user','synthetic')",args:[OWNER]})
  const r=h.route({realPrompts:true}),res=await r.post({message:'hola'}),body=await res.json()
  assert.equal(res.status,200,JSON.stringify(body));assert.equal(body.level,level);assert.equal(body.intensity,intensity)
  assert.equal(body.total_user_messages,before+1);assert.deepEqual(r.counts.personalityLevels,[level])
  assert.equal(r.counts.provider,1);assert.equal(body.photo_offer_available,false)
 })
}
test('Hook first response, replay and remaining units keep the economic contract and level ceiling',async t=>{
 const h=await setup(t,{bonus:0,hookUsed:false}),r=h.route({realPrompts:true}),request_id=crypto.randomUUID()
 const a=await r.post({request_id,message:'hola'}),body=await a.json()
 assert.equal(a.status,200,JSON.stringify(body));assert.equal(body.intensity,'NORMAL');assert.equal(body.level,1)
 assert.equal(body.hook_messages_remaining,5);assert.equal(body.photo_offer_available,false)
 assert.match(r.counts.prompt,/curiosity|curiosidad|Presentacion/);assert.doesNotMatch(r.counts.prompt,/tragedia|tragedy|MAXIMUM|urgente|muy pocos/)
 const replay=await r.post({request_id,message:'hola'});assert.equal(replay.status,200);assert.deepEqual(await replay.json(),body)
 assert.equal(r.counts.provider,1)
 const next=await r.post({message:'hola otra vez'}),nextBody=await next.json()
 assert.equal(next.status,200,JSON.stringify(nextBody));assert.equal(nextBody.hook_messages_remaining,4)
 assert.equal(nextBody.intensity,'NORMAL');assert.equal(nextBody.photo_offer_available,false)
 assert.equal((await h.db.execute("SELECT COUNT(*) n FROM gem_transactions")).rows[0].n,0)
})

test('real chat keeps all gender combinations inclusive independently of interest in both languages',async t=>{
 const h=await setup(t,{bonus:100})
 for(const lang of ['es','en'])for(const characterGender of ['male','female'])for(const userGender of ['male','female']){
  await h.db.execute({sql:'UPDATE users SET language=?,gender=?,interested_in=? WHERE telegram_id=?',args:[lang,userGender,characterGender==='male'?'female':'male',OWNER]})
  await h.db.execute({sql:'UPDATE user_characters SET gender=?,archetype=? WHERE id=1',args:[characterGender,'actor']})
  const r=h.route({realPrompts:true}),response=await r.post({message:lang==='es'?'Hola, quiero conocerte.':'Hi, I want to get to know you.'}),body=await response.json()
  assert.equal(response.status,200,JSON.stringify(body));assert.equal(r.counts.provider,1)
  const rules=gender.buildGenderRules(userGender,characterGender,lang)
  assert.equal(r.counts.prompt.split(rules).length-1,1)
  assert.ok(r.counts.prompt.startsWith(lang==='es'?'Responde UNICAMENTE en espanol.':'Respond ONLY in English.'))
  assert.doesNotMatch(r.counts.prompt,/Contexto romántico:|Romantic context:|heterosexual|\bstraight\b/)
  assert.equal(body.response,'Synthetic response')
 }
})
test('actual chat honors lower intensity while preserving earned level, cost and replay',async t=>{
 const h=await setup(t,{bonus:10})
 for(let n=0;n<89;n++)await h.db.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES(?,1,'user','synthetic')",args:[OWNER]})
 const r=h.route({realPrompts:true}),request_id=crypto.randomUUID(),res=await r.post({request_id,message:'menos intensidad'}),body=await res.json()
 assert.equal(res.status,200,JSON.stringify(body));assert.equal(body.level,5);assert.equal(body.intensity,'MAXIMUM')
 assert.deepEqual(r.counts.personalityLevels,[4]);assert.equal((await h.balance()).bonus_gems,9)
 assert.match(r.counts.prompt,/TECHO/);assert.doesNotMatch(r.counts.prompt,/Nunca bajes|Never go lower/)
 assert.equal((await r.post({request_id,message:'menos intensidad'})).status,200);assert.equal(r.counts.provider,1)
 assert.equal((await h.balance()).bonus_gems,9)
})

test('last Hook unit keeps its narrative mode and the next request remains economically blocked',async t=>{
 const h=await setup(t,{bonus:0,hook:1,hookUsed:true}),r=h.route({realPrompts:true})
 const res=await r.post({message:'hola'}),body=await res.json()
 assert.equal(res.status,200,JSON.stringify(body));assert.equal(body.hook_messages_remaining,0)
 assert.equal(body.is_hook_mode,true);assert.equal(body.intensity,'NORMAL')
 assert.match(r.counts.prompt,/curiosidad/);assert.doesNotMatch(r.counts.prompt,/tragedia|Earn it|Nunca bajes/)
 const blocked=await r.post({message:'hola otra vez'})
 assert.equal(blocked.status,200);assert.equal((await blocked.json()).blocked,true);assert.equal(r.counts.provider,1)
 assert.equal((await h.db.execute("SELECT COUNT(*) n FROM gem_transactions")).rows[0].n,0)
})

test('037 conversation language overrides only dialogue and shares the selected voice style',async t=>{
 const h=await setup(t,{bonus:10});await h.db.executeMultiple(fs.readFileSync(path.resolve(__dirname,'../migrations/037_linguistic_preferences.sql'),'utf8'))
 const p=require('./helpers/narrative-memory-harness.cjs').loader()('lib/linguistic-preferences.ts')
 await h.db.execute("UPDATE users SET language='en' WHERE telegram_id='123456789'")
 let preferences=await p.saveLinguisticPreferences(h.db,OWNER,{...p.defaultLinguisticPreferences('es'),es_female:'es_es_female'})
 const spanish=h.route({realPrompts:true}),r=await spanish.post({message:'Hola'});assert.equal(r.status,200);assert(spanish.counts.prompt.startsWith('Responde UNICAMENTE en espanol.'));assert.match(spanish.counts.prompt,/peninsular/);assert.equal(spanish.counts.provider,1)
 preferences=await p.saveLinguisticPreferences(h.db,OWNER,{...preferences,language:'en'})
 const english=h.route({realPrompts:true});assert.equal((await english.post({message:'Hello'})).status,200);assert(english.counts.prompt.startsWith('Respond ONLY in English.'));assert.doesNotMatch(english.counts.prompt,/peninsular/);assert.equal(english.counts.provider,1)
 assert.equal((await h.db.execute("SELECT language FROM users WHERE telegram_id='123456789'")).rows[0].language,'en')
})
