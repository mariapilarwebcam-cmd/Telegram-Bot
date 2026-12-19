import {withinRecoveryScope,assertRecoveryOwnership} from './recovery-execution-scope'
import {observeRecoveryDB} from './recovery-db-metrics'
import {one,query,recoverySchema,type DB,type SQL} from './operational-recovery-schema'
import {claimJob,finishJob,incident} from './operational-recovery'
export type Lane={name:string;afterCore?:boolean;run:(db:DB,cursor:string,deadline:number)=>Promise<{cursor:string;processed:number;errors?:number}>}
export function metered(db:DB){
 const metrics={queries:0,writes:0,transactions:0}
 const wrap=(target:any):any=>({execute:async(q:any)=>{metrics.queries++;const sql=typeof q==='string'?q:q.sql;if(!/^\s*(SELECT|PRAGMA|WITH)\b/i.test(sql))metrics.writes++;return target.execute(q)},commit:()=>target.commit(),rollback:()=>target.rollback(),close:()=>target.close?.()})
 return {metrics,db:{...wrap(db),transaction:async(mode:'write')=>{metrics.transactions++;return wrap(await db.transaction(mode))}} as DB}
}
export async function runRecovery(db:DB,lanes:Lane[],budgetMs=45000,options?:{hasWork?:(db:DB)=>Promise<boolean>;workLanes?:(db:DB)=>Promise<string[]>}){
 if(!Number.isInteger(budgetMs)||budgetMs<100||budgetMs>45000)throw Error('recovery_budget_invalid')
 const start=Date.now(),deadline=start+budgetMs
 return withinRecoveryScope([],deadline,()=>runClaimedRecovery(observeRecoveryDB(db),lanes,start,deadline,options))
}
async function runClaimedRecovery(db:DB,lanes:Lane[],start:number,deadline:number,options?:{hasWork?:(db:DB)=>Promise<boolean>;workLanes?:(db:DB)=>Promise<string[]>}){
 const m=metered(db)
 const overall=await claimJob(m.db,'coordinator',60)
 if(!overall)return {busy:true}
 let processed=0,errors=0
 const check=async()=>{if(Date.now()>=deadline)throw Error('recovery_deadline_exceeded');await assertRecoveryOwnership(m.db,[overall]);if(Date.now()>=deadline)throw Error('recovery_deadline_exceeded')}
 try{
  await check()
  const runnable=options?.workLanes?await withinRecoveryScope([overall],deadline,()=>options.workLanes!(observeRecoveryDB(m.db))):undefined
  if((runnable&&runnable.length===0)||(options?.hasWork&&!await withinRecoveryScope([overall],deadline,()=>options.hasWork!(observeRecoveryDB(m.db))))){
   await check();await finishJob(m.db,overall,overall.cursor,true,{...m.metrics,processed:0,errors:0,duration_ms:Date.now()-start})
   if(Date.now()>=deadline)throw Error('recovery_deadline_exceeded')
   return {...m.metrics,idle:true,processed:0,errors:0,duration_ms:Date.now()-start}
  }
  const core=lanes.filter(lane=>!lane.afterCore)
  const offset=(Number(overall.cursor)||0)%Math.max(1,core.length)
  const order=[...core.slice(offset),...core.slice(0,offset),...lanes.filter(lane=>lane.afterCore)]
  for(let n=0;n<order.length&&Date.now()+1000<deadline;n++){
   await check()
   const lane=order[n]
   if(runnable&&!runnable.includes(lane.name))continue
   const job=await claimJob(m.db,lane.name,60)
   if(!job)continue
   const laneDeadline=Math.min(deadline,Date.now()+Math.max(1000,Math.floor((deadline-Date.now())/Math.max(1,(lane.afterCore?order.length:core.length)-n))))
   let r:{cursor:string;processed:number;errors?:number}
   try{r=await withinRecoveryScope([overall,job],laneDeadline,()=>lane.run(observeRecoveryDB(m.db),job.cursor,laneDeadline))}
   catch{
    errors++;await check();await assertRecoveryOwnership(m.db,[overall,job])
    await withinRecoveryScope([overall,job],deadline,()=>incident(observeRecoveryDB(m.db),'worker',lane.name,'recovery_unavailable',Number(job.fence)))
    await withinRecoveryScope([overall],deadline,()=>finishJob(observeRecoveryDB(m.db),job,job.cursor,false,{processed:0},'recovery_unavailable'))
    continue
   }
   await check()
   // A missing/uncertain ACK is failure even if its business effect committed.
   await withinRecoveryScope([overall],deadline,()=>finishJob(observeRecoveryDB(m.db),job,r.cursor,!r.errors,{processed:r.processed},r.errors?'lane_deferred':'ok'))
   await check();processed+=r.processed;errors+=r.errors??0
  }
  await check()
  await finishJob(m.db,overall,String((offset+1)%Math.max(1,core.length)),errors===0,{...m.metrics,processed,errors,duration_ms:Date.now()-start},errors?'queues_deferred':'ok')
  if(Date.now()>=deadline)throw Error('recovery_deadline_exceeded')
  return {...m.metrics,processed,errors,duration_ms:Date.now()-start}
 }catch(error){await finishJob(m.db,overall,overall.cursor,false,{errors:1},'coordinator_unavailable').catch(()=>{});throw error}
}

export async function inventoryActivation(db:SQL){
 const row=await one(db,"SELECT activation_key FROM inventory_limits_activation WHERE id=1")
 if(!row)await incident(db,'configuration','inventory_limits','inventory_limits_not_active')
 return {active:!!row}
}
export async function recoveryHealth(db:SQL,maximumAge:number){
 if(!Number.isSafeInteger(maximumAge)||maximumAge<60||maximumAge>86400)throw Error('health_interval_required')
 const row=await one(db,"SELECT last_started,last_finished,last_code,unixepoch() now FROM recovery_jobs WHERE name='coordinator'")
 return {healthy:!!row&&row.last_finished!==null&&row.now-row.last_finished<=maximumAge&&row.last_code==='ok',age_seconds:row?.last_finished==null?null:row.now-row.last_finished,evidence_version:Number(row?.last_started??0),last_code:row?.last_code??'never_ran'}
}
