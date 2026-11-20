'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {fixture,root}=require('./helpers/gift-photo-durable-fixture.cjs')
const migration=fs.readFileSync(path.join(root,'migrations/025_content_feedback_idempotency.sql'),'utf8')
const names=['reaction_receipt_new_message','reaction_write_guard','reaction_write_publish']
const count=(h,table)=>h.native.prepare('SELECT count(*) n FROM '+table).get().n
function combined(t){
 const h=fixture(t)
 // Reviewed production report shape; 007 and 024 are installed by the gift fixture.
 h.native.exec("CREATE TABLE reports(id INTEGER PRIMARY KEY AUTOINCREMENT,reporter_id TEXT NOT NULL,character_id INTEGER,message_id INTEGER,message_content TEXT,reason TEXT NOT NULL,details TEXT,status TEXT DEFAULT 'pending',created_at TEXT DEFAULT(datetime('now')))")
 h.native.exec(migration)
 return h
}
test('007/024/025: permanent assignment, duplicate admission and private publication remain compatible',async t=>{
 const h=combined(t),schema=await h.core.checkGiftSchema(h.db)
 assert.equal(schema.compatible,true);assert.equal(schema.extended,true)
 const events=await Promise.all([h.create(),h.create()]);assert.equal(events[0].event.id,events[1].event.id)
 assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'user_inventory'),0)
 assert.equal(count(h,'conversation_history'),1);assert.equal(count(h,'message_reaction_receipts'),1)
 const i=h.identity(events[0].event.id),result=await h.api.processGiftPhoto(h.deps,i)
 assert.equal(result.kind,'ready')
 assert.deepEqual(JSON.parse(JSON.stringify(await h.api.processGiftPhoto(h.deps,i))),JSON.parse(JSON.stringify(result)))
 assert.equal(h.calls.generate,1);assert.equal(count(h,'photo_access_grants'),1);assert.equal(count(h,'generated_images'),1)
 assert.equal(count(h,'conversation_history'),2);assert.equal(count(h,'message_reaction_receipts'),2)
 await assert.rejects(h.create({characterId:3}),/idempotency_conflict/)
})
test('007/024/025: stored artifact recovers after lost SQL response without second provider or outfit',async t=>{
 const h=combined(t),event=await h.create(),i=h.identity(event.event.id)
 h.faults.putSql=true;await assert.rejects(h.api.processGiftPhoto(h.deps,i),/SQL reply lost/);h.clock.seconds+=301
 h.env.GIFT_EVENTS_ENABLED='false';h.env.GIFT_PHOTO_OPERATIONS_ENABLED='false'
 const result=await h.api.processGiftPhoto(h.deps,i)
 assert.equal(result.kind,'ready');assert.equal(h.calls.generate,1);assert.equal(h.calls.recover,1)
 assert.equal(count(h,'user_inventory'),0);assert.equal(count(h,'gift_events'),1);assert.equal(count(h,'photo_access_grants'),1)
})
for(const name of names)test('025: modified '+name+' is rejected before assignment',async t=>{
 const h=combined(t);h.native.exec('DROP TRIGGER '+name+';CREATE TRIGGER '+name+' AFTER INSERT ON conversation_history BEGIN SELECT 1;END')
 const schema=await h.core.checkGiftSchema(h.db);assert.equal(schema.compatible,false);assert(schema.issues.includes('definition:'+name))
 await assert.rejects(h.create(),/schema/);assert.equal(count(h,'user_inventory'),1);assert.equal(count(h,'gift_events'),0)
})
for(const name of names)test('025: incomplete group missing '+name+' is rejected',async t=>{
 const h=combined(t);h.native.exec('DROP TRIGGER '+name);assert.equal((await h.core.checkGiftSchema(h.db)).compatible,false)
 await assert.rejects(h.create(),/schema/);assert.equal(count(h,'user_inventory'),1)
})
test('025: additional unknown history writer still blocks gift admission',async t=>{
 const h=combined(t);h.native.exec('CREATE TRIGGER unexpected_history_writer AFTER INSERT ON conversation_history BEGIN SELECT 1;END')
 const schema=await h.core.checkGiftSchema(h.db);assert.equal(schema.compatible,false);assert(schema.issues.includes('unreviewed:unexpected_history_writer'))
 await assert.rejects(h.create(),/schema/);assert.equal(count(h,'user_inventory'),1)
})
test('007/024 without 025 remains supported; no receipts are invented',async t=>{
 const h=fixture(t);assert.equal((await h.core.checkGiftSchema(h.db)).compatible,true);await h.create();assert.equal(count(h,'gift_events'),1)
 assert.equal(h.native.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='message_reaction_receipts'").get().n,0)
})

test('025 tables with all three history triggers removed cannot masquerade as legacy',async t=>{
 const h=combined(t);for(const name of names)h.native.exec('DROP TRIGGER '+name)
 const schema=await h.core.checkGiftSchema(h.db);assert.equal(schema.compatible,false)
 for(const name of names)assert(schema.issues.includes('definition:'+name))
 await assert.rejects(h.create(),/schema/);assert.equal(count(h,'user_inventory'),1);assert.equal(count(h,'gift_events'),0)
})
