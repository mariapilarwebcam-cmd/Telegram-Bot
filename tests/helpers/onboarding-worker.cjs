const {parentPort,workerData}=require('node:worker_threads')
const {load,base}=require('./onboarding-harness.cjs')
;(async()=>{const h=load(base.modules(workerData.file).db);parentPort.postMessage('ready');Atomics.wait(new Int32Array(workerData.gate),0,0,10000);try{const result=await h.advanceOnboarding(h.db,'u',workerData.step,workerData.value);parentPort.postMessage({ok:true,result})}catch(error){parentPort.postMessage({ok:false,error:error.code||error.message})}})()
