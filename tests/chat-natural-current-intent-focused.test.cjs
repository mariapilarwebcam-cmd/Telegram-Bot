'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { loader } = require('./helpers/narrative-memory-harness.cjs')
const { setupQualitativeAccount, OWNER } = require('./helpers/chat-qualitative-fixture.cjs')
const load = loader()
const { remoteChatBubbles } = load('lib/chat-phone-presentation.ts')
const { buildNaturalSystemPrompt } = load('lib/ai.ts')

test('natural chat answers the current recommendation request with a specific known choice', () => {
  const es=buildNaturalSystemPrompt('es','NORMAL',1,'Perfil de Maya')
  const en=buildNaturalSystemPrompt('en','NORMAL',1,'Maya profile')
  assert.match(es,/Resuelve primero lo que pidió en el último mensaje/)
  assert.match(es,/película, serie, canción, libro.*título o nombre específico que conozcas/)
  assert.match(es,/No inventes recuerdos compartidos/)
  assert.match(en,/Answer what they asked in their latest message first/)
  assert.match(en,/film, series, song, book.*give a title or name you know/)
  assert.match(en,/never to delay the answer/)
})

test('the natural route uses persisted gender and corrects the reported direct address before saving', async t => {
  const h=await setupQualitativeAccount(t,{name:'Maya',archetype:'nurse'})
  await h.db.execute({sql:"UPDATE users SET first_name='Luis',gender='male' WHERE telegram_id=?",args:[OWNER]})
  const raw='Huy, ahora la complicada eres tú. Yo sí soy complicada, eso te lo acepto.'
  let calls=0
  const route=h.route({realTransport:async (_url,init)=>{
    calls++
    const payload=JSON.parse(init.body)
    assert.match(payload.messages[0].content,/El USUARIO es hombre/)
    assert.match(payload.messages[0].content,/Tú \(personaje\) eres mujer/)
    assert.match(payload.messages[0].content,/masculino \(«estás cansado»\)/)
    return Response.json({choices:[{message:{content:raw},finish_reason:'stop'}]})
  }})
  const response=await route.post({message:'Ya me confundí con tu teoría, ¿y ahora quién complica todo?',gender:'female'})
  const body=await response.json()
  assert.equal(response.status,200,JSON.stringify(body))
  assert.equal(calls,1)
  assert.equal(body.response,'Huy, ahora el complicado eres tú. Yo sí soy complicada, eso te lo acepto.')
  const stored=await h.db.execute({sql:'SELECT content,display_bubbles_json FROM conversation_history WHERE id=? AND telegram_id=?',
    args:[body.assistant_message_id,OWNER]})
  assert.equal(stored.rows[0].content,body.response)
  assert.deepEqual(JSON.parse(stored.rows[0].display_bubbles_json),[body.response])
})

test('agreement leaves quotations, self-reference and gender-neutral noun phrases alone', () => {
  const render=(text,gender,language='es')=>Array.from(remoteChatBubbles(text,180,language,gender))
  assert.deepEqual(render('No estás preocupado por eso, ¿verdad?','female'),['No estás preocupada por eso, ¿verdad?'])
  const safe='Dijo «la complicada eres tú». Eres una persona complicada. Yo estoy cansada.'
  assert.deepEqual(render(safe,'male'),[safe])
  assert.deepEqual(render('La complicada eres tú.',null),['La complicada eres tú.'])
  assert.deepEqual(render('I am tired. You seem fine.','male','en'),['I am tired. You seem fine.'])
})
