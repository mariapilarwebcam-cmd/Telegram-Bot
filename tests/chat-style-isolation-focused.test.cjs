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
 for(const key of Object.keys(personalities.CHARACTER_PERSONALITIES))for(const language of ['es','en'])for(let level=1;level<=5;level++){
  const [sex,...parts]=key.split('_'),input={gender:sex,archetype:parts.join('_'),name:'Alias',language,level}
  const personality=personalities.composeCharacterPersonality({...input,channel:'natural-chat'})
  const immersive=personalities.composeCharacterPersonality({...input,channel:'chat'})
  assert.ok(personality.includes(personalities.CHARACTER_PERSONALITIES[key][language].identity))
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
 assert.ok(r.counts.messages.some(m=>m.content==='Hello.'))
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
