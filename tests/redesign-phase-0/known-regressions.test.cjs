'use strict'

// Phase 0 reproduces current defects. These tests deliberately pin what the
// base SHA does today; they are not the desired phase 1+ acceptance behavior.
// See docs/redesign/PHASE0_MATRIX.md and REDESIGN_PROGRESS.md.

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const root = path.resolve(__dirname, '../..')
process.env.TEMP = path.join(root, '.local-test-tmp')
process.env.TMP = process.env.TEMP

const phase = require('../helpers/phase2-learning-fixture.cjs')
const operations = require('../helpers/chat-operations-harness.cjs')
const { loader, fixture } = phase
const { commercialTurnFixture, owner, characterId, reply } = require('../helpers/chat-commercial-turn-fixture.cjs')

function memoryState() {
  const lib = loader()('lib/narrative-memory.ts')
  return lib
}

test('known regression R0-02: changing a preference attribute keeps both contradictory facts active', async (t) => {
  const h = await operations.setup(t, { bonus: 30 })
  await h.db.executeMultiple(fs.readFileSync(path.join(root, 'migrations/029_narrative_memory.sql'), 'utf8'))
  const memory = memoryState()
  const created = await memory.createMemory(h.db, operations.OWNER, 1)
  await memory.mutateMemory(h.db, created, { type: 'enabled', value: true })

  const route = h.route({
    vip: true,
    provider: async () => '*Sonrío.* Te escucho.',
  })

  const first = await route.post({ message: 'Me gusta el café con azúcar.' })
  assert.equal(first.status, 200)
  const second = await route.post({ message: 'Ahora prefiero el café sin azúcar.' })
  assert.equal(second.status, 200)

  const stored = await memory.readMemory(h.db, operations.OWNER, 1)
  const texts = stored.memory.items.map((item) => item.text)
  assert.ok(texts.includes('Me gusta el café con azúcar.'))
  assert.ok(texts.includes('Ahora prefiero el café sin azúcar.'))
  assert.equal(stored.memory.items.filter((item) => item.key.includes('café') || item.key.includes('cafe')).length, 2)
  assert.ok(stored.memory.items.every((item) => item.confirmed))

  const recalled = await route.post({ message: '¿Qué recuerdas sobre el café?' })
  assert.equal(recalled.status, 200)
  assert.match(route.counts.prompt, /Me gusta el café con azúcar\./)
  assert.match(route.counts.prompt, /Ahora prefiero el café sin azúcar\./)
})

test('known regression R0-03: a manual memory addition is stored but not injected in immersive mode', async (t) => {
  const h = fixture(t)
  const state = await h.activate()
  const added = await h.memory.mutateMemory(h.A, state, { type: 'add', text: 'Me gusta el jazz.' })
  const addedLimit = await h.memory.mutateMemory(h.A, added, { type: 'add', text: 'No me hables de trabajo.' })
  const preference = addedLimit.memory.items.find((item) => item.text === 'Me gusta el jazz.')
  const limit = addedLimit.memory.items.find((item) => item.text === 'No me hables de trabajo.')
  assert.equal(preference?.source, 0)
  assert.equal(preference?.kind, 'preference')
  assert.equal(limit?.source, 0)
  assert.equal(limit?.kind, 'limit')

  // Use the launch policy (NATURAL_CONVERSATION_ENABLED=false), not the
  // phase2 fixture's dual-mode shim.
  const context = loader()('lib/chat-mode-context.ts')
  const injected = await context.modeMemoryText(h.A, 'u', 1, 'immersive', addedLimit.memory, 'Cuéntame algo.', 'vip')
  assert.match(injected, /No me hables de trabajo/)
  assert.doesNotMatch(injected, /Me gusta el jazz/)
})

test('R0-04 legacy: absent D evidence remains pending without blocking later valid receipts and can be recovered', async (t) => {
  const h = fixture(t)
  const state = await h.activate()
  const invalid = { learning: { v: 2, epoch: state.epoch, status: 'invalid', map: [0] } }

  // Five user turns produced no usable D receipt. The sixth has valid,
  // in-bounds evidence for a fact that the deterministic regexes do not own.
  const missing = []
  for (let index = 0; index < 5; index++) {
    missing.push(h.publish(state, `Neutral synthetic message ${index + 1}.`, undefined, 'Neutral synthetic reply.', invalid).assistant)
  }
  const evidence = 'The telescope was a gift from my grandfather.'
  const delta = { v: 2, seen: [0], ops: [[0, 0, evidence.length, 'fact']] }
  const last = h.publish(state, evidence, delta, 'Neutral synthetic reply.')

  const result = await h.learning.consolidateLearning(h.A, 'u', 1, last.id, 'vip', 6, evidence, 'Neutral synthetic reply.')
  assert.equal(result.blocked, true)
  assert.equal(result.cursor, state.cursor)
  assert.equal(result.changed, true)
  assert.deepEqual(Array.from(result.pending), missing)
  const stored = await h.memory.readMemory(h.A, 'u', 1)
  assert.equal(stored.memory.items.some((item) => item.text.includes('telescope')), true)

  // A repeated pass is idempotent and keeps the same durable recovery boundary.
  const again = await h.learning.consolidateLearning(h.A, 'u', 1, last.id, 'vip', 12, evidence, 'Neutral synthetic reply.')
  assert.equal(again.blocked, true)
  assert.equal(again.changed, false)
  assert.equal(again.cursor, state.cursor)
  assert.deepEqual(Array.from(again.pending), missing)
  assert.equal((await h.memory.readMemory(h.A, 'u', 1)).memory.items.filter((item) => item.text.includes('telescope')).length, 1)

  // A later catch-up receipt may cite the older source. Its verified evidence is
  // applied, the first recovery boundary advances, and the rest stays pending.
  const oldText = 'Neutral synthetic message 1.'
  const retry = h.publish(result.state, 'Retry source.', undefined, 'Retry reply.', {
    learning: {
      v: 2, epoch: state.epoch, status: 'complete', map: [0, missing[0]],
      delta: { v: 2, seen: [0, 1], ops: [[1, 0, oldText.length, 'fact']] },
    },
  })
  const recovered = await h.learning.consolidateLearning(h.A, 'u', 1, retry.id, 'vip', 12, 'Retry source.', 'Retry reply.')
  assert.equal(recovered.cursor, missing[0])
  assert.equal(recovered.blocked, true)
  assert.deepEqual(Array.from(recovered.pending), missing.slice(1))
  const afterRecovery = await h.memory.readMemory(h.A, 'u', 1)
  assert.equal(afterRecovery.memory.items.some((item) => item.text === oldText), true)
  assert.equal(afterRecovery.memory.items.some((item) => item.text.includes('telescope')), true)

  // One old hole must survive a later excluded source and a full scan window.
  const long = fixture(t)
  const fresh = await long.activate()
  const legacy = 'My first telescope was blue.'
  const gap = long.publish(fresh, legacy)
  long.publish(fresh, 'An old generation.', undefined, 'Reply.', {narrative_epoch:'f'.repeat(32)})
  for(let index=0;index<100;index++)long.publish(fresh,'No new memory.',{v:2,seen:[0],ops:[]})
  const newest = long.publish(fresh,evidence,delta)
  const awaiting=await long.learning.consolidateLearning(long.A,'u',1,newest.id,'vip',102,evidence)
  assert.equal(awaiting.cursor,fresh.cursor)
  assert.deepEqual(Array.from(awaiting.pending),[gap.assistant])
  assert.ok(awaiting.state.memory.items.some(item=>item.text===evidence))
  const frame=await long.learning.prepareLearning(long.A,awaiting.state,'A replay carrier.',[],108,'vip')
  assert.equal(frame.sources[1].id,gap.assistant)
  const carrier=long.publish(fresh,'A replay carrier.',undefined,'Reply.',{learning:{
    v:2,epoch:fresh.epoch,status:'complete',map:[0,gap.assistant],delta:{v:2,seen:[0,1],ops:[[1,0,legacy.length,'fact']]},
  }})
  const resolved=await long.learning.consolidateLearning(long.A,'u',1,carrier.id,'vip',108)
  assert.ok(resolved.cursor>gap.assistant)
  assert.equal(resolved.state.memory.items.filter(item=>item.text===legacy).length,1)
  const replayed=await long.learning.consolidateLearning(long.A,'u',1,carrier.id,'vip',114)
  assert.equal(replayed.state.memory.items.filter(item=>item.text===legacy).length,1)
})

test('known regression R0-06: feedback-floor eviction hides a previously recovered location', async (t) => {
  const h = fixture(t)
  h.a.exec("ALTER TABLE chat_operations ADD COLUMN conversation_style TEXT DEFAULT 'immersive'")
  const state = await h.activate()
  const storage = h.load('lib/immersive-scene-storage.ts')
  const feedback = h.load('lib/narrative-feedback.ts')
  const privacy = () => h.memory.readMemoryPrivacy(h.A, 'u', 1)
  const publish = (user, reply, extra = {}) => h.publish(state, user, undefined, reply, extra)

  const access = await privacy()
  const anchorText = 'Ahora estamos en la biblioteca.'
  const anchorReply = 'Claro.'
  const anchor = publish(anchorText, anchorReply, {
    narrative_scene: storage.makeSceneReceipt(anchorText, anchorReply, access),
  })
  const before = await storage.readNarrativeScene(h.B, 'u', 1, await privacy())
  assert.equal(before.scene.location, 'la biblioteca')

  const feedbackMessages = []
  for (let index = 0; index < 8; index++) {
    const turn = publish(`Hola ${index + 1}.`, 'Respuesta breve.')
    feedbackMessages.push(turn.assistant)
  }
  for (const messageId of feedbackMessages) {
    await feedback.recordIndividualFeedback(h.A, 'u', messageId, 1, 0, 'recurring_free')
  }
  // The ninth feedback writes past the recurring_free capacity (8). The base
  // implementation reuses the same feedbackFloor barrier that readNarrativeScene
  // treats as a privacy boundary.
  const overflowTurn = publish('Hola otra vez.', 'Respuesta breve.')
  await feedback.recordIndividualFeedback(h.A, 'u', overflowTurn.assistant, 1, 0, 'recurring_free')

  const afterAccess = await privacy()
  assert.equal(afterAccess.memory.feedbackFloor, feedbackMessages[0])
  assert.ok(anchor.user < afterAccess.memory.feedbackFloor)
  const after = await storage.readNarrativeScene(h.B, 'u', 1, afterAccess)
  assert.equal(after.scene.location, undefined)
  assert.equal(after.hasRecords, true)
  assert.ok(anchor.id)
})

test('known regression R0-01: reopening projects away a commercial suffix that the user saw', async (t) => {
  const h = commercialTurnFixture(t)
  const turn = await h.publish(crypto.randomUUID())
  const prepared = await h.prepare(turn)
  assert.ok(prepared.opportunity, 'commercial writer must commit an offer')

  const active = await h.opportunities.activeCommercialState(h.db, owner, characterId, h.character)
  assert.equal(active.commercial_offer.id, prepared.opportunity.id)
  assert.equal(active.commercial_offer.message_id, turn.assistant_message_id)

  const context = loader()('lib/chat-mode-context.ts')
  const rows = await context.getModeChatHistory(h.db, owner, characterId, 'immersive', 8, true)
  const assistant = rows.find((row) => row.id === turn.assistant_message_id)
  assert.equal(assistant.content, reply + '\n\n' + prepared.opportunity.invitation)
  assert.equal(context.immersiveTurnText(assistant), reply)
})

test('known regression R0-05: replay after a post-publication interruption loses the commercial presentation', async (t) => {
  const h = commercialTurnFixture(t)
  const requestId = crypto.randomUUID()
  const turn = await h.publish(requestId)
  const prepared = await h.prepare(turn)
  assert.ok(prepared.opportunity, 'commercial writer must commit an offer before the interruption')

  const persisted = h.native.prepare('SELECT id,message_id FROM commercial_opportunities').get()
  assert.equal(persisted.id, prepared.opportunity.id)
  assert.equal(persisted.message_id, turn.assistant_message_id)
  assert.equal(turn.presentation_json, null)
  await h.db.execute({
    sql: "UPDATE chat_operations SET updated_at=datetime('now','-10 minutes') WHERE id=?",
    args: [turn.id],
  })

  const stale = await h.chat.getChatOperation(h.db, owner, requestId)
  const recovered = await h.chat.recoverChatPresentation(h.db, stale)
  assert.ok(recovered.presentation_json)
  const presented = h.chat.chatOperationBody(recovered)
  assert.equal(presented.response, reply)
  assert.equal(presented.commercial_offer, undefined)
  assert.equal(h.native.prepare('SELECT COUNT(*) AS count FROM commercial_opportunities').get().count, 1)
  assert.equal(h.native.prepare("SELECT COUNT(*) AS count FROM gem_transactions WHERE transaction_type='message'").get().count, 1)
  assert.equal(h.native.prepare('SELECT bonus_gems FROM users WHERE telegram_id=?').get(owner).bonus_gems, 19)
})

test('known regression R0-09: level five with an empty, cold history still pushes stage intimacy', async (t) => {
  const h = await operations.setup(t, { bonus: 30 })
  await h.db.execute('ALTER TABLE users ADD COLUMN created_at TEXT')
  await h.db.execute("UPDATE users SET created_at=datetime('now','-30 days'),first_name='Alex',language='es' WHERE telegram_id=?", [operations.OWNER])
  // 89 old neutral user rows and no assistant rows: the next turn reaches 90.
  await h.db.execute({
    sql: `WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<89)
      INSERT INTO conversation_history(telegram_id,character_id,role,content,created_at)
      SELECT ?,1,'user','Hola.','2025-01-01 00:00:00' FROM n`,
    args: [operations.OWNER],
  })
  const route = h.route({
    vip: true,
    realTransport: async (_url, init) => {
      const payload = JSON.parse(init.body)
      route.lastPayload = payload
      return Response.json({ choices: [{ message: { content: '*Te miro.* Hola.' }, finish_reason: 'stop' }] })
    },
  })
  const response = await route.post({ message: 'Hola.' })
  assert.equal(response.status, 200)
  const prompt = route.lastPayload.messages[0].content
  assert.match(prompt, /nivel 5|level 5|Vínculo profundo/i)
  assert.match(prompt, /Vínculo profundo/)
  assert.match(prompt, /Avance en la etapa: \d+%/)
  assert.equal(route.lastPayload.messages.length, 2, 'only the current user turn reaches the model')
})
