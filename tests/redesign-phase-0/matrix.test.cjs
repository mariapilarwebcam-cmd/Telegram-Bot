'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const root = path.resolve(__dirname, '../..')
const matrix = JSON.parse(
  fs.readFileSync(path.join(root, 'tests/fixtures/redesign-phase-0/regression-matrix-v1.json'), 'utf8'),
)
const required = [
  'R0-01', 'R0-02', 'R0-03', 'R0-04', 'R0-05', 'R0-06',
  'R0-07', 'R0-08', 'R0-09', 'R0-10', 'R0-11', 'G0-01', 'G0-02',
]
const allowed = new Set(['accepted', 'baseline_guard', 'known_regression', 'pending_acceptance'])

test('phase 0 regression and acceptance matrix covers every required scenario', () => {
  assert.equal(matrix.contract, 'phase0-regression-matrix-v1')
  assert.equal(matrix.base_sha, '53a5899b1cbc38992aeb14778bd4e873208038d2')
  assert.equal(matrix.branch, 'work/conversational-core-redesign')
  assert.deepEqual(matrix.rows.map((row) => row.id), required)
  assert.equal(new Set(matrix.rows.map((row) => row.id)).size, required.length)

  for (const row of matrix.rows) {
    assert.ok(allowed.has(row.status), `${row.id} status`)
    assert.equal(typeof row.title, 'string')
    assert.equal(typeof row.requirement, 'string')
    assert.equal(typeof row.current_evidence, 'string')
    assert.equal(typeof row.acceptance, 'string')
    assert.ok(row.requirement.length > 20 && row.current_evidence.length > 20 && row.acceptance.length > 20)
    assert.ok(row.phase)

    if (row.status === 'known_regression' || row.status === 'baseline_guard' || row.status === 'accepted') {
      assert.ok(row.fixture && row.test_name, `${row.id} fixture`)
      assert.ok(fs.existsSync(path.join(root, row.fixture)), `${row.id} fixture exists`)
      const source = fs.readFileSync(path.join(root, row.fixture), 'utf8')
      assert.ok(source.includes(`test('${row.test_name}'`), `${row.id} exact executable test`)
    } else {
      assert.equal(row.status, 'pending_acceptance')
      assert.equal(row.fixture, null)
      assert.equal(row.test_name, null)
      assert.notEqual(row.phase, '0', 'pending acceptance cannot be closed in phase 0')
    }
  }

  const names = Object.fromEntries(matrix.rows.map((row) => [row.id, row.title]))
  assert.match(names['R0-04'], /D ausente/i)
  assert.match(names['R0-06'], /feedbackFloor/)
  assert.match(names['R0-09'], /nivel alto/i)
  assert.match(names['R0-10'], /vínculo alto/i)
  const r04=matrix.rows.find((row) => row.id === 'R0-04')
  assert.deepEqual(r04.modes, ['off', 'compare', 'active'])
  assert.ok(fs.readFileSync(path.join(root, r04.recovery_test.fixture), 'utf8').includes(`test('${r04.recovery_test.test_name}'`))
  const r11=matrix.rows.find((row) => row.id === 'R0-11')
  assert.deepEqual(r11.subcases, [
    'reserva o publicación espontánea antes de la aceptación',
    'caducidad entre publicación y aceptación',
    'revocación o negativa entre publicación y aceptación',
    'aceptación concurrente y consumo único',
  ])
  for(const supporting of r11.supporting_tests){
    assert.ok(fs.readFileSync(path.join(root,supporting.fixture),'utf8').includes(`test('${supporting.test_name}'`),supporting.test_name)
  }
})

test('phase 0 docs and baseline artifact exist with their required sections', () => {
  const reportBase = path.join(root, 'tests/fixtures/redesign-phase-0')
  const manifest = JSON.parse(fs.readFileSync(path.join(reportBase,'final-validation-manifest-v1.json'),'utf8'))
  const report = JSON.parse(fs.readFileSync(path.join(reportBase,'final-validation-report-v1.json'),'utf8'))
  assert.equal(report.base_sha,manifest.base_sha)
  let total=0
  for(const category of ['integrated','economic']){
    const suites=report.suites.filter(suite=>suite.category===category)
    assert.deepEqual(suites.map(suite=>suite.file),manifest[category])
    assert.equal(new Set(manifest[category]).size,manifest[category].length)
    assert.ok(suites.every(suite=>suite.exit_code===0&&suite.tests===suite.passed&&suite.failed===0&&suite.todo===0))
    const passed=suites.reduce((sum,suite)=>sum+suite.passed,0)
    assert.equal(report.totals[category+'_suites'],suites.length)
    assert.equal(report.totals[category+'_tests'],passed)
    assert.equal(report.totals[category+'_passed'],passed)
    total+=passed
  }
  assert.equal(report.totals.integrated_passed,77)
  assert.equal(report.totals.economic_passed,70)
  assert.equal(total,147)

  for (const file of [
    'docs/redesign/PHASE0_CONTRACTS.md',
    'docs/redesign/PHASE0_BASELINE.md',
    'docs/redesign/PHASE0_MATRIX.md',
    'docs/redesign/PHASE0_FIXTURES.md',
    'REDESIGN_PROGRESS.md',
    'tests/fixtures/redesign-phase-0/baseline-v1.json',
    'tests/fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json',
  ]) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} missing`)
  }
  const contracts = fs.readFileSync(path.join(root, 'docs/redesign/PHASE0_CONTRACTS.md'), 'utf8')
  for (const term of [
    'Diálogo canónico inmutable',
    'presentación',
    'Orden canónico, generaciones y fencing',
    'Proyección única',
    'preauthorized',
    'discarded',
    'published',
    'accepted',
    'revoked',
  ]) {
    assert.ok(contracts.includes(term), `contracts missing ${term}`)
  }
  const baseline = JSON.parse(
    fs.readFileSync(path.join(root, 'tests/fixtures/redesign-phase-0/baseline-v1.json'), 'utf8'),
  )
  assert.equal(baseline.contract, 'phase0-baseline-v1')
  assert.equal(baseline.base_sha, matrix.base_sha)
  assert.equal(baseline.cases.length, 6)
  assert.deepEqual(
    [...new Set(baseline.cases.map((item) => `${item.language}/${item.funding}`))].sort(),
    ['en/acquired_turn', 'en/recurring_free', 'en/vip', 'es/acquired_turn', 'es/recurring_free', 'es/vip'],
  )
})

// Node's test runner reports these as todo, not as passing acceptance. Their
// criteria remain in the JSON matrix until a later phase implements the fixture.
for (const row of matrix.rows.filter((item) => item.status === 'pending_acceptance')) {
  test.todo(`${row.id} — ${row.title} (fase ${row.phase})`)
}
