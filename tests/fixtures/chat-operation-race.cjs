const {parentPort,workerData}=require('node:worker_threads')
const {createStarsSqliteScope}=require('../helpers/stars-local-sqlite.cjs')
const {core,OWNER}=require('../helpers/chat-operations-harness.cjs')
;(async()=>{const scope=createStarsSqliteScope();try{
 const db=scope.createClient({url:'file:'+workerData.file})
 await db.execute('PRAGMA busy_timeout=10000')
 const api=core(),barrier=new Int32Array(workerData.barrier)
 parentPort.postMessage({ready:true});if(Atomics.wait(barrier,0,0,10000)==='timed-out')throw Error('Barrier timeout')
 let result
 try{
  if(workerData.kind==='start')result={started:await api.beginChatProvider(db,workerData.operation)}
  else result=await api.reserveChat(db,{owner:OWNER,requestId:require('crypto').randomUUID(),characterId:1,
   message:'hola',penalty:0,isVip:false,vipLimit:200,hookGrant:5,...workerData.input})
 }catch(e){result={error:e.message}}
 parentPort.postMessage({result})
}finally{scope.close();if(scope.stats().open)throw Error('Leaked native handle')}})().catch(e=>{throw e})
