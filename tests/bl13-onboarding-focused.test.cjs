const {test}=require('node:test'),assert=require('node:assert/strict'),{Worker}=require('node:worker_threads'),path=require('node:path')
const {fixture,load,base}=require('./helpers/onboarding-harness.cjs')
const state=base.compile('lib/onboarding-state.ts')
const styleLoader=require('./helpers/narrative-memory-harness.cjs').loader()
const voice=styleLoader('lib/linguistic-preferences.ts')
const prefs={style:'natural',linguistic:voice.defaultLinguisticPreferences('en')}
const FULL={age_verified:1,gender:'female',interested_in:'both',onboarding_complete:1}
const user=h=>h.native.prepare("SELECT * FROM users WHERE telegram_id='u'").get()
function complete(h){h.native.exec("UPDATE users SET age_verified=1,age_verified_at='2020-01-01T00:00:00Z',gender='female',interested_in='both',onboarding_complete=1 WHERE telegram_id='u'")}
function balances(h){const u=user(h);return [u.gems,u.purchased_gems,u.bonus_gems,u.hook_messages_remaining,u.photo_tokens]}
test('completeness requires every persisted prerequisite and does not trust the complete flag',()=>{assert.equal(state.onboardingState(FULL).complete,true);for(const [key,value,next]of [['age_verified',0,'age'],['age_verified','true','age'],['gender','Female','gender'],['gender',null,'gender'],['interested_in',[],'interest'],['interested_in','unknown','interest'],['onboarding_complete',0,'preferences']]){const p={...FULL,[key]:value};assert.equal(state.onboardingState(p).complete,false);assert.equal(state.onboardingState(p).next,next)}for(const flag of [true,1,'1'])assert.equal(state.onboardingState({...FULL,age_verified:flag,onboarding_complete:flag}).complete,true)})
for(const [step,value]of [['interest','female'],['gender','male']])test('out-of-order '+step+' does not write or grant resources',async t=>{const h=fixture(t),before=user(h);await assert.rejects(h.advanceOnboarding(h.db,'u',step,value),e=>e.code==='onboarding_out_of_order'&&e.status===409);assert.deepEqual(user(h),before)})
for(const [step,value]of [[['age'],'confirm'],['age',['confirm']],['age',true],['gender',' Female '],['interest',{}],['unknown','female'],[null,'both']])test('strict input rejects '+JSON.stringify([step,value])+' before opening a transaction',async()=>{await assert.rejects(load({transaction:()=>assert.fail('invalid input must not acquire write transaction')}).advanceOnboarding({},'u',step,value),e=>e.status===400)})
test('age -> gender -> interest -> preferences completes atomically without changing resources',async t=>{const h=fixture(t),before=balances(h);let r=await h.advanceOnboarding(h.db,'u','age','confirm');assert.equal(r.next,'gender');assert.equal(r.user.age_verified,1);const date=user(h).age_verified_at;r=await h.advanceOnboarding(h.db,'u','age','confirm');assert.equal(user(h).age_verified_at,date);r=await h.advanceOnboarding(h.db,'u','gender','male');assert.equal(r.next,'interest');assert.equal(r.user.onboarding_complete,0);r=await h.advanceOnboarding(h.db,'u','interest','both');assert.equal(r.next,'preferences');assert.equal(r.onboarding.complete,false);r=await h.advanceOnboarding(h.db,'u','preferences',prefs);assert.equal(r.next,'done');assert.equal(r.onboarding.complete,true);assert.equal(user(h).conversation_style,'natural');assert.equal((await voice.readLinguisticPreferences(h.db,'u','es')).preferences.language,'en');assert.deepEqual(balances(h),before)})
test('completed users edit Settings preferences without restarting or changing consent/resources',async t=>{const h=fixture(t);complete(h);const before=balances(h),stamp=user(h).age_verified_at;const gender=await h.advanceOnboarding(h.db,'u','gender','male');assert.equal(gender.onboarding.complete,true);const interest=await h.advanceOnboarding(h.db,'u','interest','male');assert.equal(interest.user.gender,'male');assert.equal(interest.user.interested_in,'male');assert.equal(interest.next,'done');assert.equal(user(h).age_verified_at,stamp);assert.deepEqual(balances(h),before)})

test('all gender and interest edits preserve existing chats and owned characters',async t=>{
 const h=fixture(t);complete(h)
 h.native.exec("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'user','Existing conversation'),('u',1,'assistant','Existing reply')")
 const history=h.native.prepare('SELECT * FROM conversation_history ORDER BY id').all(),characters=h.native.prepare('SELECT * FROM user_characters ORDER BY id').all(),resources=balances(h)
 for(const g of ['male','female'])for(const interest of ['male','female','both']){
  await h.advanceOnboarding(h.db,'u','gender',g);const result=await h.advanceOnboarding(h.db,'u','interest',interest)
  assert.equal(result.user.gender,g);assert.equal(result.user.interested_in,interest);assert.equal(result.onboarding.complete,true)
  assert.deepEqual(h.native.prepare('SELECT * FROM conversation_history ORDER BY id').all(),history)
  assert.deepEqual(h.native.prepare('SELECT * FROM user_characters ORDER BY id').all(),characters);assert.deepEqual(balances(h),resources)
 }
})
test('historical complete flag cannot skip missing age; decline never erases acquired resources or historical fields',async t=>{const h=fixture(t);h.native.exec("UPDATE users SET onboarding_complete=1,age_verified=0,gender=NULL,interested_in='both',age_verified_at='historical' WHERE telegram_id='u'");const before=user(h);await assert.rejects(h.advanceOnboarding(h.db,'u','interest','female'),e=>e.status===409);const declined=await h.advanceOnboarding(h.db,'u','age','decline');assert.equal(declined.declined,true);assert.equal(declined.next,'age');assert.deepEqual(user(h),before)})
test('failure after final UPDATE rolls back both interest and completion',async t=>{const h=fixture(t);h.native.exec("UPDATE users SET age_verified=1,gender='female' WHERE telegram_id='u'");const before=user(h),db={async transaction(mode){const tx=await h.db.transaction(mode),execute=tx.execute;let updated=false;return {...tx,async execute(input){if(updated&&input.sql.startsWith('SELECT'))throw Error('synthetic snapshot failure');const r=await execute(input);if(input.sql.includes('SET interested_in='))updated=true;return r}}}};await assert.rejects(h.advanceOnboarding(db,'u','interest','female'),/snapshot failure/);assert.deepEqual(user(h),before)})
test('lost commit acknowledgement preserves durable style and replay does not issue another UPDATE',async t=>{
 const h=fixture(t);h.native.exec("UPDATE users SET age_verified=1,gender='female',interested_in='both' WHERE telegram_id='u'")
 let lost=true,updates=0
 const db={async transaction(mode){const tx=await h.db.transaction(mode),execute=tx.execute,commit=tx.commit;return {...tx,
  async execute(input){if(input.sql.startsWith('UPDATE'))updates++;return execute(input)},
  async commit(){await commit();if(lost){lost=false;throw Error('lost commit acknowledgement')}}}}}
 await assert.rejects(h.advanceOnboarding(db,'u','preferences',{...prefs,style:'immersive'}),e=>e.code==='onboarding_commit_unconfirmed')
 assert.equal(user(h).onboarding_complete,1)
 const replay=await h.advanceOnboarding(db,'u','preferences',prefs)
 assert.equal(replay.next,'done');assert.equal(updates,1)
 assert.equal(user(h).conversation_style,'immersive')
 assert.equal((await voice.readLinguisticPreferences(h.db,'u','es')).preferences.revision,1)
})
test('two physical workers finalizing preferences preserve one durable result and welcome resources',{timeout:25000},async t=>{
 const h=fixture(t);h.native.exec("UPDATE users SET age_verified=1,gender='female',interested_in='female' WHERE telegram_id='u'")
 const before=balances(h),gate=new SharedArrayBuffer(4),flag=new Int32Array(gate);let ready=0
 const workers=[];t.after(async()=>{await Promise.all(workers.map(w=>w.terminate()))})
 const results=await Promise.all([0,1].map(()=>new Promise((resolve,reject)=>{
  const w=new Worker(path.join(__dirname,'helpers/onboarding-worker.cjs'),{workerData:{file:h.file,gate,step:'preferences',value:prefs}})
  workers.push(w);w.on('error',reject)
  w.on('message',m=>{if(m==='ready'){if(++ready===2){Atomics.store(flag,0,1);Atomics.notify(flag,0)}}else resolve(m)})
 })))
 assert(results.every(r=>r.ok&&r.result.next==='done'),JSON.stringify(results));assert.equal(user(h).interested_in,'female')
 assert.equal(user(h).onboarding_complete,1);assert.equal(user(h).conversation_style,'natural');assert.deepEqual(balances(h),before)
 assert.equal((await voice.readLinguisticPreferences(h.db,'u','es')).preferences.revision,1)
})
function select(h){return base.compile('app/api/select-character/route.ts',{'@/lib/turso':{db:h.db},'@/lib/onboarding':h,'@/lib/constants':require('./helpers/character-catalog.cjs').constants,'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}}).POST}
const request=body=>new Request('https://local.invalid/api/select-character',{method:'POST',headers:{'x-telegram-id-validated':'u'},body:JSON.stringify(body)})
test('new selection without valid onboarding preserves the active character and inventory',async t=>{const h=fixture(t);h.native.exec("UPDATE user_characters SET is_active=1 WHERE id=1");const before=h.native.prepare('SELECT id,is_active FROM user_characters ORDER BY id').all(),money=balances(h);const r=await select(h)(request({gender:'female',archetype:'nurse'}));assert.equal(r.status,409);assert.equal((await r.json()).error,'onboarding_required');assert.deepEqual(h.native.prepare('SELECT id,is_active FROM user_characters ORDER BY id').all(),before);assert.deepEqual(balances(h),money)})
test('already-active owned selection replays without onboarding mutation or another character',async t=>{const h=fixture(t);h.native.exec('UPDATE user_characters SET is_active=1 WHERE id=1');const r=await select(h)(request({gender:'female',archetype:'model'}));assert.equal(r.status,200);assert.equal((await r.json()).character_id,1);assert.equal(user(h).age_verified,0);assert.equal(h.native.prepare("SELECT count(*) n FROM user_characters WHERE telegram_id='u'").get().n,2)})

function opening(h){return base.compile('app/api/start-chat/route.ts',{
 '@/lib/conversation-language':styleLoader('lib/conversation-language.ts'),
 '@/lib/chat-mode-context':styleLoader('lib/chat-mode-context.ts'),'@/lib/immersive-opening':styleLoader('lib/immersive-opening.ts'),
 '@/lib/conversation-style':styleLoader('lib/conversation-style.ts'),'@/lib/chat-history-presentation':styleLoader('lib/chat-history-presentation.ts'),
 '@/lib/onboarding':h,'@/lib/turso':{db:h.db},'@/lib/constants':require('./helpers/character-catalog.cjs').constants,
 '@/lib/db-queries':{getCharacter:async()=>h.native.prepare('SELECT * FROM user_characters WHERE id=1').get(),ensureUser:async()=>user(h),getActiveSubscription:async()=>null,getActivePass:async()=>null},
 'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}}).POST}
test('new opening rejects incomplete historical profile before debit or history insertion',async t=>{const h=fixture(t),before=balances(h);const r=await opening(h)(request({character_id:1}));assert.equal(r.status,409);assert.equal((await r.json()).error,'onboarding_required');assert.deepEqual(balances(h),before);assert.equal(h.native.prepare('SELECT count(*) n FROM conversation_history').get().n,0)})
test('published opening remains recoverable with an incomplete historical profile and no new charge',async t=>{const h=fixture(t);h.native.exec("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','existing')");const before=balances(h);const r=await opening(h)(request({character_id:1}));assert.equal(r.status,200);assert.equal((await r.json()).already_started,true);assert.deepEqual(balances(h),before);assert.equal(h.native.prepare('SELECT count(*) n FROM conversation_history').get().n,1)})

test('new opening follows conversation language while an existing opening remains frozen',async t=>{
 const h=fixture(t);complete(h);h.native.exec("UPDATE users SET language='es',bonus_gems=2,conversation_style='immersive' WHERE telegram_id='u'")
 const p=require('./helpers/narrative-memory-harness.cjs').loader()('lib/linguistic-preferences.ts'),preferences=await p.saveLinguisticPreferences(h.db,'u',p.defaultLinguisticPreferences('en'))
 const response=await opening(h)(request({character_id:1})),body=await response.json();assert.equal(response.status,200,JSON.stringify(body));const c=h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()
 const {immersiveOpening}=styleLoader('lib/immersive-opening.ts'),input={owner:'u',characterId:1,gender:c.gender,archetype:c.archetype,name:c.character_name,userGender:'female'}
 assert.equal(body.response,immersiveOpening({...input,language:'en'}))
 assert.notEqual(body.response,immersiveOpening({...input,language:'es'}))
 const before=h.native.prepare('SELECT * FROM conversation_history ORDER BY id').all(),resources=balances(h)
 await p.saveLinguisticPreferences(h.db,'u',{...preferences,language:'es'});const replay=await opening(h)(request({character_id:1}));assert.equal((await replay.json()).already_started,true);assert.deepEqual(h.native.prepare('SELECT * FROM conversation_history ORDER BY id').all(),before);assert.deepEqual(balances(h),resources)
})

const chatHarness=require('./helpers/chat-operations-harness.cjs'),uuid=()=>require('node:crypto').randomUUID()
test('BL03 first message rejects before reservation/provider and retries with the same UUID after onboarding',async t=>{const h=await chatHarness.setup(t,{incompleteProfile:true}),r=h.route(),id=uuid(),before=await h.balance();const denied=await r.post({request_id:id});assert.equal(denied.status,409);const body=await denied.json();assert.equal(body.error,'onboarding_required');assert.equal(body.request_id,id);assert.equal(body.retry_safe,true);assert.equal(await h.count('chat_operations'),0);assert.equal(r.counts.provider,0);assert.deepEqual(await h.balance(),before);await h.db.execute("UPDATE users SET age_verified=1,gender='female',interested_in='both',onboarding_complete=1");const accepted=await r.post({request_id:id});assert.equal(accepted.status,200);assert.equal(r.counts.provider,1);const replay=await r.post({request_id:id});assert.equal(replay.status,200);assert.equal(r.counts.provider,1);assert.equal(await h.count('chat_operations'),1)})
test('BL03 existing historical thread and pending UUID remain recoverable after profile becomes incomplete',async t=>{const h=await chatHarness.setup(t),id=uuid(),op=(await h.reserve({requestId:id})).operation;await h.db.execute("UPDATE users SET age_verified=0,onboarding_complete=0");const replay=await h.reserve({requestId:id});assert.equal(replay.replay,true);assert.equal(replay.operation.id,op.id);await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('123456789',1,'assistant','existing')");const another=await h.reserve({requestId:uuid()});assert.equal(another.replay,false)})

function onboardingRoute(h,counters={}){return base.compile('app/api/onboarding/route.ts',{
 '@/lib/onboarding':h,'@/lib/turso':{db:h.db},'@/lib/db-queries':{getUser:async()=>{counters.ensure=(counters.ensure||0)+1;return user(h)}},
 '@/lib/onboarding-state':state,'@/lib/linguistic-preferences':voice,'@/lib/audio-launch-catalog':styleLoader('lib/audio-launch-catalog.ts'),
 '@/lib/conversation-style':styleLoader('lib/conversation-style.ts'),
 '@/lib/registration-referrals':{recoverReferralBenefits:async()=>{}},'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}}).POST}
test('HTTP onboarding rejects manipulated types and unknown fields before account lookup or mutation',async t=>{const h=fixture(t),counts={},post=onboardingRoute(h,counts),before=user(h);for(const body of [null,[],{step:['age'],value:'confirm'},{step:'age',value:['confirm']},{step:'interest',value:'both',complete:true}])assert.equal((await post(request(body))).status,400);assert.equal(counts.ensure||0,0);assert.deepEqual(user(h),before)})
test('HTTP onboarding returns the committed owner snapshot and recovers an out-of-order next step',async t=>{const h=fixture(t),post=onboardingRoute(h);const blocked=await post(request({step:'interest',value:'both'}));assert.equal(blocked.status,409);assert.equal((await blocked.json()).next,'age');const accepted=await post(request({step:'age',value:'confirm'}));assert.equal(accepted.status,200);const snapshot=await accepted.json();assert.equal(snapshot.user.telegram_id,'u');assert.equal(snapshot.user.age_verified,1);assert.equal(snapshot.next,'gender');assert.equal(user(h).age_verified,1)})
