// Local SQLite only. Reuses unchanged physical-connection ownership fixture.
'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {fork}=require('node:child_process')
const {setup,loader,OWNER}=require('./helpers/crypto-invoice-harness.cjs')
const ROOT=path.resolve(__dirname,'..')
function recovery(db,lib){
 const forbidden=()=>{throw Error('Recovery attempted provider access')}
 return loader({'./turso':{db},'./db-queries':lib,'@/lib/db-queries':lib,
   '@/lib/ton-usdt-verifier':{discoverAndVerifyTonUsdtPayment:forbidden},fetch:forbidden})('lib/crypto-recovery-operations.ts')
}
async function prepare(t){
 const h=await setup(t)
 await h.db.executeMultiple(fs.readFileSync(path.join(ROOT,'migrations/019_crypto_recovery_operations.sql'),'utf8'))
 return {...h,worker:recovery(h.db,h.lib)}
}
if(process.argv.includes('--recovery-worker')){
 const {createStarsSqliteScope}=require('./helpers/stars-local-sqlite.cjs')
 const {economicFixture}=require('./ton-gem-integration.test.cjs')
 const scope=createStarsSqliteScope()
 process.once('message',async message=>{
  try{
   const raw=scope.createClient({url:'file:'+message.file})
   // SDK transaction() transfers its connection; the next call opens a new one.
   // Configure that connection explicitly, without retrying SQL or modifying SDK.
   const db=new Proxy(raw,{get(target,key){
    const value=Reflect.get(target,key)
    if(key==='execute'||key==='transaction')return async(...args)=>{
     await target.execute('PRAGMA busy_timeout=10000')
     return value.apply(target,args)
    }
    return typeof value==='function'?value.bind(target):value
   }})
   const {lib}=economicFixture().loadDbQueries(db)
   process.send({ready:true})
   await new Promise(resolve=>process.once('message',resolve))
   const result=await recovery(db,lib).runVerifiedCryptoRecovery({maxItems:1})
   scope.close();assert.equal(scope.stats().open,0)
   process.send({result},()=>process.disconnect())
  }catch(e){try{scope.close()}catch{};process.send({error:e.stack},()=>{process.exitCode=1;process.disconnect()})}
 })
}else{
 const {test}=require('node:test')
 test('verified durable receipt recovers without provider; replay credits only once',async t=>{
  const h=await prepare(t),invoice=await h.invoice();await h.observed(invoice)
  const first=await h.worker.runVerifiedCryptoRecovery()
  assert.equal(first.paid,1)
  assert.equal((await h.worker.runVerifiedCryptoRecovery()).processed,0)
  assert.equal(await h.count('star_purchases'),1);assert.equal(await h.count('gem_transactions'),1)
  assert.equal((await h.lib.getCryptoReceipts(invoice.reference,OWNER))[0].status,'applied')
  assert.equal((await h.lib.getCryptoInvoice(invoice.reference,OWNER)).wallet_dispatched,0)
 })
 test('no receipt and review-marked receipts are excluded without discovery',async t=>{
  const h=await prepare(t);await h.invoice()
  const invoice=await h.invoice();await h.observed(invoice)
  await h.lib.recordCryptoReview(invoice.reference,OWNER,'ambiguous_payment')
  assert.equal((await h.worker.runVerifiedCryptoRecovery()).processed,0)
  assert.equal(await h.count('star_purchases'),0)
 })
 test('two first-only receipts retain loser for review without conversion',async t=>{
  const h=await prepare(t),a=await h.invoice('gems',0),b=await h.invoice('gems',0)
  await h.observed(a);await h.observed(b)
  const result=await h.worker.runVerifiedCryptoRecovery()
  assert.equal(result.paid,1);assert.equal(result.processed,2)
  const receipts=await h.db.execute('SELECT status FROM crypto_payment_receipts')
  assert.deepEqual(receipts.rows.map(r=>r.status).sort(),['applied','review_required'])
  assert.equal(await h.count('star_purchases'),1)
 })
 test('019 missing fails closed before credit; 017 missing also fails closed',async t=>{
  const h=await setup(t),invoice=await h.invoice();await h.observed(invoice)
  await assert.rejects(recovery(h.db,h.lib).runVerifiedCryptoRecovery(),/schema/)
  assert.equal(await h.count('star_purchases'),0)
  const absent=await setup(t,{migration:false})
  await assert.rejects(recovery(absent.db,absent.lib).runVerifiedCryptoRecovery(),/schema/)
 })
 test('019 is metadata only and enforces owner foreign key and complete lease pairs',async t=>{
  const h=await prepare(t),invoice=await h.invoice()
  assert.equal(await h.count('crypto_recovery_operations'),0)
  const insert=(owner,token,until)=>h.db.execute({sql:'INSERT INTO crypto_recovery_operations(invoice_reference,telegram_id,lease_token,lease_until) VALUES(?,?,?,?)',args:[invoice.reference,owner,token,until]})
  await assert.rejects(insert('999',null,null),/FOREIGN KEY/)
  await assert.rejects(insert(OWNER,null,12345),/CHECK/)
  await assert.rejects(insert(OWNER,'a'.repeat(16),null),/CHECK/)
  assert.equal(await h.count('crypto_recovery_operations'),0)
  assert.deepEqual(await h.balance(),{gems:10,purchased_gems:4,bonus_gems:7})
  assert.equal(await h.count('star_purchases'),0)
  await assert.rejects(h.db.executeMultiple(fs.readFileSync(path.join(ROOT,'migrations/019_crypto_recovery_operations.sql'),'utf8')),/already exists/)
 })
 test('leases persist across restart; expired owner cannot renew or finish',async t=>{
  const h=await prepare(t),invoice=await h.invoice();await h.observed(invoice)
  const old=await h.worker.acquireCryptoRecoveryLease(invoice.reference,OWNER,1000)
  assert.ok(old)
  const restarted=recovery(h.db,h.lib)
  assert.equal(await restarted.acquireCryptoRecoveryLease(invoice.reference,OWNER,1000),null)
  await h.db.execute({sql:'UPDATE crypto_recovery_operations SET lease_until=1 WHERE invoice_reference=?',args:[invoice.reference]})
  assert.equal(await restarted.renewCryptoRecoveryLease(old),false)
  const fresh=await restarted.acquireCryptoRecoveryLease(invoice.reference,OWNER,1000)
  assert.ok(fresh);assert.notEqual(fresh.lease_token,old.lease_token)
  assert.equal(fresh.attempt_count,2)
  assert.equal(await restarted.finishCryptoRecoveryLease(old,true),false)
  assert.equal(await restarted.renewCryptoRecoveryLease(old),false)
  assert.equal(await restarted.finishCryptoRecoveryLease(fresh,false),true)
  assert.equal(await restarted.acquireCryptoRecoveryLease(invoice.reference,OWNER),null)
  assert.equal(await h.count('star_purchases'),0)
 })
 test('credit failure backoff survives new worker instance; retry rechecks durable evidence',async t=>{
  const h=await prepare(t),invoice=await h.invoice();await h.observed(invoice)
  await h.db.executeMultiple("CREATE TRIGGER synthetic_recovery_fail BEFORE UPDATE OF gems ON users BEGIN SELECT RAISE(ABORT,'synthetic'); END;")
  assert.equal((await h.worker.runVerifiedCryptoRecovery()).retry,1)
  assert.equal(await h.count('star_purchases'),0)
  const restarted=recovery(h.db,h.lib)
  assert.equal((await restarted.runVerifiedCryptoRecovery()).processed,0)
  await h.db.executeMultiple('DROP TRIGGER synthetic_recovery_fail; UPDATE crypto_recovery_operations SET next_attempt_at=0;')
  assert.equal((await restarted.runVerifiedCryptoRecovery()).paid,1)
  assert.equal(await h.count('star_purchases'),1)
 })
 test('lost successful service response is recovered by durable consumption without second credit',async t=>{
  const h=await prepare(t),invoice=await h.invoice();await h.observed(invoice)
  const wrapped={...h.lib,applyGemPurchaseAtomic:async input=>{await h.lib.applyGemPurchaseAtomic(input);throw Error('synthetic lost response')}}
  assert.equal((await recovery(h.db,wrapped).runVerifiedCryptoRecovery()).retry,1)
  assert.equal(await h.count('star_purchases'),1)
  assert.equal((await h.worker.runVerifiedCryptoRecovery()).processed,0)
  assert.equal(await h.count('gem_transactions'),1)
 })
 test('true SQL commit succeeds but response is lost: receipt and credit remain one',async t=>{
  const h=await prepare(t),invoice=await h.invoice();await h.observed(invoice)
  const {economicFixture}=require('./ton-gem-integration.test.cjs')
  let lost=false
  const database=new Proxy(h.db,{get(target,key){
   if(key==='transaction')return async(...args)=>{
    const tx=await target.transaction(...args)
    return new Proxy(tx,{get(transaction,method){
     if(method==='commit')return async()=>{await transaction.commit();if(!lost){lost=true;throw Error('synthetic commit response loss')}}
     const value=Reflect.get(transaction,method)
     return typeof value==='function'?value.bind(transaction):value
    }})
   }
   const value=Reflect.get(target,key)
   return typeof value==='function'?value.bind(target):value
  }})
  const {lib}=economicFixture().loadDbQueries(database)
  await recovery(h.db,lib).runVerifiedCryptoRecovery()
  assert.equal(lost,true)
  assert.equal(await h.count('star_purchases'),1)
  assert.equal((await h.lib.getCryptoReceipts(invoice.reference,OWNER))[0].status,'applied')
  assert.equal((await h.worker.runVerifiedCryptoRecovery()).processed,0)
  assert.equal(await h.count('gem_transactions'),1)
 })
 test('lease stolen during commission lookup fences old worker before economic apply',async t=>{
  const h=await prepare(t),invoice=await h.invoice();await h.observed(invoice)
  let fresh,called=false
  const wrapped={...h.lib,resolveCommissionTarget:async(...args)=>{
   await h.db.execute('UPDATE crypto_recovery_operations SET lease_until=1')
   fresh=await h.worker.acquireCryptoRecoveryLease(invoice.reference,OWNER)
   return h.lib.resolveCommissionTarget(...args)
  },applyGemPurchaseAtomic:async()=>{called=true;throw Error('stale worker must not apply')}}
  const result=await recovery(h.db,wrapped).runVerifiedCryptoRecovery({maxItems:1})
  assert.equal(result.lost,1);assert.equal(called,false);assert.ok(fresh)
  assert.equal(await h.count('star_purchases'),0)
  assert.equal(await h.worker.finishCryptoRecoveryLease(fresh,false),true)
 })
 test('manual review persisted after service precheck blocks recovery inside economic transaction',async t=>{
  const h=await prepare(t),invoice=await h.invoice();await h.observed(invoice)
  const wrapped={...h.lib,resolveCommissionTarget:async(...args)=>{
   await h.lib.recordCryptoReview(invoice.reference,OWNER,'commission_referrer_missing')
   return h.lib.resolveCommissionTarget(...args)
  }}
  const result=await recovery(h.db,wrapped).runVerifiedCryptoRecovery({maxItems:1})
  assert.equal(result.paid,0)
  assert.equal(await h.count('star_purchases'),0)
  assert.deepEqual(await h.balance(),{gems:10,purchased_gems:4,bonus_gems:7})
 })
 test('lease expires after heartbeat but before actual economic transaction: no credit',async t=>{
  const h=await prepare(t),invoice=await h.invoice();await h.observed(invoice)
  const wrapped={...h.lib,applyGemPurchaseAtomic:async input=>{
   await h.db.execute('UPDATE crypto_recovery_operations SET lease_until=1')
   return h.lib.applyGemPurchaseAtomic(input)
  }}
  const result=await recovery(h.db,wrapped).runVerifiedCryptoRecovery({maxItems:1})
  assert.equal(result.paid,0)
  assert.equal(await h.count('star_purchases'),0)
  assert.deepEqual(await h.balance(),{gems:10,purchased_gems:4,bonus_gems:7})
 })
 test('batch limit and persisted scheduling let next eligible invoice progress',async t=>{
  const h=await prepare(t)
  for(let n=0;n<3;n++){const invoice=await h.invoice();await h.observed(invoice)}
  assert.equal((await h.worker.runVerifiedCryptoRecovery({maxItems:1})).processed,1)
  assert.equal((await h.worker.runVerifiedCryptoRecovery({maxItems:1})).processed,1)
  assert.equal(await h.count('star_purchases'),2)
  await assert.rejects(h.worker.runVerifiedCryptoRecovery({maxItems:51}),/invalid_limits/)
 })
 test('independent processes contend on one durable receipt; one actual credit',{timeout:20000},async t=>{
  const h=await prepare(t),invoice=await h.invoice();await h.observed(invoice)
  const children=[],promises=[];let ready=0
  t.after(()=>{for(const child of children)if(child.connected)child.kill()})
  for(let n=0;n<2;n++){
   promises.push(new Promise((resolve,reject)=>{
    let result
    const child=fork(__filename,['--recovery-worker'],{stdio:['ignore','ignore','pipe','ipc'],windowsHide:true})
    children.push(child)
    child.on('error',reject)
    child.on('message',m=>{
     if(m.error)reject(Error(m.error))
     if(m.ready&&++ready===2)for(const c of children)c.send({start:true})
     if(m.result)result=m.result
    })
    let stderr='';child.stderr.on('data',x=>{stderr+=x})
    child.on('exit',code=>code===0&&result?resolve(result):reject(Error('Child '+code+' '+stderr)))
    child.send({file:h.file})
   }))
  }
  const results=await Promise.all(promises)
  assert.equal(results.reduce((sum,r)=>sum+r.paid,0),1,JSON.stringify(results))
  assert.equal(await h.count('star_purchases'),1);assert.equal(await h.count('gem_transactions'),1)
 })
}
