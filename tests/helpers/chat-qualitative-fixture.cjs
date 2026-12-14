'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { setup, OWNER, root } = require('./chat-operations-harness.cjs')
const { loader } = require('./narrative-memory-harness.cjs')

const load = loader()
const { readMemoryPrivacy } = load('lib/narrative-memory.ts')
const { economicProfile } = load('lib/chat-resource-policy.ts')
const syntheticAccount = Object.freeze({ name: 'Clara', gender: 'female', language: 'es', profile: 'new_free' })

const applyFixtureMigration = (db, name) =>
  db.executeMultiple(fs.readFileSync(path.join(root, 'migrations', name), 'utf8'))

async function setupQualitativeAccount(t, { name, archetype }, { reproductionWithout029 = false } = {}) {
  const h = await setup(t, { style: 'natural', bonus: 30 })
  const { name: firstName, gender, language, profile } = syntheticAccount
  await h.db.execute('ALTER TABLE users ADD COLUMN created_at TEXT')
  await h.db.execute({
    sql: "UPDATE users SET first_name=?, gender=?, language=?, gems=0, purchased_gems=0, created_at=datetime('now') WHERE telegram_id=?",
    args: [firstName, gender, language, OWNER],
  })
  await h.db.execute({
    sql: 'UPDATE user_characters SET archetype=?, character_name=? WHERE id=1 AND telegram_id=?',
    args: [archetype, name, OWNER],
  })
  for (const migration of ['001_vip_payment_records.sql', '009_stars_payment_inbox.sql', '017_crypto_invoice_snapshots.sql']) {
    await applyFixtureMigration(h.db, migration)
  }
  const resolved = await economicProfile(h.db, OWNER, false)
  assert.equal(resolved.profile, profile)
  assert.equal(resolved.evidence, 'no_purchase_history')

  async function installFixturePrivacySchema() {
    await applyFixtureMigration(h.db, '029_narrative_memory.sql')
    assert.equal(await readMemoryPrivacy(h.db, OWNER, 1), null)
  }
  if (!reproductionWithout029) await installFixturePrivacySchema()
  return { ...h, installFixturePrivacySchema }
}

module.exports = { setupQualitativeAccount, syntheticAccount, OWNER }
