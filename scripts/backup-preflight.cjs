'use strict'
// Offline protocol only; injected providers must be trusted local test simulators.
const {digest}=require('./backup-validation.cjs')
function simulator(provider){if(!provider||provider.kind!=='local-simulator'||provider.protocol!=='bl20-local-simulator-v1'||!['observe','snapshot','listObjects','getObject','headObject'].every(k=>typeof provider[k]==='function'))throw Error('backup_simulator_required')}
async function bounded(work,ms=2000){if(!Number.isSafeInteger(ms)||ms<1||ms>30000)throw Error('backup_timeout_invalid');let timer;try{return await Promise.race([Promise.resolve().then(work),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('backup_provider_timeout')),ms)})])}finally{clearTimeout(timer)}}
function validObservation(x,sourceId){return x&&Object.keys(x).sort().join(',')==='drained,paused,revision,schemaSha256,sourceId'&&typeof sourceId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(sourceId)&&x.sourceId===sourceId&&typeof x.revision==='string'&&x.revision.length>0&&x.revision.length<=128&&x.paused===true&&x.drained===true&&typeof x.schemaSha256==='string'&&/^[a-f0-9]{64}$/.test(x.schemaSha256)}
async function preflight({provider,sourceId,timeoutMs=2000}){simulator(provider);try{const observation=await bounded(()=>provider.observe(),timeoutMs);const ok=validObservation(observation,sourceId);return {ok,observation:ok?observation:null}}catch{throw Error('backup_preflight_failed')}}
function sameObservation(a,b,sourceId){return validObservation(a,sourceId)&&validObservation(b,sourceId)&&digest(a)===digest(b)}
module.exports={simulator,bounded,validObservation,sameObservation,preflight}
