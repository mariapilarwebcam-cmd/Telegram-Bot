'use strict'

// Capture the consented candidate with both migrations 042 and 043 installed.
//   node tests/redesign-phase-0/capture-phase2-candidate.cjs --write
// Without --write it compares only deterministic fields; timings are samples.

const fs = require('node:fs')
const path = require('node:path')
const { captureBaseline, stableBaseline, root, SCENARIOS } = require('../helpers/phase0-baseline-harness.cjs')

const target = path.join(root, 'tests/fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json')

async function main() {
  const capture = await captureBaseline(undefined, { canonical: true, unified: true })
  for (const item of capture.cases) {
    process.stdout.write(
      `${item.id}: profile=${item.expected_profile} memory=${item.memory_enabled} advanced=${item.advanced_memory} ` +
        `tokens=${item.turns.map(turn => turn.tokens.input).join('/')} ` +
        `sql=${item.totals.sql_reads}/${item.totals.sql_writes}/${item.totals.sql_transactions} ` +
        `local_ms=${item.totals.local_total_ms} facts=${item.memory_facts_after.length}\n`,
    )
  }
  if (process.argv.includes('--write')) {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const candidate = { ...capture, contract: 'phase2-candidate-baseline-v1', candidate_migrations: ['042', '043'] }
    fs.writeFileSync(target, JSON.stringify(candidate, null, 2) + '\n')
    process.stdout.write(`wrote ${path.relative(root, target)}\n`)
    return
  }
  if (!fs.existsSync(target)) {
    process.stderr.write(`missing ${path.relative(root, target)}; run with --write\n`)
    process.exitCode = 1
    return
  }
  const previous = JSON.parse(fs.readFileSync(target, 'utf8'))
  if (JSON.stringify(stableBaseline(previous)) !== JSON.stringify(stableBaseline(capture))) {
    process.stderr.write('candidate baseline differs from the checked-in deterministic snapshot\n')
    process.exitCode = 1
  } else {
    process.stdout.write('candidate deterministic fields match the checked-in snapshot\n')
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
