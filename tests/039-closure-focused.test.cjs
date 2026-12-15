const {test}=require('node:test')
const assert=require('node:assert/strict')
const {DatabaseSync}=require('node:sqlite')
const {randomUUID}=require('node:crypto')
const {loader,connect}=require('./helpers/narrative-memory-harness.cjs')
const {setup,OWNER}=require('./helpers/chat-operations-harness.cjs')
const {run039,readPlan}=require('../scripts/install-039.cjs')

test('all immersive paths remove provider artifacts and preserve the same bilingual narration',async()=>{
 const calls=[]
 const turn=['*Elena sonríe y mira por la ventana.*','Pensamiento: Qué bien volver aquí.','"Llegaste a tiempo."',
  '*She closes the book.*','Thought: I should tell him the truth.','"Sit with me for a minute."'].join('\n')
 const raw='<think>PRIVATE REASONING</think>\n'+turn+'\n'+
  '<provider_metadata>{"trace_id":"PRIVATE"}</provider_metadata>\n<D:d>{"through":2,"ops":[]}'+
  '<F:f>{"v":1,"fit":"no","scene":null,"source":{"turn":0,"start":0,"end":4}}<V:v>{"v":2,"o":[]}'
 const ai=loader({fetch:async(_url,init)=>{
  calls.push(JSON.parse(init.body))
  return Response.json({choices:[{finish_reason:'stop',message:{content:raw,reasoning_content:'SEPARATE PRIVATE'}}]})
 }})('lib/ai.ts')
 const history=[{role:'user',content:'Hola'}]
 const prompt=ai.buildSystemPrompt('en','NORMAL',3,'Individual narrative personality')
 assert.equal(await ai.generateChatResponse(history,prompt,'NORMAL'),turn)
 const narrative=await ai.generateNarrativeChatResponse(history,prompt,'NORMAL','d')
 assert.equal(narrative.reply,turn)
 assert.equal(narrative.delta.through,2)
 const commercial=await ai.generateCommercialChatResponse(history,prompt,'NORMAL','d','f','v')
 assert.equal(commercial.reply,turn)
 assert.equal(commercial.commercial.fit,'no')
 assert.equal(commercial.visual.ops.length,0)
 assert.equal(calls.length,3)
 assert(calls.every(call=>call.messages[0].content===prompt))
})

test('explicit technical framing covers truncated metadata and keeps fictional labels and thoughts',()=>{
 const {withoutImmersiveProviderArtifacts:clean}=loader()('lib/dialogue-format.ts')
 const legitimate='*Mira las notas.*\nAnalysis: The suspect took the train.\n<thought>Ojalá vuelva.</thought>\n"Estoy aquí."'
 assert.equal(clean(legitimate),legitimate)
 assert.equal(clean('PRIVATE\n</analysis>\n'+legitimate).trim(),legitimate)
 assert.equal(clean(legitimate+'\n<reasoning_content>PRIVATE').trim(),legitimate)
 assert.equal(clean(legitimate+'\n```json\n{"provider_metadata":{"trace":"PRIVATE"}}\n```').trim(),legitimate)
 assert.equal(clean(legitimate+'\n{"reasoning_details":[{"text":"PRIVATE"}]').trim(),legitimate)
})

function referralFixture(t){
 const native=new DatabaseSync(':memory:');t.after(()=>native.close())
 native.exec(`CREATE TABLE users(telegram_id TEXT PRIMARY KEY,username TEXT,referral_code TEXT,age_verified INTEGER,language TEXT,referred_by TEXT,pending_referral_code TEXT,updated_at TEXT);
 CREATE TABLE referrals(id INTEGER PRIMARY KEY,referrer_id TEXT,referred_id TEXT UNIQUE,reward_paid INTEGER,referred_message_count INTEGER);
 INSERT INTO users VALUES('u','myself','USER',0,'es',NULL,'STALE',NULL),('first','Alice','FIRST',1,'en',NULL,NULL,NULL),('second','Bob','SECOND',1,'es',NULL,NULL,NULL);`)
 return {native,db:connect(native),referral:loader()('lib/registration-referrals.ts')}
}

test('registration replaces a missing or self-referring pending code but keeps an eligible one',async t=>{
 const {db,native,referral}=referralFixture(t)
 const pending=()=>native.prepare("SELECT pending_referral_code FROM users WHERE telegram_id='u'").get().pending_referral_code
 await assert.rejects(referral.retainRegistrationReferral(db,'u','STALE'),/referral_code_invalid/)
 assert.equal(pending(),'STALE')
 assert.equal(await referral.retainRegistrationReferral(db,'u','FIRST'),true)
 assert.equal(await referral.retainRegistrationReferral(db,'u','SECOND'),false)
 assert.equal(pending(),'FIRST')
 assert.equal(native.prepare('SELECT count(*) n FROM referrals').get().n,0)
 native.exec("UPDATE users SET pending_referral_code='myself' WHERE telegram_id='u'")
 assert.equal(await referral.retainRegistrationReferral(db,'u','SECOND'),true)
 assert.equal(pending(),'SECOND')
})

test('explicit valid code supersedes a stale pending value for a completed account exactly once',async t=>{
 const {db,native,referral}=referralFixture(t)
 native.exec("UPDATE users SET age_verified=1 WHERE telegram_id='u'")
 assert.equal((await referral.attributeReferral(db,'u','SECOND')).status,'created')
 assert.equal((await referral.attributeReferral(db,'u','FIRST')).status,'existing')
 assert.equal(native.prepare("SELECT referrer_id FROM referrals WHERE referred_id='u'").get().referrer_id,'second')
})

test('invalid-code acknowledgement clears only that local intent and temporary failure retains it',async()=>{
 const data=new Map(),storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)}
 const {submitReferral,pendingReferralCode}=loader()('lib/referral-request-client.ts')
 const send=async()=>Response.json({code:'referral_code_invalid'},{status:404})
 await assert.rejects(submitReferral({owner:'u',code:'STALE',storage,send}),error=>error.invalid===true)
 assert.equal(pendingReferralCode(storage,'u'),null)
 await assert.rejects(submitReferral({owner:'u',code:'NEW',storage,send:async()=>Response.json({},{status:503})}),error=>error.invalid===false)
 assert.equal(pendingReferralCode(storage,'u'),'NEW')
})

test('reopened and reconciled presentation uses one turn with attached offer, photo and audio references',async t=>{
 const h=await setup(t,{style:'natural',bonus:8})
 const {readDisplayBubbles,displayDialogue}=loader()('lib/chat-history-presentation.ts')
 const op=(await h.reserve({})).operation
 await h.chat.beginChatProvider(h.db,op)
 const bubbles=['Vaya, qué detalle.','Guárdame una copia.']
 const dialogue=bubbles.join('\n\n')
 await h.chat.storeChatResponse(h.db,op,dialogue,{display_bubbles:bubbles})
 const saved=await h.chat.publishChat(h.db,op,5)
 const tail='Revisa la foto.\n![Selfie](/api/photos/content?photo_id=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee&variant=original)\n[[audio:/api/audio-operations/content?message_id=91]]'
 await h.db.execute({sql:'UPDATE conversation_history SET content=content||? WHERE id=?',args:['\n\n'+tail,saved.assistant_message_id]})
 const fallback=await h.chat.recoverChatPresentation(h.db,saved,true)
 const body=h.chat.chatOperationBody(fallback)
 assert.equal(body.refresh_presentation,true)
 assert.deepEqual(Array.from(body.display_bubbles),bubbles)
 const persisted=(await h.db.execute({sql:'SELECT content,display_bubbles_json FROM conversation_history WHERE id=?',args:[saved.assistant_message_id]})).rows[0]
 const reopened=readDisplayBubbles(persisted.display_bubbles_json,persisted.content)
 assert.deepEqual(Array.from(reopened),bubbles)
 assert.equal(displayDialogue(reopened,persisted.content).tail,tail)
 assert.equal(readDisplayBubbles(persisted.display_bubbles_json,'A different reply'),undefined)
 assert.equal(await h.count('chat_operations'),1)
 assert.equal(await h.count('gem_transactions'),1)
})

test('operation inserted by the published writer with a null style still publishes once after switching preference',async t=>{
 const h=await setup(t,{style:'natural',bonus:8})
 const id=randomUUID(),requestId=randomUUID()
 await h.db.execute({sql:`INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units,hook_grant)
 VALUES(?,?,?,1,?,'Old question',0,1,'vip_daily',0,0)`,args:[id,OWNER,requestId,h.chat.chatIntent(1,'Old question',0)]})
 const op=await h.chat.getChatOperation(h.db,OWNER,requestId)
 assert.equal(op.conversation_style,null)
 assert.equal(await h.chat.beginChatProvider(h.db,op),true)
 await h.chat.storeChatResponse(h.db,op,'*Mira el reloj.* "Llegaste."',{is_vip:true,vip_daily_limit:200})
 const first=await h.chat.publishChat(h.db,op,5)
 const replay=await h.chat.publishChat(h.db,op,5)
 assert.equal(first.assistant_message_id,replay.assistant_message_id)
 assert.equal(JSON.parse(replay.result_json).response,'*Mira el reloj.* "Llegaste."')
 assert.equal(JSON.parse(replay.result_json).display_bubbles,undefined)
 assert.equal(await h.count('gem_transactions'),0)
 assert.equal(await h.count('conversation_history'),2)
})

test('history reads the recovered assistant outside the current window only for the active owner and character',async t=>{
 const native=new DatabaseSync(':memory:');t.after(()=>native.close())
 const bubbles=['That was funny.','Come sit here.']
 const approved=bubbles.join('\n\n')+'\n\nSee the photo.\n[[audio:/api/audio-operations/content?message_id=101]]'
 native.exec('CREATE TABLE conversation_history(id INTEGER PRIMARY KEY,telegram_id TEXT,character_id INTEGER,role TEXT,content TEXT,display_bubbles_json TEXT)')
 const row=native.prepare('INSERT INTO conversation_history VALUES(?,?,?,?,?,?)')
 row.run(51,'owner',4,'assistant',approved,JSON.stringify(bubbles))
 row.run(52,'other',4,'assistant','Hidden',null)
 row.run(53,'owner',5,'assistant','Other character',null)
 row.run(54,'owner',4,'user','User message',null)
 const routes=loader({
  'next/server':{NextResponse:Response},
  '@/lib/private-route':{withPrivateRoute:(_kind,handler)=>handler},
  '@/lib/turso':{db:connect(native),queryOne:async(sql,args)=>sql.includes('conversation_history')?native.prepare(sql).get(...args):null},
  '@/lib/db-queries':{
   getCharacter:async()=>({id:4}),getAllMessages:async()=>[{id:1,role:'assistant',content:'History'}],
   countUserMessages:async()=>50,getLastPurchase:async()=>null,getSeenImageCount:async()=>0,getActivePass:async()=>null,
   getActiveSubscription:async()=>null,countVipMessagesToday:async()=>0,
  },
  '@/lib/commercial-events':{commercialPhotosEnabled:()=>true,commercialEpoch:async()=>1},
  '@/lib/commercial-opportunities':{activeCommercialState:async()=>({commercial_offer:{id:'offer',message_id:51,invitation:'See the photo.'},commercial_reminders:[{offer_id:1,message_id:51}]})},
 })('app/api/character/[id]/route.ts')
 const fetchHistory=async id=>(await routes.GET(new Request('https://local.invalid/api/character/4'+(id?'?presentation_message_id='+id:''),{
  headers:{'x-telegram-id-validated':'owner'},
 }),{params:Promise.resolve({id:'4'})})).json()
 assert.equal((await fetchHistory()).messages.length,1)
 const restored=await fetchHistory(51)
 assert.deepEqual(restored.messages[1].display_bubbles,bubbles)
 assert.equal(restored.messages[1].display_bubbles_json,undefined)
 assert.equal(restored.messages[1].content,approved)
 assert.equal(restored.commercial_offer.message_id,51)
 assert.equal(restored.commercial_reminders[0].offer_id,1)
 for(const id of [52,53,54])assert.equal((await fetchHistory(id)).messages.length,1)
})

test('039 operator binds all DDL to one write transaction, verifies and rolls back on any failed statement',async t=>{
 const native=new DatabaseSync(':memory:');t.after(()=>native.close())
 native.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY);CREATE TABLE chat_operations(id INTEGER PRIMARY KEY);
 CREATE TABLE conversation_history(id INTEGER PRIMARY KEY);CREATE TABLE user_linguistic_preferences(id INTEGER PRIMARY KEY);
 CREATE TABLE acquired_message_balances(id INTEGER PRIMARY KEY);CREATE TABLE acquired_message_debits(id INTEGER PRIMARY KEY);
 CREATE TRIGGER chat_identity_immutable BEFORE UPDATE OF id ON chat_operations BEGIN SELECT RAISE(ABORT,'original_guard'); END;`)
 const events=[]
 const sql={execute:async query=>({rows:native.prepare(query).all()})}
 const client={...sql,async transaction(mode){
  events.push(mode);native.exec('BEGIN IMMEDIATE')
  let closed=false
  return {...sql,get closed(){return closed},
   executeMultiple:async ddl=>{events.push('ddl');native.exec(ddl)},
   commit:async()=>{events.push('commit');native.exec('COMMIT');closed=true},
   rollback:async()=>{events.push('rollback');native.exec('ROLLBACK');closed=true},close(){}}
 }}
 const plan=readPlan()
 assert.deepEqual(await run039(client,'preflight'),{ready:true})
 await assert.rejects(run039(client,'install',{...plan,install:plan.install+'\nSELECT * FROM missing_table;'}),
  error=>error.stage==='install'&&error.rollback==='confirmed')
 assert.deepEqual(events,['write','ddl','rollback'])
 assert.deepEqual(await run039(client,'preflight'),{ready:true})
 assert.deepEqual(await run039(client,'install'),{installed:true,verified:true})
 assert.deepEqual(events.slice(-3),['write','ddl','commit'])
 assert.deepEqual(await run039(client,'verify'),{verified:true})
})
