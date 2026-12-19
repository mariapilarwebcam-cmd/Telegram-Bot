'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { setup, OWNER, root } = require('./chat-operations-harness.cjs')
const { loader } = require('./narrative-memory-harness.cjs')

const recoveryJobsSql = `CREATE TABLE IF NOT EXISTS recovery_jobs(
 name TEXT PRIMARY KEY NOT NULL CHECK(length(name) BETWEEN 1 AND 40),cursor TEXT NOT NULL DEFAULT '',
 next_at INTEGER NOT NULL DEFAULT 0 CHECK(next_at>=0),lease_token TEXT,lease_until INTEGER NOT NULL DEFAULT 0,
 fence INTEGER NOT NULL DEFAULT 0 CHECK(fence>=0),failures INTEGER NOT NULL DEFAULT 0 CHECK(failures>=0),
 last_started INTEGER,last_finished INTEGER,last_code TEXT,
 metrics_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metrics_json)));`

function migration(name) {
  return fs.readFileSync(path.join(root, 'migrations', name), 'utf8')
}

async function unifiedFixture(t, { legacy = false, withProjection = true } = {}) {
  const h = await setup(t, { bonus: 40, launch: true })
  for (const name of ['001_vip_payment_records', '009_stars_payment_inbox', '010_stars_invoice_snapshots',
    '017_crypto_invoice_snapshots', '029_narrative_memory', '042_chat_turn_presentation']) {
    await h.db.executeMultiple(migration(name + '.sql'))
  }
  if (legacy) {
    await h.db.executeMultiple(migration('031_visual_context.sql'))
    await h.db.executeMultiple(recoveryJobsSql)
    await h.db.executeMultiple(migration('033_individual_learning.sql'))
    await h.db.executeMultiple(migration('034_relationship_context.sql'))
  } else {
    await h.db.executeMultiple(recoveryJobsSql)
  }
  if (withProjection) await h.db.executeMultiple(migration('043_conversation_projection.sql'))
  await h.db.execute('ALTER TABLE users ADD COLUMN created_at TEXT')
  await h.db.execute("UPDATE users SET created_at=datetime('now','-30 days'),language='es'")
  const load = loader({
    '@/lib/turso': { db: h.db },
    '@/lib/private-route': require('./private-route-fixture.cjs'),
  })
  const memory = load('lib/narrative-memory.ts')
  const projection = load('lib/conversation-projection.ts')
  const visual = load('lib/visual-context-state.ts')
  const api = load('app/api/narrative-memory/route.ts')
  const url = 'https://local.invalid/api/narrative-memory?character_id=1'
  const headers = { 'x-telegram-id-validated': OWNER }
  const state = () => memory.readMemory(h.db, OWNER, 1)
  const read = async () => await (await api.GET(new Request(url, { headers }))).json()
  const change = async (type, values = {}) => {
    const previous = await state()
    const result = await api.PUT(new Request(url, { method: 'PUT', headers, body: JSON.stringify({
      character_id: 1, epoch: previous?.epoch, revision: previous?.revision ?? null, type, ...values,
    }) }))
    if (result.status !== 200) throw Error('memory_change_failed:' + result.status + ':' + await result.text())
    return state()
  }
  let response = 'Te escucho.'
  const payloads = []
  const routeFor = (options = {}) => h.route({
    realTransport: async (_url, init) => {
      payloads.push(JSON.parse(init.body))
      return Response.json({ choices: [{ message: { content: response }, finish_reason: 'stop' }] })
    },
    ...options,
  })
  const post = async (message, reply, options = {}) => {
    if (reply) response = reply
    const result = await routeFor(options).post({ message })
    const body = await result.json()
    if (result.status !== 200) throw Error('chat_failed:' + result.status + ':' + JSON.stringify(body))
    return body
  }
  const view = async () => projection.readConversationProjection(h.db, await state())
  const prepare = async (message, epoch) => {
    const reserved = await h.reserve({ message, validateNew: async () => ({ projectionEpoch: epoch }) })
    if (!await h.chat.beginChatProvider(h.db, reserved.operation)) throw Error('begin_failed')
    await h.chat.storeChatResponse(h.db, reserved.operation, 'Te escucho.', {
      narrative_epoch: epoch, conversation_projection: { advanced: false },
      resource_policy: { profile: 'recurring_free' },
    })
    return reserved.operation
  }
  const installProjection = async () => {
    if (!withProjection) await h.db.executeMultiple(migration('043_conversation_projection.sql'))
  }
  return { ...h, memory, projection, visual, api, load, state, read, change, post, routeFor, prepare, payloads, view, installProjection }
}

module.exports = { unifiedFixture, recoveryJobsSql, migration, OWNER }
