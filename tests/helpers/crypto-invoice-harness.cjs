'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),ts=require('typescript')
const {randomUUID}=require('node:crypto')
const {economicFixture}=require('../ton-gem-integration.test.cjs')
const {createStarsSqliteScope}=require('./stars-local-sqlite.cjs')
const chain=require('./ton-usdt-fixture.cjs')
const ROOT=path.resolve(__dirname,'../..'),OWNER='123456789'
function loader(overrides={},env={},globals={}) {
  const cache=new Map()
  function load(file){
    if(cache.has(file))return cache.get(file)
    const exports={};cache.set(file,exports)
    const code=ts.transpileModule(fs.readFileSync(path.join(ROOT,file),'utf8'),{
      compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX}
    }).outputText
    vm.runInNewContext(code,{exports,TextEncoder,structuredClone,Buffer,AbortController,AbortSignal,setTimeout,clearTimeout,process:{env},
      crypto:require('node:crypto').webcrypto,console:{log(){},warn(){},error(){}},fetch:overrides.fetch||(()=>{throw Error('Network forbidden')}),
      Response,Request,Headers,...globals,
      require(id){if(id==='@/lib/private-route')return require('./private-route-fixture.cjs');if(id==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};
        if(id in overrides)return overrides[id]
        if(id==='crypto')return require('node:crypto')
        if(id==='@ton/core')return require('@ton/core')
        if(id.startsWith('@/'))return load(id.slice(2)+'.ts')
        if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(file),id+'.ts')))
        throw Error('Unexpected dependency '+id)
      }
    })
    return exports
  }
  return load
}
function routes(lib,options={}) {
  const owner=options.owner||OWNER
  const overrides={
    // These fixtures synthesize invoices under the historical TON policy.
    '@/lib/digital-purchase-policy':{TON_DIGITAL_PURCHASES_ENABLED:true},
    '@/lib/db-queries':lib,
    '@/lib/telegram-auth':{authenticateTelegramRequest:async()=>options.unauthenticated
      ?{ok:false,status:401,error:'No autorizado'}:{ok:true,telegramId:owner}},
    'next/server':{NextResponse:{json:(body,init)=>({body,status:init?.status??200})}},
    '@/lib/ton-usdt-verifier':{discoverAndVerifyTonUsdtPayment:chain.discoverAndVerifyTonUsdtPayment},
    '@ton/ton':{
      TonClient:class {open(){return {getWalletAddress:async()=>chain.wallet}}},
      JettonMaster:{create:()=>({})}
    },
    fetch:options.fetch,
  }
  if(options.db)overrides['@/lib/turso']={db:options.db}
  if(options.catalog){
    overrides['@/lib/constants']=options.catalog
    overrides['./constants']=options.catalog
  }
  const load=loader(overrides,{TON_RECIPIENT_WALLET:chain.owner.toRawString(),...options.env})
  const post=async(file,body)=>load(file).POST({json:async()=>body})
  return {post,load}
}
async function setup(t,options={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'crypto-invoice-'))
  const file=path.join(dir,'fixture.db'),scope=createStarsSqliteScope()
  const open=()=>scope.createClient({url:'file:'+file})
  const db=open()
  await db.execute('PRAGMA busy_timeout=10000')
  const base=economicFixture()
  await db.executeMultiple(base.SCHEMA+`;
    CREATE TABLE subscriptions(id INTEGER PRIMARY KEY,telegram_id TEXT,plan TEXT,stars_paid INTEGER,
      telegram_charge_id TEXT,expires_at TEXT,status TEXT);
  `)
  if(options.stars!==false)await db.executeMultiple(
    fs.readFileSync(path.join(ROOT,'migrations/009_stars_payment_inbox.sql'),'utf8')+
    fs.readFileSync(path.join(ROOT,'migrations/010_stars_invoice_snapshots.sql'),'utf8'))
  if(options.migration!==false)await db.executeMultiple(fs.readFileSync(path.join(ROOT,'migrations/017_crypto_invoice_snapshots.sql'),'utf8'))
  await db.execute(`INSERT INTO users(telegram_id,gems,purchased_gems,bonus_gems,hook_messages_remaining)
    VALUES('123456789',10,4,7,3)`)
  const {lib}=base.loadDbQueries(db)
  t.after(()=>{scope.close();assert.equal(scope.stats().open,0)})
  async function issue(type='gems',index=1,requestId=randomUUID(),opts={}){
    return routes(lib,opts).post('app/api/create-crypto-invoice/route.ts',
      {package_type:type,package_id:index,request_id:requestId})
  }
  async function invoice(type='gems',index=1,requestId=randomUUID()){
    const result=await issue(type,index,requestId)
    assert.equal(result.status,200,JSON.stringify(result))
    return lib.getCryptoInvoice(result.body.payment_data.reference,OWNER)
  }
  async function observed(inv){
    const f=chain.fixture([chain.transfer(inv.reference,BigInt(inv.expected_amount_units))],{reference:inv.reference})
    const verified=await f.verifyUsdt({reference:inv.reference,expectedAmountUnits:inv.expected_amount_units})
    assert.equal(verified.status,'verified')
    return lib.recordCryptoReceipt(inv.reference,OWNER,verified.evidence)
  }
  async function pay(inv,opts={}){
    const f=chain.fixture([chain.transfer(inv.reference,BigInt(inv.expected_amount_units))],{reference:inv.reference})
    return routes(lib,{fetch:f.dependencies.fetch,...opts}).post('app/api/check-crypto-payment/route.ts',{reference:inv.reference})
  }
  const count=async table=>Number((await db.execute('SELECT COUNT(*) n FROM '+table)).rows[0].n)
  const balance=async()=>({...(await db.execute(`SELECT gems,purchased_gems,bonus_gems FROM users WHERE telegram_id='${OWNER}'`)).rows[0]})
  return {db,file,lib,open,issue,invoice,observed,pay,count,balance,scope}
}
module.exports={setup,routes,loader,OWNER,chain}
