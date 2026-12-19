'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { core, root } = require('./chat-operations-harness.cjs')
const { room } = require('./photo-rights-harness.cjs')
const { moduleFor } = require('./commercial-opportunities-harness.cjs')

const owner = 'u'
const characterId = 1
const message = 'Quiero una foto en el jardin.'
const reply = 'Miro hacia el jardin.'

function commercialTurnFixture(t, {canonical = false} = {}) {
  const fixture = room(t)
  const { native, db } = fixture
  for (const file of [
    '014_commercial_events_preferences.sql',
    '015_commercial_opportunities.sql',
    '018_chat_operations.sql',
  ]) {
    native.exec(fs.readFileSync(path.join(root, 'migrations', file), 'utf8'))
  }
  const styles = fs.readFileSync(path.join(root, 'migrations/039_chat_styles.sql'), 'utf8')
  native.exec(styles.slice(styles.indexOf('ALTER TABLE users'), styles.lastIndexOf('SELECT CASE WHEN')))
  native.exec(`
    CREATE TABLE message_passes(id INTEGER PRIMARY KEY, user_id TEXT, expires_at INTEGER,
      messages_limit INTEGER, messages_used INTEGER DEFAULT 0, created_at TEXT);
    ALTER TABLE gem_transactions ADD COLUMN charge_id TEXT;
    CREATE UNIQUE INDEX gem_transactions_charge ON gem_transactions(charge_id);
    UPDATE users SET conversation_style='immersive', age_verified=1, gender='female',
      interested_in='both', onboarding_complete=1, bonus_gems=20 WHERE telegram_id='u';
    INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u','photo_token','synthetic');
  `)
  if(canonical)native.exec(fs.readFileSync(path.join(root,'migrations/042_chat_turn_presentation.sql'),'utf8'))
  const character = native.prepare('SELECT * FROM user_characters WHERE id=?').get(characterId)
  const chat = core(true)
  const opportunities = moduleFor(fixture)

  async function publish(requestId) {
    const reserved = await chat.reserveChat(db, {
      owner, requestId, characterId, message, penalty: 0, isVip: false, vipLimit: 200, hookGrant: 5,
    })
    assert.equal(reserved.replay, false)
    assert.equal(await chat.beginChatProvider(db, reserved.operation), true)
    await chat.storeChatResponse(db, reserved.operation, reply, {})
    const published = await chat.publishChat(db, reserved.operation, 5)
    assert.equal(published.status, 'published')
    return published
  }

  async function prepare(operation, connection = db) {
    return opportunities.prepareCommercialOpportunity(connection, {
      userId: owner, character, level: 1, messageId: operation.assistant_message_id,
      sequence: 20, text: message, contextText: 'jardin', eligible: true, lang: 'es',
      privateReady: true, explicit: true, conversationStyle: 'immersive',
    })
  }

  return { ...fixture, chat, opportunities, character, publish, prepare }
}

module.exports = { commercialTurnFixture, owner, characterId, message, reply }
