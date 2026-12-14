'use strict'

const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { loader } = require('./helpers/narrative-memory-harness.cjs')
const { setupQualitativeAccount, OWNER } = require('./helpers/chat-qualitative-fixture.cjs')
const load = loader()
const { remoteChatBubbles, recentPhoneRhythm } = load('lib/chat-phone-presentation.ts')
const { buildNaturalSystemPrompt, buildSystemPrompt } = load('lib/ai.ts')
const { RESOURCE_PROFILES, visibleCharacterBudget, withResponseBudget } = load('lib/chat-resource-policy.ts')
const { presentNaturalBubbles, readDisplayBubbles } = load('lib/natural-chat.ts')

test('natural prompts integrate the guidance once within the existing ES/EN budget', () => {
  for (const language of ['es', 'en']) {
    for (const profile of Object.keys(RESOURCE_PROFILES)) {
      const prompt = withResponseBudget(buildNaturalSystemPrompt(language, 'NORMAL', 1, 'Individual voice'), profile, 1)
      assert.match(prompt, language === 'es' ? /despedidas de relleno.*repetir su nombre.*guardias.*encajan con tu voz/ : /filler goodbyes.*their name.*shifts.*fits your voice/)
      const limits = prompt.match(/(?:Maximo |Maximum )\d+(?: caracteres| characters)/g)
      assert.deepEqual(limits, [language === 'es' ? `Maximo ${visibleCharacterBudget(profile, 1)} caracteres` : `Maximum ${visibleCharacterBudget(profile, 1)} characters`])
      assert.doesNotMatch(prompt, /Visible reply:/)
    }
    assert.doesNotMatch(buildSystemPrompt(language, 'NORMAL', 1, 'Individual voice'), /despedidas de relleno|filler goodbyes/)
  }
})

test('new phone bubbles group connected reactions and keep intentional boundaries and Unicode', () => {
  for (const [lang, input, expected] of [
    ['es','Claro. Te paso el título luego.',['Claro. Te paso el título luego.']],
    ['es','Genial. Llegamos a tiempo.',['Genial. Llegamos a tiempo.']],
    ['es','Jaja. Ese final fue buenísimo.',['Jaja. Ese final fue buenísimo.']],
    ['en',"Sure. It's ready.",["Sure. It's ready."]],
    ['es','Claro. Salgo ahora. Por cierto, llegó tu libro.',['Claro. Salgo ahora.','Por cierto, llegó tu libro.']],
    ['en',"Nice! It's ready.\n\nBy the way, I found your book.\n\nI can bring it on Friday.",["Nice! It's ready.",'By the way, I found your book.','I can bring it on Friday.']],
    ['es','Genial. [[bubble]] Te lo envío. [[bubble]] 🎁',['Genial.','Te lo envío.','🎁']],
    ['en','She wrote “Nice. By the way, wait.” (At noon.)',['She wrote “Nice. By the way, wait.” (At noon.)']],
    ['es','Prueba *El viaje de Chihiro* (la original).',['Prueba El viaje de Chihiro (la original).']],
    ['en','Press *️⃣ or tap 👩🏽‍💻.',['Press *️⃣ or tap 👩🏽‍💻.']],
    ['es','👩🏽‍💻 🇩🇴 👍🏽',['👩🏽‍💻 🇩🇴 👍🏽']],
  ]) assert.deepEqual(Array.from(remoteChatBubbles(input, 180, lang)), expected, input)
  assert.deepEqual(Array.from(presentNaturalBubbles(["Sure. It's ready."], 'en')), ['Sure. ', "It's ready."])
  assert.match(recentPhoneRhythm([{role:'assistant',content:'🇩🇴🇩🇴'}], 'en'), /used emoji repeatedly/)
  assert.equal(recentPhoneRhythm([{role:'user',content:'👩🏽‍💻'}], 'en'), '')
})

test('recurring free uses authorized emoji history without expanding the provider payload', async t => {
  const h = await setupQualitativeAccount(t, {name:'Maya',archetype:'nurse'})
  await h.db.execute({sql:"UPDATE users SET created_at=datetime('now','-20 days'),bonus_gems=6 WHERE telegram_id=?",args:[OWNER]})
  const replies = ['Te mando café ☕', 'Claro. Llegó el lunes 👩🏽‍💻', 'Estamos de acuerdo.', 'Perfecto.']
  const prompts = []
  const route = h.route({ provider:async prompt=>{
    prompts.push(prompt)
    return replies[prompts.length-1]
  }})
  const send = async message=>{
    const response=await route.post({message})
    const body=await response.json()
    assert.equal(response.status,200,JSON.stringify(body))
    return body
  }
  const first = await send('Plan uno')
  assert.match(prompts[0], /Evita urgencia, culpa o promesas/)
  assert.doesNotMatch(prompts[0], /y un cierre natural/)
  const second = await send('Plan dos')
  assert.match(prompts[1], /Tu último mensaje usó emoji/)
  const third = await send('Plan tres')
  assert.match(prompts[2], /Ya usaste emojis varias veces/)
  assert.deepEqual(route.counts.messages.map(row=>row.content), ['Plan dos',replies[1],'Plan tres'])
  assert.match(prompts[2], /Maximo 140 caracteres/)
  assert.doesNotMatch(prompts[2], /Te mando café|☕|👩🏽‍💻/)
  const memory=load('lib/narrative-memory.ts')
  const state=await memory.createMemory(h.db,OWNER,1)
  const forgotten=[first,second].map(({assistant_message_id:source},i)=>({source,start:0,end:replies[i].length}))
  await memory.saveMemory(h.db,state,{...state.memory,forgotten})
  await send('Plan cuatro')
  assert.doesNotMatch(prompts[3], /último mensaje usó emoji|usaste emojis varias veces/)
  assert.deepEqual(route.counts.messages.map(row=>row.content), ['Plan tres',replies[2],'Plan cuatro'])
  assert.equal(third.display_bubbles_final,true)
  assert.equal(route.counts.provider,4)
})

test('a saved natural reply recovers its final bubbles unchanged and history retains their provenance', async t => {
  const h = await setupQualitativeAccount(t, {name:'Maya',archetype:'nurse'})
  const reply = 'Claro. Te envío el título 👩🏽‍💻.'
  const id = randomUUID()
  const route = h.route({provider:async()=>reply})
  await h.db.executeMultiple("CREATE TRIGGER fail_history BEFORE INSERT ON conversation_history BEGIN SELECT RAISE(ABORT,'fixture'); END;")
  assert.equal((await route.post({request_id:id})).status,503)
  assert.equal((await h.chat.getChatOperation(h.db,OWNER,id)).status,'response_ready')
  await h.db.executeMultiple('DROP TRIGGER fail_history;')
  await route.post({request_id:id})
  await h.db.execute({sql:"UPDATE chat_operations SET updated_at=datetime('now','-5 minutes') WHERE request_id=?",args:[id]})
  const result = await route.post({request_id:id})
  assert.equal(result.status,200)
  const body=await result.json()
  assert.deepEqual(body.display_bubbles,[reply])
  assert.equal(body.display_bubbles_final,true)
  assert.equal(body.response,reply)
  assert.deepEqual(await (await route.post({request_id:id})).json(),body)
  const row=(await h.db.execute({sql:'SELECT content,display_bubbles_json FROM conversation_history WHERE id=?',args:[body.assistant_message_id]})).rows[0]
  assert.equal(row.content,reply)
  assert.deepEqual(Array.from(readDisplayBubbles(row.display_bubbles_json,row.content)),[reply])
  const ids=new Set()
  const context=load('lib/chat-mode-context.ts')
  const styles=await context.readChatMessageStyles(h.db,OWNER,1,[body.user_message_id,body.assistant_message_id],ids)
  assert.equal(styles.get(body.assistant_message_id),'natural')
  assert.deepEqual([...ids],[body.assistant_message_id])
  const foreign=new Set()
  await context.readChatMessageStyles(h.db,'other',1,[body.assistant_message_id],foreign)
  assert.equal(foreign.size,0)
  const history=loader({
    'next/server':{NextResponse:Response},
    '@/lib/private-route':{withPrivateRoute:(_kind,handler)=>handler},
    '@/lib/turso':{db:h.db},
    '@/lib/db-queries':{getCharacter:route.queries.getCharacter},
  })('app/api/character/[id]/route.ts')
  const archived=await history.GET(new Request('https://local.invalid/api/character/1?history_before=latest',{
    headers:{'x-telegram-id-validated':OWNER},
  }),{params:Promise.resolve({id:'1'})})
  assert.equal(archived.status,200)
  const stored=(await archived.json()).messages.find(message=>message.id===body.assistant_message_id)
  assert.equal(stored.content,reply)
  assert.deepEqual(stored.display_bubbles,[reply])
  assert.equal(stored.display_bubbles_final,true)
  assert.equal(route.counts.provider,1)
  assert.equal(await h.count('gem_transactions'),1)
})

test('visual output offsets cannot silently move to different text after segmentation', async () => {
  const raw='Estoy tranquila. Por cierto, estoy en el gimnasio.'
  const makeSource = (start,end)=>({slot:'scene',value:{base:'gym interior'},subject:'character',time:'current',negated:false,
    source:{turn:1,start,end}})
  const answer = raw+'<V:v>'+JSON.stringify({v:1,ops:[makeSource(raw.indexOf('estoy'),raw.length)]})
  const ai=loader({fetch:async()=>Response.json({choices:[{finish_reason:'stop',message:{content:answer}}]})})('lib/ai.ts')
  const unchanged=await ai.generateNaturalChatResponse([{role:'user',content:'Hola'}],'prompt','NORMAL',undefined,undefined,'v')
  assert.equal(unchanged.visual.ops.length,1)
  const result=await ai.generateNaturalChatResponse([{role:'user',content:'Hola'}],'prompt','NORMAL',undefined,undefined,'v',
    {phoneBubbles:text=>remoteChatBubbles(text,180,'es')})
  assert.deepEqual(Array.from(result.bubbles),['Estoy tranquila.','Por cierto, estoy en el gimnasio.'])
  assert.equal(result.visual.ops.length,0)
})
