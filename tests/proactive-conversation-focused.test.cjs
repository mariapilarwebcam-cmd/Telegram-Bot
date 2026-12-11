const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {setup,migration,proactiveMigration,root}=require('./helpers/bl16-automation-fixture.cjs')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const day=86400
const ack=()=>Response.json({ok:true,result:{message_id:73,chat:{id:123}}})
const send=(h,d,transport)=>h.proactive.dispatchNotification(h.db,d,transport,h.config)
const returnToApp=h=>h.load('lib/proactive-activity.ts').recordProactiveActivity(h.db,'123',60)

test('040 changes only the two guards, rejects partial upgrades and rolls back without touching history',async t=>{
 const h=setup(t,{migrate:false})
 h.native.exec(migration)
 assert.equal((await h.schema.automationSchema(h.db)).proactiveConversationReady,false)
 const user=h.native.prepare('SELECT * FROM users ORDER BY telegram_id').all()
 h.native.exec('BEGIN;'+proactiveMigration+'ROLLBACK;')
 assert.equal((await h.schema.automationSchema(h.db)).proactiveConversationReady,false)
 h.native.exec(proactiveMigration)
 assert.equal((await h.schema.automationSchema(h.db)).proactiveConversationReady,true)
 assert.deepEqual(h.native.prepare('SELECT * FROM users ORDER BY telegram_id').all(),user)
 assert.throws(()=>h.native.exec(proactiveMigration),/integer overflow/)
 h.native.exec("DROP TRIGGER proactive_initial; CREATE TRIGGER proactive_initial BEFORE INSERT ON proactive_deliveries BEGIN SELECT 1; END")
 await assert.rejects(h.schema.automationSchema(h.db),/incompatible/)
})

test('last real conversation beats active selection, newer photo, other account and incomplete threads',async t=>{
 const h=setup(t)
 h.native.exec(`INSERT INTO user_characters VALUES(3,'123','female','nurse',0),(4,'123','female','teacher',0);
 INSERT INTO conversation_history(id,telegram_id,character_id,role,content,created_at) VALUES
 (10,'123',3,'user','real question','2026-12-01 10:00:00'),(11,'123',3,'assistant','real reply','2026-12-01 10:01:00'),
 (12,'123',1,'assistant','![Selfie](/private)','2026-12-01 10:02:00'),
 (13,'123',4,'user','incomplete','2026-12-01 10:03:00'),(14,'123',4,'assistant','[[audio:/private]]','2026-12-01 10:04:00'),
 (15,'456',3,'user','other owner','2026-12-01 10:05:00');`)
 h.native.exec(readFileSync(join(root,'migrations/037_linguistic_preferences.sql'),'utf8'))
 const linguistics=h.load('lib/linguistic-preferences.ts')
 await linguistics.saveLinguisticPreferences(h.db,'123',linguistics.defaultLinguisticPreferences('es'))
 await h.consent()
 const delivery=await h.proactive.claimNotification(h.db,'123')
 assert.equal(JSON.parse(delivery.snapshot_json).messageId,10)
 const name=h.load('lib/constants.ts').CHARACTER_NAMES_FEMALE.nurse
 assert.equal(JSON.parse(delivery.snapshot_json).name,name)
 const result=await send(h,delivery,async(_url,init)=>{
  const payload=JSON.parse(init.body)
  assert.equal(payload.disable_notification,true)
  assert.match(payload.text,new RegExp(name))
  assert.doesNotMatch(payload.text,/real question|real reply/)
  assert.deepEqual(payload.reply_markup.inline_keyboard,[[{text:'Abrir',web_app:{url:'https://app.invalid/chat/3'}}]])
  return ack()
 })
 assert.equal(result,'accepted')
})

test('assistant-only opening and image history do not authorize proactive sending',async t=>{
 const h=setup(t);await h.consent()
 h.native.exec("DELETE FROM conversation_history WHERE telegram_id='123' AND role='user'")
 assert.equal(await h.proactive.claimNotification(h.db,'123'),null)
})

test('return before external start fences the old claim and a late accepted ACK never increments the new cycle',async t=>{
 const h=setup(t);await h.consent()
 const before=await h.proactive.claimNotification(h.db,'123')
 await returnToApp(h)
 assert.equal(await send(h,before,()=>assert.fail('stale delivery must not start')),'ineligible')
 h.clock.now+=2*day
 const flight=await h.proactive.claimNotification(h.db,'123')
 assert.equal(await send(h,flight,async()=>{await returnToApp(h);return ack()}),'accepted')
 const user=h.native.prepare("SELECT proactive_count,last_proactive_at FROM users WHERE telegram_id='123'").get()
 assert.equal(user.proactive_count,0)
 assert.equal(user.last_proactive_at,null)
 const late=h.native.prepare('SELECT state,counter_applied_at FROM proactive_deliveries WHERE id=?').get(flight.id)
 assert.equal(late.state,'sent')
 assert.equal(late.counter_applied_at,0)
 assert.equal(h.native.prepare('SELECT telegram_message_id FROM proactive_delivery_attempts WHERE delivery_id=?').get(flight.id).telegram_message_id,73)
 assert.equal(await h.proactive.claimNotification(h.db,'123'),null)
})

test('uncertain send stays fenced until verified return and never reuses the old receipt',async t=>{
 const h=setup(t);await h.consent()
 const old=await h.proactive.claimNotification(h.db,'123')
 assert.equal(await send(h,old,async()=>{throw Error('synthetic network failure')}),'uncertain')
 h.clock.now+=3*day
 assert.equal(await h.proactive.claimNotification(h.db,'123'),null)
 await returnToApp(h)
 h.clock.now+=2*day
 const next=await h.proactive.claimNotification(h.db,'123')
 assert.notEqual(next.id,old.id)
 assert.equal(next.slot,1)
 assert.equal(h.native.prepare('SELECT state FROM proactive_deliveries WHERE id=?').get(old.id).state,'uncertain')
})

test('18 curated localized variants contain only the catalog name and neutral copy',()=>{
 const {proactiveTemplates,proactiveText}=loader()('lib/proactive-templates.ts')
 const all=[]
 for(const lang of ['es','en'])for(const [index,variants] of proactiveTemplates[lang].entries()){
  assert.equal(variants.length,3)
  for(const variant of variants.keys()){
   const text=proactiveText(lang,index+1,variant,'Maya')
   assert.equal(text.match(/Maya/g).length,1)
   assert.doesNotMatch(text,/\{|\}|https:|\d/)
   all.push(text)
  }
 }
 assert.equal(new Set(all).size,18)
})
