'use strict'
// Local synthetic SQL and the ordinary production processor; no network/.env.
const {test}=require('node:test'), assert=require('node:assert/strict')
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm'), ts=require('typescript')
const root=path.resolve(__dirname,'..')
const fixture={exports:{}}
const source=fs.readFileSync(path.join(__dirname,'stars-inbox.test.cjs'),'utf8')
vm.runInNewContext(source.slice(0,source.indexOf("test('H5 concurrent"))+
 '\nmodule.exports={setup,loadDbQueries,GEMS_PLAN,MESSAGES_PLAN,HYBRID_PLAN,routeFixture};',
 {require,module:fixture,__dirname,process,console,Buffer,setTimeout})
const {setup,loadDbQueries,GEMS_PLAN,MESSAGES_PLAN,HYBRID_PLAN,routeFixture}=fixture.exports
const recoveryCode=ts.transpileModule(fs.readFileSync(path.join(root,'lib/stars-payment-recovery.ts'),'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
function load(db,lib,env={GEM_PROCESSOR_SECRET:'synthetic-secret',TELEGRAM_BOT_TOKEN:'999:synthetic'}){
 const h=routeFixture.exports.harness(lib), actual=h.load('app/api/bot/gem-payments/route.ts')
 const processor=async req=>{
  const result=await actual.POST(req)
  return new Response(JSON.stringify(result.body),{status:result.status})
 }
 const exports={}
 vm.runInNewContext(recoveryCode,{exports,Request,Date,setTimeout,clearTimeout,process:{env},
  require(id){
   if(id==='../app/api/bot/gem-payments/route')return {POST:processor}
   if(id==='./gem-payments')return h.load('lib/gem-payments.ts')
   throw Error('Unexpected import '+id)
  }})
 return {run:options=>exports.runStarsPaymentRecovery(db,'999',options),processor}
}
async function prepare(t,plan=GEMS_PLAN){
 const f=await setup(t)
 if(plan.stars_amount!==f.facts.total_amount){
  await f.db.execute('DELETE FROM stars_payment_inbox')
  f.facts.total_amount=plan.stars_amount
  await f.db.execute({sql:`INSERT INTO stars_payment_inbox
   (bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount) VALUES ('999',?,?,?,?,?)`,
   args:[f.facts.telegram_charge_id,f.facts.telegram_id,f.facts.invoice_payload,'XTR',plan.stars_amount]})
 }
 await f.lib.createStarsInvoice({invoice_payload:f.facts.invoice_payload,bot_id:'999',telegram_id:'123',package_index:0,plan})
 return {...f,...load(f.db,f.lib)}
}
const row=async db=>(await db.execute('SELECT * FROM stars_payment_inbox')).rows[0]
const count=async(db,table)=>(await db.execute('SELECT count(*) n FROM '+table)).rows[0].n
const gems=async db=>(await db.execute("SELECT gems FROM users WHERE telegram_id='123'")).rows[0].gems
const due=async db=>db.execute("UPDATE stars_payment_inbox SET next_attempt_at=datetime('now','-1 second')")

test('pending authenticated capture with null plan uses immutable invoice and credits once',async t=>{
 const f=await prepare(t)
 assert.equal((await row(f.db)).plan_json,null)
 const r=await f.run()
 assert.equal(r.applied,1)
 assert.equal(await gems(f.db),315)
 assert.equal(await count(f.db,'star_purchases'),1)
 assert.equal(await count(f.db,'gem_transactions'),1)
 assert.equal((await row(f.db)).status,'applied')
 assert.equal((await f.run()).processed,0)
})

test('uncertain receipt recovers through the same ordinary processor',async t=>{
 const f=await prepare(t)
 await f.db.execute("UPDATE stars_payment_inbox SET status='uncertain'")
 assert.equal((await f.run()).applied,1)
 assert.equal(await gems(f.db),315)
})

test('proven historical gems duplicate closes receipt without another delivery',async t=>{
 const f=await prepare(t)
 await f.db.execute("INSERT INTO star_purchases(telegram_id,telegram_charge_id,stars_amount,gems_amount,payment_method,status) VALUES('123','charge',150,315,'gems','applied')")
 await f.db.execute("INSERT INTO gem_transactions(telegram_id,amount,transaction_type,charge_id) VALUES('123',315,'purchase','charge')")
 assert.equal((await f.run()).duplicate,1)
 assert.equal(await gems(f.db),0)
 assert.equal(await count(f.db,'gem_transactions'),1)
 assert.equal((await row(f.db)).status,'applied')
})

test('successful SQL commit then lost response never restores pending or duplicates ledger',async t=>{
 const f=await prepare(t)
 const r=await f.run({processor:async req=>{await f.processor(req);throw Error('synthetic lost reply')}})
 assert.equal(r.errors,1)
 assert.equal((await row(f.db)).status,'applied')
 assert.equal((await row(f.db)).next_attempt_at,null)
 assert.equal((await f.run()).processed,0)
 assert.equal(await count(f.db,'gem_transactions'),1)
 assert.equal(await gems(f.db),315)
})

test('processor unavailable schedules backoff then recovers the identical receipt',async t=>{
 const f=await prepare(t)
 const r=await f.run({processor:async()=>new Response('{"status":"error"}',{status:503})})
 assert.equal(r.deferred,1)
 const before=await row(f.db)
 assert.equal(before.status,'pending');assert.equal(before.attempt_count,1)
 assert.equal(before.last_error_code,'recovery_processor_unconfirmed')
 assert.equal((await f.run()).processed,0)
 await due(f.db)
 assert.equal((await f.run()).applied,1)
 assert.equal(await count(f.db,'star_purchases'),1)
})

test('timeout retains lease while late processor finishes, second connection cannot dispatch',async t=>{
 const f=await prepare(t), other=f.open(), next=load(other,loadDbQueries(other).lib)
 let release,finished
 const gate=new Promise(resolve=>{release=resolve})
 const r=await f.run({itemTimeoutMs:15,processor:req=>{
  finished=(async()=>{await gate;return f.processor(req)})()
  return finished
 }})
 assert.equal(r.deferred,1)
 assert.equal((await row(f.db)).last_error_code,'recovery_timeout')
 assert.equal((await next.run()).processed,0)
 release();await finished
 assert.equal((await row(f.db)).status,'applied')
 assert.equal(await count(f.db,'star_purchases'),1)
})

test('two independently connected sweepers dispatch one processor under the SQL lease',async t=>{
 const f=await prepare(t), next=load(f.open(),f.lib)
 let entered,release
 const ready=new Promise(resolve=>{entered=resolve}), gate=new Promise(resolve=>{release=resolve})
 let calls=0
 const first=f.run({processor:async req=>{calls++;entered();await gate;return f.processor(req)}})
 await ready
 assert.equal((await next.run()).processed,0)
 release();assert.equal((await first).applied,1)
 assert.equal(calls,1);assert.equal(await count(f.db,'gem_transactions'),1)
})

for(const [name,change] of [
 ['review_required',"status='review_required'"],['identity_conflict','identity_conflict=1'],
 ['another bot',"status='pending'"],['future lease',"next_attempt_at=datetime('now','+1 hour')"]]){
 test('excluded '+name+' never reaches ordinary processor',async t=>{
  const f=await prepare(t)
  if(name==='another bot'){
   // Identity fields are immutable; use a second synthetic receipt for another bot.
   await f.db.execute('DELETE FROM stars_payment_inbox')
   await f.db.execute("INSERT INTO stars_payment_inbox(bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount) VALUES('888','charge','123','legacy','XTR',150)")
  }else await f.db.execute('UPDATE stars_payment_inbox SET '+change)
  assert.equal((await f.run({processor:()=>assert.fail('must remain excluded')})).processed,0)
  assert.equal(await count(f.db,'star_purchases'),0)
 })
}

test('first-time purchase ineligible remains review without credit or invoice consumption',async t=>{
 const f=await prepare(t,{...GEMS_PLAN,first_time_only:true})
 await f.db.execute("INSERT INTO subscriptions(telegram_id) VALUES('123')")
 assert.equal((await f.run()).review_required,1)
 assert.equal((await row(f.db)).status,'review_required')
 assert.equal(await count(f.db,'gem_transactions'),0)
 assert.equal((await f.lib.getStarsInvoice(f.facts.invoice_payload)).consuming_charge_id,null)
})

test('missing invoice is recorded for review and cannot dispatch',async t=>{
 const f=await setup(t), service=load(f.db,f.lib)
 assert.equal((await service.run({processor:()=>assert.fail('invalid snapshot')})).review_required,1)
 assert.equal((await row(f.db)).last_error_code,'recovery_invoice_invalid')
 assert.equal(await gems(f.db),0)
})

test('stale worker cannot overwrite another attempt lease or error metadata',async t=>{
 const f=await prepare(t)
 await f.run({processor:async()=>{
  await f.db.execute("UPDATE stars_payment_inbox SET attempt_count=attempt_count+1,next_attempt_at=datetime('now','+1 hour'),last_error_code='new_owner'")
  return new Response('{"status":"error"}',{status:503})
 }})
 const saved=await row(f.db)
 assert.equal(saved.attempt_count,2);assert.equal(saved.last_error_code,'new_owner')
 assert.ok(saved.next_attempt_at)
 assert.equal(await count(f.db,'star_purchases'),0)
})

test('global budget exhausted during SQL prevents processor dispatch',async t=>{
 const f=await prepare(t)
 const slow={execute:async input=>{
  const result=await f.db.execute(input)
  if(input.sql.includes('SELECT * FROM stars_payment_inbox'))await new Promise(r=>setTimeout(r,20))
  return result
 }}
 const service=load(slow,f.lib)
 assert.equal((await service.run({budgetMs:10,processor:()=>assert.fail('deadline exceeded')})).truncated,true)
 assert.equal(await count(f.db,'star_purchases'),0)
})

test('repeated transient failures retain automatic recovery with capped persistent backoff',async t=>{
 const f=await prepare(t)
 await f.db.execute('UPDATE stars_payment_inbox SET attempt_count=8')
 let calls=0
 const result=await f.run({processor:async()=>{calls++;return new Response('{"status":"error"}',{status:503})}})
 assert.equal(result.deferred,1);assert.equal(result.review_required,0);assert.equal(calls,1)
 const saved=await row(f.db)
 assert.equal(saved.status,'pending');assert.equal(saved.attempt_count,9)
 assert.equal(saved.last_error_code,'recovery_processor_unconfirmed')
 const wait=(await f.db.execute("SELECT strftime('%s',next_attempt_at)-strftime('%s','now') seconds FROM stars_payment_inbox")).rows[0].seconds
 assert.ok(wait>=3598 && wait<=3600)
 assert.equal((await f.run({processor:()=>assert.fail('not due')})).processed,0)
 assert.equal(await gems(f.db),0)
 await due(f.db)
 assert.equal((await f.run()).applied,1)
 assert.equal(await count(f.db,'gem_transactions'),1)
})

test('missing schema and invalid backend configuration fail closed',async t=>{
 const f=await prepare(t)
 let calls=0
 const absent=load({execute:async()=>{calls++;throw Error('no such table')}},f.lib)
 await assert.rejects(absent.run(),/no such table/)
 assert.equal(calls,1)
 const disabled=load(f.db,f.lib,{})
 await assert.rejects(disabled.run(),/not_configured/)
 await assert.rejects(f.run({limit:11}),/invalid_stars_recovery_options/)
 assert.equal(await count(f.db,'gem_transactions'),0)
})


for(const plan of [MESSAGES_PLAN,HYBRID_PLAN]){
 test(plan.type+': ordinary recovery preserves message delivery and ledger cardinality',async t=>{
  const f=await prepare(t,plan)
  assert.equal((await f.run()).applied,1)
  const user=(await f.db.execute("SELECT gems,bonus_gems FROM users WHERE telegram_id='123'")).rows[0]
  assert.equal(user.gems,plan.credit_gems);assert.equal(user.bonus_gems,plan.credit_messages)
  assert.equal(await count(f.db,'gem_transactions'),plan.requiresLedger?1:0)
  assert.equal((await f.run()).processed,0)
 })
}

test('real core commit acknowledgement lost is recovered from persisted applied receipt',async t=>{
 const f=await prepare(t)
 const wrapped={execute:x=>f.db.execute(x),transaction:async mode=>{
  const tx=await f.db.transaction(mode)
  return {execute:x=>tx.execute(x),rollback:()=>tx.rollback(),close:()=>tx.close(),
   commit:async()=>{await tx.commit();throw Error('synthetic commit acknowledgement lost')}}
 }}
 const service=load(f.db,loadDbQueries(wrapped).lib)
 const result=await service.run()
 assert.equal(result.applied,1)
 assert.equal((await row(f.db)).status,'applied')
 assert.equal((await row(f.db)).next_attempt_at,null)
 assert.equal(await count(f.db,'star_purchases'),1)
 assert.equal(await count(f.db,'gem_transactions'),1)
 assert.equal((await f.run()).processed,0)
})


test('expired lease without a successor prevents a timed-out worker metadata update',async t=>{
 const f=await prepare(t)
 let expiredFinish=0
 const clocked={execute:async input=>{
  // Advance only the SQL clock at completion; leave the exact claimed lease and
  // attempt unchanged, proving expiry itself fences the original owner.
  if(input.sql.includes('last_error_code = ?')){
   expiredFinish++
   input={...input,sql:input.sql.replaceAll('CURRENT_TIMESTAMP',"datetime('now','+121 seconds')")}
  }
  return f.db.execute(input)
 }}
 const service=load(clocked,f.lib)
 assert.equal((await service.run({itemTimeoutMs:10,processor:()=>new Promise(()=>{})})).deferred,1)
 assert.equal(expiredFinish,1)
 const saved=await row(f.db)
 assert.equal(saved.attempt_count,1)
 assert.equal(saved.status,'pending')
 assert.equal(saved.last_error_code,null)
 assert.ok(saved.next_attempt_at)
})
