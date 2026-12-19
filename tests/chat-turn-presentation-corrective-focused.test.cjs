'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const root = path.resolve(__dirname, '..')
process.env.TEMP = path.join(root, '.local-test-tmp')
process.env.TMP = process.env.TEMP

const { loader } = require('./helpers/narrative-memory-harness.cjs')
const { route, OWNER } = require('./helpers/chat-operations-harness.cjs')
const { commercialTurnFixture, owner, characterId, reply, message: originalMessage } = require('./helpers/chat-commercial-turn-fixture.cjs')
const { room } = require('./helpers/photo-rights-harness.cjs')

function readMigration(name) {
  return fs.readFileSync(path.join(root, 'migrations', name), 'utf8')
}

test('migration 042 requires prerequisites, verifies its complete schema and rejects a table without its trigger', async (t) => {
  const incomplete = room(t)
  assert.throws(() => incomplete.native.exec(readMigration('042_chat_turn_presentation.sql')))

  const h = commercialTurnFixture(t)
  const schema = loader()('lib/chat-turn-presentation.ts')
  assert.equal(await schema.chatTurnPresentationInstalled(h.db), false)
  assert.equal((await h.db.execute(readMigration('042_chat_turn_presentation.preflight.sql'))).rows[0].listo_para_042, 1)
  h.native.exec(readMigration('042_chat_turn_presentation.sql'))
  assert.equal((await h.db.execute(readMigration('042_chat_turn_presentation.verify.sql'))).rows[0].verified_042, 1)
  assert.equal(await schema.chatTurnPresentationInstalled(h.db), true)

  const partial = commercialTurnFixture(t)
  partial.native.exec('CREATE TABLE chat_turn_presentations(operation_id TEXT PRIMARY KEY,user_message_id INTEGER,assistant_message_id INTEGER,commercial_json TEXT)')
  await assert.rejects(schema.chatTurnPresentationInstalled(partial.db), /chat_turn_presentation_schema_invalid/)
})

test('an offer is only returned on replay when the same offer remains available under current rights', async (t) => {
  const h = commercialTurnFixture(t, { canonical: true })
  const requestId = crypto.randomUUID()
  const turn = await h.publish(requestId)
  const prepared = await h.prepare(turn)
  assert.ok(prepared.opportunity)
  await h.db.execute({ sql: "UPDATE chat_operations SET updated_at=datetime('now','-10 minutes') WHERE id=?", args: [turn.id] })

  const replay = (opportunities) => route(h.db, { launch: true, owner, opportunities }).post({ request_id: requestId, message: originalMessage })
  const available = await (await replay(h.opportunities)).json()
  assert.equal(available.commercial_offer?.id, prepared.opportunity.id)
  assert.equal(available.commercial_presentation_text, prepared.opportunity.invitation)

  const unavailable = await (await replay({
    ...h.opportunities,
    activeCommercialState: async () => ({ commercial_offer: null }),
  })).json()
  assert.equal(unavailable.commercial_offer, undefined)
  assert.equal(unavailable.commercial_presentation_text, prepared.opportunity.invitation)
  assert.equal(unavailable.response, reply)
})

test('recent commercial state is recovered for anaphoric references without requiring a media noun', async (t) => {
  const h = commercialTurnFixture(t, { canonical: true })
  const turn = await h.publish(crypto.randomUUID())
  const prepared = await h.prepare(turn)
  assert.ok(prepared.opportunity)
  const context = loader()('lib/chat-turn-presentation.ts')
  assert.match(await context.commercialTurnContext(h.db, owner, characterId, '¿Todavía me lo ofreces?'), /photo, shown/)
  assert.match(await context.commercialTurnContext(h.db, owner, characterId, '¿Qué me ofreciste?'), /photo, shown/)
  assert.match(await context.commercialTurnContext(h.db, owner, characterId, 'Sí.'), /photo, shown/)
  await h.publish(crypto.randomUUID())
  assert.equal(await context.commercialTurnContext(h.db, owner, characterId, 'Sí.'), '')
  assert.equal(await context.commercialTurnContext(h.db, owner, characterId, 'Sí, me gusta el jazz.'), '')
  assert.equal(await context.commercialTurnContext(h.db, owner, characterId, 'Hablemos del tiempo.'), '')
  assert.equal(await context.commercialTurnContext(h.db, 'other', characterId, '¿Todavía me lo ofreces?'), '')
  await h.db.execute({ sql: 'UPDATE commercial_opportunities SET expires_at=unixepoch()-1 WHERE id=?', args: [prepared.opportunity.id] })
  assert.match(await context.commercialTurnContext(h.db, owner, characterId, '¿Todavía me lo ofreces?'), /photo, expired/)
})

test('audio offers, reminders and followups persist and recover as canonical presentation without modifying dialogue', async (t) => {
  const context = loader()('lib/chat-turn-presentation.ts')
  const cases = [
    [{ kind: 'offer', offer: { id: 'audio-presentation', mode: 'audio', invitation: 'Audio invitation', message_id: 0, expires_at: 4102444800, price: 0 } }, 'Audio invitation'],
    [{ kind: 'reminder', reminder: { offer_id: 7, message_id: 0, expires_at: 4102444800, text: 'Reminder text' } }, 'Reminder text'],
    [{ kind: 'followup', text: 'Follow-up text' }, 'Follow-up text'],
  ]
  for (const [base, expected] of cases) {
    const h = commercialTurnFixture(t, { canonical: true })
    const turn = await h.publish(crypto.randomUUID())
    const presentation = structuredClone(base)
    if (presentation.kind === 'offer') presentation.offer.message_id = turn.assistant_message_id
    if (presentation.kind === 'reminder') presentation.reminder.message_id = turn.assistant_message_id
    const tx = await h.db.transaction('write')
    await context.writeCommercialTurnPresentation(tx, owner, characterId, turn.assistant_message_id, presentation)
    await tx.commit()
    const presented = await h.chat.chatPresentation(h.db, turn, {
      ...JSON.parse(turn.result_json), response: 'must not replace canonical reply', photo_offer_available: false,
    })
    const body = h.chat.chatOperationBody(presented)
    assert.equal(body.response, reply)
    assert.equal(body.commercial_presentation_text, expected)
    if (presentation.kind === 'offer') assert.equal(body.commercial_offer.mode, 'audio')
    if (presentation.kind === 'reminder') assert.equal(body.commercial_reminder.text, 'Reminder text')
    const archived = await context.readCommercialPresentationText(h.db, owner, characterId, [turn.assistant_message_id])
    assert.equal(archived.get(turn.assistant_message_id), expected)
    assert.equal((await h.db.execute({ sql: 'SELECT content FROM conversation_history WHERE id=?', args: [turn.assistant_message_id] })).rows[0].content, reply)
    await assert.rejects(
      (async () => {
        const second = await h.db.transaction('write')
        try {
          await context.writeCommercialTurnPresentation(second, owner, characterId, turn.assistant_message_id, { kind: 'followup', text: 'second' })
          await second.commit()
        } catch (error) {
          await second.rollback().catch(() => {})
          throw error
        }
      })(),
      /chat_commercial_presentation_closed/,
    )
  }
})

test('phase 1 availability callback rejects a structurally live offer when the final availability check fails', async (t) => {
  const h = commercialTurnFixture(t, { canonical: true })
  const turn = await h.publish(crypto.randomUUID())
  const prepared = await h.prepare(turn)
  const context = loader()('lib/chat-turn-presentation.ts')
  const calls = []
  const checked = await context.actionableCommercialOffer(h.db, {
    owner, character: characterId, offer: prepared.opportunity,
  }, async (input) => { calls.push(input); return false })
  assert.equal(checked, false)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].audio, false)
})
