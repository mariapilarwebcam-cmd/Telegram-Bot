// Local-only BL01 integration: real route + verifier + economic SQL, two workers.
// Reuses the existing gem SQL fixture and unchanged owned libSQL SDK helper.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const vm = require('node:vm')
const ts = require('typescript')
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads')
const { createStarsSqliteScope } = require('./helpers/stars-local-sqlite.cjs')
const { fixture, transfer, discoverAndVerifyTonUsdtPayment } = require('./helpers/ton-usdt-fixture.cjs')
const ROOT = path.resolve(__dirname,'..')
const ID='123456789', REFERENCE='TABOO_123456789_gems_1_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const PLAN={rail:'crypto',type:'gems',stars_amount:0,gems_amount:315,credit_gems:315,
  credit_messages:0,first_time_only:false,payment_method:'crypto',requiresLedger:true,
  ledger:{amount:315,type:'crypto_purchase',description:'BL01 synthetic'}}
function economicFixture(){
  const source=fs.readFileSync(path.join(__dirname,'gem-purchase-atomic-sqlite.test.cjs'),'utf8')
  const start=source.indexOf('const stripComments ='), end=source.indexOf('// El adaptador local')
  assert.ok(start>=0 && end>start,'Existing economic fixture boundary changed; review required')
  const exports={}
  vm.runInNewContext(source.slice(start,end)+'\nexports.SCHEMA=SCHEMA;exports.loadDbQueries=loadDbQueries;',{
    exports,readFileSync:fs.readFileSync,path,ROOT,ts,vm,require
  })
  return exports
}
function route(lib, provider, fetcher, beforeApply){
  const exports={}
  const code=ts.transpileModule(fs.readFileSync(path.join(ROOT,'app/api/check-crypto-payment/route.ts'),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
  }).outputText
  const database={...lib,applyGemPurchaseAtomic:async input=>{
    if(beforeApply)await beforeApply()
    return lib.applyGemPurchaseAtomic(input)
  }}
  const mocks={
    'next/server':{NextResponse:{json:(body,init)=>({body,status:init?.status??200})}},
    '@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:ID})},
    '@/lib/crypto-invoices':require('./helpers/ton-usdt-fixture.cjs').loadTs('crypto-invoices'),
    '@/lib/ton-usdt-verifier':{discoverAndVerifyTonUsdtPayment},
    '@/lib/db-queries':database,
    '@/lib/gem-payments':{resolveCryptoPurchase:()=>({ok:true,plan:PLAN})},
    '@/lib/constants':{CRYPTO_PACKAGES:[{usdt:1.79},{usdt:2.69}],MESSAGE_PACKAGES:[],HYBRID_PACKAGES:[]},
  }
  vm.runInNewContext(code,{exports,process:{env:{TON_RECIPIENT_WALLET:provider.dependencies.recipient}},
    fetch:fetcher,console:{log(){},warn(){},error(){}},require(id){if(id==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs');if(id==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};
      if(id==='@/lib/crypto-purchase-service'){
        const service={};const serviceCode=ts.transpileModule(fs.readFileSync(path.join(ROOT,'lib/crypto-purchase-service.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
        vm.runInNewContext(serviceCode,{exports:service,process:{env:{TON_RECIPIENT_WALLET:provider.dependencies.recipient}},fetch:fetcher,console:{log(){},warn(){},error(){}},require:n=>{if(n==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs');if(n==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};if(n in mocks)return mocks[n];throw Error('Unexpected service module '+n)}})
        return service
      }
      if(!(id in mocks))throw Error('Unexpected module '+id)
      return mocks[id]
    }
  })
  return ()=>exports.POST({json:async()=>({reference:REFERENCE})})
}
if(require.main===module && !isMainThread){
  ;(async()=>{
    const scope=createStarsSqliteScope()
    try{
      const db=scope.createClient({url:'file:'+workerData.file})
      await db.execute('PRAGMA busy_timeout=10000')
      const {lib}=economicFixture().loadDbQueries(db)
      const provider=fixture([transfer(REFERENCE,2690000n)],{reference:REFERENCE})
      const barrier=new Int32Array(workerData.barrier)
      const run=route(lib,provider,provider.dependencies.fetch,async()=>{
        parentPort.postMessage({ready:true})
        const wait=Atomics.wait(barrier,0,0,10000)
        if(wait==='timed-out')throw Error('Synthetic concurrency barrier timed out')
      })
      const result=await run()
      parentPort.postMessage({result})
    }finally{
      scope.close()
      assert.equal(scope.stats().open,0)
    }
  })().catch(e=>{throw e})
}else if(require.main===module){
  const {test}=require('node:test')
  async function setup(t){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ton-gems-'))
    const file=path.join(dir,'synthetic.db'),scope=createStarsSqliteScope()
    const db=scope.createClient({url:'file:'+file})
    await db.execute('PRAGMA busy_timeout=10000')
    const economic=economicFixture()
    await db.executeMultiple(economic.SCHEMA+';CREATE TABLE subscriptions(id INTEGER PRIMARY KEY,telegram_id TEXT);')
    await db.execute("INSERT INTO users(telegram_id,gems,purchased_gems,bonus_gems,hook_messages_remaining) VALUES('123456789',10,4,7,3)")
    await db.executeMultiple(fs.readFileSync(path.join(ROOT,'migrations/017_crypto_invoice_snapshots.sql'),'utf8'))
    const {lib}=economic.loadDbQueries(db)
    await lib.createCryptoInvoiceRecord({reference:REFERENCE,telegram_id:ID,request_id:'bl01-integration-request',
      package_type:'gems',package_index:1,expected_amount_units:2690000,currency:'USDT',network:'mainnet',
      jetton_master:require('./helpers/ton-usdt-fixture.cjs').loadTs('crypto-invoices').CRYPTO_USDT_MASTER,
      recipient:require('./helpers/ton-usdt-fixture.cjs').owner.toRawString(),plan_json:JSON.stringify(PLAN),
      display_json:JSON.stringify({usdt:2.69,total_gems:315,total_messages:0}),format_version:1,consuming_payment_id:null})
    t.after(()=>{scope.close();assert.equal(scope.stats().open,0)})
    // Disposable files belong to the parent isolated runner; no Windows deletion race.
    return {file,db,lib}
  }
  test('BL01 two verified concurrent requests credit the same reference only once',{timeout:20000},async t=>{
    const {file,db,lib}=await setup(t)
    const barrier=new SharedArrayBuffer(4),control=new Int32Array(barrier)
    let ready=0
    const workers=[]
    const run=()=>new Promise((resolve,reject)=>{
      let result
      const worker=new Worker(__filename,{workerData:{file,barrier}})
      workers.push(worker)
      worker.on('message',m=>{
        if(m.ready && ++ready===2){Atomics.store(control,0,1);Atomics.notify(control,0,2)}
        if(m.result)result=m.result
      })
      worker.on('error',reject)
      worker.on('exit',code=>{
        if(code!==0)reject(Error('Worker exit '+code))
        else if(!result)reject(Error('Worker returned no result'))
        else resolve(result)
      })
    })
    t.after(async()=>{await Promise.all(workers.map(w=>w.terminate()))})
    const results=await Promise.all([run(),run()])
    assert.equal(ready,2)
    assert.ok(results.every(r=>r.body.status==='paid'), JSON.stringify(results))
    const row=(await db.execute("SELECT gems,purchased_gems,bonus_gems FROM users WHERE telegram_id='123456789'")).rows[0]
    assert.equal(row.gems,325);assert.equal(row.purchased_gems,319);assert.equal(row.bonus_gems,7)
    assert.equal((await db.execute('SELECT COUNT(*) n FROM star_purchases')).rows[0].n,1)
    assert.equal((await db.execute('SELECT COUNT(*) n FROM gem_transactions')).rows[0].n,1)
    const provider=fixture([transfer(REFERENCE,2690000n)],{reference:REFERENCE})
    const replay=route(lib,provider,async()=>{throw Error('Replay must not use network')})
    assert.equal((await replay()).body.already,true)
  })
  test('BL01 SQL rollback then retry and lost successful response replay preserve one credit',{timeout:10000},async t=>{
    const {db,lib}=await setup(t)
    await db.executeMultiple("CREATE TRIGGER synthetic_fail_credit BEFORE UPDATE OF gems ON users WHEN NEW.gems>OLD.gems BEGIN SELECT RAISE(ABORT,'synthetic credit failure'); END;")
    const provider=fixture([transfer(REFERENCE,2690000n)],{reference:REFERENCE})
    const run=route(lib,provider,provider.dependencies.fetch)
    const failed=await run()
    assert.equal(failed.body.reason,'credit_failed')
    assert.equal((await db.execute('SELECT COUNT(*) n FROM star_purchases')).rows[0].n,0)
    assert.equal((await db.execute('SELECT gems FROM users')).rows[0].gems,10)
    await db.executeMultiple('DROP TRIGGER synthetic_fail_credit;')
    assert.equal((await run()).body.status,'paid')
    // Discard the response as if lost. Query the same request with provider offline.
    const replay=route(lib,provider,async()=>{throw Error('Provider unavailable')})
    assert.equal((await replay()).body.already,true)
    assert.equal((await db.execute('SELECT COUNT(*) n FROM star_purchases')).rows[0].n,1)
    assert.equal((await db.execute('SELECT COUNT(*) n FROM gem_transactions')).rows[0].n,1)
  })
}

module.exports={economicFixture,route,PLAN,ID,REFERENCE}
