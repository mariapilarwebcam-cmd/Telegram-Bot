const {test}=require('node:test')
const assert=require('node:assert/strict')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {setup}=require('./helpers/chat-operations-harness.cjs')
const load=loader(), text=load('lib/natural-chat.ts')
test('written output removes inline stage directions and keeps legitimate asides',()=>{
 const cases=[
  ['(Con una sonrisa profesional) Hola.','Hola.'],
  ['Claro. (Levanto una ceja, sin perder la calma) Cu\u00e9ntame.','Claro. Cu\u00e9ntame.'],
  ['(With a warm smile) Hey (at 6 pm).','Hey (at 6 pm).'],
  ['Fine [I raise an eyebrow]. _She nods_ *He laughs*','Fine.'],
  ['\uFF08Sonr\u00ede\uFF09 Hola (ma\u00f1ana).','Hola (ma\u00f1ana).'],
  ['Okay (I smile','Okay'],
  ['Voy (si deja de llover).','Voy (si deja de llover).'],
  ['It works (I think).','It works (I think).'],
  ['(Creo que s\u00ed)','(Creo que s\u00ed)'],
  ['A las seis (18:00), \u00bfvale?','A las seis (18:00), \u00bfvale?'],
 ]
 for(const [raw,expected] of cases)assert.equal(text.naturalBubbles(raw).join('\n\n'),expected,raw)
})
test('history projection preserves written dialogue, user input, IDs and original rows',()=>{
 const rows=[
  {id:1,role:'user',content:'*I wave* Hi'},
  {id:2,role:'assistant',content:'The room feels warm.\n*She smiles*\n"Hi (good to see you)."'},
  {id:3,role:'assistant',content:'She sits beside you and thinks about work.'},
  {id:4,role:'assistant',content:'(I nod) Tomorrow (at noon).',display_bubbles_json:'["(I nod) Tomorrow (at noon)."]'},
 ]
 const original=JSON.stringify(rows), projected=text.naturalChatHistory(rows)
 assert.equal(JSON.stringify(rows),original)
 assert.deepEqual(Array.from(projected,r=>[r.id,r.content]),[[1,'*I wave* Hi'],[2,'Hi (good to see you).'],[4,'Tomorrow (at noon).']])
 assert.equal(text.displayDialogue(['(I nod) Hello'],'(I nod) Hello').bubbles[0],'(I nod) Hello')
})
test('all characters have messaging context independent from immersive stages and grammar',()=>{
 const personalities=load('lib/character-personalities.ts'), ai=load('lib/ai.ts'), gender=load('lib/gender.ts')
 const {digitalVoice}=load('lib/chat-digital-profiles.ts')
 for(const key of Object.keys(personalities.CHARACTER_PERSONALITIES))for(const language of ['es','en'])for(let level=1;level<=5;level++){
  const [sex,...parts]=key.split('_'),input={gender:sex,archetype:parts.join('_'),name:'Alias',language,level}
  const personality=personalities.composeCharacterPersonality({...input,channel:'natural-chat'})
  const immersive=personalities.composeCharacterPersonality({...input,channel:'chat'})
  assert.ok(personality.includes(digitalVoice(key,language)))
  assert.ok(!personality.includes(personalities.CHARACTER_PERSONALITIES[key][language].identity))
  assert.ok(immersive.includes(personalities.CHARACTER_PERSONALITIES[key][language].identity))
  assert.ok(personality.length<immersive.length)
  assert.doesNotMatch(personality,/Ejemplo solo si encaja|Example only if relevant/)
  const prompt=ai.buildNaturalSystemPrompt(language,'ULTRA',level,personality)
  assert.doesNotMatch(prompt,/poses y gestos|suggestive gestures/)
  assert.doesNotMatch(gender.buildGenderRules('male',sex,language,'natural'),/inmersiva|immersive/)
  assert.match(gender.buildGenderRules('male',sex,language),/inmersiva|immersive/)
 }
})
test('changing to natural projects history before inference and recovers the cleaned turn once',async t=>{
 const h=await setup(t,{style:'immersive',bonus:8})
 const opening='*She smiles*\\n"Hello."'.replaceAll('\\n','\n')
 await h.db.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('123456789',1,'assistant',?)",args:[opening]})
 await h.db.execute("UPDATE users SET conversation_style='natural'")
 const r=h.route({realPrompts:true,narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},provider:async()=>'(Con una sonrisa profesional) Hola.\n[[bubble]]\nTe leo (sin prisa).'})
 const id=require('node:crypto').randomUUID()
 const response=await r.post({request_id:id})
 const body=await response.json()
 assert.equal(response.status,200,JSON.stringify(body))
 assert.deepEqual(body.display_bubbles,['Hola.','Te leo (sin prisa).'])
 assert.ok(r.counts.messages.every(m=>m.content!=='Hello.'))
 assert.ok(r.counts.messages.every(m=>!m.content.includes('She smiles')))
 assert.equal((await h.db.execute('SELECT content FROM conversation_history WHERE id=1')).rows[0].content,opening)
 await h.db.execute("UPDATE users SET conversation_style='immersive'")
 assert.deepEqual(await (await r.post({request_id:id})).json(),body)
 assert.equal(r.counts.provider,1)
 assert.equal(await h.count('gem_transactions'),1)
})
test('cleaned output retains D/F/V offsets in a single simulated inference',async()=>{
 let calls=0
 const ai=loader({fetch:async()=>{
  calls++
  return Response.json({choices:[{finish_reason:'stop',message:{content:'(I nod) Sure (at noon).\n<D:d>{"through":2,"ops":[]}\n<F:f>{"v":2,"fit":"yes","media":"photo","scene":null,"source":{"turn":0,"start":0,"end":5}}\n<V:v>{"v":2,"o":[]}'}}]})
 }})('lib/ai.ts')
 const result=await ai.generateNaturalChatResponse([{role:'user',content:'photo'}],'prompt','NORMAL','d','f','v')
 assert.equal(calls,1)
 assert.equal(result.reply,'Sure (at noon).')
 assert.equal(result.delta.through,2)
 assert.equal(result.commercial.media,'photo')
 assert.equal(result.visual.ops.length,0)
})

test('unmarked historical dialogue survives without bubble metadata',()=>{
 const rows=[
  {id:1,role:'assistant',content:'Hola, \u00bfc\u00f3mo est\u00e1s?'},
  {id:2,role:'assistant',content:'I was thinking about that book (the one you mentioned).'},
  {id:3,role:'assistant',content:'*She smiles* Hello again.'},
  {id:4,role:'assistant',content:'She sits beside you and thinks about work.'},
 ]
 // Unmarked dialogue is retained while identifiable scene actions are removed.
 const projected=text.naturalChatHistory(rows)
 assert.deepEqual(Array.from(projected,r=>r.id),[1,2,3])
 assert.equal(projected[0].content,rows[0].content)
 assert.equal(projected[1].content,rows[1].content)
 assert.equal(projected[2].content,'Hello again.')
})

test('projected evidence keeps the cited user and assistant after omitted rows',()=>{
 const rows=[
  {id:1,role:'assistant',content:'(I nod)'},
  {id:2,role:'user',content:'photo in the garden'},
  {id:3,role:'assistant',content:'*She smiles*\n"I am in the garden."'},
 ]
 const projected=text.naturalChatHistory(rows)
 assert.deepEqual(Array.from(projected,r=>r.id),[2,3])
 const parser=load('lib/chat-auxiliary-protocol.ts')
 const visible='Sure.'
 const result=parser.splitChatAuxiliary(visible+'<D:d>{"v":2,"seen":[0],"ops":[[0,0,5,"preference"]]}<F:f>{"v":2,"fit":"yes","media":"photo","scene":"garden","source":{"turn":1,"start":0,"end":19}}<V:v>{"v":2,"o":[]}',projected,'d','f','v')
 assert.equal(result.learning.ops[0][1],0)
 assert.equal(result.commercial.source.turn,1)
 assert.equal(projected[result.commercial.source.turn].id,3)
 assert.equal(result.visual.ops.length,0)
 const sources=[{id:0,userId:0,text:projected[0].content,contextIndex:0}]
 assert.equal(load('lib/narrative-learning-protocol.ts').verifyLearningDelta(result.learning,sources),result.learning)
})

test('a completed reply containing only parentheses refunds and publishes no blank message',async t=>{
 const h=await setup(t,{style:'natural',bonus:8})
 const r=h.route({realPrompts:true,narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},provider:async()=>'(Con una sonrisa profesional)\n(Levanto una ceja, sin perder la calma)'})
 const response=await r.post({})
 assert.equal(response.status,502)
 assert.equal((await response.json()).status,'refunded')
 assert.equal(r.counts.provider,1)
 assert.equal(await h.count('conversation_history'),0)
 assert.equal(Number((await h.balance()).bonus_gems),8)
})

test('natural and immersive turns keep progression, individual voice, display and one debit',async t=>{
 const scenarios=[
  {name:'Zara',sex:'female',archetype:'singer',language:'es',level:1,count:0,style:'natural',text:'Hoy cocin\u00e9 pasta.',reply:'Qu\u00e9 rico.',bubbles:['Qu\u00e9 rico.']},
  {name:'Maya',sex:'female',archetype:'nurse',language:'en',level:2,count:4,style:'immersive',text:'Shall we take a walk?',reply:'*Maya puts her book down.* "Sure."'},
  {name:'Elena',sex:'female',archetype:'best_friends_gf',language:'es',level:3,count:14,style:'natural',text:'Me haces re\u00edr. Me gusta hablar contigo.',reply:'A m\u00ed tambi\u00e9n. [[bubble]] (Creo que s\u00ed)',bubbles:['A m\u00ed tambi\u00e9n.','(Creo que s\u00ed)']},
  {name:'Leo',sex:'male',archetype:'writer',language:'en',level:4,count:39,style:'natural',text:'I missed our late-night talks.',reply:'Same here. [[bubble]] I saved you a book recommendation. [[bubble]] But I won\u2019t spoil it.',bubbles:['Same here.','I saved you a book recommendation.','But I won\u2019t spoil it.']},
  {name:'Alex',sex:'male',archetype:'actor',language:'es',level:5,count:89,style:'immersive',text:'Gracias por escucharme.',reply:'*Alex cierra el libro.* "Me gusta hablar contigo."'},
 ]
 const {composeCharacterPersonality}=load('lib/character-personalities.ts')
 for(const sample of scenarios)await t.test(sample.name+' '+sample.language+' L'+sample.level,async t=>{
  const h=await setup(t,{style:sample.style,bonus:8})
  await h.db.execute({sql:'UPDATE user_characters SET gender=?, archetype=?, character_name=? WHERE id=1',args:[sample.sex,sample.archetype,sample.name]})
  await h.db.execute({sql:'UPDATE users SET language=?',args:[sample.language]})
  for(let i=0;i<sample.count;i++)await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('123456789',1,'user','A previous conversation')")
  const route=h.route({realPrompts:true,profile:'recurring_free',narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:false},provider:async()=>sample.reply})
  const id=require('node:crypto').randomUUID()
  const response=await route.post({request_id:id,message:sample.text})
  const body=await response.json()
  assert.equal(response.status,200,JSON.stringify(body))
  assert.equal(body.level,sample.level)
  assert.deepEqual(route.counts.personalityLevels,[sample.level])
  assert.ok(route.counts.prompt.includes(composeCharacterPersonality({
   gender:sample.sex,archetype:sample.archetype,language:sample.language,name:sample.name,level:sample.level,
   channel:sample.style==='natural'?'natural-chat':'chat',
  })))
  assert.deepEqual(body.display_bubbles,sample.bubbles)
  const assistant=(await h.db.execute({sql:'SELECT * FROM conversation_history WHERE id=?',args:[body.assistant_message_id]})).rows[0]
  assert.equal(assistant.content,sample.bubbles?.join('\n\n')??sample.reply)
  if(sample.bubbles){
   assert.deepEqual(Array.from(text.readDisplayBubbles(assistant.display_bubbles_json,assistant.content)),sample.bubbles)
   assert.match(route.counts.prompt,sample.language==='es'?/Maximo 140 caracteres/:/Maximum 140 characters/)
   assert.doesNotMatch(route.counts.prompt,/Visible reply: at most/)
  }
  await h.db.execute({sql:'UPDATE users SET conversation_style=?',args:[sample.style==='natural'?'immersive':'natural']})
  assert.deepEqual(await (await route.post({request_id:id,message:sample.text})).json(),body)
  assert.equal(route.counts.provider,1)
  assert.equal(await h.count('gem_transactions'),1)
  assert.equal(Number((await h.balance()).bonus_gems),7)
  const follow=h.route({realPrompts:true,profile:'recurring_free',narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:false},provider:async()=>sample.style==='natural'?'*Alex looks up.* "Tell me."':'Tell me more.'})
  const next=await follow.post({message:sample.language==='es'?'Cambiando de tema, hablamos de libros.':'Changing the subject, let\u2019s talk books.'})
  const nextBody=await next.json()
  assert.equal(next.status,200,JSON.stringify(nextBody))
  assert.equal(nextBody.level,sample.level)
  assert.equal(follow.counts.provider,1)
  assert.equal(follow.counts.prompt.includes('[[bubble]]'),sample.style==='immersive')
  assert.deepEqual(nextBody.display_bubbles,sample.style==='immersive'?['Tell me more.']:undefined)
  assert.equal(await h.count('gem_transactions'),2)
 })
})

test('natural fallback preserves budget and explicit messages after confirmed no endpoint',async()=>{
 const requests=[]
 const ai=loader({fetch:async(_url,init)=>{
  requests.push(JSON.parse(init.body))
  return requests.length===1
   ? Response.json({error:{code:404,message:'No endpoints found.'}},{status:404})
   : Response.json({choices:[{finish_reason:'stop',message:{content:'Sure. [[bubble]] (I think so.)'}}]})
 }})('lib/ai.ts')
 const result=await ai.generateNaturalChatResponse([{role:'user',content:'Are you free tomorrow?'}],'prompt','NORMAL',undefined,undefined,undefined,{profile:'recurring_free',maxTokens:384})
 assert.deepEqual(requests.map(r=>r.model),['deepseek/deepseek-v4-flash-0731','deepseek/deepseek-v4.1-flash-1017'])
 assert.ok(requests.every(r=>r.max_tokens===384&&r.provider.allow_fallbacks===false))
 assert.deepEqual(Array.from(result.bubbles),['Sure.','(I think so.)'])
})

test('natural multivuelta honors memory consent, commercial eligibility and private D/F/V',async t=>{
 const h=await setup(t,{style:'natural',bonus:8})
 const fs=require('node:fs'),path=require('node:path')
 for(const name of ['029_narrative_memory.sql','031_visual_context.sql']){
  await h.db.executeMultiple(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'))
 }
 const memory=load('lib/narrative-memory.ts')
 const state=await memory.createMemory(h.db,'123456789',1)
 await memory.mutateMemory(h.db,state,{type:'enabled',value:true})
 const request='Prefiero respuestas breves. Quiero un audio.'
 const preferences='Prefiero respuestas breves'
 const reply='Estoy en el gimnasio.'
 const offers=[]
 let eligible=true
 const route=h.route({
  realPrompts:true,profile:'vip',vip:true,audioReady:true,
  narrativePolicy:{NARRATIVE_MEMORY_ENABLED:true},
  fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:true,updateCommercialContext:async()=>{}},
  media:{mediaPreflight:async()=>({eligible,explicit:true,revision:0,state:{blocked:[],preferences:[]}})},
  opportunities:{
   conversationalPhotoContext:latest=>latest,
   prepareCommercialOpportunity:async(_db,terms)=>{offers.push(terms);return {enabled:false}},
  },
  provider:async prompt=>{
   const d=/<D:([^>]+)>/.exec(prompt)?.[1], f=/<F:([^>]+)>/.exec(prompt)?.[1], v=/<V:([^>]+)>/.exec(prompt)?.[1]
   assert.ok(d)
   assert.ok(v)
   if(!eligible){assert.equal(f,undefined);assert.match(prompt,/Prefiero respuestas breves/);return 'Claro.'}
   assert.ok(f)
   return reply+'<D:'+d+'>'+JSON.stringify({v:2,seen:[0],ops:[[0,0,preferences.length,'preference']]})+
    '<F:'+f+'>'+JSON.stringify({v:2,fit:'yes',media:'audio',scene:null,source:{turn:0,start:request.indexOf('Quiero'),end:request.length}})+
    '<V:'+v+'>'+JSON.stringify({v:1,ops:[{slot:'scene',value:{base:'gym interior'},subject:'character',time:'current',negated:false,source:{turn:1,start:0,end:reply.length}}]})
  }
 })
 const first=await route.post({message:request})
 const firstBody=await first.json()
 assert.equal(first.status,200,JSON.stringify(firstBody))
 assert.deepEqual(firstBody.display_bubbles,[reply])
 assert.equal(offers.length,1)
 assert.equal(offers[0].signal.media,'audio')
 assert.ok((await memory.readMemory(h.db,'123456789',1)).memory.items.some(f=>f.key==='style:length'))
 const data=(await h.db.execute('SELECT state_json FROM visual_context_states')).rows[0]
 assert.equal(JSON.parse(data.state_json).fields.scene.value.base,'gym interior')
 eligible=false
 const second=await route.post({message:'Cambiemos de tema. Hablemos de libros.'})
 const secondBody=await second.json()
 assert.equal(second.status,200,JSON.stringify(secondBody))
 assert.deepEqual(secondBody.display_bubbles,['Claro.'])
 assert.equal(offers.length,1)
 assert.equal(route.counts.provider,2)
 assert.equal(await h.chat.chatVipUsage(h.db,'123456789'),2)
})

test('expired VIP uses the selected presentation without a provider call or a debit',async t=>{
 const h=await setup(t,{style:'natural',bonus:8})
 await h.db.execute("UPDATE user_characters SET archetype='witch' WHERE id=1")
 const r=h.route({narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false}})
 const natural=await r.post({})
 assert.equal(natural.status,403)
 const naturalBody=await natural.json()
 assert.equal(naturalBody.vip_expired,true)
 assert.match(naturalBody.response,/VIP/)
 assert.doesNotMatch(naturalBody.response,/\*|mirada|see me/)
 await h.db.execute("UPDATE users SET conversation_style='immersive'")
 const immersive=await r.post({})
 assert.equal(immersive.status,403)
 assert.match((await immersive.json()).response,/\*/)
 assert.equal(r.counts.provider,0)
 assert.equal(await h.count('chat_operations'),0)
 assert.equal(Number((await h.balance()).bonus_gems),8)
})

test('natural visible budget bounds stored dialogue and recovered bubbles',async t=>{
 const h=await setup(t,{style:'natural',bonus:8})
 const opening='Claro, me acuerdo.'
 const message='Hablemos del libro.'
 const long='Podemos hablar del libro por la tarde. '+ 'Consigo una copia nueva para leerte mi parte favorita. '.repeat(5)
 const route=h.route({realPrompts:true,profile:'recurring_free',narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},provider:async()=>opening+' [[bubble]] '+long})
 const id=require('node:crypto').randomUUID()
 const first=await route.post({request_id:id,message})
 const body=await first.json()
 assert.equal(first.status,200,JSON.stringify(body))
 assert.ok(body.response.length<=140)
 assert.deepEqual(body.display_bubbles,[opening,'Podemos hablar del libro por la tarde. Consigo una copia nueva para leerte mi parte favorita.'])
 const row=(await h.db.execute({sql:'SELECT content, display_bubbles_json FROM conversation_history WHERE id=?',args:[body.assistant_message_id]})).rows[0]
 assert.deepEqual(Array.from(text.readDisplayBubbles(row.display_bubbles_json,row.content)),body.display_bubbles)
 assert.deepEqual(await (await route.post({request_id:id,message})).json(),body)
 assert.equal(route.counts.provider,1)
 assert.equal(await h.count('gem_transactions'),1)
 const emoji='\u{1F469}\u200D\u{1F4BB}'
 assert.deepEqual(Array.from(text.naturalBubbles(emoji.repeat(3),6)),[emoji])
 assert.deepEqual(Array.from(text.naturalBubbles('Hola mundo nuevo',11)),['Hola mundo'])
 assert.deepEqual(Array.from(text.naturalBubbles('Hola mundo nuevo',9)),['Hola'])
})

test('every approved character has a distinct written opening in both languages',()=>{
 const {naturalOpening}=load('lib/natural-chat-openings.ts')
 const catalog=load('lib/character-personalities.ts').CHARACTER_PERSONALITIES
 for(const language of ['es','en']){
  const found=new Set()
  for(const key of Object.keys(catalog)){
   const [gender,...parts]=key.split('_')
   const opening=naturalOpening(language,{gender,archetype:parts.join('_'),character_name:'Alias'})
   assert.ok(opening.includes('Alias'),key)
   assert.deepEqual(Array.from(text.validatedBubbles([opening])),[opening])
   assert.doesNotMatch(opening,/\r|\n|[*]|<|\[\[/)
   assert.ok(!found.has(opening),key)
   found.add(opening)
  }
  assert.equal(found.size,72)
 }
})

test('natural voice de-emphasizes occupation and keeps Elena agency at higher levels',()=>{
 const {composeCharacterPersonality}=load('lib/character-personalities.ts')
 for(const language of ['es','en']){
  for(const [gender,archetype,role] of [
   ['female','singer',/Cantante|singer/],['male','actor',/Actor|actor/],
  ]){
   const identity={gender,archetype,level:5,language,name:'Alias'}
   const natural=composeCharacterPersonality({...identity,channel:'natural-chat'})
   const immersive=composeCharacterPersonality({...identity,channel:'chat'})
   assert.match(natural,role)
   assert.doesNotMatch(natural,/vocabulario teatral|theatrical vocabulary|song-and-applause vocabulary|vocabulario de canciones y aplausos/)
   assert.match(immersive,/vocabulario teatral|theatrical vocabulary|song-and-applause vocabulary|vocabulario de canciones y aplausos/)
  }
  const elena=composeCharacterPersonality({gender:'female',archetype:'best_friends_gf',level:5,language,name:'Elena',channel:'natural-chat'})
  assert.match(elena,/leal|loyal/)
  assert.match(elena,/sin secretos ni traiciones|without secrecy or betrayal/)
 }
})
