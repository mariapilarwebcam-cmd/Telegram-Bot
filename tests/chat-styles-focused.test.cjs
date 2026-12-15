const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs')
const path = require('node:path')
const { loader, root, connect } = require('./helpers/narrative-memory-harness.cjs')
const { setup } = require('./helpers/chat-operations-harness.cjs')

const migration = name => fs.readFileSync(path.join(root,'migrations',name),'utf8')

test('039 installs atomically, preserves legacy inserts and freezes the operation style', t => {
 const db=new DatabaseSync(':memory:');t.after(()=>db.close())
 db.exec(`CREATE TABLE users(telegram_id TEXT PRIMARY KEY);
 CREATE TABLE conversation_history(id INTEGER PRIMARY KEY,content TEXT);
 CREATE TABLE chat_operations(id TEXT PRIMARY KEY);
 CREATE TABLE acquired_message_balances(id INTEGER);
 CREATE TABLE acquired_message_debits(id INTEGER);
 CREATE TABLE user_linguistic_preferences(id INTEGER);
 CREATE TRIGGER chat_identity_immutable BEFORE UPDATE OF id ON chat_operations BEGIN SELECT RAISE(ABORT,'immutable'); END;
 INSERT INTO users VALUES('old');INSERT INTO chat_operations VALUES('pending');
 INSERT INTO conversation_history VALUES(1,'*Old narrative*');`)
 assert.equal(db.prepare(migration('039_chat_styles.preflight.sql')).get().listo_para_039,1)
 db.exec(`BEGIN IMMEDIATE; ${migration('039_chat_styles.sql')} ROLLBACK;`)
 assert.equal(db.prepare(migration('039_chat_styles.preflight.sql')).get().listo_para_039,1)
 db.exec(`BEGIN IMMEDIATE; ${migration('039_chat_styles.sql')} COMMIT;`)
 assert.equal(db.prepare(migration('039_chat_styles.verify.sql')).get().verified_039,1)
 assert.equal(db.prepare(migration('039_chat_styles.preflight.sql')).get().listo_para_039,0)
 db.exec("INSERT INTO users(telegram_id) VALUES('old-writer');INSERT INTO chat_operations(id) VALUES('late');INSERT INTO conversation_history(id,content) VALUES(2,'Reply');")
 assert.equal(db.prepare("SELECT conversation_style FROM chat_operations WHERE id='pending'").get().conversation_style,null)
 assert.equal(db.prepare('SELECT content FROM conversation_history WHERE id=1').get().content,'*Old narrative*')
 assert.throws(()=>db.exec("UPDATE chat_operations SET conversation_style='immersive' WHERE id='late'"),/chat_style_immutable/)
 assert.throws(()=>db.exec("UPDATE users SET conversation_style='bad'"),/CHECK/)
})

test('full turn keeps one debit and response ID, with style frozen across replay and subsequent preference changes',async t=>{
 const h=await setup(t,{style:null,bonus:8,launch:true})
 const route=h.route({realPrompts:true,provider:async()=> '*Sonríe.* Te cuento mañana.'})
 const requestId=require('node:crypto').randomUUID()
 const first=await route.post({request_id:requestId})
 const body=await first.json()
 assert.equal(first.status,200,JSON.stringify(body))
 assert.equal(body.display_bubbles,undefined)
 assert.equal(route.counts.provider,1)
 assert.equal(body.remaining_bonus_gems,7)
 const rows=(await h.db.execute("SELECT id,role,content,display_bubbles_json FROM conversation_history ORDER BY id")).rows
 assert.equal(rows.length,2)
 assert.equal(Number(rows[1].id),body.assistant_message_id)
 assert.equal(rows[1].content,body.response)
 assert.equal(rows[1].display_bubbles_json,null)
 await h.db.execute("UPDATE users SET conversation_style='natural'")
 assert.deepEqual(await (await route.post({request_id:requestId})).json(),body)
 assert.equal(route.counts.provider,1)
 assert.equal(await h.count('gem_transactions'),1)
 assert.equal(await h.count('chat_operations'),1)
})

test('pending turn keeps its reserved style and legacy pending publication stays narrative',async t=>{
 const h=await setup(t,{style:'natural',bonus:8})
 const reserved=(await h.reserve({})).operation
 assert.equal(reserved.conversation_style,'natural')
 await h.db.execute("UPDATE users SET conversation_style='immersive'")
 assert.equal((await h.reserve({requestId:reserved.request_id})).operation.conversation_style,'natural')
 const second=(await h.reserve({})).operation
 assert.equal(second.conversation_style,'immersive')
 assert.equal(await h.chat.beginChatProvider(h.db,second),true)
 await h.chat.storeChatResponse(h.db,second,'*Sonríe* Hola',{display_bubbles:['ignored']})
 const result=await h.chat.publishChat(h.db,second,5)
 assert.equal(JSON.parse(result.result_json).response,'*Sonríe* Hola')
 assert.equal(JSON.parse(result.result_json).display_bubbles,undefined)
})

test('registration notice follows the first durable referral and neither replay nor conflicting code duplicates it',async t=>{
 const native=new DatabaseSync(':memory:');t.after(()=>native.close())
 native.exec(`CREATE TABLE users(telegram_id TEXT PRIMARY KEY,username TEXT,referral_code TEXT,age_verified INTEGER,language TEXT,referred_by TEXT,pending_referral_code TEXT,updated_at TEXT);
 CREATE TABLE referrals(id INTEGER PRIMARY KEY,referrer_id TEXT,referred_id TEXT UNIQUE,reward_paid INTEGER,referred_message_count INTEGER);
 CREATE TABLE conversation_history(id INTEGER PRIMARY KEY,telegram_id TEXT,role TEXT);
 INSERT INTO users VALUES('u',NULL,'USER',0,'es',NULL,'FIRST',NULL),('first',NULL,'FIRST',1,'en',NULL,NULL,NULL),('second',NULL,'SECOND',1,'es',NULL,NULL,NULL);`)
 const calls=[],db=connect(native)
 const referral=loader({env:{TELEGRAM_BOT_TOKEN:'simulated'},fetch:async(_url,init)=>{
  calls.push(JSON.parse(init.body));return Response.json({ok:true})
 }})('lib/registration-referrals.ts')
 assert.equal((await referral.recoverReferralBenefits(db,'u')).status,'not_linked')
 assert.equal(calls.length,0)
 native.exec("UPDATE users SET age_verified=1 WHERE telegram_id='u'")
 assert.equal((await referral.recoverReferralBenefits(db,'u')).status,'not_eligible')
 assert.equal((await referral.attributeReferral(db,'u','SECOND')).status,'existing')
 assert.equal((await referral.recoverReferralBenefits(db,'u')).status,'not_eligible')
 assert.equal(calls.length,1)
 assert.equal(calls[0].chat_id,'first')
 assert.match(calls[0].text,/Someone used your code/)
 assert.equal(native.prepare("SELECT referred_by FROM users WHERE telegram_id='u'").get().referred_by,'first')
})

test('authenticated style changes in Settings never touch balances or another account',async t=>{
 const native=new DatabaseSync(':memory:');t.after(()=>native.close())
 native.exec(`CREATE TABLE users(telegram_id TEXT PRIMARY KEY,age_verified,gender TEXT,interested_in TEXT,onboarding_complete,conversation_style TEXT,bonus_gems INTEGER);
 INSERT INTO users VALUES('owner',1,'female','both',1,NULL,7),('partial',1,'male','both',0,NULL,9),('other',1,'male','both',1,'immersive',12);`)
 const db=connect(native)
 const load=loader({
  globals:{Headers,Blob,TextDecoder},
  'next/server':{NextResponse:Response},
  '@/lib/turso':{db},'./turso':{db},
  '@/lib/db-queries':{getUser:async owner=>native.prepare('SELECT * FROM users WHERE telegram_id=?').get(owner)},
  './db-queries':{USER_COLS:'telegram_id,age_verified,gender,interested_in,onboarding_complete'},
  './telegram-auth':{authenticateTelegramRequest:async request=>{
   const id=request.headers.get('authorization')
   return id?{ok:true,telegramId:id}:{ok:false,status:401,error:'unauthorized'}
  }},
  './request-limits':{limitPrivateRequest:async()=>({ok:true})},
 })
 const route=load('app/api/onboarding/route.ts')
 const call=(method,id,body,forged)=>route[method](new Request('https://local.invalid/api/onboarding',{
  method,headers:{...(id?{authorization:id}:{}),...(forged?{'x-telegram-id-validated':forged}:{})},...(body?{body:JSON.stringify(body)}:{})
 }))
 assert.equal((await (await call('GET','owner')).json()).style,'immersive')
 assert.equal((await call('PUT','partial',{style:'natural'})).status,403)
 assert.equal((await call('PUT',null,{style:'natural'})).status,401)
 assert.equal((await call('PUT','owner',{style:'natural'},'other')).status,401)
 assert.equal((await call('PUT','owner',{style:'natural',user_id:'other'})).status,400)
 assert.equal((await call('PUT','owner',{style:'invalid'})).status,400)
 assert.equal((await (await call('PUT','owner',{style:'immersive'})).json()).style,'immersive')
 assert.equal((await call('PUT','owner',{style:'natural'})).status,409)
 assert.equal(native.prepare("SELECT bonus_gems FROM users WHERE telegram_id='owner'").get().bonus_gems,7)
 assert.equal(native.prepare("SELECT conversation_style FROM users WHERE telegram_id='other'").get().conversation_style,'immersive')
})
