'use strict'
const {parentPort,workerData}=require('node:worker_threads')
const {createStarsSqliteScope}=require('../helpers/stars-local-sqlite.cjs')
const {economicFixture}=require('../ton-gem-integration.test.cjs')
const {routes}=require('../helpers/crypto-invoice-harness.cjs')
;(async()=>{
 const scope=createStarsSqliteScope()
 try{
  const db=scope.createClient({url:'file:'+workerData.file})
  await db.execute('PRAGMA busy_timeout=10000')
  const {lib}=economicFixture().loadDbQueries(db)
  const barrier=new Int32Array(workerData.barrier)
  parentPort.postMessage({ready:true})
  if(Atomics.wait(barrier,0,0,10000)==='timed-out')throw Error('race barrier timeout')
  let result
  if(workerData.kind==='stars'){
    try{result=await lib.applyGemPurchaseAtomic(workerData.input)}
    catch(e){result={status:'rejected',reason:e.message}}
  }else if(workerData.kind==='transfer'){
    result=await routes(lib).post('app/api/ton-pay/create-transfer/route.ts',workerData.input)
  }else if(workerData.kind==='issue'){
    result=await routes(lib).post('app/api/create-crypto-invoice/route.ts',workerData.input)
  }else{
    result=await routes(lib).post('app/api/check-crypto-payment/route.ts',{reference:workerData.reference})
  }
  parentPort.postMessage({result})
 }finally{scope.close();if(scope.stats().open!==0)throw Error('Leaked physical connection')}
})().catch(e=>{throw e})
