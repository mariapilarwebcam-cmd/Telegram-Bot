'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { captureBaseline, stableBaseline, root } = require('../helpers/phase0-baseline-harness.cjs')

const historical = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/redesign-phase-0/baseline-v1.json'), 'utf8'))
const candidate = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json'), 'utf8'))

test('the phase 2 candidate baseline is reproducible with 042/043 and all six profiles consenting', async () => {
  const captured = await captureBaseline(undefined, { canonical: true, unified: true })
  assert.deepEqual(stableBaseline(captured), stableBaseline(candidate))
  assert.equal(candidate.contract, 'phase2-candidate-baseline-v1')
  assert.deepEqual(candidate.candidate_migrations, ['042', '043'])
  assert.equal(captured.cases.length, 6)
  for (const item of captured.cases) {
    assert.equal(item.memory_enabled, true)
    assert.equal(item.advanced_memory, item.funding !== 'recurring_free')
    assert.equal(item.memory_facts_after.length, 1)
    assert.equal(item.totals.simulated_provider_calls, 3)
    assert.equal(item.response_style, 'immersive')
    assert.ok(item.totals.sql_reads > 0 && item.totals.sql_writes > 0)
    for (const turn of item.turns) {
      assert.equal(turn.operation.status, 'published')
      assert.equal(turn.response, turn.synthetic_reply)
      assert.equal(turn.result.has_commercial_offer, false)
      assert.equal(turn.tokens.provider_reported_input, null)
      assert.equal(turn.tokens.provider_reported_output, null)
    }
  }
})

test('the historical phase 0 baseline fixture was not rewritten by candidate work', () => {
  assert.equal(historical.contract, 'phase0-baseline-v1')
  assert.equal(historical.candidate_migrations, undefined)
  assert.equal(historical.cases.length, 6)
  assert.equal(historical.cases.find(item => item.id === 'es-recurring-free').memory_facts_after.length, 0)
  assert.equal(historical.cases.find(item => item.id === 'es-vip').totals.sql_reads, 148)
})
