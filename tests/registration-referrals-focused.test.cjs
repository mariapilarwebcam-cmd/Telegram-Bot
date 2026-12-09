// BL04 focused cases, defined before implementation.
// Initial registration: TS/Python, simultaneous first creation, rollback of seen/user,
// acknowledged and lost commit, existing/recreated account, missing schema and DB errors.
// Attribution: competing codes, replay, partial legacy/missing user, pending after onboarding,
// HTTP failures/lost response and client durable acknowledgement.
// Reward: 15 bonus / 10 user messages across characters, concurrent claim,
// credit/ledger/counter rollback, published-chat recovery without new debit/history/provider.
// Existing BL01/BL02/BL03/VIP contracts remain regression targets.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process'),{Worker}=require('node:worker_threads')
const {room,compile}=require('./helpers/photo-rights-harness.cjs')
const constants=require('./helpers/character-catalog.cjs').constants
const core=()=>compile('lib/registration-referrals.ts',{'./constants':constants})
function fixture(t){
 const h=room(t),api=core()
 h.native.exec("CREATE TABLE telegram_ids_seen(telegram_id TEXT PRIMARY KEY,first_seen_at TEXT DEFAULT CURRENT_TIMESTAMP);CREATE TABLE referrals(id INTEGER PRIMARY KEY AUTOINCREMENT,referrer_id TEXT NOT NULL,referred_id TEXT NOT NULL UNIQUE,reward_paid INTEGER DEFAULT 0,reward_paid_at TEXT,referred_message_count INTEGER DEFAULT 0);ALTER TABLE gem_transactions ADD COLUMN charge_id TEXT;CREATE UNIQUE INDEX gem_transactions_charge ON gem_transactions(charge_id)")
 const create=(id,code)=>api.createRegisteredUser(h.db,{telegram_id:id,referral_code:code||('CODE'+id),first_name:'Synthetic'})
 const state=()=>({users:h.native.prepare('SELECT telegram_id,gems,referred_by FROM users ORDER BY telegram_id').all(),seen:h.native.prepare('SELECT telegram_id FROM telegram_ids_seen ORDER BY telegram_id').all()})
 return {...h,api,create,state}
}
async function eligible(h){
 await h.create('100','ALICE');await h.create('200','NEW')
 await h.api.attributeReferral(h.db,'200','ALICE')
 for(let i=0;i<10;i++)h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('200',?,'user','message')").run(i%2?1:3)
}
function python(args){
 const env={PYTHONDONTWRITEBYTECODE:'1'};for(const k of ['PATH','Path','SystemRoot','TEMP','TMP'])if(process.env[k])env[k]=process.env[k]
 return new Promise((resolve,reject)=>{const p=spawn('python',['-B','tests/fixtures/registration-race.py',JSON.stringify(args)],{env,windowsHide:true});let out='',err='';p.stdout.on('data',v=>out+=v);p.stderr.on('data',v=>err+=v);p.on('error',reject);p.on('exit',c=>c?reject(Error(err)):resolve(JSON.parse(out)))})
}
async function race(t,h,items,py){
 let ready=0;const barrier=new SharedArrayBuffer(4),workers=[]
 t.after(()=>Promise.all(workers.map(w=>w.terminate())))
 const tasks=items.map(item=>new Promise((resolve,reject)=>{let result;const w=new Worker(path.join(__dirname,'fixtures/registration-race.cjs'),{workerData:{file:h.file,barrier,...item}});workers.push(w)
  w.on('message',v=>{if(v==='ready'){if(++ready===items.length){Atomics.store(new Int32Array(barrier),0,1);Atomics.notify(new Int32Array(barrier),0,items.length)}}else result=v.result})
  w.on('error',reject);w.on('exit',c=>c?reject(Error('worker '+c)):resolve(result))
 }))
 if(py)tasks.push(python({file:h.file,...py}))
 return Promise.all(tasks)
}
test('initial allocation rolls back user and seen together after failed INSERT',async t=>{
 const h=fixture(t);h.native.exec("CREATE TRIGGER fail_user BEFORE INSERT ON users WHEN NEW.telegram_id='new' BEGIN SELECT RAISE(ABORT,'synthetic user failure');END")
 await assert.rejects(h.create('new'),/synthetic user/);assert.equal(h.native.prepare("SELECT COUNT(*) n FROM telegram_ids_seen").get().n,0)
 h.native.exec('DROP TRIGGER fail_user');const u=await h.create('new');assert.equal(u.gems,0);assert.equal(u.purchased_gems,0);assert.equal(u.bonus_gems,10);assert.equal(u.photo_tokens,1);assert.equal(u.hook_messages_remaining,0)
 assert.equal((await h.create('new')).bonus_gems,10)
})
test('seen read/write errors propagate, no user or credit is inferred',async t=>{
 const h=fixture(t)
 h.native.exec("CREATE TRIGGER fail_seen BEFORE INSERT ON telegram_ids_seen BEGIN SELECT RAISE(ABORT,'synthetic seen failure');END")
 await assert.rejects(h.create('new'),/synthetic seen/)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM users WHERE telegram_id='new'").get().n,0)
 h.native.exec('DROP TRIGGER fail_seen;DROP TABLE telegram_ids_seen')
 await assert.rejects(h.create('new'),/telegram_ids_seen/)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM users WHERE telegram_id='new'").get().n,0)
})
test('known recreated account has zero new starting messages; existing balances are unchanged',async t=>{
 const h=fixture(t)
 await h.create('new');h.native.exec("UPDATE users SET gems=27,purchased_gems=14,bonus_gems=4 WHERE telegram_id='new'")
 const existing=await h.create('new')
 assert.deepEqual([existing.gems,existing.purchased_gems,existing.bonus_gems],[27,14,4])
 h.native.exec("DELETE FROM users WHERE telegram_id='new'")
 const recreated=await h.create('new')
 assert.deepEqual([recreated.gems,recreated.purchased_gems,recreated.bonus_gems],[0,0,0])
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM telegram_ids_seen').get().n,1)
})
test('Mini App bootstraps and resumes a new account with ten free messages under migration 038',async t=>{
 const h=fixture(t)
 for(const migration of ['018_chat_operations.sql','038_acquired_message_entitlements.sql']){
  h.native.exec(fs.readFileSync(path.resolve(__dirname,'../migrations',migration),'utf8'))
 }
 const entitlements=compile('lib/acquired-messages.ts')
 const queries=compile('lib/db-queries.ts',{
  './acquired-messages':entitlements,'./registration-referrals':h.api,'./constants':constants,
  './turso':{db:h.db,queryOne:async(sql,args)=>(await h.db.execute({sql,args})).rows[0]??null},
  './gem-payments':{},'./stars-review-confirmations':{},
 })
 const deps={
  '@/lib/private-route':{withPrivateRoute:(_kind,handler)=>handler},
  '@/lib/db-queries':queries,'@/lib/turso':{db:h.db},'@/lib/registration-referrals':h.api,
  '@/lib/onboarding':require('./helpers/onboarding-harness.cjs').load(h.db),
  '@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:'123',data:{user:{first_name:'Synthetic',language_code:'en'}}})},
  'next/server':{NextResponse:{json:(data,init)=>Response.json(data,init)}},
 }
 const {GET:me}=compile('app/api/me/route.ts',deps)
 const {POST:onboard}=compile('app/api/onboarding/route.ts',deps)
 const {POST:init}=compile('app/api/init-user/route.ts',deps)
 const req=(data)=>new Request('https://local.invalid',{headers:{'x-telegram-id-validated':'123'},...(data&&{method:'POST',body:JSON.stringify(data)})})
 const balances=user=>[user.gems,user.purchased_gems,user.bonus_gems,user.hook_messages_remaining,user.photo_tokens]
 const initial=await me(req())
 assert.equal(initial.status,200)
 assert.deepEqual(balances((await initial.json()).user),[0,0,10,0,1])
 for(const [step,value,next] of [['age','confirm','gender'],['gender','female','interest'],['interest','both','done']]){
  const result=await onboard(req({step,value}))
  assert.equal(result.status,200)
  const state=await result.json()
  assert.equal(state.next,next)
  assert.deepEqual(balances(state.user),[0,0,10,0,1])
  assert.deepEqual(balances((await (await me(req())).json()).user),[0,0,10,0,1])
 }
 assert.equal(await entitlements.acquiredMessageUnits(h.db,'123'),0)
 assert.equal(await entitlements.advancedMemoryAllowed(h.db,'123'),false)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM telegram_ids_seen WHERE telegram_id='123'").get().n,1)
 h.native.exec("UPDATE users SET gems=30,purchased_gems=24,bonus_gems=17 WHERE telegram_id='123'")
 const reopened=await init(req({language:'en'}))
 assert.equal(reopened.status,200)
 assert.deepEqual(balances((await reopened.json()).user),[30,24,17,0,1])
})
test('actual TS and Python concurrent creation creates one user and one marker',{timeout:30000},async t=>{
 const h=fixture(t),result=await race(t,h,[{owner:'new',code:'TSCODE'}],{owner:'new',code:'PYCODE'})
 assert(result.every(r=>r.gems===0&&r.purchased_gems===0&&r.bonus_gems===10));assert.equal(h.native.prepare("SELECT COUNT(*) n FROM users WHERE telegram_id='new'").get().n,1)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM telegram_ids_seen WHERE telegram_id='new'").get().n,1)
})
test('concurrent attribution TS and Python uses first committed winner consistently',{timeout:30000},async t=>{
 const h=fixture(t);await h.create('100','ALICE');await h.create('101','BOB');await h.create('200','NEW')
 await race(t,h,[{kind:'link',owner:'200',code:'ALICE'}],{kind:'link',owner:'200',code:'BOB'})
 const a=h.native.prepare("SELECT referred_by FROM users WHERE telegram_id='200'").get().referred_by,b=h.native.prepare("SELECT referrer_id FROM referrals WHERE referred_id='200'").get().referrer_id
 assert.equal(a,b);assert(['100','101'].includes(a));assert.equal(h.native.prepare('SELECT COUNT(*) n FROM referrals').get().n,1)
 assert.equal((await h.api.attributeReferral(h.db,'200','DOES_NOT_EXIST')).referrerId,a)
})
test('attribution failure rolls back both sources and retry can complete',async t=>{
 const h=fixture(t);await h.create('100','ALICE');await h.create('200','NEW')
 h.native.exec("CREATE TRIGGER fail_link BEFORE UPDATE OF referred_by ON users BEGIN SELECT RAISE(ABORT,'synthetic link');END")
 await assert.rejects(h.api.attributeReferral(h.db,'200','ALICE'),/synthetic link/)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM referrals').get().n,0)
 h.native.exec('DROP TRIGGER fail_link')
 assert.equal((await h.api.attributeReferral(h.db,'200','ALICE')).status,'created')
})
test('historical divergence and one-sided linkage are review only, no credit or repair',async t=>{
 const h=fixture(t);await h.create('100','ALICE');await h.create('200','NEW')
 h.native.exec("INSERT INTO referrals(referrer_id,referred_id)VALUES('100','200')")
 const before=h.state();assert.equal((await h.api.attributeReferral(h.db,'200','ALICE')).status,'review_required')
 assert.equal((await h.api.settleReferralReward(h.db,'200')).status,'review_required');assert.deepEqual(h.state(),before)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0)
})
test('pending attribution waits for age then can recover, preserving failed intent',async t=>{
 const h=fixture(t);await h.create('100','ALICE')
 await h.api.createRegisteredUser(h.db,{telegram_id:'200',referral_code:'NEW',pending_referral_code:'ALICE'})
 assert.equal((await h.api.attributeReferral(h.db,'200')).status,'pending')
 h.native.exec("UPDATE users SET age_verified=1 WHERE telegram_id='200'")
 assert.equal((await h.api.attributeReferral(h.db,'200')).status,'created')
 assert.equal(h.native.prepare("SELECT pending_referral_code FROM users WHERE telegram_id='200'").get().pending_referral_code,null)
})
test('missing user, self and invalid code never create referral rows',async t=>{
 const h=fixture(t);await h.create('100','ALICE')
 await assert.rejects(h.api.attributeReferral(h.db,'missing','ALICE'),/user_missing/)
 await assert.rejects(h.api.attributeReferral(h.db,'100','ALICE'),/referral_self/)
 await assert.rejects(h.api.attributeReferral(h.db,'100','missing'),/code_invalid/)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM referrals').get().n,0)
})
test('reward is 15 messages after 10 user messages across characters, once incl counter',async t=>{
 const h=fixture(t);await eligible(h)
 assert.equal((await h.api.settleReferralReward(h.db,'200')).status,'applied')
 assert.equal((await h.api.settleReferralReward(h.db,'200')).status,'already_paid')
 const u=h.native.prepare("SELECT bonus_gems,total_referrals,gems FROM users WHERE telegram_id='100'").get()
 assert.deepEqual({...u},{bonus_gems:25,total_referrals:1,gems:0})
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM gem_transactions WHERE charge_id LIKE 'referral:%:reward'").get().n,1)
})
for(const failure of ['credit','ledger','counter'])test('reward '+failure+' failure rolls back claim/credit/ledger/counter',async t=>{
 const h=fixture(t);await eligible(h)
 const sql=failure==='ledger'?"BEFORE INSERT ON gem_transactions":"BEFORE UPDATE OF "+(failure==='counter'?'total_referrals':'bonus_gems')+" ON users"
 h.native.exec("CREATE TRIGGER fail_reward "+sql+" BEGIN SELECT RAISE(ABORT,'synthetic reward failure');END")
 await assert.rejects(h.api.settleReferralReward(h.db,'200'),/synthetic reward/)
 assert.equal(h.native.prepare("SELECT bonus_gems,total_referrals FROM users WHERE telegram_id='100'").get().bonus_gems,10)
 assert.equal(h.native.prepare("SELECT reward_paid FROM referrals").get().reward_paid,0)
 h.native.exec('DROP TRIGGER fail_reward');assert.equal((await h.api.settleReferralReward(h.db,'200')).status,'applied')
})
test('concurrent reward claims credit and counter exactly once',{timeout:30000},async t=>{
 const h=fixture(t);await eligible(h);const result=await race(t,h,[{kind:'reward',owner:'200'},{kind:'reward',owner:'200'}])
 assert.equal(result.filter(x=>x.status==='applied').length,1)
 assert.equal(h.native.prepare("SELECT bonus_gems,total_referrals FROM users WHERE telegram_id='100'").get().bonus_gems,25)
 assert.equal(h.native.prepare("SELECT total_referrals FROM users WHERE telegram_id='100'").get().total_referrals,1)
})
test('below threshold, assistant rows, failed history queries and legacy paid flags never create rewards',async t=>{
 const h=fixture(t);await eligible(h)
 h.native.exec("DELETE FROM conversation_history WHERE id=(SELECT MAX(id) FROM conversation_history)")
 assert.equal((await h.api.settleReferralReward(h.db,'200')).status,'not_eligible')
 h.native.exec('DROP TABLE conversation_history');await assert.rejects(h.api.settleReferralReward(h.db,'200'),/conversation_history/)
 h.native.exec('UPDATE referrals SET reward_paid=1');assert.equal((await h.api.settleReferralReward(h.db,'200')).status,'already_paid')
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0)
})
test('lost acknowledgement of commit preserves creation, linkage and reward on retry',async t=>{
 const h=fixture(t),db={...h.db,transaction:async(...a)=>{const tx=await h.db.transaction(...a);return {...tx,commit:async()=>{await tx.commit();throw Error('lost acknowledgement')}}}}
 await assert.rejects(h.api.createRegisteredUser(db,{telegram_id:'100',referral_code:'ALICE'}),/commit_uncertain/)
 assert.equal((await h.create('100')).bonus_gems,10)
 await h.create('200','NEW')
 await assert.rejects(h.api.attributeReferral(db,'200','ALICE'),/commit_uncertain/)
 assert.equal((await h.api.attributeReferral(h.db,'200','ALICE')).status,'existing')
 for(let i=0;i<10;i++)h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('200',1,'user','x')").run()
 await assert.rejects(h.api.settleReferralReward(db,'200'),/commit_uncertain/)
 assert.equal((await h.api.settleReferralReward(h.db,'200')).status,'already_paid')
 assert.equal(h.native.prepare("SELECT bonus_gems,total_referrals FROM users WHERE telegram_id='100'").get().bonus_gems,25)
})

test('published chat recovers deferred referral reward on replay/reconcile without debit/history/AI',async t=>{
 const {setup,OWNER}=require('./helpers/chat-operations-harness.cjs'),{loader}=require('./helpers/crypto-invoice-harness.cjs')
 const h=await setup(t),r=h.route(),id=require('crypto').randomUUID()
 await h.db.executeMultiple("CREATE TABLE referrals(id INTEGER PRIMARY KEY,referrer_id TEXT,referred_id TEXT UNIQUE,reward_paid INTEGER DEFAULT 0,reward_paid_at TEXT,referred_message_count INTEGER DEFAULT 0);INSERT INTO users(telegram_id,bonus_gems,total_referrals)VALUES('456',0,0);UPDATE users SET referred_by='456' WHERE telegram_id='123456789';INSERT INTO referrals VALUES(1,'456','123456789',0,NULL,0)")
 for(let i=0;i<9;i++)await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('123456789',1,'user','old')")
 await h.db.executeMultiple("CREATE TRIGGER fail_referral BEFORE INSERT ON gem_transactions WHEN NEW.transaction_type='referral' BEGIN SELECT RAISE(ABORT,'synthetic reward failure');END")
 const response=await r.post({request_id:id});assert.equal(response.status,200)
 const original=await response.json(),before=await h.balance()
 assert.equal((await h.db.execute('SELECT reward_paid FROM referrals')).rows[0].reward_paid,0)
 await h.db.executeMultiple('DROP TRIGGER fail_referral')
 const replay=await r.post({request_id:id});assert.equal(replay.status,200);assert.equal((await replay.json()).response,original.response)
 const endpoint=loader({'node:crypto':require('crypto'),'@/lib/chat-operations':h.chat,'@/lib/turso':{db:h.db},
  '@/lib/constants':constants,'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:OWNER})},
  'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}})('app/api/chat/operations/reconcile/route.ts')
 const rec=await endpoint.POST(new Request('https://local.invalid/reconcile',{method:'POST',body:JSON.stringify({request_id:id})}))
 assert.equal(rec.status,200);assert.equal((await rec.json()).response,original.response)
 assert.equal(r.counts.provider,1);assert.equal(await h.count('conversation_history'),11);assert.deepEqual(await h.balance(),before)
 const ref=(await h.db.execute("SELECT bonus_gems,total_referrals FROM users WHERE telegram_id='456'")).rows[0]
 assert.equal(ref.bonus_gems,15);assert.equal(ref.total_referrals,1)
 assert.equal((await h.db.execute("SELECT COUNT(*) n FROM gem_transactions WHERE transaction_type='referral'")).rows[0].n,1)
})
test('init/onboarding recover stored attribution and do not activate inventory evidence',async t=>{
 const h=fixture(t);await h.create('100','ALICE');await h.api.createRegisteredUser(h.db,{telegram_id:'200',referral_code:'NEW',pending_referral_code:'ALICE'})
 const before=h.native.prepare('SELECT COUNT(*) n FROM inventory_user_creation_evidence').get().n
 assert.equal((await h.api.recoverReferralBenefits(h.db,'200')).status,'not_linked')
 h.native.exec("UPDATE users SET age_verified=1 WHERE telegram_id='200'")
 await h.api.recoverReferralBenefits(h.db,'200')
 assert.equal(h.native.prepare("SELECT referred_by FROM users WHERE telegram_id='200'").get().referred_by,'100')
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_user_creation_evidence').get().n,before)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM inventory_limits_activation').get().n,0)
})

function referralEndpoint(h){
 const endpoint=compile('app/api/referral/route.ts',{'@/lib/turso':{db:h.db},'@/lib/registration-referrals':h.api,
  '@/lib/db-queries':{
   getUser:async owner=>h.native.prepare('SELECT * FROM users WHERE telegram_id=?').get(owner),
   getUserByUsernameOrCode:async code=>h.native.prepare('SELECT telegram_id FROM users WHERE LOWER(username)=LOWER(?) OR referral_code=?').get(code,code)
  },
  '@/lib/onboarding-state':compile('lib/onboarding-state.ts'),
  '@/lib/constants':constants,'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}})
 return (owner,code)=>endpoint.POST(new Request('https://local.invalid/referral',{method:'POST',
  headers:owner?{'x-telegram-id-validated':owner}:{},body:JSON.stringify({referral_code:code})}))
}
function completeRegistration(h,owner){
 h.native.prepare("UPDATE users SET age_verified=1,gender='female',interested_in='both',onboarding_complete=1 WHERE telegram_id=?").run(owner)
}
test('pending referral survives partial registration without creating a link or new initial benefits',async t=>{
 const h=fixture(t);await h.create('100','ALICE');await h.create('200','NEW')
 const post=referralEndpoint(h)
 assert.equal((await post('200','MISSING')).status,404)
 assert.equal((await post('200','NEW')).status,400)
 for(let i=0;i<2;i++){
  assert.deepEqual(await (await post('200','ALICE')).json(),{ok:true,durable:true,pending:true})
  const user=await h.create('200','NEW')
  assert.equal(user.pending_referral_code,'ALICE')
  assert.equal(user.gems,0)
  assert.equal(user.bonus_gems,10)
  assert.equal(user.photo_tokens,1)
  assert.equal(h.native.prepare("SELECT COUNT(*) n FROM telegram_ids_seen WHERE telegram_id='200'").get().n,1)
  assert.equal(h.native.prepare('SELECT COUNT(*) n FROM referrals').get().n,0)
 }
 completeRegistration(h,'200')
 assert.equal((await h.api.recoverReferralBenefits(h.db,'200')).status,'not_eligible')
 assert.equal((await h.api.recoverReferralBenefits(h.db,'200')).status,'not_eligible')
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM referrals').get().n,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0)
})
test('referral API acknowledges only durable linkage and preserves the first winner',async t=>{
 const h=fixture(t);await h.create('100','ALICE');await h.create('101','BOB');await h.create('200','NEW')
 completeRegistration(h,'200')
 const post=referralEndpoint(h),first=await post('200','ALICE'),body=await first.json()
 assert.equal(first.status,200);assert.equal(body.durable,true);assert.equal(body.paid,false);assert.match(body.message,/10 mensajes/)
 const replay=await (await post('200','BOB')).json()
 assert.equal(replay.already,true);assert.equal(replay.durable,true);assert.equal(replay.paid,false)
 assert.equal(h.native.prepare("SELECT referred_by FROM users WHERE telegram_id='200'").get().referred_by,'100')
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM referrals').get().n,1)
})
test('referral API rejects unauthenticated, self, absent user and historical conflict without writes',async t=>{
 const h=fixture(t);await h.create('100','ALICE');await h.create('200','NEW')
 completeRegistration(h,'100');completeRegistration(h,'200')
 const post=referralEndpoint(h)
 assert.equal((await post(null,'ALICE')).status,401)
 assert.equal((await post('100','ALICE')).status,400)
 assert.equal((await post('missing','ALICE')).status,409)
 h.native.exec("INSERT INTO referrals(referrer_id,referred_id)VALUES('100','200')")
 const before=h.state()
 assert.equal((await post('200','ALICE')).status,409);assert.deepEqual(h.state(),before)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0)
})
test('client lost acknowledgement retries real referral API without duplicate attribution or reward',async t=>{
 const h=fixture(t);await h.create('100','ALICE');await h.create('200','NEW')
 completeRegistration(h,'200')
 const {submitReferral}=require('./helpers/crypto-invoice-harness.cjs').loader()('lib/referral-request-client.ts')
 const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}
 const post=referralEndpoint(h);let lost=true
 const send=async()=>{const result=await post('200','ALICE');if(lost){lost=false;throw Error('lost acknowledgement')}return result}
 await assert.rejects(submitReferral({owner:'200',code:'ALICE',storage,send}),/lost acknowledgement/)
 await submitReferral({owner:'200',code:'ALICE',storage,send})
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM referrals').get().n,1)
 assert.equal(storage.getItem('taboo_ref_200_ALICE'),'confirmed:v2')
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n,0)
})
test('referral-code collision rolls back the new seen marker, never fabricates a returning user',async t=>{
 const h=fixture(t);await h.create('100','ALICE')
 await assert.rejects(h.create('200','ALICE'),/UNIQUE/)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM telegram_ids_seen WHERE telegram_id='200'").get().n,0)
 assert.equal((await h.create('200','NEW')).bonus_gems,10)
})

test('missing user confirmation aborts seen marker rather than committing an incomplete account',async t=>{
 const h=fixture(t)
 h.native.exec("CREATE TRIGGER disappear AFTER INSERT ON users WHEN NEW.telegram_id='new' BEGIN DELETE FROM users WHERE telegram_id=NEW.telegram_id;END")
 await assert.rejects(h.create('new'),/user_not_confirmed/)
 assert.equal(h.native.prepare("SELECT COUNT(*) n FROM telegram_ids_seen WHERE telegram_id='new'").get().n,0)
})
