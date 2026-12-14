'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { loader } = require('./helpers/narrative-memory-harness.cjs')
const { setupQualitativeAccount, OWNER } = require('./helpers/chat-qualitative-fixture.cjs')
const scenario = require('./fixtures/maya-natural-qualitative-20261214.json')

const load = loader()
const { DIGITAL_PROFILES } = load('lib/chat-digital-profiles.ts')
const { CHARACTER_PERSONALITIES, composeCharacterPersonality } = load('lib/character-personalities.ts')
const { buildNaturalSystemPrompt, buildSystemPrompt } = load('lib/ai.ts')
const { recentPhoneRhythm, remoteChatBubbles } = load('lib/chat-phone-presentation.ts')
const { CONTENT_INTENSITIES, contentPolicyInstruction } = load('lib/content-policy.ts')
const { CHAT_LEVEL_CHAR_LIMITS } = load('lib/chat-resource-policy.ts')

test('all 72 digital characters retain their own profile in both languages at all five levels', async t => {
  const keys = Object.keys(CHARACTER_PERSONALITIES)
  assert.equal(keys.length, 72)
  assert.deepEqual(Object.keys(DIGITAL_PROFILES).sort(), keys.sort())
  for (const language of ['es', 'en']) {
    assert.equal(new Set(keys.map(key=>DIGITAL_PROFILES[key][language])).size, 72)
    for (const key of keys) for (const [index,intensity] of CONTENT_INTENSITIES.entries()) await t.test(key+' '+language+' '+(index+1), () => {
      const split = key.indexOf('_')
      const level = index+1
      const input = { gender:key.slice(0,split), archetype:key.slice(split+1), name:'Alias', level, language }
      const original = CHARACTER_PERSONALITIES[key][language]
      const digital = DIGITAL_PROFILES[key][language]
      assert.ok(digital.trim())
      const natural = buildNaturalSystemPrompt(language,intensity,level,composeCharacterPersonality({...input,channel:'natural-chat'}))
      const immersive = buildSystemPrompt(language,intensity,level,composeCharacterPersonality({...input,channel:'chat'}))
      assert.equal(natural.split(digital).length,2)
      assert.ok(!natural.includes(original.identity))
      assert.match(natural,language==='es'?/último mensaje.*Una respuesta completa puede ser breve/:/latest message.*A complete reply can be brief/)
      assert.match(natural,language==='es'?/No inventes recuerdos compartidos.*gustos, emociones o intenciones/:/Don't invent shared memories.*tastes, feelings or intentions/)
      assert.ok(natural.includes(String(CHAT_LEVEL_CHAR_LIMITS[level])+(language==='es'?' caracteres.':' characters.')))
      assert.ok(natural.includes(contentPolicyInstruction(level,language)))
      assert.ok(immersive.includes(original.identity))
      assert.ok(immersive.includes(JSON.stringify(original.stages[index])))
      assert.ok(!immersive.includes(digital))
    })
  }
})

test('natural rhythm reflects recent assistant replies without quotas or rewriting', () => {
  const user = { role:'user', content:'¿Otro tema? 😄' }
  const first = { role:'assistant', content:'¿Lo viste? 😄' }
  const second = { role:'assistant', content:'¿Te gustó? 🙂' }
  const quiet = { role:'assistant', content:'Yo todavía no.' }
  const memory = [first,user,second]
  assert.doesNotMatch(recentPhoneRhythm(memory,'es'),/cerraron con una pregunta/)
  assert.match(recentPhoneRhythm(memory,'es'),/Ya usaste emojis/)
  assert.doesNotMatch(recentPhoneRhythm([first,user,quiet],'en'),/ended in questions|used emoji/)
  assert.deepEqual(Array.from(remoteChatBubbles('Perfecto, luego me cuentas.',180,'es')),['Perfecto, luego me cuentas.'])
  assert.deepEqual(Array.from(remoteChatBubbles('¿En serio? 😳\n\nTienes que verla.\n\nEso sí, es bastante enredada.',180,'es')),
    ['¿En serio? 😳','Tienes que verla.','Eso sí, es bastante enredada.'])
})

test('repeated background details inform rhythm only across authorized replies', () => {
  const row = (content, role='assistant')=>({role,content})
  const work = [row('Acabo el turno de guardia.'),row('Después del turno de guardia, vuelvo a casa.')]
  const hobby = [row('Escucho bossa nova al caminar.'),row('Me gusta la bossa nova cuando cocino.')]
  for (const sample of [work,hobby]) {
    const hint=recentPhoneRhythm(sample,'es','Buenas noches.')
    assert.match(hint,/repetiste detalles/)
    assert.doesNotMatch(hint,/guardia|bossa/)
  }
  assert.equal(recentPhoneRhythm(work,'es','¿Cómo va la guardia?'),'')
  assert.equal(recentPhoneRhythm(hobby,'es','¿Qué bossa nova escuchas?'),'')
  assert.equal(recentPhoneRhythm([hobby[0],row(hobby[1].content,'user')],'es','Hola'),'')
  assert.equal(recentPhoneRhythm([row('Bossa nova, bossa nova.')],'es','Hola'),'')
  assert.equal(recentPhoneRhythm([hobby[0],row('Voy a salir.'),row('Está lloviendo.'),row('Voy en camino.')],'es','Hola'),'')
})

test('inline titles allow an explicit message break without fragmenting protected quotes or greetings', () => {
  const reply = 'Bossa nova de Tom Jobim, algo como "Águas de Março". Ideal para paso lento y despejar la mente.\n\n¿Tú qué llevas en tus audífonos?'
  const before = 'Bossa nova de Tom Jobim, algo como "Águas de Março". Ideal para paso lento y despejar la mente.'
  assert.deepEqual(Array.from(remoteChatBubbles(reply,180,'es')),[before,'¿Tú qué llevas en tus audífonos?'])
  assert.deepEqual(Array.from(remoteChatBubbles(reply,undefined,'es')),[reply])
  const protectedQuote = 'Ella dijo: «Me voy. ¿Vienes conmigo?». Se quedó allí.'
  assert.deepEqual(Array.from(remoteChatBubbles(protectedQuote,180,'es')),[protectedQuote])
  assert.deepEqual(Array.from(remoteChatBubbles('Buenas noches.',180,'es')),['Buenas noches.'])
})

test('the 14-turn Maya plan exercises the actual natural route and only one delivery per turn', async t => {
  const h = await setupQualitativeAccount(t,{ name:'Maya', archetype:'nurse' })
  await h.db.execute({sql:"UPDATE users SET first_name='Luis', gender='male' WHERE telegram_id=?",args:[OWNER]})
  const simulated = [
    'Los dragones me gustan más que los reyes. ¿Por dónde vas?',
    'Dark, sin duda. Me gusta tener que armar el rompecabezas.',
    '¿En serio? 😳\n\nTienes que verla.\n\nEso sí, presta atención porque es enredada.',
    'Perfecto, luego me cuentas.',
    'También me gusta Breaking Bad.\n[[bubble]]\nAunque terminé harta de Walter jajaja.',
    'A mí también me cayó fatal al final. Empezó justificándose y acabó disfrutándolo.',
    'Bossa nova. Es lo que pondría para caminar sin apuro.',
    'Corcovado, la de João Gilberto.',
    'Tostada con tomate y aceite de oliva.',
    'Cuenta como una advertencia para la próxima tostada jajaja.',
    'Dar una vuelta sin rumbo y comprar un libro usado.',
    'Hoy descanso. Mañana sí me toca trabajar.',
    'Dark. Si alguien te empieza a contar el árbol familiar, huye.',
    'Que descanses.',
  ]
  let sent = 0
  const route = h.route({realTransport: async (_url, init) => {
    const payload = JSON.parse(init.body)
    const history = payload.messages.slice(1,-1)
    assert.equal(payload.model,'deepseek/deepseek-v4-flash-0731')
    assert.equal(payload.max_tokens,480)
    assert.equal(payload.messages.at(-1).content,scenario[sent])
    assert.match(payload.messages[0].content,/Su serie favorita es Dark/)
    assert.match(payload.messages[0].content,/Resuelve primero lo que pidió en el último mensaje/)
    assert.match(payload.messages[0].content,/Nombre del usuario: "Luis"/)
    assert.doesNotMatch(payload.messages[0].content,/vocabulario llano|humor de guardias largas/)
    if (sent) assert.deepEqual(history.slice(-2).map(row=>row.role),['user','assistant'])
    if (sent) assert.equal(history.at(-2).content,scenario[sent-1])
    assert.ok(history.length<=6)
    return Response.json({model:payload.model,choices:[{message:{content:simulated[sent++]},finish_reason:'stop'}]})
  }})
  const results = []
  for (const message of scenario) {
    const response = await route.post({message})
    const result = await response.json()
    assert.equal(response.status,200,JSON.stringify(result))
    assert.equal(result.conversation_style,'natural')
    assert.ok(result.assistant_message_id)
    results.push(result.display_bubbles.length)
  }
  assert.equal(sent,14)
  assert.equal(await h.count('chat_operations'),14)
  assert.equal(await h.count('conversation_history'),28)
  assert.equal(await h.count('gem_transactions'),14)
  assert.deepEqual(results.slice(2,5),[3,1,2])
})
