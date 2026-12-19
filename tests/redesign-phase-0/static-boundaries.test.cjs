'use strict'

// Candidate boundary after the authorized phase 1/2 corrections. It protects
// every production/config/migration file from unreviewed edits relative to
// the corrected candidate (based on a3fb872901815280813b43b671a16b9a8b588448).

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const root = path.resolve(__dirname, '../..')
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, 'tests/fixtures/redesign-phase-0/protected-files-phase2-candidate-v1.json'), 'utf8'),
)

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

test('the corrected candidate keeps every reviewed production, config and migration file byte-identical', () => {
  assert.equal(manifest.contract, 'phase2-candidate-protected-files-v1')
  assert.equal(manifest.base_sha, 'a3fb872901815280813b43b671a16b9a8b588448')
  assert.ok(Object.keys(manifest.files).length > 500)
  for (const [file, expected] of Object.entries(manifest.files)) {
    const absolute = path.join(root, file)
    assert.ok(fs.existsSync(absolute), `protected file missing: ${file}`)
    assert.equal(sha256(absolute), expected, `protected file changed: ${file}`)
  }
})

test('the corrected candidate adds no unreviewed files in the protected production trees', () => {
  const roots = ['app', 'api', 'components', 'CONFIG', 'lib', 'migrations', 'public', 'scripts', 'workers']
  const actual = []
  const walk = (relative) => {
    const absolute = path.join(root, relative)
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      const child = path.posix.join(relative, entry.name)
      if (entry.isDirectory()) walk(child)
      else if (entry.isFile()) actual.push(child)
    }
  }
  for (const tree of roots) walk(tree)
  const expected = Object.keys(manifest.files).filter((file) => roots.some((tree) => file.startsWith(tree + '/')))
  assert.deepEqual(actual.sort(), expected.sort())
})

test('the corrected candidate does not add dependencies or change the model configuration', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const tooling = JSON.parse(fs.readFileSync(path.join(root, 'tests/tooling/package.json'), 'utf8'))
  assert.equal(pkg.engines.node, '22.x')
  assert.deepEqual(tooling.devDependencies, { jsdom: '26.1.0' })
  assert.equal(pkg.scripts.build, 'next build')
  assert.equal(pkg.dependencies.next, '15.5.29')
})
