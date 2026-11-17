// Actual shared BL04 transaction; no replica of production SQL.
const {test}=require('node:test'),assert=require('node:assert/strict')
const {room,compile}=require('./helpers/photo-rights-harness.cjs')
const constants=require('./helpers/character-catalog.cjs').constants
const api=()=>compile('lib/registration-referrals.ts',{'./constants':constants})
function setup(t){
 const h=room(t)
 h.native.exec("CREATE TABLE referrals(id INTEGER PRIMARY KEY,referrer_id TEXT,referred_id TEXT UNIQUE,reward_paid INTEGER DEFAULT 0,reward_paid_at TEXT,referred_message_count INTEGER DEFAULT 0);ALTER TABLE gem_transactions ADD COLUMN charge_id TEXT;CREATE UNIQUE INDEX reward_charge ON gem_transactions(charge_id);UPDATE users SET referred_by='other' WHERE telegram_id='u';INSERT INTO referrals VALUES(1,'other','u',0,NULL,0)")
 for(let i=0;i<10;i++)h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'user','message')").run()
 return {...h,reward:()=>api().settleReferralReward(h.db,'u')}
}
function snapshot(h){
 const user=h.native.prepare("SELECT bonus_gems,total_referrals FROM users WHERE telegram_id='other'").get()
 return{bonus:user?.bonus_gems??0,counter:user?.total_referrals??0,paid:h.native.prepare('SELECT reward_paid FROM referrals').get().reward_paid,ledger:h.native.prepare('SELECT COUNT(*) n FROM gem_transactions').get().n}
}
test('reward credit, claim, ledger and counter commit exactly once',async t=>{
 const h=setup(t);assert.equal((await h.reward()).status,'applied');assert.equal((await h.reward()).status,'already_paid')
 assert.deepEqual(snapshot(h),{bonus:15,counter:1,paid:1,ledger:1})
})
for(const column of ['bonus_gems','total_referrals'])test(column+' failure rolls back complete reward and retry is safe',async t=>{
 const h=setup(t);h.native.exec("CREATE TRIGGER fail_credit BEFORE UPDATE OF "+column+" ON users BEGIN SELECT RAISE(ABORT,'synthetic failure');END")
 await assert.rejects(h.reward(),/synthetic failure/);assert.deepEqual(snapshot(h),{bonus:0,counter:0,paid:0,ledger:0})
 h.native.exec('DROP TRIGGER fail_credit');assert.equal((await h.reward()).status,'applied')
 assert.deepEqual(snapshot(h),{bonus:15,counter:1,paid:1,ledger:1})
})
test('ledger failure rolls back claim, credit and counter',async t=>{
 const h=setup(t);h.native.exec("CREATE TRIGGER fail_ledger BEFORE INSERT ON gem_transactions BEGIN SELECT RAISE(ABORT,'synthetic ledger');END")
 await assert.rejects(h.reward(),/synthetic ledger/);assert.deepEqual(snapshot(h),{bonus:0,counter:0,paid:0,ledger:0})
 h.native.exec('DROP TRIGGER fail_ledger');assert.equal((await h.reward()).status,'applied')
})
test('referrer missing is review-required without claiming or fabricating credits',async t=>{
 const h=setup(t);h.native.exec("DELETE FROM users WHERE telegram_id='other'")
 assert.equal((await h.reward()).status,'review_required');assert.deepEqual(snapshot(h),{bonus:0,counter:0,paid:0,ledger:0})
})
test('historical paid flag prevents economic or counter repair',async t=>{
 const h=setup(t);h.native.exec('UPDATE referrals SET reward_paid=1')
 assert.equal((await h.reward()).status,'already_paid');assert.deepEqual(snapshot(h),{bonus:0,counter:0,paid:1,ledger:0})
})
