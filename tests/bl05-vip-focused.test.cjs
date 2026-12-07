const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs')
const {room,compile}=require('./helpers/photo-rights-harness.cjs')
const OWNER='123456789',BOT='999'
function fixture(t){
 const h=room(t)
 h.native.exec("ALTER TABLE subscriptions ADD COLUMN plan TEXT;ALTER TABLE subscriptions ADD COLUMN stars_paid INTEGER;ALTER TABLE subscriptions ADD COLUMN telegram_charge_id TEXT;ALTER TABLE subscriptions ADD COLUMN started_at TEXT;ALTER TABLE subscriptions ADD COLUMN cancelled_at TEXT;INSERT INTO users(telegram_id,gems)VALUES('123456789',10)")
 h.native.exec(fs.readFileSync('migrations/001_vip_payment_records.sql','utf8'))
 const core=compile('lib/vip-payments.ts'),checkout=compile('lib/vip-checkout.ts',{'./vip-payments':core})
 const lib=require('./ton-gem-integration.test.cjs').economicFixture().loadDbQueries(h.db).lib
 async function seed(n,{method='stars',receipt=false}={}){
  const reference=method==='stars'?'vip_sub_weekly_'+OWNER+'_'+n:'VIP_weekly_'+OWNER+'_'+n
  const units=method==='stars'?250:2000000
  h.native.prepare('INSERT INTO vip_invoices(reference,telegram_id,payment_method,plan,days,expected_amount_units,currency)VALUES(?,?,?,?,?,?,?)').run(reference,OWNER,method,'weekly',7,units,method==='stars'?'XTR':'USDT')
  if(receipt){h.native.prepare("INSERT INTO vip_payment_inbox(bot_id,telegram_charge_id,invoice_reference,telegram_id,currency,paid_amount_units)VALUES(?,?,?,?,?,?)").run(BOT,'charge-'+n,reference,OWNER,'XTR',250)}
  const facts={bot_id:BOT,telegram_id:OWNER,invoice_payload:reference,currency:'XTR',total_amount:250}
  const input=method==='stars'?{method:'stars',inboxId:receipt?Number(h.native.prepare('SELECT id FROM vip_payment_inbox WHERE invoice_reference=?').get(reference).id):0}:{method:'crypto',reference,telegramId:OWNER,plan:'weekly',currency:'USDT',paidAmountUnits:units,paymentScope:'ton:synthetic',providerPaymentId:'transfer-'+n}
  return{reference,facts,input}
 }
 return{...h,core,checkout,lib,seed}
}
test('new cancellation is idempotent and preserves access and exact expiry',async t=>{
 const h=fixture(t)
 h.native.exec("INSERT INTO subscriptions(id,telegram_id,plan,stars_paid,telegram_charge_id,expires_at,status)VALUES(1,'123456789','weekly',250,'old','2099-01-01 00:00:00','active')")
 assert.equal(await h.lib.cancelActiveSubscription(OWNER),true)
 const first={...h.native.prepare('SELECT * FROM subscriptions WHERE id=1').get()}
 assert.equal(first.status,'active');assert.ok(first.cancelled_at);assert.equal(first.expires_at,'2099-01-01 00:00:00')
 assert.equal(await h.lib.cancelActiveSubscription(OWNER),true)
 assert.deepEqual({...h.native.prepare('SELECT * FROM subscriptions WHERE id=1').get()},first)
 assert.ok(await h.lib.getActiveSubscription(OWNER))
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_processed_payments').get().n,0)
})
test('explicit Stars and TON purchases after new cancellation preserve paid days and historical marker',async t=>{
 const h=fixture(t)
 h.native.exec("INSERT INTO subscriptions(id,telegram_id,plan,telegram_charge_id,expires_at,status)VALUES(1,'123456789','weekly','old','2099-01-01 00:00:00','active')")
 await h.lib.cancelActiveSubscription(OWNER)
 const marker=h.native.prepare('SELECT cancelled_at FROM subscriptions WHERE id=1').get().cancelled_at
 const stars=await h.seed('stars',{receipt:true}),crypto=await h.seed('ton',{method:'crypto'})
 assert.equal((await h.core.applyVipPayment(h.db,stars.input)).expiresAt,'2099-01-08 00:00:00')
 assert.equal((await h.core.applyVipPayment(h.db,crypto.input)).expiresAt,'2099-01-15 00:00:00')
 assert.equal(h.native.prepare('SELECT cancelled_at FROM subscriptions WHERE id=1').get().cancelled_at,marker)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_processed_payments').get().n,2)
 assert.equal(h.native.prepare('SELECT gems FROM users WHERE telegram_id=?').get(OWNER).gems,10)
})
test('expired access is not renewed by cancelling or retried cancellation',async t=>{
 const h=fixture(t)
 h.native.exec("INSERT INTO subscriptions(id,telegram_id,expires_at,status)VALUES(1,'123456789','2000-01-01 00:00:00','active')")
 assert.equal(await h.lib.cancelActiveSubscription(OWNER),false);assert.equal(await h.lib.getActiveSubscription(OWNER),null)
 assert.equal(h.native.prepare('SELECT cancelled_at FROM subscriptions').get().cancelled_at,null)
})
for(const expiry of ['2099-01-01 00:00:00','invalid-date'])test('historical cancelled '+expiry+' requires review and is never restored',async t=>{
 const h=fixture(t);h.native.prepare("INSERT INTO subscriptions(id,telegram_id,plan,expires_at,status,cancelled_at)VALUES(1,?,'weekly',?,'cancelled','old-marker')").run(OWNER,expiry)
 const invoice=await h.seed('history',{receipt:true}),before={...h.native.prepare('SELECT * FROM subscriptions WHERE id=1').get()}
 assert.equal((await h.checkout.validateVipStarsCheckout(h.db,BOT,invoice.facts)).ok,false)
 const result=await h.core.applyVipPayment(h.db,invoice.input)
 assert.equal(result.status,'review_required');assert.equal(result.reason,'historical_cancellation_review')
 assert.deepEqual({...h.native.prepare('SELECT * FROM subscriptions WHERE id=1').get()},before)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_processed_payments').get().n,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM subscriptions').get().n,1)
})
test('expired historical cancellation does not donate days or block a legitimate new purchase',async t=>{
 const h=fixture(t)
 h.native.exec("INSERT INTO subscriptions(id,telegram_id,expires_at,status)VALUES(1,'123456789','2000-01-01 00:00:00','cancelled')")
 const invoice=await h.seed('new',{receipt:true});assert.equal((await h.core.applyVipPayment(h.db,invoice.input)).status,'applied')
 assert.equal(h.native.prepare('SELECT status FROM subscriptions WHERE id=1').get().status,'cancelled')
})
test('replay remains credited but does not falsely claim active access after legacy cancellation',async t=>{
 const h=fixture(t),invoice=await h.seed('replay',{receipt:true})
 await h.core.applyVipPayment(h.db,invoice.input)
 h.native.exec("UPDATE subscriptions SET status='cancelled'")
 const replay=await h.core.applyVipPayment(h.db,invoice.input)
 assert.equal(replay.status,'already_applied')
 const service=compile('lib/vip-subscription.ts',{'./vip-payments':h.core,'./ton-vip-verifier':{},'./vip-ton-discovery':{}})
 const found=await service.findCreditedVip(h.db,invoice.reference,OWNER)
 assert.equal(found.status,'cancelled');assert.equal(found.access_active,0)
 assert.equal(await service.findCreditedVip(h.db,invoice.reference,'other'),undefined)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_processed_payments').get().n,1)
})
test('precheckout binds owner, bot, currency, exact persisted price and unconsumed invoice',async t=>{
 const h=fixture(t),invoice=await h.seed('checkout')
 assert.equal((await h.checkout.validateVipStarsCheckout(h.db,BOT,invoice.facts)).ok,true)
 for(const change of [{bot_id:'888'},{telegram_id:'987'},{currency:'USD'},{total_amount:1},{total_amount:250.5},{total_amount:NaN},{invoice_payload:'vip_sub_weekly_123456789_unknown'}]){
  assert.equal((await h.checkout.validateVipStarsCheckout(h.db,BOT,{...invoice.facts,...change})).ok,false,JSON.stringify(change))
 }
 h.native.prepare("INSERT INTO vip_payment_inbox(bot_id,telegram_charge_id,invoice_reference,telegram_id,currency,paid_amount_units)VALUES(?,?,?,?,?,?)").run(BOT,'paid',invoice.reference,OWNER,'XTR',250)
 assert.equal((await h.checkout.validateVipStarsCheckout(h.db,BOT,invoice.facts)).reason,'invoice_payment_pending_or_review')
 await h.core.applyVipPayment(h.db,{method:'stars',inboxId:1})
 assert.equal((await h.checkout.validateVipStarsCheckout(h.db,BOT,invoice.facts)).reason,'invoice_already_applied')
})
test('precheckout database failure is never permission and private endpoint authenticates first',async()=>{
 await assert.rejects(compile('lib/vip-checkout.ts',{'./vip-payments':compile('lib/vip-payments.ts')}).validateVipStarsCheckout({execute:async()=>{throw Error('database offline')}},BOT,{bot_id:BOT,telegram_id:OWNER,invoice_payload:'vip_sub_weekly_'+OWNER+'_one',currency:'XTR',total_amount:250}),/database offline/)
 let reads=0
 const worker=compile('lib/vip-inbox.ts',{'crypto':require('crypto'),'./vip-payments':{}})
 const endpoint=compile('app/api/bot/vip-checkout/route.ts',{'@/lib/vip-inbox':worker,'@/lib/vip-checkout':{validateVipStarsCheckout:async()=>{reads++;return{ok:true}}},'@/lib/turso':{db:{}},'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}},{VIP_PROCESSOR_SECRET:'synthetic',TELEGRAM_BOT_TOKEN:'999:synthetic'})
 assert.equal((await endpoint.POST(new Request('https://local.invalid/vip-checkout',{method:'POST',headers:{Authorization:'Bearer wrong'},body:'{}'}))).status,401)
 assert.equal(reads,0)
 assert.equal((await endpoint.POST(new Request('https://local.invalid/vip-checkout',{method:'POST',headers:{Authorization:'Bearer synthetic'},body:'{}'}))).status,200)
 assert.equal(reads,1)
})
test('historical cancellation blocks issuing new payment instructions without DB writes/provider calls',async t=>{
 const h=fixture(t)
 h.native.exec("INSERT INTO subscriptions(id,telegram_id,expires_at,status)VALUES(1,'123456789','2099-01-01 00:00:00','cancelled')")
 const endpoint=compile('app/api/subscription/route.ts',{'@/lib/digital-purchase-policy':{TON_DIGITAL_PURCHASES_ENABLED:true},'crypto':require('crypto'),'@/lib/vip-payments':h.core,'@/lib/vip-subscription':{},'@/lib/db-queries':{ensureUser:async()=>({})},'@/lib/turso':{db:h.db},'@/lib/constants':{VIP_PLANS:[],usdtToUnits:()=>{throw Error('should not prepare')}},'@/lib/vip-availability':{VIP_PURCHASES_ENABLED:true},'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}})
 for(const action of ['create_invoice','create_crypto_invoice']){
  const r=await endpoint.POST(new Request('https://local.invalid/sub',{method:'POST',headers:{'x-telegram-id-validated':OWNER},body:JSON.stringify({action,plan:'weekly'})}))
  assert.equal(r.status,409);assert.equal((await r.json()).review_required,true)
 }
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_invoices').get().n,0)
})
