import {query,one,type DB} from './operational-recovery-schema'
import {claimJob,finishJob,incident} from './operational-recovery'
import {withinRecoveryScope,assertRecoveryOwnership} from './recovery-execution-scope'
import {observeRecoveryDB} from './recovery-db-metrics'
import type {Identity} from './gift-events'

// Original gift delivery, NOT a recovery lane. No inventory admission/consumption.
// initialOnly in the durable worker repeats this check transactionally, before I/O.
const ELIGIBLE=`SELECT e.id,e.user_id,e.character_id FROM gift_events e
 LEFT JOIN gift_photo_operation_details d ON d.event_id=e.id
 WHERE e.photo_status<>'ready' AND COALESCE(d.lease_until,e.lease_until,0)<=unixepoch()
 AND (d.event_id IS NOT NULL OR e.attempt_count=0)
 AND d.provider_started_at IS NULL AND d.artifact_manifest_json IS NULL AND d.review_reason IS NULL
 AND NOT EXISTS(SELECT 1 FROM recovery_jobs j WHERE j.name='gift_send_'||e.id AND j.next_at>unixepoch())`
export async function dispatchOriginalGiftDeliveries(db:DB,process:(identity:Identity,deadline:number)=>Promise<{kind:string}>,budgetMs=45000){
 if(!Number.isInteger(budgetMs)||budgetMs<100||budgetMs>45000)throw Error('gift_dispatch_budget_invalid')
 const deadline=Date.now()+budgetMs
 return withinRecoveryScope([],deadline,()=>dispatchClaimedGift(observeRecoveryDB(db),process,deadline))
}
async function dispatchClaimedGift(db:DB,process:(identity:Identity,deadline:number)=>Promise<{kind:string}>,deadline:number){
 const job=await claimJob(db,'gift_dispatch',60)
 if(!job)return {busy:true}
 let processed=0,errors=0
 try{
  await withinRecoveryScope([job],deadline,async()=>{
   const scoped=observeRecoveryDB(db)
   const row=await one(scoped,ELIGIBLE+' ORDER BY e.id LIMIT 1')
   if(!row)return
   const key='gift_send_'+row.id,state=await one(scoped,'SELECT failures FROM recovery_jobs WHERE name=?',[key]),failures=Math.min(16,Number(state?.failures??0)+1)
   await query(scoped,'INSERT INTO recovery_jobs(name,next_at,failures)VALUES(?,unixepoch()+?,?) ON CONFLICT(name) DO UPDATE SET next_at=excluded.next_at,failures=excluded.failures',[key,Math.min(3600,60*2**Math.min(failures-1,6)),failures])
   const result=await process({userId:String(row.user_id),characterId:Number(row.character_id),eventId:Number(row.id)},deadline)
   if(result.kind==='ready')processed++
   else if(result.kind==='uncertain'){await incident(scoped,'gift',String(row.id),'outcome_uncertain');errors++}
  })
  if(Date.now()>=deadline)throw Error('gift_dispatch_deadline_exceeded')
  await assertRecoveryOwnership(db,[job])
  await finishJob(db,job,job.cursor,errors===0,{processed,errors},errors?'gift_dispatch_deferred':'ok')
  if(Date.now()>=deadline)throw Error('gift_dispatch_deadline_exceeded')
  return {processed,errors}
 }catch(error){await finishJob(db,job,job.cursor,false,{processed,errors:1},'gift_dispatch_unavailable').catch(()=>{});throw error}
}
