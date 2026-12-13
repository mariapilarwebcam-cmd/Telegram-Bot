const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs')
const path = require('node:path')
const { loader, root, connect } = require('./helpers/narrative-memory-harness.cjs')
const { setup } = require('./helpers/chat-operations-harness.cjs')

const parse = loader()('lib/natural-chat.ts')
const {naturalOpening}=loader()('lib/natural-chat-openings.ts')
const migration = name => fs.readFileSync(path.join(root,'migrations',name),'utf8')

test('039 installs atomically, preserves legacy inserts and freezes the operation style', t => {
 const db=new DatabaseSync(':memory:');t.after(()=>db.close())
 db.exec(`CREATE TABLE users(telegram_id TEXT PRIMARY KEY);
 CREATE TABLE conversation_history(id INTEGER PRIMARY KEY,content TEXT);
 CREATE TABLE chat_operations(id TEXT PRIMARY KEY);
 CREATE TABLE acquired_message_balances(id INTEGER);
 CREATE TABLE acquired_message_debits(id INTEGER);
 CREATE TABLE user_linguistic_preferences(id INTEGER);
 CREATE TRIGGER chat_identity_immutable BEFORE UPDATE OF id ON chat_operations BEGIN SELECT RAISE(ABORT,'immutable'); END;
 INSERT INTO users VALUES('old');INSERT INTO chat_operations VALUES('pending');
 INSERT INTO conversation_history VALUES(1,'*Old narrative*');`)
 assert.equal(db.prepare(migration('039_chat_styles.preflight.sql')).get().listo_para_039,1)
 db.exec(`BEGIN IMMEDIATE; ${migration('039_chat_styles.sql')} ROLLBACK;`)
 assert.equal(db.prepare(migration('039_chat_styles.preflight.sql')).get().listo_para_039,1)
 db.exec(`BEGIN IMMEDIATE; ${migration('039_chat_styles.sql')} COMMIT;`)
 assert.equal(db.prepare(migration('039_chat_styles.verify.sql')).get().verified_039,1)
 assert.equal(db.prepare(migration('039_chat_styles.preflight.sql')).get().listo_para_039,0)
 db.exec("INSERT INTO users(telegram_id) VALUES('old-writer');INSERT INTO chat_operations(id) VALUES('late');INSERT INTO conversation_history(id,content) VALUES(2,'Reply');")
 assert.equal(db.prepare("SELECT conversation_style FROM chat_operations WHERE id='pending'").get().conversation_style,null)
 assert.equal(db.prepare('SELECT content FROM conversation_history WHERE id=1').get().content,'*Old narrative*')
 assert.throws(()=>db.exec("UPDATE chat_operations SET conversation_style='immersive' WHERE id='late'"),/chat_style_immutable/)
 assert.throws(()=>db.exec("UPDATE users SET conversation_style='bad'"),/CHECK/)
})

test('natural formatting keeps paragraphs, strips private blocks and never splits on its own', () => {
 const examples=[
  ['Me quedé en casa.\n\nAl final terminé el libro.', ['Me quedé en casa.\n\nAl final terminé el libro.']],
  ['That actually sounds fun.\n[[bubble]]\nCount me in.', ['That actually sounds fun.','Count me in.']],
  ['I <3 that idea.', ['I <3 that idea.']],
  ['*Se ríe* No te creo.\n[[bubble]]\nBueno, quizá un poco.\n[[bubble]]\nGuárdame el último.', ['No te creo.','Bueno, quizá un poco.','Guárdame el último.']],
  ['Internal deliberation\n</think>\nHola\n'+String.fromCharCode(96).repeat(3)+'json\n{\n "note":"private"\n}\n'+String.fromCharCode(96).repeat(3), ['Hola']],
 ]
 for(const [input,expected] of examples)assert.deepEqual(Array.from(parse.naturalBubbles(parse.withoutProviderReasoning(input))),expected)
 assert.deepEqual(Array.from(parse.naturalBubbles('a\n[[bubble]]\nb\n[[bubble]]\nc\n[[bubble]]\nd')),['a','b','c\n\nd'])
 assert.equal(parse.readDisplayBubbles('["Hola"]','different'),undefined)
 assert.match(naturalOpening('en',{gender:'female',archetype:'singer',character_name:'Zara'}),/Zara.*something silly/)
 assert.equal(naturalOpening('en',{gender:'female',archetype:'singer',character_name:'*Zara*'}),"Hey, how's your day going?")
 assert.deepEqual(Array.from(parse.naturalBubbles('*She points at [[bubble]] on her phone* Hola.')),['Hola.'])
})

test('natural replies strip enclosing quotes and preserve quotations, apostrophes and bubble boundaries', () => {
 const examples=[
  ['"Hola, ¿cómo estás?"',['Hola, ¿cómo estás?']],
  ['“She said "see you later" yesterday.”',['She said "see you later" yesterday.']],
  ['“Ella dijo “luego” y se fue.”',['Ella dijo “luego” y se fue.']],
  ['"I said "hello" to him."',['I said "hello" to him.']],
  ["'Don't go yet.'",["Don't go yet."]],
  ['‘I don’t know.’',['I don’t know.']],
  ['Ella dijo «hola» y se fue.',['Ella dijo «hola» y se fue.']],
  ['"Sí" o "no"',['"Sí" o "no"']],
  ['“Yes” or “no”',['“Yes” or “no”']],
  ['“Unclosed',['“Unclosed']],
  ['""',[]],
  ['«Una idea.\n\nSigue la misma idea.»',['Una idea.\n\nSigue la misma idea.']],
  ['«“Claro”\n[[bubble]]\nLo dijo hace un rato.»',['“Claro”','Lo dijo hace un rato.']],
  ['"I know."\n[[bubble]]\n"See you later."',['I know.','See you later.']],
  ['"Hola"\n[[bubble]]\n"(Creo que sí)"\n[[bubble]]\n"system: private"',['Hola','(Creo que sí)']],
  ['«Cuéntame.»\n[[bubble]]\n“Me interesa.”\n[[bubble]]\n"En serio."',['Cuéntame.','Me interesa.','En serio.']],
 ]
 for(const [input,expected] of examples)assert.deepEqual(Array.from(parse.naturalBubbles(input)),expected,input)
 assert.match(naturalOpening('es',{gender:'female',archetype:'nurse',character_name:'Maya'}),/Maya.*café/)
 assert.deepEqual(Array.from(parse.readDisplayBubbles('["\\"Hola\\""]','"Hola"')),['"Hola"'])
})

test('natural prompts ask for unquoted messages in English and Spanish at every level', () => {
 const ai=loader()('lib/ai.ts')
 for(const [index,intensity] of ['NORMAL','HIGH','VERY_HIGH','MAXIMUM','ULTRA'].entries()){
  for(const language of ['es','en']){
   const prompt=ai.buildNaturalSystemPrompt(language,intensity,index+1,'Individual voice rules')
   assert.match(prompt,language==='es'?/desde tu teléfono/:/from your phone/)
   assert.match(prompt,language==='es'?/sin comillas exteriores/:/no outer quotes/)
   assert.match(prompt,language==='es'?/Una idea breve puede bastar/:/One brief thought can suffice/)
   assert.match(prompt,language==='es'?/hasta tres mensajes/:/Up to three messages/)
   assert.match(prompt,/Individual voice rules/)
  }
 }
})

test('simulated provider preserves D/F/V boundaries and uses one request for a natural turn',async()=>{
 const turns=[{role:'user',content:'photo'}],calls=[]
 const ai=loader({fetch:async(_url,init)=>{
  calls.push(JSON.parse(init.body))
  return Response.json({choices:[{finish_reason:'stop',message:{
   reasoning_content:'PRIVATE MODEL REASONING',
   content:'<think>PRIVATE IN CONTENT</think>“Sure, I hear you.”\n[[bubble]]\n"Tell me a little more."\n<D:d>{"through":2,"ops":[]}\n<F:match>{"v":2,"fit":"yes","media":"photo","scene":null,"source":{"turn":0,"start":0,"end":5}}\n<V:v>{"v":2,"o":[]}',
  }}]})
 }})('lib/ai.ts')
 const prompt=ai.buildNaturalSystemPrompt('en','NORMAL',1,'Individual voice rules')
 const result=await ai.generateNaturalChatResponse(turns,prompt,'NORMAL','d','match','v')
 assert.equal(calls.length,1)
 assert.equal(calls[0].model,'deepseek/deepseek-v4-flash-0731')
 assert.equal(calls[0].messages[0].content,prompt)
 assert.match(prompt,/Individual voice rules/)
 assert.equal(result.commercial?.media,'photo')
 assert.equal(result.delta?.through,2)
 assert.equal(result.visual?.ops.length,0)
 assert.doesNotMatch(result.reply,/PRIVATE|\[\[|<[DFV]|think/)
 assert.deepEqual(Array.from(result.bubbles),['Sure, I hear you.','Tell me a little more.'])
})

test('conversation spontaneity keeps bilingual personalities and distinct styles at every level',()=>{
 const load=loader(),ai=load('lib/ai.ts'),personalities=load('lib/character-personalities.ts')
 const {CHAT_LEVEL_CHAR_LIMITS}=load('lib/chat-resource-policy.ts')
 const keys=Object.keys(personalities.CHARACTER_PERSONALITIES)
 assert.equal(keys.length,72)
 for(const character of keys){
  const [gender,...parts]=character.split('_')
  for(const [i,intensity] of ['NORMAL','HIGH','VERY_HIGH','MAXIMUM','ULTRA'].entries()){
   const level=i+1
   for(const language of ['es','en']){
    const voice=personalities.composeCharacterPersonality({gender,archetype:parts.join('_'),level,language,name:'Alias',channel:'chat'})
    const natural=ai.buildNaturalSystemPrompt(language,intensity,level,voice)
    const immersive=ai.buildSystemPrompt(language,intensity,level,voice)
    for(const p of [natural,immersive]){
     assert.ok(p.includes(voice))
     const entry=personalities.CHARACTER_PERSONALITIES[character][language]
     assert.ok(p.includes(entry.identity))
     const example=(language==='es'?'Ejemplo solo si encaja: ':'Example only if relevant: ')+JSON.stringify(entry.stages[i])
     assert.ok(p.includes(example))
     assert.ok(p.indexOf(example)<p.indexOf(language==='es'?'fuera del trabajo':'outside work'))
     assert.ok(p.includes(language==='es'?'metáforas del oficio solo si encajan':'job metaphors only when relevant'))
     assert.match(p,language==='es'?/tus límites.*[Nn]o presupongas atracción/:/your boundaries.*Never assume attraction/)
     assert.match(p,new RegExp(CHAT_LEVEL_CHAR_LIMITS[level]+' (?:caracteres|characters)'))
    }
    assert.match(natural,language==='es'?/sin comillas exteriores.*\n\[\[bubble\]\]\n/s:/no outer quotes.*\n\[\[bubble\]\]\n/s)
    assert.match(natural,language==='es'?/Emojis ocasionales según tu voz/:/Occasional emoji if it fits your voice/)
    assert.ok(natural.split('\n\n')[0].length<=600)
    assert.ok(immersive.split('\n\n')[0].length<=300)
    assert.match(immersive,language==='es'?/acciones breves entre asteriscos/:/brief actions in asterisks/)
    assert.doesNotMatch(immersive,/\[\[bubble\]\]/)
   }
  }
 }
})

for (const example of [
  {name:'Zara', archetype:'singer', language:'es', style:'natural', topic:'Cambiando de tema, ¿qué cocinas un domingo?'},
  {name:'Maya', archetype:'nurse', language:'en', style:'immersive', topic:"Let's leave work behind. Want to go to the park as friends?"},
]) {
  test(example.name + ' can change topic in the prompt sent by the chat route', async t => {
    const {name, archetype, language, style, topic} = example
    const h = await setup(t, {style})
    await h.db.execute({sql:'UPDATE user_characters SET archetype=?, character_name=? WHERE id=1', args:[archetype,name]})
    await h.db.execute({sql:'UPDATE users SET language=?', args:[language]})
    const route = h.route({realPrompts:true})
    const response = await route.post({message:topic})
    assert.equal(response.status,200)
    assert.equal(route.counts.provider,1)
    const prompt = route.counts.prompt
    const profile = loader()('lib/character-personalities.ts').CHARACTER_PERSONALITIES['female_' + archetype][language]
    if(style==='natural'&&archetype==='singer'){
     assert.match(prompt,/Cantante afrolatina de gira/)
     assert.doesNotMatch(prompt,/vocabulario de canciones y aplausos/)
    }else assert.ok(prompt.includes(profile.identity))
    assert.equal(prompt.includes(JSON.stringify(profile.stages[0])),style==='immersive')
    assert.ok(prompt.includes(language === 'es' ? 'fuera del trabajo' : 'outside work'))
    assert.doesNotMatch(prompt, /(?:rol|role): (?:singer|nurse)/i)
    assert.equal(prompt.includes('[[bubble]]'), style === 'natural')
    const turn = await h.db.execute("SELECT content FROM conversation_history WHERE role='user'")
    assert.equal(turn.rows[0].content,topic)
  })
}

test('full turn keeps one debit and response ID, with style frozen across replay and subsequent preference changes',async t=>{
 const h=await setup(t,{style:null,bonus:8})
 const route=h.route({realPrompts:true,provider:async()=> '«Se me ocurrió algo.»\n[[bubble]]\n"Te cuento mañana."\n[[bubble]]\n“Ya vas a ver.”'})
 const requestId=require('node:crypto').randomUUID()
 const first=await route.post({request_id:requestId})
 const body=await first.json()
 assert.equal(first.status,200,JSON.stringify(body))
 assert.deepEqual(body.display_bubbles,['Se me ocurrió algo.','Te cuento mañana.','Ya vas a ver.'])
 assert.equal(route.counts.provider,1)
 assert.equal(body.remaining_bonus_gems,7)
 const rows=(await h.db.execute("SELECT id,role,content,display_bubbles_json FROM conversation_history ORDER BY id")).rows
 assert.equal(rows.length,2)
 assert.equal(Number(rows[1].id),body.assistant_message_id)
 assert.equal(rows[1].content,body.display_bubbles.join('\n\n'))
 assert.deepEqual(JSON.parse(rows[1].display_bubbles_json),body.display_bubbles)
 await h.db.execute("UPDATE users SET conversation_style='immersive'")
 assert.deepEqual(await (await route.post({request_id:requestId})).json(),body)
 assert.equal(route.counts.provider,1)
 assert.equal(await h.count('gem_transactions'),1)
 assert.equal(await h.count('chat_operations'),1)
})

test('pending turn keeps its reserved style and legacy pending publication stays narrative',async t=>{
 const h=await setup(t,{style:'natural',bonus:8})
 const reserved=(await h.reserve({})).operation
 assert.equal(reserved.conversation_style,'natural')
 await h.db.execute("UPDATE users SET conversation_style='immersive'")
 assert.equal((await h.reserve({requestId:reserved.request_id})).operation.conversation_style,'natural')
 const second=(await h.reserve({})).operation
 assert.equal(second.conversation_style,'immersive')
 assert.equal(await h.chat.beginChatProvider(h.db,second),true)
 await h.chat.storeChatResponse(h.db,second,'*Sonríe* Hola',{display_bubbles:['ignored']})
 const result=await h.chat.publishChat(h.db,second,5)
 assert.equal(JSON.parse(result.result_json).response,'*Sonríe* Hola')
 assert.equal(JSON.parse(result.result_json).display_bubbles,undefined)
})

test('a completed provider reply with no publishable dialogue releases its own reservation without retry',async t=>{
 const h=await setup(t,{style:'natural',bonus:8})
 const route=h.route({provider:async()=>'<think>Provider reasoning</think>\n*Se queda en silencio*'})
 const result=await route.post({})
 assert.equal(result.status,502)
 assert.equal((await result.json()).status,'refunded')
 assert.equal(route.counts.provider,1)
 assert.equal(await h.count('conversation_history'),0)
 assert.equal(Number((await h.balance()).bonus_gems),8)
})

test('registration notice follows the first durable referral and neither replay nor conflicting code duplicates it',async t=>{
 const native=new DatabaseSync(':memory:');t.after(()=>native.close())
 native.exec(`CREATE TABLE users(telegram_id TEXT PRIMARY KEY,username TEXT,referral_code TEXT,age_verified INTEGER,language TEXT,referred_by TEXT,pending_referral_code TEXT,updated_at TEXT);
 CREATE TABLE referrals(id INTEGER PRIMARY KEY,referrer_id TEXT,referred_id TEXT UNIQUE,reward_paid INTEGER,referred_message_count INTEGER);
 CREATE TABLE conversation_history(id INTEGER PRIMARY KEY,telegram_id TEXT,role TEXT);
 INSERT INTO users VALUES('u',NULL,'USER',0,'es',NULL,'FIRST',NULL),('first',NULL,'FIRST',1,'en',NULL,NULL,NULL),('second',NULL,'SECOND',1,'es',NULL,NULL,NULL);`)
 const calls=[],db=connect(native)
 const referral=loader({env:{TELEGRAM_BOT_TOKEN:'simulated'},fetch:async(_url,init)=>{
  calls.push(JSON.parse(init.body));return Response.json({ok:true})
 }})('lib/registration-referrals.ts')
 assert.equal((await referral.recoverReferralBenefits(db,'u')).status,'not_linked')
 assert.equal(calls.length,0)
 native.exec("UPDATE users SET age_verified=1 WHERE telegram_id='u'")
 assert.equal((await referral.recoverReferralBenefits(db,'u')).status,'not_eligible')
 assert.equal((await referral.attributeReferral(db,'u','SECOND')).status,'existing')
 assert.equal((await referral.recoverReferralBenefits(db,'u')).status,'not_eligible')
 assert.equal(calls.length,1)
 assert.equal(calls[0].chat_id,'first')
 assert.match(calls[0].text,/Someone used your code/)
 assert.equal(native.prepare("SELECT referred_by FROM users WHERE telegram_id='u'").get().referred_by,'first')
})

test('authenticated style changes in Settings never touch balances or another account',async t=>{
 const native=new DatabaseSync(':memory:');t.after(()=>native.close())
 native.exec(`CREATE TABLE users(telegram_id TEXT PRIMARY KEY,age_verified,gender TEXT,interested_in TEXT,onboarding_complete,conversation_style TEXT,bonus_gems INTEGER);
 INSERT INTO users VALUES('owner',1,'female','both',1,NULL,7),('partial',1,'male','both',0,NULL,9),('other',1,'male','both',1,'immersive',12);`)
 const db=connect(native)
 const load=loader({
  globals:{Headers,Blob,TextDecoder},
  'next/server':{NextResponse:Response},
  '@/lib/turso':{db},'./turso':{db},
  '@/lib/db-queries':{getUser:async owner=>native.prepare('SELECT * FROM users WHERE telegram_id=?').get(owner)},
  './db-queries':{USER_COLS:'telegram_id,age_verified,gender,interested_in,onboarding_complete'},
  './telegram-auth':{authenticateTelegramRequest:async request=>{
   const id=request.headers.get('authorization')
   return id?{ok:true,telegramId:id}:{ok:false,status:401,error:'unauthorized'}
  }},
  './request-limits':{limitPrivateRequest:async()=>({ok:true})},
 })
 const route=load('app/api/onboarding/route.ts')
 const call=(method,id,body,forged)=>route[method](new Request('https://local.invalid/api/onboarding',{
  method,headers:{...(id?{authorization:id}:{}),...(forged?{'x-telegram-id-validated':forged}:{})},...(body?{body:JSON.stringify(body)}:{})
 }))
 assert.equal((await (await call('GET','owner')).json()).style,'natural')
 assert.equal((await call('PUT','partial',{style:'natural'})).status,403)
 assert.equal((await call('PUT',null,{style:'natural'})).status,401)
 assert.equal((await call('PUT','owner',{style:'natural'},'other')).status,401)
 assert.equal((await call('PUT','owner',{style:'natural',user_id:'other'})).status,400)
 assert.equal((await call('PUT','owner',{style:'invalid'})).status,400)
 assert.equal((await (await call('PUT','owner',{style:'immersive'})).json()).style,'immersive')
 assert.equal((await (await call('PUT','owner',{style:'natural'})).json()).style,'natural')
 assert.equal(native.prepare("SELECT bonus_gems FROM users WHERE telegram_id='owner'").get().bonus_gems,7)
 assert.equal(native.prepare("SELECT conversation_style FROM users WHERE telegram_id='other'").get().conversation_style,'immersive')
})
