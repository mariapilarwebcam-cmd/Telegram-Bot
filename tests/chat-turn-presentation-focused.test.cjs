'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const path = require('node:path')
const { test } = require('node:test')
const { isMainThread, parentPort, workerData, Worker } = require('node:worker_threads')
const { loader } = require('./helpers/crypto-invoice-harness.cjs')
const { loader: loadNarrative } = require('./helpers/narrative-memory-harness.cjs')
const { compile, modules } = require('./helpers/photo-rights-harness.cjs')
const { moduleFor } = require('./helpers/commercial-opportunities-harness.cjs')
const { route, root } = require('./helpers/chat-operations-harness.cjs')
const { commercialTurnFixture, owner, characterId, message, reply } = require('./helpers/chat-commercial-turn-fixture.cjs')

process.env.TEMP = path.join(root, '.local-test-tmp')
process.env.TMP = process.env.TEMP

async function prepareInWorker() {
  const fixture = modules(workerData.file)
  const ready = new Int32Array(workerData.gate)
  const character = (await fixture.db.execute({
    sql: 'SELECT * FROM user_characters WHERE id=?',
    args: [characterId],
  })).rows[0]
  const writer = moduleFor(fixture)
  parentPort.postMessage({ready: true})
  Atomics.wait(ready, 0, 0)
  const result = await writer.prepareCommercialOpportunity(fixture.db, {
    userId: owner, character, level: 1, messageId: workerData.messageId,
    sequence: 20, text: message, contextText: 'jardin', eligible: true, lang: 'es',
    privateReady: true, explicit: true, conversationStyle: 'immersive',
  })
  parentPort.postMessage({id: result.opportunity?.id})
}

if (!isMainThread) {
  prepareInWorker().catch(error => { throw error })
} else {
  test('a real offer commits once, survives crash, reopen and replay, and uses one chat debit', {timeout: 30000}, async t => {
    const h = commercialTurnFixture(t, {canonical: true})
    const requestId = crypto.randomUUID()
    const turn = await h.publish(requestId)
    const gate = new Int32Array(new SharedArrayBuffer(4))
    let readyCount = 0
    const write = () => new Promise((resolve, reject) => {
      const worker = new Worker(__filename, {workerData:{file: h.file, messageId: turn.assistant_message_id, gate: gate.buffer}})
      t.after(() => worker.terminate())
      worker.on('error', reject)
      worker.on('exit', code => { if (code) reject(Error('commercial worker exited with '+code)) })
      worker.on('message', event => {
        if (!event.ready) return resolve(event.id)
        if (++readyCount !== 2) return
        Atomics.store(gate, 0, 1)
        Atomics.notify(gate, 0, 2)
      })
    })
    const [first, second] = await Promise.all([write(),write()])
    assert.ok(first)
    assert.equal(first, second)
    assert.equal(h.native.prepare('SELECT COUNT(*) AS count FROM commercial_opportunities').get().count, 1)
    assert.equal(h.native.prepare('SELECT COUNT(*) AS count FROM chat_turn_presentations').get().count, 1)
    assert.equal(h.native.prepare('SELECT presentation_json FROM chat_operations').get().presentation_json, null)
    assert.throws(() => h.native.prepare("UPDATE conversation_history SET content='changed' WHERE id=?").run(turn.assistant_message_id),
      /chat_canonical_dialogue_immutable/)

    await h.db.execute({sql: "UPDATE chat_operations SET updated_at=datetime('now','-10 minutes') WHERE id=?",args:[turn.id]})
    const post = route(h.db, {launch: true, owner, opportunities:h.opportunities})
    const replay = await post.post({request_id: requestId, message})
    const body = await replay.json()
    assert.equal(replay.status, 200, JSON.stringify(body))
    assert.equal(body.response, reply)
    assert.equal(body.commercial_offer.id, first)
    assert.equal(body.commercial_presentation_text, body.commercial_offer.invitation)
    assert.equal(post.counts.provider, 0)
    const repeated = await post.post({request_id: requestId, message})
    assert.deepEqual(await repeated.json(), body)
    assert.equal(h.native.prepare("SELECT COUNT(*) AS count FROM gem_transactions WHERE transaction_type='message'").get().count, 1)
    assert.equal(h.native.prepare('SELECT bonus_gems FROM users WHERE telegram_id=?').get(owner).bonus_gems, 19)

    const routes = loader({
      'node:crypto': crypto,
      'next/server': {NextResponse:{json:(result,init)=>Response.json(result,init)}},
      '@/lib/db-queries': {getCharacter: async (id,user) => id===characterId&&user===owner ? h.character : null},
      '@/lib/turso': {db:h.db},
    }, {}, {URL})
    const history = await routes('app/api/character/[id]/route.ts').GET(
      new Request('https://local.invalid/api/character/1?history_before=latest',{headers:{'x-telegram-id-validated':owner}}),
      {params:Promise.resolve({id:String(characterId)})},
    )
    const archived = (await history.json()).messages.find(row => row.id===turn.assistant_message_id)
    assert.equal(archived.content, reply)
    assert.equal(archived.commercial_presentation_text, body.commercial_presentation_text)

    const context = loadNarrative()('lib/chat-turn-presentation.ts')
    const open = await h.opportunities.activeCommercialState(h.db,owner,characterId,h.character)
    assert.equal(open.commercial_offer.id, first)
    assert.match(await context.commercialTurnContext(h.db,owner,characterId,'¿Y la foto?'), /photo, shown/)
    assert.equal(await context.commercialTurnContext(h.db,'other',characterId,'¿Y la foto?'), '')
    await h.db.execute({sql:'UPDATE commercial_opportunities SET expires_at=unixepoch()-1 WHERE id=?',args:[first]})
    assert.match(await context.commercialTurnContext(h.db,owner,characterId,'¿Y la foto?'), /photo, expired/)
    const expired = await (await post.post({request_id:requestId,message})).json()
    assert.equal(expired.commercial_offer, undefined)
    assert.equal(expired.response, reply)
    await h.db.execute({sql:'UPDATE commercial_opportunities SET expires_at=unixepoch()+60 WHERE id=?',args:[first]})
    const observations = compile('lib/commercial-observations.ts', {'@/lib/commercial-events':h.commerce})
    await observations.observeCommercialEvent(h.db, owner, {kind:'explicit_rejection',opportunityId:first})
    assert.match(await context.commercialTurnContext(h.db,owner,characterId,'¿Y la foto?'), /photo, rejected/)
    const declined = await (await post.post({request_id:requestId,message})).json()
    assert.equal(declined.commercial_offer, undefined)
    assert.equal(declined.response, reply)
  })

  test('once recovery closes an empty turn, a late writer rolls back the offer and its effects', async t => {
    const h = commercialTurnFixture(t, {canonical: true})
    const turn = await h.publish(crypto.randomUUID())
    const presented = await h.chat.recoverChatPresentation(h.db, turn, true)
    assert.equal(h.chat.chatOperationBody(presented).response, reply)
    await assert.rejects(h.prepare(turn), /chat_commercial_presentation_closed/)
    assert.equal(h.native.prepare('SELECT COUNT(*) AS count FROM commercial_opportunities').get().count, 0)
    assert.equal(h.native.prepare('SELECT COUNT(*) AS count FROM commercial_events').get().count, 0)
    assert.equal(h.native.prepare('SELECT content FROM conversation_history WHERE id=?').get(turn.assistant_message_id).content, reply)
  })
}
