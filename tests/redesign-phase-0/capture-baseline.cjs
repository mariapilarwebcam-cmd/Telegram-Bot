'use strict'

// Regenerate the phase 0 baseline snapshot:
//   node tests/redesign-phase-0/capture-baseline.cjs --write
// Without --write it only prints the summary and compares deterministic fields.

const fs = require('node:fs')
const path = require('node:path')
const { captureBaseline, stableBaseline, root } = require('../helpers/phase0-baseline-harness.cjs')

const target = path.join(root, 'tests/fixtures/redesign-phase-0/baseline-v1.json')

async function main() {
  const capture = await captureBaseline()
  for (const item of capture.cases) {
    process.stdout.write(
      `${item.id}: profile=${item.expected_profile} advanced=${item.advanced_memory} ` +
        `calls=${item.totals.simulated_provider_calls} sql=${item.totals.sql_reads}/${item.totals.sql_writes} ` +
        `facts=${item.memory_facts_after.length}\n`,
    )
  }
  if (process.argv.includes('--write')) {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, JSON.stringify(capture, null, 2) + '\n')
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
    process.stderr.write('baseline differs from the checked-in deterministic snapshot\n')
    process.exitCode = 1
  } else {
    process.stdout.write('deterministic baseline fields match the checked-in snapshot\n')
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
