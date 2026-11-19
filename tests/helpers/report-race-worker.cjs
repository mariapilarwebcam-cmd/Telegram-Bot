const {parentPort,workerData}=require('node:worker_threads')
const {modules}=require('./photo-rights-harness.cjs'),{routes}=require('./feedback-harness.cjs')
;(async()=>{const h=routes(modules(workerData.file).db);parentPort.postMessage('ready');Atomics.wait(new Int32Array(workerData.gate),0,0,15000);const r=workerData.kind==='reaction'?await h.reaction(workerData.body):await h.post(workerData.body??{character_id:1,reason:'other'});parentPort.postMessage({status:r.status,body:await r.json()})})().catch(error=>{throw error})
