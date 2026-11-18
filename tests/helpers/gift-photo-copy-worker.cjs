const {workerData,parentPort}=require('node:worker_threads'),crypto=require('node:crypto'),{connect}=require('./gacha-operations-fixture.cjs'),{compile}=require('./photo-rights-harness.cjs')
const raw=connect(workerData.file),db={transaction:async mode=>{const tx=await raw.transaction(mode);return {...tx,execute:x=>tx.execute(typeof x==='string'?{sql:x,args:[]}:x)}}}
const core=compile('lib/gift-events.ts',{'node:crypto':crypto,'./outfits':compile('lib/outfits.ts')})
const service=core.createGiftEventService(db,{env:{GIFT_EVENTS_ENABLED:'true'},assertAssignmentReady:async()=>{},generate:async()=>{throw Error('forbidden')}})
service.public.create({userId:'u',characterId:workerData.characterId,outfitKey:'outfit_maid_sexy',idempotencyKey:workerData.key}).then(result=>parentPort.postMessage({ok:true,eventId:result.event.id})).catch(error=>{if(error.code!=='inventory_unavailable'){console.error(error);process.exitCode=1}else parentPort.postMessage({ok:false,error:error.code})})
