const {parentPort,workerData}=require('node:worker_threads')
const {modules,compile}=require('../helpers/photo-rights-harness.cjs')
const constants=require('../helpers/character-catalog.cjs').constants
;(async()=>{
 const db=modules(workerData.file).db,api=compile('lib/registration-referrals.ts',{'./constants':constants})
 parentPort.postMessage('ready')
 if(Atomics.wait(new Int32Array(workerData.barrier),0,0,10000)==='timed-out')throw Error('barrier timeout')
 const r=workerData.kind==='reward'?await api.settleReferralReward(db,workerData.owner):
  workerData.kind==='link'?await api.attributeReferral(db,workerData.owner,workerData.code):
  await api.createRegisteredUser(db,{telegram_id:workerData.owner,referral_code:workerData.code,first_name:'Synthetic'})
 parentPort.postMessage({result:r})
})().catch(e=>{throw e})
