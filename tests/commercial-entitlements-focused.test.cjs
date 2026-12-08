'use strict'

const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { test } = require('node:test')
const { loader, connect, root } = require('./helpers/narrative-memory-harness.cjs')

function fixture(t) {
  const native = new DatabaseSync(':memory:')
  t.after(() => native.close())
  native.exec("CREATE TABLE users(telegram_id TEXT PRIMARY KEY,bonus_gems INTEGER,hook_messages_remaining INTEGER DEFAULT 0);INSERT INTO users(telegram_id,bonus_gems) VALUES('u',5);CREATE TABLE subscriptions(telegram_id TEXT,status TEXT,expires_at TEXT,cancelled_at TEXT);CREATE TABLE commercial_learning_states(user_id TEXT,character_id INTEGER,state_json TEXT DEFAULT '{\"v\":1,\"preferences\":[],\"blocked\":[]}',revision INTEGER DEFAULT 0,enabled INTEGER DEFAULT 1,floor_id INTEGER DEFAULT 0,paused_until INTEGER DEFAULT 0,PRIMARY KEY(user_id,character_id));CREATE TABLE commercial_controls(user_id TEXT,character_id INTEGER);")
  native.exec(readFileSync(join(root, 'migrations/018_chat_operations.sql'), 'utf8'))
  native.exec(readFileSync(join(root, 'migrations/038_acquired_message_entitlements.sql'), 'utf8'))
  const db = connect(native)
  const modules = loader({
    '@/lib/turso': { db },
    'next/server': { NextResponse: Response },
    '@/lib/private-route': require('./helpers/private-route-fixture.cjs'),
    '@/lib/telegram-auth': { authenticateTelegramRequest: async () => ({ ok: true, telegramId: 'u' }) },
    './commercial-media-schema': {
      mediaSchema: async () => true,
      mediaOwner: async (_tx, owner, character) => { assert.equal(owner, 'u'); assert.equal(character, 1) },
      mediaOne: async (tx, sql, args) => (await tx.execute({ sql, args })).rows[0],
    },
  })
  return { db, native, modules }
}

test('VIP photo offers pause only with authenticated VIP, cool down on expiry and regain the stored preference on renewal', async t => {
  const { db, native, modules } = fixture(t)
  const route = modules('app/api/commercial/preferences/route.ts')
  const policy = modules('lib/commercial-media.ts')
  const get = async () => (await route.GET(new Request('https://local.invalid?character_id=1'))).json()
  const post = (revision, change) => route.POST(new Request('https://local.invalid', {
    method: 'POST', body: JSON.stringify({ character_id: 1, revision, change }),
  }))
  assert.equal((await get()).can_pause_photo_offers, false)
  assert.equal((await post(0, { type: 'block', media: 'photo' })).status, 403)
  assert.equal((await post(0, { type: 'vip_photo_offers', value: false })).status, 403)
  assert.equal((await get()).revision, 0)
  native.exec("INSERT INTO subscriptions VALUES('u','active',datetime('now','+1 day'),NULL)")
  assert.equal((await get()).can_pause_photo_offers, true)
  const result = await (await post(0, { type: 'vip_photo_offers', value: false })).json()
  assert.equal(result.state.vip_photo_pause, true)
  assert.deepEqual(result.state.blocked, [])
  assert.equal((await policy.vipPhotoOfferAccess(db, 'u', true)).ordinaryPhotosPaused, true)
  native.exec("UPDATE subscriptions SET status='expired',expires_at=datetime('now','-1 hour')")
  const expired = await policy.vipPhotoOfferAccess(db, 'u', true)
  assert.equal(expired.can_pause_photo_offers, false)
  assert.equal(expired.ordinaryPhotosPaused, true)
  assert.equal((await post(1, { type: 'vip_photo_offers', value: true })).status, 403)
  const nextDay = Math.floor(Date.now() / 1000) + 86400
  assert.equal((await policy.vipPhotoOfferAccess(db, 'u', true, nextDay)).ordinaryPhotosPaused, false)
  native.exec("INSERT INTO subscriptions VALUES('u','active',datetime('now','+1 day'),NULL)")
  assert.equal((await policy.vipPhotoOfferAccess(db, 'u', true)).ordinaryPhotosPaused, true)
  assert.equal((await post(1, { type: 'vip_photo_offers', value: true })).status, 200)
  assert.equal((await get()).state.vip_photo_pause, undefined)
})

test('eligibility depends on verified acquired stock or current VIP, not on historical or complimentary balance', async t => {
  const { db, native, modules } = fixture(t)
  const acquired = modules('lib/acquired-messages.ts')
  assert.equal(await acquired.advancedMemoryAllowed(db, 'u'), false)
  assert.equal(await acquired.advancedMemoryAllowed(db, 'other'), false)
  native.exec("INSERT INTO subscriptions VALUES('u','active',datetime('now','+1 day'),NULL)")
  assert.equal(await acquired.advancedMemoryAllowed(db, 'u'), true)
  native.exec("UPDATE subscriptions SET expires_at=datetime('now','-1 second')")
  assert.equal(await acquired.advancedMemoryAllowed(db, 'u'), false)
  await acquired.creditAcquiredMessages(db, 'u', 1)
  assert.equal(await acquired.advancedMemoryAllowed(db, 'u'), true)
  assert.equal(await acquired.hasActiveMemoryVip(db, 'u'), false)
  native.exec("UPDATE users SET bonus_gems=bonus_gems-1 WHERE telegram_id='u'")
  assert.equal(await acquired.acquiredMessageUnits(db, 'u'), 0)
  assert.equal(await acquired.advancedMemoryAllowed(db, 'u'), false)
  native.exec("UPDATE users SET bonus_gems=bonus_gems+1 WHERE telegram_id='u'")
  assert.equal(await acquired.advancedMemoryAllowed(db, 'u'), false)
  native.exec("UPDATE users SET bonus_gems=0 WHERE telegram_id='u'")
  assert.equal(await acquired.advancedMemoryAllowed(db, 'u'), false)
  native.exec("INSERT INTO subscriptions VALUES('u','active',datetime('now','+1 day'),NULL)")
  assert.equal(await acquired.advancedMemoryAllowed(db, 'u'), true)
})


test('legacy exchange records the same acquired units as the versioned flow', async t => {
  const { db, native, modules } = fixture(t)
  native.exec("ALTER TABLE users ADD COLUMN gems INTEGER DEFAULT 10;ALTER TABLE users ADD COLUMN purchased_gems INTEGER DEFAULT 10;ALTER TABLE users ADD COLUMN updated_at TEXT;CREATE TABLE gem_transactions(id INTEGER PRIMARY KEY,telegram_id TEXT,amount INTEGER,transaction_type TEXT,description TEXT);")
  const response = await modules('app/api/exchange-gems/route.ts').POST(new Request('https://local.invalid', {
    method: 'POST', body: JSON.stringify({ gems: 2 }),
  }))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).remaining_bonus_gems, 8)
  assert.equal(await modules('lib/acquired-messages.ts').acquiredMessageUnits(db, 'u'), 3)
  assert.equal(native.prepare('SELECT gems FROM users').get().gems, 8)
})
