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

  async function publish(requestId, text=message, response=reply) {
    const reserved = await chat.reserveChat(db, {
      owner, requestId, characterId, message: text, penalty: 0, isVip: false, vipLimit: 200, hookGrant: 5,
    })
    assert.equal(reserved.replay, false)
    assert.equal(await chat.beginChatProvider(db, reserved.operation), true)
    await chat.storeChatResponse(db, reserved.operation, response, {})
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

function seedCanonicalTurn(native) {
  const requestId=require('node:crypto').randomUUID()
  const add=native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,?,?)")
  const userId=Number(add.run('user','Hola.').lastInsertRowid)
  const assistantId=Number(add.run('assistant',reply).lastInsertRowid)
  native.prepare(`INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,
    penalty,history_slots,mode,units,status,response_text,user_message_id,assistant_message_id,result_json)
    VALUES(?,'u',?,1,'synthetic','Hola.',0,1,'bonus',1,'published',?,?,?,?)`)
    .run(requestId,requestId,reply,userId,assistantId,JSON.stringify({response:reply}))
  native.prepare('INSERT INTO chat_turn_presentations(operation_id,user_message_id,assistant_message_id) VALUES(?,?,?)')
    .run(requestId,userId,assistantId)
  return assistantId
}

module.exports = { commercialTurnFixture, seedCanonicalTurn, owner, characterId, message, reply }
