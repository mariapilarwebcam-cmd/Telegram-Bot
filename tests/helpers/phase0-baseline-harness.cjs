'use strict'

// Phase 0 baseline capture. It deliberately drives the real POST /api/chat
// handler with the existing SQLite/economic fixtures and a simulated provider.
// No production module is modified and the transport never reaches the network.

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { performance } = require('node:perf_hooks')

const root = path.resolve(__dirname, '../..')
const operations = require('./chat-operations-harness.cjs')
const { loader } = require('./narrative-memory-harness.cjs')
const { OWNER } = operations

const PROFILE_MIGRATIONS = [
  '001_vip_payment_records.sql',
  '009_stars_payment_inbox.sql',
  '010_stars_invoice_snapshots.sql',
  '017_crypto_invoice_snapshots.sql',
  '029_narrative_memory.sql',
]

const SCRIPTS = {
  es: [
    'Hola. Ahora estamos en la biblioteca. Me gusta el jazz.',
    '¿Qué te parece la novela que estoy leyendo?',
    '¿Qué recuerdas de mí?',
  ],
  en: [
    'Hi. Now we are in the library. I like jazz.',
    'What do you think about the novel I am reading?',
    'What do you remember about me?',
  ],
}

const REPLIES = {
  es: '*Sonrío despacio.* Claro, Alex. Te escucho con calma.',
  en: "*I smile slowly.* Of course, Alex. I'm listening.",
}

const SCENARIOS = [
  { id: 'es-recurring-free', language: 'es', funding: 'recurring_free' },
  { id: 'en-recurring-free', language: 'en', funding: 'recurring_free' },
  { id: 'es-acquired-turn', language: 'es', funding: 'acquired_turn' },
  { id: 'en-acquired-turn', language: 'en', funding: 'acquired_turn' },
  { id: 'es-vip', language: 'es', funding: 'vip' },
  { id: 'en-vip', language: 'en', funding: 'vip' },
]

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function sqlKind(sql) {
  const text = String(sql).trim()
  if (/^(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP)\b/i.test(text)) return 'write'
  if (/^WITH\b/i.test(text) && /\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i.test(text)) return 'write'
  return 'read'
}

// The libSQL fixture is a real local SQLite file. Wrap the same object used by
// every route dependency so SELECT/DDL/DML counts include statements executed
// inside the chat transaction, not just the handler's top-level calls.
function instrument(db) {
  const stats = {
    enabled: false,
    reads: 0,
    writes: 0,
    transactions: 0,
    commits: 0,
    rollbacks: 0,
    sql_ms: 0,
  }
  const originalExecute = db.execute.bind(db)
  const originalTransaction = db.transaction && db.transaction.bind(db)

  function record(sql, elapsed) {
    if (!stats.enabled) return
    stats[sqlKind(sql) === 'write' ? 'writes' : 'reads']++
    stats.sql_ms += elapsed
  }

  db.execute = async function execute(input) {
    const sql = typeof input === 'string' ? input : input.sql
    const started = performance.now()
    try {
      return await originalExecute(input)
    } finally {
      record(sql, performance.now() - started)
    }
  }

  if (originalTransaction) {
    db.transaction = async function transaction(mode) {
      if (stats.enabled) stats.transactions++
      const tx = await originalTransaction(mode)
      const execute = tx.execute.bind(tx)
      const commit = tx.commit.bind(tx)
      const rollback = tx.rollback.bind(tx)
      tx.execute = async function (input) {
        const sql = typeof input === 'string' ? input : input.sql
        const started = performance.now()
        try {
          return await execute(input)
        } finally {
          record(sql, performance.now() - started)
        }
      }
      tx.commit = async function () {
        const result = await commit()
        if (stats.enabled) stats.commits++
        return result
      }
      tx.rollback = async function () {
        const result = await rollback()
        if (stats.enabled) stats.rollbacks++
        return result
      }
      return tx
    }
  }

  function snapshot() {
    return {
      reads: stats.reads,
      writes: stats.writes,
      transactions: stats.transactions,
      commits: stats.commits,
      rollbacks: stats.rollbacks,
      sql_ms: Math.round(stats.sql_ms * 1000) / 1000,
    }
  }

  return {
    stats,
    snapshot,
    delta(before) {
      const after = snapshot()
      return Object.fromEntries(
        Object.keys(after).map((key) => [key, Math.round((after[key] - before[key]) * 1000) / 1000]),
      )
    },
  }
}

function deterministicUuidFactory() {
  let sequence = 0
  return () => {
    sequence++
    return `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`
  }
}

async function captureScenario(t, scenario, { providerDelayMs = 15, canonical = false, unified = false } = {}) {
  const isVip = scenario.funding === 'vip'
  const acquired = scenario.funding === 'acquired_turn'
  const h = await operations.setup(t, {
    bonus: 30,
    vip: isVip,
  })

  for (const file of PROFILE_MIGRATIONS) {
    await h.db.executeMultiple(fs.readFileSync(path.join(root, 'migrations', file), 'utf8'))
  }
  if (acquired) {
    await h.db.executeMultiple(
      fs.readFileSync(path.join(root, 'migrations/038_acquired_message_entitlements.sql'), 'utf8'),
    )
  }

  if (canonical || unified) await h.db.executeMultiple(
    fs.readFileSync(path.join(root, 'migrations/042_chat_turn_presentation.sql'), 'utf8'),
  )

  if (unified) {
    await h.db.executeMultiple(`CREATE TABLE IF NOT EXISTS recovery_jobs(
      name TEXT PRIMARY KEY NOT NULL CHECK(length(name) BETWEEN 1 AND 40),cursor TEXT NOT NULL DEFAULT '',
      next_at INTEGER NOT NULL DEFAULT 0 CHECK(next_at>=0),lease_token TEXT,lease_until INTEGER NOT NULL DEFAULT 0,
      fence INTEGER NOT NULL DEFAULT 0 CHECK(fence>=0),failures INTEGER NOT NULL DEFAULT 0 CHECK(failures>=0),
      last_started INTEGER,last_finished INTEGER,last_code TEXT,
      metrics_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metrics_json)));`)
    await h.db.executeMultiple(
      fs.readFileSync(path.join(root, 'migrations/043_conversation_projection.sql'), 'utf8'),
    )
  }

  // The baseline schema uses the real users.language column. The economic
  // fixture predates users.created_at, which economicProfile reads for age.
  // Add it locally (never to a production migration) and make the synthetic
  // account recurring, not new_free.
  await h.db.execute('ALTER TABLE users ADD COLUMN created_at TEXT')
  await h.db.execute(
    "UPDATE users SET created_at=datetime('now','-30 days'),first_name='Alex',language=? WHERE telegram_id=?",
    [scenario.language, OWNER],
  )

  let memoryEnabled = false
  if (acquired || isVip || unified) {
    const memory = loader()('lib/narrative-memory.ts')
    const created = await memory.createMemory(h.db, OWNER, 1)
    await memory.mutateMemory(h.db, created, { type: 'enabled', value: true })
    memoryEnabled = true
  }
  if (acquired) {
    const acquiredMessages = loader()('lib/acquired-messages.ts')
    await acquiredMessages.creditAcquiredMessages(h.db, OWNER, SCRIPTS[scenario.language].length)
  }

  const questions = SCRIPTS[scenario.language]
  const reply = REPLIES[scenario.language]
  const instrumented = instrument(h.db)
  const providerCalls = []

  // Deterministic operation ids make the director's stable tie-break and the
  // protocol nonces reproducible. They are ephemeral fixture ids only.
  const realRandomUUID = crypto.randomUUID
  crypto.randomUUID = deterministicUuidFactory()
  try {
    const route = h.route({
      vip: isVip,
      realTransport: async (url, init) => {
        const payload = JSON.parse(init.body)
        providerCalls.push(payload)
        await new Promise((resolve) => setTimeout(resolve, providerDelayMs))
        return Response.json({
          choices: [{ message: { content: reply }, finish_reason: 'stop' }],
        })
      },
    })

    const turns = []
    for (let index = 0; index < questions.length; index++) {
      const message = questions[index]
      const request_id = `phase0-${scenario.id}-turn-${index + 1}`
      const before = instrumented.snapshot()
      const providerBefore = providerCalls.length
      instrumented.stats.enabled = true
      const started = performance.now()
      const response = await route.post({ message, request_id })
      const responseAt = performance.now()
      const body = await response.json()
      const completedAt = performance.now()
      instrumented.stats.enabled = false

      if (response.status !== 200) {
        throw new Error(
          `${scenario.id} turn ${index + 1}: HTTP ${response.status} ${JSON.stringify(body)}`,
        )
      }
      if (providerCalls.length !== providerBefore + 1) {
        throw new Error(
          `${scenario.id} turn ${index + 1}: expected one provider call, got ${providerCalls.length - providerBefore}`,
        )
      }

      const payload = providerCalls.at(-1)
      const providerMessages = payload.messages.slice(1)
      const systemPrompt = payload.messages[0].content
      const history = providerMessages.slice(0, -1)
      const row = (
        await h.db.execute({
          sql: 'SELECT * FROM chat_operations WHERE request_id=? AND user_id=?',
          args: [request_id, OWNER],
        })
      ).rows[0]
      const metadata = JSON.parse(row.metadata_json || '{}')
      const canonical = (
        await h.db.execute({
          sql: 'SELECT id,role,content FROM conversation_history WHERE telegram_id=? AND character_id=1 ORDER BY id',
          args: [OWNER],
        })
      ).rows
      const assistantRow = canonical.find((item) => Number(item.id) === Number(body.assistant_message_id))
      if (!assistantRow || assistantRow.content !== body.response) {
        throw new Error(`${scenario.id} turn ${index + 1}: canonical assistant text diverged`)
      }

      turns.push({
        turn: index + 1,
        request_id,
        user_message: message,
        synthetic_reply: reply,
        http_status: response.status,
        response: body.response,
        user_message_id: body.user_message_id,
        assistant_message_id: body.assistant_message_id,
        operation_id: row.id,
        operation: {
          status: row.status,
          funding_mode: row.mode,
          units: Number(row.units),
          conversation_style: row.conversation_style,
        },
        effective_prompt: {
          system_prompt: systemPrompt,
          messages: providerMessages,
          system_prompt_chars: systemPrompt.length,
          history_rows: history.length,
          history_chars: history.reduce((sum, item) => sum + item.content.length, 0),
          current_message_chars: message.length,
          prompt_sha256: sha256(JSON.stringify({ system: systemPrompt, messages: providerMessages })),
        },
        requested: {
          endpoint: 'https://openrouter.ai/api/v1/chat/completions',
          model: payload.model,
          conversation_style: row.conversation_style,
          funding_mode: row.mode,
          temperature: payload.temperature,
          max_tokens: payload.max_tokens,
          max_visible_chars: metadata.text_usage?.max_visible_chars ?? null,
          reasoning_enabled: payload.reasoning?.enabled ?? null,
          provider_sort: payload.provider?.sort ?? null,
          allow_fallbacks: payload.provider?.allow_fallbacks ?? null,
        },
        tokens: {
          input: metadata.text_usage?.estimated_input_tokens ?? null,
          input_basis: 'estimated_utf8_bytes_div_3_plus_message_overhead',
          output_estimate: Math.ceil(Buffer.byteLength(reply, 'utf8') / 3),
          output_basis: 'estimated_utf8_bytes_div_3',
          provider_reported_input: metadata.text_usage?.input_tokens ?? null,
          provider_reported_output: metadata.text_usage?.output_tokens ?? null,
          reported_cost_usd: metadata.text_usage?.reported_cost_usd ?? null,
        },
        resource_policy: metadata.resource_policy,
        narrative_epoch_present: Boolean(metadata.narrative_epoch),
        learning_status: metadata.learning?.status ?? null,
        result: {
          conversation_style: body.conversation_style,
          level: body.level,
          intensity: body.intensity,
          is_vip: body.is_vip ?? null,
          is_hook_mode: body.is_hook_mode ?? null,
          total_user_messages: body.total_user_messages,
          remaining_bonus_gems: body.remaining_bonus_gems,
          vip_messages_today: body.vip_messages_today ?? null,
          photo_offer_available: body.photo_offer_available,
          has_commercial_offer: Boolean(body.commercial_offer),
        },
        sql: instrumented.delta(before),
        simulated_provider_ms: providerDelayMs,
        timing_ms: {
          request_to_response: Math.round((responseAt - started) * 1000) / 1000,
          response_to_json: Math.round((completedAt - responseAt) * 1000) / 1000,
          total: Math.round((completedAt - started) * 1000) / 1000,
        },
      })
    }

    const operationRow = (
      await h.db.execute({
        sql: "SELECT mode,units,status,conversation_style FROM chat_operations WHERE user_id=? ORDER BY created_at,rowid",
        args: [OWNER],
      })
    ).rows
    const memoryRow = memoryEnabled
      ? (
          await h.db.execute({
            sql: 'SELECT memory_json FROM narrative_memories WHERE user_id=? AND character_id=1',
            args: [OWNER],
          })
        ).rows[0]
      : null
    const memoryFacts = memoryRow
      ? JSON.parse(memoryRow.memory_json).items.map((item) => ({
          text: item.text,
          kind: item.kind,
          confirmed: item.confirmed,
          origin: item.origin ?? null,
        }))
      : []

    return {
      id: scenario.id,
      language: scenario.language,
      funding: scenario.funding,
      expected_profile: scenario.funding === 'vip' ? 'vip' : 'recurring_free',
      profile_evidence: turns[0].resource_policy.evidence,
      memory_enabled: memoryEnabled,
      advanced_memory: acquired || isVip,
      response_style: turns[0].result.conversation_style,
      totals: {
        turns: turns.length,
        simulated_provider_calls: providerCalls.length,
        sql_reads: turns.reduce((sum, item) => sum + item.sql.reads, 0),
        sql_writes: turns.reduce((sum, item) => sum + item.sql.writes, 0),
        sql_transactions: turns.reduce((sum, item) => sum + item.sql.transactions, 0),
        sql_ms: Math.round(turns.reduce((sum, item) => sum + item.sql.sql_ms, 0) * 1000) / 1000,
        local_total_ms: Math.round(turns.reduce((sum, item) => sum + item.timing_ms.total, 0) * 1000) / 1000,
        simulated_provider_ms: turns.reduce((sum, item) => sum + item.simulated_provider_ms, 0),
      },
      operations: operationRow.map((item) => ({
        status: item.status,
        funding_mode: item.mode,
        units: Number(item.units),
        conversation_style: item.conversation_style,
      })),
      memory_facts_after: memoryFacts,
      turns,
    }
  } finally {
    crypto.randomUUID = realRandomUUID
    instrumented.stats.enabled = false
  }
}

function metadata() {
  return {
    contract: 'phase0-baseline-v1',
    base_sha: '53a5899b1cbc38992aeb14778bd4e873208038d2',
    branch: 'work/conversational-core-redesign',
    generated_by: 'tests/redesign-phase-0/capture-baseline.cjs',
    provider: 'simulated:fetch stub; no network',
    synthetic_provider_reply_delay_ms: 15,
    token_basis: 'project estimator ceil(UTF-8 bytes / 3) plus message overhead; no usage was returned',
    timing_basis: 'local wall-clock sample; informative, excluded from reproducibility assertions',
    scripts: SCRIPTS,
    replies: REPLIES,
  }
}

async function captureBaseline(t, options = {}) {
  const oldTemp = process.env.TEMP
  const oldTmp = process.env.TMP
  process.env.TEMP = path.join(root, '.local-test-tmp')
  process.env.TMP = process.env.TEMP
  const ownCleanup = []
  const target = t || { after(fn) { ownCleanup.push(fn) } }
  try {
    const cases = []
    for (const scenario of SCENARIOS) cases.push(await captureScenario(target, scenario, options))
    return { ...metadata(), cases }
  } finally {
    if (!t) {
      for (const fn of ownCleanup.reverse()) await fn()
    }
    if (oldTemp === undefined) delete process.env.TEMP
    else process.env.TEMP = oldTemp
    if (oldTmp === undefined) delete process.env.TMP
    else process.env.TMP = oldTmp
  }
}

// Fields excluded from the reproducibility assertion are only the wall-clock
// timings. Prompt text, estimates, counts, ids and outputs are deterministic.
function stableBaseline(capture) {
  return capture.cases.map((item) => ({
    id: item.id,
    profile: item.expected_profile,
    profile_evidence: item.profile_evidence,
    advanced_memory: item.advanced_memory,
    response_style: item.response_style,
    operations: item.operations,
    totals: {
      turns: item.totals.turns,
      simulated_provider_calls: item.totals.simulated_provider_calls,
      sql_reads: item.totals.sql_reads,
      sql_writes: item.totals.sql_writes,
      sql_transactions: item.totals.sql_transactions,
    },
    memory_facts_after: item.memory_facts_after,
    turns: item.turns.map((turn) => ({
      user_message: turn.user_message,
      response: turn.response,
      operation: turn.operation,
      requested: turn.requested,
      tokens: {
        input: turn.tokens.input,
        output_estimate: turn.tokens.output_estimate,
      },
      effective_prompt: {
        system_prompt: turn.effective_prompt.system_prompt,
        messages: turn.effective_prompt.messages,
        prompt_sha256: turn.effective_prompt.prompt_sha256,
      },
      resource_policy: turn.resource_policy,
      sql: {
        reads: turn.sql.reads,
        writes: turn.sql.writes,
        transactions: turn.sql.transactions,
        commits: turn.sql.commits,
        rollbacks: turn.sql.rollbacks,
      },
    })),
  }))
}

module.exports = {
  captureBaseline,
  captureScenario,
  stableBaseline,
  instrument,
  SCENARIOS,
  SCRIPTS,
  REPLIES,
  root,
  OWNER,
}
