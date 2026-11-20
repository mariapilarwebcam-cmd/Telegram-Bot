const {test}=require('node:test')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {Worker}=require('node:worker_threads')
const {setup,routes,loader,OWNER,chain}=require('./helpers/crypto-invoice-harness.cjs')
const ISSUE='app/api/create-crypto-invoice/route.ts',CONFIRM='app/api/check-crypto-payment/route.ts',TRANSFER='app/api/ton-pay/create-transfer/route.ts'
const unavailable=()=>{throw Error('Provider must not be called')}
async function race(t,h,items){
 const barrier=new SharedArrayBuffer(4),control=new Int32Array(barrier),workers=[]
 let ready=0
 t.after(async()=>{await Promise.all(workers.map(w=>w.terminate()))})
 const run=item=>new Promise((resolve,reject)=>{
  let result
  const w=new Worker(path.join(__dirname,'fixtures/crypto-invoice-race.cjs'),{workerData:{file:h.file,barrier,...item}})
  workers.push(w);w.on('error',reject)
  w.on('message',m=>{if(m.ready&&++ready===items.length){Atomics.store(control,0,1);Atomics.notify(control,0,items.length)}if(m.result)result=m.result})
  w.on('exit',code=>code!==0?reject(Error('Worker exited '+code)):result?resolve(result):reject(Error('Missing race result')))
 })
 return Promise.all(items.map(run))
}

test('snapshot survives changed/removed catalogue and recipient config on issuance replay',async t=>{
 const h=await setup(t),id='stable-request-0000001'
 const first=await h.issue('gems',1,id)
 const changed={CRYPTO_PACKAGES:[],MESSAGE_PACKAGES:[],HYBRID_PACKAGES:[]}
 const again=await h.issue('gems',1,id,{catalog:changed,env:{TON_RECIPIENT_WALLET:chain.addr(9).toRawString()}})
 assert.deepEqual(JSON.parse(JSON.stringify(again)),JSON.parse(JSON.stringify(first)))
 assert.equal(await h.count('crypto_invoices'),1)
 const conflict=await h.issue('messages',0,id)
 assert.equal(conflict.status,409)
})
test('same issuance request concurrent returns one immutable invoice', {timeout:20000},async t=>{
 const h=await setup(t)
 const input={package_type:'gems',package_id:1,request_id:'concurrent-issue-request-0001'}
 const results=await race(t,h,[{kind:'issue',input},{kind:'issue',input}])
 assert.ok(results.every(r=>r.status===200),JSON.stringify(results))
 assert.equal(results[0].body.payment_data.reference,results[1].body.payment_data.reference)
 assert.equal(await h.count('crypto_invoices'),1)
})
test('new schema absent: no instructions, no receipt or economic changes',async t=>{
 const h=await setup(t,{migration:false})
 const r=await h.issue()
 assert.equal(r.status,503);assert.equal(r.body.payment_data,undefined)
 assert.equal(await h.count('star_purchases'),0)
 const reference='TABOO_'+OWNER+'_gems_1_'+'b'.repeat(32)
 const transfer=await routes(h.lib).post(TRANSFER,{reference,senderAddr:chain.sender.toRawString()})
 assert.ok(transfer.status>=400);assert.equal(transfer.body.payload,undefined)
})
test('immutable terms and receipt facts reject modification; no history backfill',async t=>{
 const h=await setup(t),inv=await h.invoice()
 await assert.rejects(h.db.execute({sql:"UPDATE crypto_invoices SET expected_amount_units=1 WHERE reference=?",args:[inv.reference]}),/immutable/)
 await assert.rejects(h.db.execute({sql:"DELETE FROM crypto_invoices WHERE reference=?",args:[inv.reference]}),/immutable/)
 const receipt=await h.observed(inv)
 await assert.rejects(h.db.execute({sql:"UPDATE crypto_payment_receipts SET paid_amount_units=1 WHERE payment_id=?",args:[receipt.payment_id]}),/immutable/)
 assert.equal(await h.count('star_purchases'),0)
 assert.deepEqual(await h.balance(),{gems:10,purchased_gems:4,bonus_gems:7})
})
test('confirmation uses snapshot after catalogue removal, replay works without TonAPI',async t=>{
 const h=await setup(t),inv=await h.invoice()
 const result=await h.pay(inv,{catalog:{CRYPTO_PACKAGES:[],MESSAGE_PACKAGES:[],HYBRID_PACKAGES:[]}})
 assert.equal(result.body.status,'paid')
 const saved=JSON.parse(inv.plan_json)
 assert.equal(result.body.gems_added,saved.credit_gems)
 const replay=await h.pay(inv,{fetch:unavailable})
 assert.equal(replay.body.already,true)
 assert.equal(await h.count('star_purchases'),1)
 assert.equal((await h.lib.getCryptoInvoice(inv.reference,OWNER)).consuming_payment_id!==null,true)
})
test('two paid first-purchase invoices: first credit wins, loser keeps receipt and permanent review',async t=>{
 const h=await setup(t),a=await h.invoice('gems',0),b=await h.invoice('gems',0)
 assert.equal((await h.pay(a)).body.status,'paid')
 const loser=await h.pay(b)
 assert.equal(loser.body.reason,'crypto_first_purchase_ineligible');assert.equal(loser.body.review_required,true)
 const receipt=(await h.lib.getCryptoReceipts(b.reference,OWNER))[0]
 assert.equal(receipt.status,'review_required');assert.ok(receipt.provider_payment_id)
 assert.equal((await h.lib.getCryptoInvoice(b.reference,OWNER)).consuming_payment_id,null)
 assert.equal((await h.pay(b,{fetch:unavailable})).body.reason,'crypto_first_purchase_ineligible')
 assert.equal(await h.count('star_purchases'),1)
})
test('two first-purchase TON receipts contend in independent worker connections',{timeout:20000},async t=>{
 const h=await setup(t),a=await h.invoice('gems',0),b=await h.invoice('gems',0)
 await h.observed(a);await h.observed(b)
 const result=await race(t,h,[{reference:a.reference},{reference:b.reference}])
 assert.equal(result.filter(r=>r.body.status==='paid').length,1,JSON.stringify(result))
 assert.equal(result.filter(r=>r.body.reason==='crypto_first_purchase_ineligible').length,1,JSON.stringify(result))
 assert.equal(await h.count('star_purchases'),1)
 assert.equal((await h.db.execute("SELECT COUNT(*) n FROM crypto_payment_receipts WHERE status='review_required'")).rows[0].n,1)
})
test('TON and Stars exclusive invoices share transaction-level first purchase eligibility',{timeout:20000},async t=>{
 const h=await setup(t),inv=await h.invoice('gems',0);await h.observed(inv)
 const constants=loader()('lib/constants.ts'),payments=loader({'./constants':constants})('lib/gem-payments.ts')
 const plan=payments.resolveStarPurchase({invoice_payload:'gem_purchase_0',currency:'XTR',total_amount:constants.STAR_PACKAGES[0].stars}).plan
 const payload='stars_v1_'+'c'.repeat(32),facts={telegram_id:OWNER,telegram_charge_id:'synthetic-stars-race',invoice_payload:payload,currency:'XTR',total_amount:plan.stars_amount}
 await h.lib.createStarsInvoice({invoice_payload:payload,bot_id:'999',telegram_id:OWNER,package_index:0,plan})
 await h.db.execute({sql:"INSERT INTO stars_payment_inbox(bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount) VALUES('999',?,?,?,?,?)",args:[facts.telegram_charge_id,OWNER,payload,'XTR',plan.stars_amount]})
 const receipt=await h.lib.prepareStarsReceipt('999',facts,plan)
 const input={...facts,plan,is_first_purchase:true,stars_receipt:receipt}
 const result=await race(t,h,[{reference:inv.reference},{kind:'stars',input}])
 const tonPaid=result[0].body.status==='paid',starsPaid=result[1].status==='applied'
 assert.equal(Number(tonPaid)+Number(starsPaid),1,JSON.stringify(result))
 assert.equal(await h.count('star_purchases'),1)
 if(!tonPaid)assert.equal(result[0].body.reason,'crypto_first_purchase_ineligible')
 else assert.equal(result[1].reason,'stars_first_purchase_ineligible')
})
test('prior VIP or ordinary purchase prevents new first-only issuance',async t=>{
 const h=await setup(t)
 await h.db.execute("INSERT INTO subscriptions(telegram_id,plan,status) VALUES('123456789','weekly','cancelled')")
 const r=await h.issue('gems',0)
 assert.equal(r.status,409);assert.equal(r.body.payment_data,undefined)
 assert.equal(await h.count('crypto_invoices'),0)
})
test('paid invoice that loses eligibility after VIP is kept for review, no conversion',async t=>{
 const h=await setup(t),inv=await h.invoice('gems',0)
 await h.db.execute("INSERT INTO subscriptions(telegram_id,plan,status) VALUES('123456789','weekly','active')")
 const result=await h.pay(inv)
 assert.equal(result.body.reason,'crypto_first_purchase_ineligible')
 assert.deepEqual(await h.balance(),{gems:10,purchased_gems:4,bonus_gems:7})
 assert.equal(await h.count('crypto_payment_receipts'),1)
})
test('credit rollback preserves verified receipt; retry works without provider and credits once',async t=>{
 const h=await setup(t),inv=await h.invoice()
 await h.db.executeMultiple("CREATE TRIGGER synthetic_fail BEFORE UPDATE OF gems ON users BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;")
 assert.equal((await h.pay(inv)).body.reason,'credit_failed')
 assert.equal(await h.count('star_purchases'),0)
 assert.equal((await h.lib.getCryptoReceipts(inv.reference,OWNER))[0].status,'verified')
 await h.db.executeMultiple('DROP TRIGGER synthetic_fail;')
 assert.equal((await h.pay(inv,{fetch:unavailable})).body.status,'paid')
 assert.equal((await h.pay(inv,{fetch:unavailable})).body.already,true)
})
test('binding failure rolls back resources, ledger and receipt closure',async t=>{
 const h=await setup(t),inv=await h.invoice()
 await h.db.executeMultiple("CREATE TRIGGER synthetic_bind BEFORE UPDATE OF consuming_payment_id ON crypto_invoices BEGIN SELECT RAISE(ABORT,'synthetic bind'); END;")
 assert.equal((await h.pay(inv)).body.reason,'credit_failed')
 assert.equal(await h.count('star_purchases'),0);assert.equal(await h.count('gem_transactions'),0)
 assert.equal((await h.lib.getCryptoReceipts(inv.reference,OWNER))[0].status,'verified')
 assert.equal((await h.lib.getCryptoInvoice(inv.reference,OWNER)).consuming_payment_id,null)
})
test('legacy pending references require durable review without catalogue or TonAPI',async t=>{
 const h=await setup(t),ref='TABOO_'+OWNER+'_gems_0_1700000000000'
 const r=await routes(h.lib,{fetch:unavailable}).post(CONFIRM,{reference:ref})
 assert.equal(r.body.reason,'legacy_invoice_terms_missing');assert.equal(r.body.review_required,true)
 assert.equal(await h.count('crypto_invoice_reviews'),1)
 assert.equal(await h.count('crypto_invoices'),0);assert.equal(await h.count('star_purchases'),0)
})
test('legacy already applied replays from economic evidence with017 absent',async t=>{
 const h=await setup(t,{migration:false}),ref='TABOO_'+OWNER+'_gems_99_1700000000000'
 const plan={rail:'crypto',type:'gems',stars_amount:0,gems_amount:321,credit_gems:321,credit_messages:0,
   payment_method:'crypto',requiresLedger:true,ledger:{amount:321,type:'crypto_purchase',description:'synthetic historical'}}
 await h.lib.applyGemPurchaseAtomic({telegram_id:OWNER,telegram_charge_id:ref,is_first_purchase:false,plan})
 const result=await routes(h.lib,{fetch:unavailable}).post(CONFIRM,{reference:ref})
 assert.equal(result.body.already,true)
 assert.equal(await h.count('star_purchases'),1)
})
test('legacy incomplete ledger or review marker never implies another credit',async t=>{
 const h=await setup(t),ref='TABOO_'+OWNER+'_messages_0_1700000000000'
 await h.db.execute({sql:"INSERT INTO star_purchases(telegram_id,stars_amount,gems_amount,is_first_purchase,telegram_charge_id,payment_method,status) VALUES(?,0,0,0,?,'crypto_messages','applied')",args:[OWNER,ref]})
 const r=await routes(h.lib,{fetch:unavailable}).post(CONFIRM,{reference:ref})
 assert.equal(r.body.reason,'legacy_purchase_unproven')
 assert.equal(await h.count('crypto_invoices'),0)
})
test('transfer ignores client product, amount and recipient for a saved TON invoice',async t=>{
 const h=await setup(t),inv=await h.invoice()
 const r=await routes(h.lib).post(TRANSFER,{reference:inv.reference,senderAddr:chain.sender.toRawString(),
   amount:0.000001,recipientAddr:chain.addr(9).toRawString(),package_type:'messages'})
 assert.equal(r.status,200)
 const {Cell}=require('@ton/core'),s=Cell.fromBoc(Buffer.from(r.body.payload,'base64'))[0].beginParse()
 assert.equal(s.loadUint(32),0xf8a7ea5);s.loadUintBig(64)
 assert.equal(s.loadCoins(),BigInt(inv.expected_amount_units))
 assert.equal(s.loadAddress().toRawString(),inv.recipient)
})
test('transfer/confirm deny unauthenticated or foreign owner before provider use',async t=>{
 const h=await setup(t),inv=await h.invoice()
 for(const file of [TRANSFER,CONFIRM]){
  const body={reference:inv.reference,senderAddr:chain.sender.toRawString()}
  assert.equal((await routes(h.lib,{unauthenticated:true,fetch:unavailable}).post(file,body)).status,401)
  assert.equal((await routes(h.lib,{owner:'999',fetch:unavailable}).post(file,body)).status,403)
 }
})
test('existing VIP transfer shape remains compatible',async t=>{
 const h=await setup(t)
 const r=await routes(h.lib,{db:h.db}).post(TRANSFER,{reference:'VIP_weekly_'+OWNER+'_test',amount:2,
   recipientAddr:chain.owner.toRawString(),senderAddr:chain.sender.toRawString()})
 assert.equal(r.status,200);assert.ok(r.body.payload);assert.ok(r.body.address);assert.equal(typeof r.body.amount,'string')
})
test('known receipts reconcile before wallet instructions and block another transfer',async t=>{
 const h=await setup(t),id='known-receipt-request-001',inv=await h.invoice('gems',1,id);await h.observed(inv)
 const issue=await h.issue('gems',1,id)
 assert.equal(issue.body.status,'pending');assert.equal(issue.body.payment_data,undefined)
 const transfer=await routes(h.lib).post(TRANSFER,{reference:inv.reference,senderAddr:chain.sender.toRawString()})
 assert.equal(transfer.status,409);assert.equal(transfer.body.payload,undefined)
})
test('invalid request IDs and conflicting recipient configuration fail before instructions',async t=>{
 const h=await setup(t)
 const a=await h.issue('gems',1,'bad');assert.equal(a.status,400)
 const b=await h.issue('gems',1,'recipient-config-request-001',{env:{NEXT_PUBLIC_TON_RECIPIENT_WALLET:chain.addr(9).toRawString()}})
 assert.equal(b.status,503);assert.equal(await h.count('crypto_invoices'),0)
})

test('two tabs receive only one server authorization to dispatch the same TON invoice',{timeout:20000},async t=>{
 const h=await setup(t),inv=await h.invoice()
 const input={reference:inv.reference,senderAddr:chain.sender.toRawString()}
 const result=await race(t,h,[{kind:'transfer',input},{kind:'transfer',input}])
 assert.equal(result.filter(r=>r.status===200&&r.body.payload).length,1,JSON.stringify(result))
 assert.equal(result.filter(r=>r.status===409&&!r.body.payload).length,1,JSON.stringify(result))
 assert.equal(await h.count('star_purchases'),0)
 assert.equal((await h.lib.getCryptoInvoice(inv.reference,OWNER)).wallet_dispatched,1)
})
test('lost dispatch response reconciles; dispatch does not reserve first-purchase benefit',async t=>{
 const h=await setup(t),id='lost-dispatch-request-001',a=await h.invoice('gems',0,id)
 const body={reference:a.reference,senderAddr:chain.sender.toRawString()}
 assert.equal((await routes(h.lib).post(TRANSFER,body)).status,200)
 assert.equal((await routes(h.lib).post(TRANSFER,body)).status,409)
 const resumed=await h.issue('gems',0,id)
 assert.equal(resumed.body.status,'pending');assert.equal(resumed.body.payment_data,undefined)
 const b=await h.invoice('gems',0)
 assert.equal((await h.pay(b)).body.status,'paid')
 assert.equal((await h.pay(a)).body.reason,'crypto_first_purchase_ineligible')
})
test('ambiguity persisted by another checker before credit is rechecked under economic lock',{timeout:10000},async t=>{
 const h=await setup(t),inv=await h.invoice()
 let releaseDiscovery,enteredDiscovery,releaseCredit,enteredCredit
 const discoveryGate=new Promise(r=>{releaseDiscovery=r}),discoverySeen=new Promise(r=>{enteredDiscovery=r})
 const creditGate=new Promise(r=>{releaseCredit=r}),creditSeen=new Promise(r=>{enteredCredit=r})
 const b=chain.fixture([chain.transfer(inv.reference,BigInt(inv.expected_amount_units)),chain.transfer(inv.reference,BigInt(inv.expected_amount_units),2)],{reference:inv.reference})
 const fetchB=b.dependencies.fetch
 const second=h.pay(inv,{fetch:async(url,init)=>{
   if(new URL(url).pathname.endsWith('/events')){enteredDiscovery();await discoveryGate}
   return fetchB(url,init)
 }})
 await discoverySeen
 const a=chain.fixture([chain.transfer(inv.reference,BigInt(inv.expected_amount_units))],{reference:inv.reference})
 const wrapped={...h.lib,applyGemPurchaseAtomic:async input=>{enteredCredit();await creditGate;return h.lib.applyGemPurchaseAtomic(input)}}
 const first=routes(wrapped,{fetch:a.dependencies.fetch}).post(CONFIRM,{reference:inv.reference})
 await creditSeen
 releaseDiscovery()
 assert.equal((await second).body.reason,'ambiguous_payment')
 releaseCredit()
 assert.equal((await first).body.review_required,true)
 assert.equal(await h.count('star_purchases'),0)
 assert.deepEqual(await h.balance(),{gems:10,purchased_gems:4,bonus_gems:7})
})
test('late payment retains original terms with no commercial expiry',async t=>{
 const h=await setup(t),inv=await h.invoice()
 const saved=await h.db.execute({sql:"SELECT created_at FROM crypto_invoices WHERE reference=?",args:[inv.reference]})
 assert.ok(saved.rows[0].created_at)
 // No expiry field or current-time comparison participates in confirmation.
 assert.equal((await h.pay(inv)).body.status,'paid')
})

test('actual delayed invoice dated2001 still uses its saved terms',async t=>{
 const h=await setup(t),original=await h.invoice()
 const reference='TABOO_'+OWNER+'_gems_1_'+'d'.repeat(32)
 const plan=original.plan_json.split(original.reference).join(reference)
 await h.db.execute({sql:`INSERT INTO crypto_invoices
   (reference,telegram_id,request_id,package_type,package_index,expected_amount_units,currency,network,
    jetton_master,recipient,plan_json,display_json,format_version,created_at)
   VALUES(?,?,?,'gems',1,?,'USDT','mainnet',?,?,?,?,1,'2001-01-01 00:00:00')`,
   args:[reference,OWNER,'very-old-invoice-request',original.expected_amount_units,
     original.jetton_master,original.recipient,plan,original.display_json]})
 const delayed=await h.lib.getCryptoInvoice(reference,OWNER)
 assert.equal((await h.pay(delayed)).body.status,'paid')
})
test('ordinary purchase wins over an already issued first-only invoice',async t=>{
 const h=await setup(t),special=await h.invoice('gems',0),ordinary=await h.invoice('gems',1)
 assert.equal((await h.pay(ordinary)).body.status,'paid')
 assert.equal((await h.pay(special)).body.reason,'crypto_first_purchase_ineligible')
 assert.equal(await h.count('star_purchases'),1)
})
test('commit response lost after persistence replays without another credit',async t=>{
 const h=await setup(t),inv=await h.invoice(),receipt=await h.observed(inv)
 const wrapped=new Proxy(h.db,{get(target,key){
   if(key==='transaction')return async(...args)=>{
     const tx=await target.transaction(...args)
     return new Proxy(tx,{get(obj,k){
       if(k==='commit')return async()=>{await obj.commit();throw Error('synthetic lost commit answer')}
       const v=Reflect.get(obj,k,obj);return typeof v==='function'?v.bind(obj):v
     }})
   }
   const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value
 }})
 const {economicFixture}=require('./ton-gem-integration.test.cjs')
 const lib=economicFixture().loadDbQueries(wrapped).lib
 await assert.rejects(lib.applyGemPurchaseAtomic({telegram_id:OWNER,telegram_charge_id:inv.reference,
   is_first_purchase:false,plan:JSON.parse(inv.plan_json),crypto_receipt:{payment_id:receipt.payment_id}}),/commit_uncertain/)
 assert.equal((await h.pay(inv,{fetch:unavailable})).body.already,true)
 assert.equal(await h.count('star_purchases'),1);assert.equal(await h.count('gem_transactions'),1)
})
test('commit fails before persistence: rollback preserves receipt and retry credits once',async t=>{
 const h=await setup(t),inv=await h.invoice(),receipt=await h.observed(inv)
 const wrapped=new Proxy(h.db,{get(target,key){
   if(key==='transaction')return async(...args)=>{
     const tx=await target.transaction(...args)
     return new Proxy(tx,{get(obj,k){
       if(k==='commit')return async()=>{throw Error('synthetic before commit')}
       const v=Reflect.get(obj,k,obj);return typeof v==='function'?v.bind(obj):v
     }})
   }
   const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value
 }})
 const {economicFixture}=require('./ton-gem-integration.test.cjs'),lib=economicFixture().loadDbQueries(wrapped).lib
 await assert.rejects(lib.applyGemPurchaseAtomic({telegram_id:OWNER,telegram_charge_id:inv.reference,is_first_purchase:false,
   plan:JSON.parse(inv.plan_json),crypto_receipt:{payment_id:receipt.payment_id}}),/commit_uncertain/)
 assert.equal(await h.count('star_purchases'),0)
 assert.equal((await h.lib.getCryptoReceipts(inv.reference,OWNER))[0].status,'verified')
 assert.equal((await h.pay(inv,{fetch:unavailable})).body.status,'paid')
})
test('partial017 missing protection trigger cannot issue or build TON instructions',async t=>{
 const h=await setup(t),inv=await h.invoice()
 await h.db.executeMultiple('DROP TRIGGER crypto_receipt_facts_immutable;')
 const issue=await h.issue()
 assert.equal(issue.status,503);assert.equal(issue.body.payment_data,undefined)
 const transfer=await routes(h.lib).post(TRANSFER,{reference:inv.reference,senderAddr:chain.sender.toRawString()})
 assert.ok(transfer.status>=400);assert.equal(transfer.body.payload,undefined)
 const confirm=await h.pay(inv)
 assert.equal(confirm.status,503);assert.equal(await h.count('star_purchases'),0)
})
test('legacy messages and hybrid applied purchases keep replay without original price or017',async t=>{
 for(const type of ['messages','hybrid']){
   const h=await setup(t,{migration:false}),ref='TABOO_'+OWNER+'_'+type+'_99_1700000000000'
   const gems=type==='hybrid'?155:0
   const plan={rail:'crypto',type,stars_amount:0,gems_amount:gems,credit_gems:gems,credit_messages:315,
     payment_method:type==='hybrid'?'crypto_hybrid':'crypto_messages',requiresLedger:true,
     ledger:{amount:gems,type:type==='hybrid'?'crypto_purchase_hybrid':'crypto_purchase_messages',description:'synthetic legacy'}}
   await h.lib.applyGemPurchaseAtomic({telegram_id:OWNER,telegram_charge_id:ref,is_first_purchase:false,plan})
   const r=await routes(h.lib,{fetch:unavailable}).post(CONFIRM,{reference:ref})
   assert.equal(r.body.already,true);assert.equal(await h.count('star_purchases'),1)
 }
})
test('VIP builder stays independent of new017 schema',async t=>{
 const h=await setup(t,{migration:false})
 const r=await routes(h.lib,{db:h.db}).post(TRANSFER,{reference:'VIP_weekly_'+OWNER+'_test',amount:2,
   recipientAddr:chain.owner.toRawString(),senderAddr:chain.sender.toRawString()})
 assert.equal(r.status,200);assert.ok(r.body.payload)
})

test('017 is additive on populated economic tables and cannot be reapplied silently',async t=>{
 const h=await setup(t,{migration:false}),ref='TABOO_'+OWNER+'_gems_1_1700000000000'
 const plan={rail:'crypto',type:'gems',stars_amount:0,gems_amount:315,credit_gems:315,credit_messages:0,payment_method:'crypto',
   requiresLedger:true,ledger:{amount:315,type:'crypto_purchase',description:'synthetic before017'}}
 await h.lib.applyGemPurchaseAtomic({telegram_id:OWNER,telegram_charge_id:ref,is_first_purchase:false,plan})
 const tables=['users','star_purchases','gem_transactions','sqlite_sequence']
 const before=await Promise.all(tables.map(async name=>JSON.stringify((await h.db.execute('SELECT * FROM '+name)).rows)))
 const sql=fs.readFileSync(path.join(__dirname,'../migrations/017_crypto_invoice_snapshots.sql'),'utf8')
 await h.db.executeMultiple(sql)
 const after=await Promise.all(tables.map(async name=>JSON.stringify((await h.db.execute('SELECT * FROM '+name)).rows)))
 assert.deepEqual(after,before)
 assert.equal(await h.count('crypto_invoices'),0);assert.equal(await h.count('crypto_payment_receipts'),0)
 assert.equal((await h.db.execute('PRAGMA foreign_key_check')).rows.length,0)
 await assert.rejects(h.db.executeMultiple(sql),/already exists/)
})
