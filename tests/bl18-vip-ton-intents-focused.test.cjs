'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto')
const {room,compile}=require('./helpers/photo-rights-harness.cjs')
const legacyTonPolicy={TON_DIGITAL_PURCHASES_ENABLED:true}
const OWNER='123456789',OTHER='987',MASTER='EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs'
function compileService(deps){
 const exports={},vm=require('node:vm'),ts=require('typescript')
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/vip-subscription.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports,require:n=>{if(n in deps)return deps[n];throw Error('Unexpected dependency '+n)},fetch:async()=>{throw Error('External access forbidden')},process:{env:{}},console})
 return exports
}
const address='0:'+('11'.repeat(32)),sender='0:'+('22'.repeat(32)),plan={id:'weekly',days:7,amountUnits:2000000}
function fixture(t,{migrate=true,service}={}){
 const h=room(t)
 h.native.exec("ALTER TABLE subscriptions ADD COLUMN plan TEXT; ALTER TABLE subscriptions ADD COLUMN stars_paid INTEGER; ALTER TABLE subscriptions ADD COLUMN telegram_charge_id TEXT; ALTER TABLE subscriptions ADD COLUMN started_at TEXT; ALTER TABLE subscriptions ADD COLUMN cancelled_at TEXT;INSERT INTO users(telegram_id,gems)VALUES('123456789',10);INSERT INTO users(telegram_id,gems)VALUES('987',10)")
 h.native.exec(fs.readFileSync('migrations/001_vip_payment_records.sql','utf8'))
 h.native.exec("INSERT INTO vip_invoices(reference,telegram_id,payment_method,plan,days,expected_amount_units,currency)VALUES('VIP_weekly_123456789_history','123456789','crypto','weekly',7,2000000,'USDT')")
 if(migrate)h.native.exec(fs.readFileSync('migrations/028_frontend_operation_contracts.sql','utf8'))
 const core=compile('lib/vip-payments.ts')
 const subscription=service||compile('lib/vip-subscription.ts',{'./vip-payments':core,'./ton-vip-verifier':{},'./vip-ton-discovery':{}})
 const load=db=>compile('lib/vip-ton-intents.ts',{'@ton/core':require('@ton/core'),'node:crypto':crypto,'./vip-subscription':subscription})
 const lib=load(h.db)
 const issue=(id=crypto.randomUUID(),p=plan)=>lib.createVipTonIntent(h.db,OWNER,id,p,address)
 return {...h,core,subscription,lib,load,issue}
}
test('028 keeps historical invoices untouched and emits no economic data',async t=>{
 const h=fixture(t)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_invoices').get().n,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_ton_intents').get().n,0)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_processed_payments').get().n,0)
 assert.equal(h.native.prepare('SELECT gems FROM users WHERE telegram_id=?').get(OWNER).gems,10)
})
test('VIP TON stable UUID replays original immutable snapshot despite catalog/recipient changes',async t=>{
 const h=fixture(t),id=crypto.randomUUID(),a=await h.issue(id)
 const b=await h.lib.createVipTonIntent(h.db,OWNER,id,{...plan,amountUnits:9000000},sender)
 assert.equal(a.reference,b.reference);assert.equal(b.recipient,address);assert.equal(b.expected_amount_units,2000000)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_invoices').get().n,2)
 await assert.rejects(h.issue(id,{id:'monthly',days:30,amountUnits:5000000}),/intent_conflict/)
 assert.equal(await h.lib.readVipTonIntent(h.db,OTHER,id),undefined)
})
test('VIP snapshot and linked invoice cannot be changed, deleted or replaced',async t=>{
 const h=fixture(t),r=await h.issue()
 for(const sql of ["UPDATE vip_ton_intents SET recipient='other'", "UPDATE vip_ton_intents SET expected_amount_units=1", "DELETE FROM vip_ton_intents", "INSERT OR REPLACE INTO vip_ton_intents SELECT * FROM vip_ton_intents", "UPDATE vip_invoices SET expected_amount_units=1 WHERE reference='"+r.reference+"'", "DELETE FROM vip_invoices WHERE reference='"+r.reference+"'", "INSERT OR REPLACE INTO vip_invoices SELECT * FROM vip_invoices WHERE reference='"+r.reference+"'"]){assert.throws(()=>h.native.exec(sql),/vip_ton/)}
 assert.equal((await h.lib.readVipTonIntent(h.db,OWNER,r.request_id)).expected_amount_units,2000000)
})
test('VIP UUID validation and forged invoice context fail closed',async t=>{
 const h=fixture(t)
 for(const id of [crypto.randomUUID().toUpperCase(),'x','00000000-0000-1000-8000-000000000000',null,1])await assert.rejects(h.issue(id),/invalid_request_id/)
 const r=await h.issue()
 assert.throws(()=>h.native.prepare('INSERT INTO vip_ton_intents(telegram_id,request_id,reference,plan,days,expected_amount_units,currency,network,recipient,jetton_master)VALUES(?,?,?,?,?,?,?,?,?,?)').run(OTHER,crypto.randomUUID(),r.reference,'weekly',7,1,'USDT','ton-mainnet',address,MASTER))
})
test('dispatch marker is single-use, preserves sender and cannot be reset',async t=>{
 const h=fixture(t),r=await h.issue()
 assert.equal(await h.lib.claimVipTonDispatch(h.db,r,sender),true)
 assert.equal(await h.lib.claimVipTonDispatch(h.db,r,sender),false)
 const saved=await h.lib.readVipTonIntent(h.db,OWNER,r.request_id)
 assert.equal(saved.wallet_dispatched,1);assert.equal(saved.dispatch_sender,sender)
 assert.throws(()=>h.native.exec('UPDATE vip_ton_intents SET wallet_dispatched=0,dispatch_sender=NULL'),/dispatch_already/)
 assert.throws(()=>h.native.prepare('UPDATE vip_ton_intents SET dispatch_sender=?').run(address),/dispatch_already/)
})
test('credited exact invoice replays without verification and never dispatches twice',async t=>{
 let calls=0;const h=fixture(t,{service:{findCreditedVip:async()=>({plan:'weekly',expires_at:'2099-01-01 00:00:00'}),confirmVipCrypto:async()=>{calls++;throw Error('external forbidden')}}}),r=await h.issue()
 const a=await h.lib.confirmVipTonIntent(h.db,OWNER,r.request_id,{})
 assert.equal(a.status,'paid');assert.equal(a.reference,r.reference);assert.equal(calls,0)
 assert.equal((await h.lib.vipTonStatus(h.db,OWNER,r.request_id)).status,'paid')
})
test('VIP pending confirmation uses original recipient and exact invoice only',async t=>{
 let captured;const h=fixture(t,{service:{findCreditedVip:async()=>undefined,confirmVipCrypto:async(...args)=>{captured=args;return {status:'pending'}}}}),r=await h.issue()
 assert.equal((await h.lib.confirmVipTonIntent(h.db,OWNER,r.request_id,{})).status,'pending')
 assert.equal(captured[1],OWNER);assert.equal(captured[2].reference,r.reference);assert.equal(captured[3],address)
 assert.equal(await h.lib.confirmVipTonIntent(h.db,OTHER,r.request_id,{}),null)
})
test('schema absent or partial never issues invoices or payment instructions',async t=>{
 const h=fixture(t,{migrate:false});await assert.rejects(h.issue(),/schema_unavailable/)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_invoices').get().n,1)
})
test('VIP historical uncertain cancellation blocks new emission inside write transaction',async t=>{
 const h=fixture(t);h.native.exec("INSERT INTO subscriptions(telegram_id,status,expires_at)VALUES('123456789','cancelled','2099-01-01 00:00:00')")
 await assert.rejects(h.issue(),/historical_cancellation_review/)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_ton_intents').get().n,0)
})
test('VIP invoice commit uncertain recovers same UUID; dispatch uncertain never returns permission',async t=>{
 const h=fixture(t),id=crypto.randomUUID()
 const uncertain={...h.db,async transaction(mode){const tx=await h.db.transaction(mode);return {...tx,async commit(){await tx.commit();throw Error('lost commit acknowledgment')}}}}
 const r=await h.lib.createVipTonIntent(uncertain,OWNER,id,plan,address)
 assert.equal(r.request_id,id);assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_ton_intents').get().n,1)
 await assert.rejects(h.lib.claimVipTonDispatch(uncertain,r,sender),/commit_uncertain/)
 assert.equal((await h.lib.readVipTonIntent(h.db,OWNER,id)).wallet_dispatched,1)
 assert.equal(await h.lib.claimVipTonDispatch(h.db,r,sender),false)
})

test('legacy confirmation of new VIP invoice uses original snapshot after configuration change',async t=>{
 const h=fixture(t),r=await h.issue();let captured
 const service=compileService({'./vip-payments':{applyVipPayment:async()=>({status:'review_required',reason:'synthetic_review'})},'./ton-vip-verifier':{verifyTonVipPayment:async(deps,invoice)=>{captured={deps,invoice};return {status:'verified',evidence:{}}}},'./vip-ton-discovery':{discoverVipTrace:async()=>({traceId:'aa'.repeat(32)})}})
 const result=await service.confirmVipCrypto(h.db,OWNER,{reference:r.reference,plan:'weekly'},sender)
 assert.equal(result.status,'review_required');assert.equal(captured.deps.recipient,address);assert.equal(captured.invoice.expectedAmountUnits,2000000)
})
test('legacy transfer cannot bypass versioned dispatch of a new VIP invoice',async t=>{
 const h=fixture(t),r=await h.issue();let calls=0
 const endpoint=compile('app/api/ton-pay/create-transfer/route.ts',{'@/lib/digital-purchase-policy':legacyTonPolicy,'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:OWNER})},'@/lib/db-queries':{},'@/lib/crypto-invoices':{},'@/lib/turso':{db:h.db},'@ton/core':require('@ton/core'),'@ton/ton':{TonClient:class{open(){calls++;throw Error('RPC forbidden')}},JettonMaster:{}},'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}})
 const response=await endpoint.POST(new Request('https://local.invalid/api/ton-pay/create-transfer',{method:'POST',headers:{'x-telegram-id-validated':OWNER},body:JSON.stringify({reference:r.reference,amount:2,recipientAddr:address,senderAddr:sender})}))
 assert.equal(response.status,409);assert.equal(calls,0)
})
async function parallel(file,jobs){
 const {Worker}=require('node:worker_threads'),path=require('node:path')
 const workers=jobs.map(job=>new Worker(path.resolve('tests/helpers/bl18-vip-ton-worker.cjs'),{workerData:{file,...job}}))
 const ready=workers.map(w=>new Promise((resolve,reject)=>{w.once('message',m=>m.ready?resolve():reject(Error(JSON.stringify(m))));w.once('error',reject)}))
 await Promise.all(ready)
 const results=workers.map(w=>new Promise((resolve,reject)=>{let value;w.on('message',m=>{value=m});w.once('error',reject);w.once('exit',code=>code===0&&!value?.error?resolve(value):reject(Error('worker exit '+code+' '+JSON.stringify(value))))}))
 workers.forEach(w=>w.postMessage('go'));return Promise.all(results)
}
test('two physical workers emit one invoice and exclusively claim dispatch; restart replays it',async t=>{
 const h=fixture(t),id=crypto.randomUUID(),jobs=Array.from({length:2},()=>({owner:OWNER,requestId:id,plan,recipient:address,action:'issue'}))
 const result=await parallel(h.file,jobs)
 assert.equal(result[0].row.reference,result[1].row.reference)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM vip_ton_intents').get().n,1)
 const dispatch=await parallel(h.file,Array.from({length:2},()=>({owner:OWNER,requestId:id,action:'dispatch',sender})))
 assert.deepEqual(dispatch.map(r=>r.claimed).sort(),[false,true])
 const restart=await parallel(h.file,[jobs[0]])
 assert.equal(restart[0].row.reference,result[0].row.reference);assert.equal(restart[0].row.wallet_dispatched,1)
})

test('versioned VIP boundaries reject absent identity and foreign ownership before provider work',async t=>{
 const h=fixture(t),r=await h.issue();let rpc=0,authenticated=false,owner=OWNER
 const http=compile('lib/vip-ton-http.ts',{'./digital-purchase-policy':legacyTonPolicy,'./telegram-auth':{authenticateTelegramRequest:async()=>authenticated?{ok:true,telegramId:owner}:{ok:false,status:401,error:'unauthorized'}},'./turso':{db:h.db},'./constants':{VIP_PLANS:[],usdtToUnits:()=>{throw Error('catalog forbidden')}},'./vip-availability':{VIP_PURCHASES_ENABLED:false},'./vip-ton-intents':h.lib,'@ton/core':require('@ton/core'),'@ton/ton':{TonClient:class{open(){rpc++;throw Error('external forbidden')}},JettonMaster:{}}})
 const request=()=>new Request('https://local.invalid/vip',{method:'POST',body:JSON.stringify({request_id:r.request_id})})
 assert.equal((await http.vipTonHttp(request(),'transfer')).status,401)
 authenticated=true;owner=OTHER
 assert.equal((await http.vipTonHttp(request(),'transfer')).status,404)
 owner=OWNER
 assert.equal((await http.vipTonHttp(request(),'status')).status,200)
 assert.equal((await http.vipTonHttp(new Request('https://local.invalid/vip',{method:'POST',body:JSON.stringify({request_id:r.request_id,plan:'weekly'})}),'invoice')).status,200)
 assert.equal(rpc,0)
})
test('versioned VIP transfer derives amount and recipient from snapshot and returns payload only once',async t=>{
 const h=fixture(t),r=await h.issue(),ton=require('@ton/core')
 const http=compile('lib/vip-ton-http.ts',{'./digital-purchase-policy':legacyTonPolicy,'./telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:OWNER})},'./turso':{db:h.db},'./constants':{VIP_PLANS:[],usdtToUnits:()=>1},'./vip-availability':{VIP_PURCHASES_ENABLED:false},'./vip-ton-intents':h.lib,'@ton/core':ton,'@ton/ton':{TonClient:class{open(){return {getWalletAddress:async()=>ton.Address.parse(sender)}}},JettonMaster:{create:()=>({})}}})
 const request=()=>new Request('https://local.invalid/vip',{method:'POST',body:JSON.stringify({request_id:r.request_id,sender_address:sender,recipientAddr:sender,amount:1})})
 const response=await http.vipTonHttp(request(),'transfer'),body=await response.json()
 assert.equal(response.status,200);assert.equal(body.reference,r.reference)
 const slice=ton.Cell.fromBoc(Buffer.from(body.payload,'base64'))[0].beginParse();slice.loadUint(32);slice.loadUintBig(64)
 assert.equal(slice.loadCoins(),2000000n);assert.equal(slice.loadAddress().toRawString(),address)
 const saved=await h.lib.readVipTonIntent(h.db,OWNER,r.request_id);assert.equal(saved.wallet_dispatched,1)
 assert.equal((await http.vipTonHttp(request(),'transfer')).status,409)
})
