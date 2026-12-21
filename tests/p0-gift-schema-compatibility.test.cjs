'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {fixture,loader,root}=require('./helpers/phase2-integrated-fixture.cjs')

const installed038=`CREATE TRIGGER acquired_messages_consume_first
AFTER UPDATE OF bonus_gems ON users
WHEN COALESCE(NEW.bonus_gems, 0)
    < COALESCE(OLD.bonus_gems, 0)
BEGIN
    UPDATE acquired_message_balances
    SET units = MAX(
        0,
        MIN(units, COALESCE(OLD.bonus_gems, 0))
        - (
            COALESCE(OLD.bonus_gems, 0)
            - COALESCE(NEW.bonus_gems, 0)
        )
    )
    WHERE user_id = NEW.telegram_id;
END;`

test('P0 gift status permits the installed schema and remains read-only for empty, pending and absent gifts',async t=>{
 const h=fixture(t),owner='e-local-owner',characterId=1
 for(const file of ['037_linguistic_preferences','038_acquired_message_entitlements','039_chat_styles','041_chat_opening_provenance','042_chat_turn_presentation','045_runware_review_recovery']){
  h.a.exec(fs.readFileSync(path.join(root,'migrations',file+'.sql'),'utf8').replaceAll('\r\n','\n'))
 }
 const original=h.a.prepare("SELECT sql FROM sqlite_schema WHERE name='acquired_messages_consume_first'").get().sql
 const withoutSpaces=sql=>sql.trim().replace(/;$/,'').replace(/\s+/g,'')
 assert.equal(withoutSpaces(installed038),withoutSpaces(original))
 h.a.exec('DROP TRIGGER acquired_messages_consume_first;'+installed038)
 const db={transaction:async mode=>{
  assert.equal(mode,'read')
  const tx=await h.A.transaction(mode)
  return {...tx,execute:q=>{
   assert.match(typeof q==='string'?q:q.sql,/^SELECT\s/i)
   return tx.execute(q)
  }}
 }}
 const route=loader({'@/lib/turso':{db},'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:owner})},
  '@/lib/private-route':require('./helpers/private-route-fixture.cjs')})('app/api/gifts/v2/status/route.ts')
 const send=body=>route.POST(new Request('https://local.invalid/api/gifts/v2/status',{method:'POST',body:JSON.stringify({character_id:characterId,...body})}))
 const first=await send({})
 assert.equal(first.status,200)
 assert.deepEqual((await first.json()).gift_events,[])
 const message=h.a.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES(?,?,'assistant','Fixture')").run(owner,characterId)
 const gift=h.a.prepare('INSERT INTO gift_events(user_id,character_id,outfit_key,idempotency_key,consumed_inventory_id,thank_you_message_id) VALUES(?,?,?,?,?,?)')
  .run(owner,characterId,'fixture-outfit','fixture-gift-key',98001,Number(message.lastInsertRowid))
 const eventId=Number(gift.lastInsertRowid)
 const pending=await send({event_id:eventId})
 assert.equal(pending.status,200)
 assert.equal((await pending.json()).gift_event.status,'pending')
 const absent=await send({event_id:eventId+1})
 assert.equal(absent.status,404)
 assert.deepEqual(await absent.json(),{error:'gift_event_not_found',not_found:true})
 assert.equal(h.a.prepare('SELECT photo_status FROM gift_events WHERE id=?').get(eventId).photo_status,'pending')
 h.a.exec('DROP INDEX chat_mode_openings')
 const incomplete=await send({})
 assert.equal(incomplete.status,503)
 assert.equal((await incomplete.json()).error,'gift_schema_incompatible')
 h.a.exec("CREATE INDEX chat_mode_openings ON conversation_history(id);")
 assert.equal((await send({})).status,503)
})
