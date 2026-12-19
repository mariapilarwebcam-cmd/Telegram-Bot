'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { root } = require('../helpers/phase0-baseline-harness.cjs')

const fixture = path.join(root, 'tests/fixtures/redesign-phase-0/baseline-v1.json')

test('phase 0 historical baseline remains frozen and complete', () => {
  const bytes = fs.readFileSync(fixture)
  assert.equal(bytes.length, 141039)
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), 'c3b18f10e2e97eed484f81ddbb0096796d6058ab99971462f3a48e999cc2782c')
  const baseline = JSON.parse(bytes.toString('utf8'))
  assert.equal(baseline.contract, 'phase0-baseline-v1')
  assert.equal(baseline.base_sha, '53a5899b1cbc38992aeb14778bd4e873208038d2')
  assert.equal(baseline.branch, 'work/conversational-core-redesign')
  assert.equal(baseline.candidate_migrations, undefined)
  assert.equal(baseline.cases.length, 6)
  assert.deepEqual(
    [...new Set(baseline.cases.map((item) => `${item.language}/${item.funding}`))].sort(),
    ['en/acquired_turn', 'en/recurring_free', 'en/vip', 'es/acquired_turn', 'es/recurring_free', 'es/vip'],
  )
  for (const item of baseline.cases) {
    assert.equal(item.totals.turns, 3)
    assert.equal(item.totals.simulated_provider_calls, 3)
    assert.equal(item.response_style, 'immersive')
    assert.equal(item.memory_facts_after.length, item.advanced_memory ? 1 : 0)
    for (const turn of item.turns) {
      assert.equal(turn.requested.model, 'deepseek/deepseek-v4-flash-0731')
      assert.equal(turn.requested.reasoning_enabled, false)
      assert.equal(turn.response, turn.synthetic_reply)
      assert.equal(turn.tokens.provider_reported_input, null)
    }
  }
})
