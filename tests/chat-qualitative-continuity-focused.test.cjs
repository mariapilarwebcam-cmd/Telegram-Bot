'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { setupQualitativeAccount, syntheticAccount, OWNER } = require('./helpers/chat-qualitative-fixture.cjs')
const { loader } = require('./helpers/narrative-memory-harness.cjs')

const load = loader()
const { getModeChatHistory } = load('lib/chat-mode-context.ts')
const { createMemory, digest, readMemoryPrivacy, saveMemory } = load('lib/narrative-memory.ts')
const { estimatedTokens, policyFor } = load('lib/chat-resource-policy.ts')
const model = 'deepseek/deepseek-v4-flash-0731'

function capture(h, replies) {
  const requests = []
  const route = h.route({
    realTransport: async (_url, init) => {
      const payload = JSON.parse(init.body)
      requests.push(payload)
      const content = replies[requests.length - 1]
      assert.equal(typeof content, 'string')
      return Response.json({ model, choices: [{ message: { content }, finish_reason: 'stop' }] })
    },
  })
  async function send(style, input) {
    await h.db.execute({ sql: 'UPDATE users SET conversation_style=? WHERE telegram_id=?', args: [style, OWNER] })
    const response = await route.post({ message: input })
    const result = await response.json()
    assert.equal(response.status, 200, JSON.stringify(result))
    assert.equal(result.conversation_style, style)
    const payload = requests.at(-1)
    assert.equal(payload.model, model)
    assert.equal(payload.max_tokens, policyFor(syntheticAccount.profile).output)
    assert.match(payload.messages[0].content, /Nombre del usuario: "Clara"/)
    assert.match(payload.messages[0].content, /El USUARIO es mujer/)
    assert.deepEqual(payload.messages.at(-1), { role: 'user', content: input })
    return { result, prompt: payload.messages[0].content, history: payload.messages.slice(1, -1) }
  }
  return { send, requests }
}

test('missing local 029 reproduces system plus current input although published history exists', async t => {
  const h = await setupQualitativeAccount(t, { name: 'Maya', archetype: 'nurse' }, { reproductionWithout029: true })
  const { send, requests } = capture(h, ['Solo, sin azúcar.', 'Fue un turno largo.', 'Me apetece caminar.'])
  await assert.rejects(readMemoryPrivacy(h.db, OWNER, 1), { message: 'memory_schema_invalid' })
  await send('natural', '¿Cómo tomas el café?')
  assert.equal((await getModeChatHistory(h.db, OWNER, 1, 'natural', 8)).length, 2)
  assert.deepEqual((await send('natural', '¿Cómo fue tu turno?')).history, [])
  assert.equal(requests[1].messages.length, 2)

  await h.installFixturePrivacySchema()
  const next = await send('natural', '¿Qué haces después del trabajo?')
  assert.deepEqual(next.history.map(row => row.content), [
    '¿Cómo tomas el café?', 'Solo, sin azúcar.', '¿Cómo fue tu turno?', 'Fue un turno largo.',
  ])
})

test('mode switches keep same-thread context and emoji evidence within privacy and resource limits', async t => {
  const h = await setupQualitativeAccount(t, { name: 'Camila', archetype: 'best_friends_sister' })
  const { send, requests } = capture(h, [
    'Mi café ya se enfrió 😄', 'Con una tostada 😄', '*Suena la campanilla.* Encontré un atlas azul 📚',
    '*Abre el atlas.* Mira el mapa 📚', 'La de trigo.', '*Señala el escaparate.* El atlas azul.',
    'Luego me cuentas.', 'Que descanses.',
  ])
  await h.db.execute({
    sql: 'INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES(?,1,?,?)',
    args: [OWNER, 'assistant', 'ARCHIVE_ONLY'],
  })
  await send('natural', 'Estoy terminando un café.')
  const firstBeer = await send('natural', 'Quiero una cerveza de trigo con la cena.')
  assert.equal(firstBeer.history.length, 2)
  assert.doesNotMatch(firstBeer.prompt, /Ya usaste emojis/)
  const scene = await send('immersive', 'Entramos en la librería.')
  assert.deepEqual(scene.history, [])
  const atlas = await send('immersive', 'Dejo un atlas azul junto al escaparate.')
  assert(atlas.history.some(row => row.content === 'Entramos en la librería.'))
  assert(atlas.history.some(row => row.content.includes('campanilla')))
  assert.doesNotMatch(atlas.prompt, /Ya usaste emojis/)
  assert(atlas.history.every(row => !/café|cerveza|ARCHIVE_ONLY/.test(row.content)))
  const resumePhone = await send('natural', '¿Qué cerveza iba a buscar?')
  assert.match(resumePhone.prompt, /Ya usaste emojis/)
  assert(resumePhone.history.some(row => row.content.includes('cerveza de trigo')))
  assert(resumePhone.history.every(row => !/atlas|librería|ARCHIVE_ONLY/.test(row.content)))
  const resumeScene = await send('immersive', '¿Qué dejé junto al escaparate?')
  assert(resumeScene.history.some(row => row.content.includes('Dejo un atlas azul')))
  assert(resumeScene.history.every(row => !/café|cerveza|ARCHIVE_ONLY/.test(row.content)))

  const recurringPhone = await send('natural', 'Ya estoy en casa.')
  const mem = await createMemory(h.db, OWNER, 1)
  assert.equal(mem.enabled, 0)
  const phoneRows = await getModeChatHistory(h.db, OWNER, 1, 'natural', 8)
  const hidden = phoneRows.find(row => row.content.includes('Con una tostada'))
  assert(hidden)
  await saveMemory(h.db, mem, { ...mem.memory, suppressed: [digest(mem, 'source:' + hidden.id)] })
  const afterSuppression = await send('natural', 'Hasta mañana.')
  assert(afterSuppression.history.some(row => row.content === 'Ya estoy en casa.'))
  assert(afterSuppression.history.every(row => !/tostada|atlas|ARCHIVE_ONLY/.test(row.content)))
  assert.doesNotMatch(afterSuppression.prompt, /Ya usaste emojis/)
  const budgets = policyFor(syntheticAccount.profile)
  for (const { history } of [firstBeer, atlas, resumePhone, resumeScene, recurringPhone, afterSuppression]) {
    assert(history.length <= budgets.historyRows)
    assert(history.reduce((tokens, row) => tokens + estimatedTokens(row.content), 0) <= budgets.historyTokens)
  }
  assert.equal(requests.length, 8)
  assert.equal(await h.count('gem_transactions'), 8)
  assert.equal((await h.db.execute("SELECT count(*) AS n FROM pragma_table_info('conversation_history') WHERE name='chat_opening_style'")).rows[0].n, 0)
})
