'use strict'
const {parentPort,workerData}=require('node:worker_threads')
const {createStarsSqliteScope}=require('./stars-local-sqlite.cjs')
const {load}=require('./bl18-exchange-fixture.cjs')
const scope=createStarsSqliteScope(),db=scope.createClient({url:'file:'+workerData.file})
;(async()=>{try{await db.execute('PRAGMA busy_timeout=10000');const result=await load().convertGems(db,'123',workerData.id,workerData.gems);parentPort.postMessage({result})}catch(e){parentPort.postMessage({error:e.message})}finally{scope.close()}})()
