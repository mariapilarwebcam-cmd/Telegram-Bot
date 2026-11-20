'use strict'
const {parentPort,workerData:w}=require('node:worker_threads'),crypto=require('node:crypto')
const {compile}=require('./photo-rights-harness.cjs'),{createStarsSqliteScope}=require('./stars-local-sqlite.cjs')
const scope=createStarsSqliteScope(),db=scope.createClient({url:'file:'+w.file})
const lib=compile('lib/vip-ton-intents.ts',{'@ton/core':require('@ton/core'),'node:crypto':crypto,'./vip-subscription':{}})
;(async()=>{
 await db.execute('PRAGMA busy_timeout=10000')
 parentPort.postMessage({ready:true});await new Promise(resolve=>parentPort.once('message',resolve))
 try{
  if(w.action==='issue')parentPort.postMessage({row:await lib.createVipTonIntent(db,w.owner,w.requestId,w.plan,w.recipient)})
  else {const row=await lib.readVipTonIntent(db,w.owner,w.requestId);parentPort.postMessage({claimed:await lib.claimVipTonDispatch(db,row,w.sender)})}
 }finally{scope.close();parentPort.close()}
})().catch(error=>{parentPort.postMessage({error:error.message});try{scope.close()}catch{};parentPort.close();process.exitCode=1})
