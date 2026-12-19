'use strict'

// Phase 0 must not alter production behavior. This test compares the current
// bytes of every tracked non-test/non-doc file at the base SHA with the
// reviewed manifest generated from 53a5899b1cbc38992aeb14778bd4e873208038d2.

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const root = path.resolve(__dirname, '../..')
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, 'tests/fixtures/redesign-phase-0/protected-files-v1.json'), 'utf8'),
)

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

test('phase 0 keeps every protected production, config and migration file byte-identical to the base SHA', () => {
  assert.equal(manifest.contract, 'phase0-protected-files-v1')
  assert.equal(manifest.base_sha, '53a5899b1cbc38992aeb14778bd4e873208038d2')
  assert.ok(Object.keys(manifest.files).length > 500)
  for (const [file, expected] of Object.entries(manifest.files)) {
    const absolute = path.join(root, file)
    assert.ok(fs.existsSync(absolute), `protected file missing: ${file}`)
    assert.equal(sha256(absolute), expected, `protected file changed: ${file}`)
  }
})

test('phase 0 adds no files in the protected production trees', () => {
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

test('phase 0 does not add dependencies or change the model configuration', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const tooling = JSON.parse(fs.readFileSync(path.join(root, 'tests/tooling/package.json'), 'utf8'))
  assert.equal(pkg.engines.node, '22.x')
  assert.deepEqual(tooling.devDependencies, { jsdom: '26.1.0' })
  assert.equal(pkg.scripts.build, 'next build')
  assert.equal(pkg.dependencies.next, '15.5.29')
})
