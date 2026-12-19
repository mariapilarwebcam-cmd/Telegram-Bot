'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { captureBaseline, stableBaseline, root } = require('../helpers/phase0-baseline-harness.cjs')

const fixture = path.join(root, 'tests/fixtures/redesign-phase-0/baseline-v1.json')
const expected = JSON.parse(fs.readFileSync(fixture, 'utf8'))

test('phase 0 baseline reproduces the six real-route synthetic conversations and their prompts', async () => {
  const captured = await captureBaseline(undefined, { canonical: true })

  const historical = structuredClone(captured)
  for (const item of historical.cases) {
    // Include 042 overhead and the optional 043 discovery reads while this fixture uses 042 alone.
    const addedReads = item.advanced_memory ? 6 : 5
    for (const turn of item.turns) {
      turn.sql.reads -= addedReads
      turn.sql.writes -= 1
      turn.sql.transactions -= 1
      turn.sql.commits -= 1
    }
    item.totals.sql_reads -= addedReads * item.turns.length
    item.totals.sql_writes -= item.turns.length
    item.totals.sql_transactions -= item.turns.length
  }
  assert.deepEqual(stableBaseline(historical), stableBaseline(expected))
  assert.equal(captured.cases.length, 6)

  const matrix = new Set(captured.cases.map((item) => `${item.language}/${item.funding}`))
  assert.deepEqual(
    [...matrix].sort(),
    [
      'en/acquired_turn',
      'en/recurring_free',
      'en/vip',
      'es/acquired_turn',
      'es/recurring_free',
      'es/vip',
    ],
  )

  for (const item of captured.cases) {
    assert.equal(item.totals.turns, 3)
    assert.equal(item.totals.simulated_provider_calls, 3)
    assert.equal(item.response_style, 'immersive')
    assert.equal(item.expected_profile, item.funding === 'vip' ? 'vip' : 'recurring_free')
    assert.equal(item.profile_evidence, item.funding === 'vip'
      ? 'existing_active_subscription'
      : 'no_purchase_history')
    assert.equal(item.advanced_memory, item.funding !== 'recurring_free')
    assert.ok(item.totals.sql_reads > 0 && item.totals.sql_writes > 0)

    for (const turn of item.turns) {
      assert.equal(turn.http_status, 200)
      assert.equal(turn.operation.status, 'published')
      assert.equal(turn.operation.conversation_style, 'immersive')
      assert.equal(turn.requested.model, 'deepseek/deepseek-v4-flash-0731')
      assert.equal(turn.requested.conversation_style, 'immersive')
      assert.equal(turn.requested.reasoning_enabled, false)
      assert.equal(turn.requested.allow_fallbacks, false)
      assert.equal(turn.response, turn.synthetic_reply)
      assert.equal(turn.result.conversation_style, 'immersive')
      assert.equal(turn.result.has_commercial_offer, false)
      assert.equal(turn.tokens.provider_reported_input, null)
      assert.equal(turn.tokens.provider_reported_output, null)
      assert.ok(turn.tokens.input > 0)
      assert.equal(turn.effective_prompt.messages.at(-1).role, 'user')
      assert.equal(turn.effective_prompt.messages.at(-1).content, turn.user_message)
    }

    const first = item.turns[0]
    if (item.advanced_memory) {
      assert.equal(item.memory_facts_after.length, 1)
      assert.equal(item.memory_facts_after[0].confirmed, true)
      assert.match(item.memory_facts_after[0].text, /jazz/i)
      assert.match(item.turns[2].effective_prompt.system_prompt, /jazz/i)
      assert.match(item.turns[2].effective_prompt.system_prompt, /Past records\./)
    } else {
      assert.equal(item.memory_facts_after.length, 0)
      assert.doesNotMatch(item.turns[2].effective_prompt.system_prompt, /jazz/i)
      assert.doesNotMatch(item.turns[2].effective_prompt.system_prompt, /Past records\./)
    }
    assert.match(first.effective_prompt.system_prompt, /Setting: |ubicaci[oó]n|biblioteca|library/i)
    // No model-authored appendix exists in this baseline; the provider-reported
    // token fields are null because the synthetic transport returned no usage.
    for (const turn of item.turns) {
      assert.equal(turn.learning_status, item.advanced_memory ? 'invalid' : null)
    }
  }
})
