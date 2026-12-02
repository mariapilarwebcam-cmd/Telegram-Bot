import {withCronMonitoring} from '@/lib/cron-monitor'
import {authorizedVipWorker} from '@/lib/vip-inbox'
import {EXPIRE_PHOTO_OFFERS_SQL} from '@/lib/photo-offer-validity'
import {NextResponse} from 'next/server'
export const dynamic='force-dynamic'
export const maxDuration=60
export const GET=withCronMonitoring('maintenance',async(request,report)=>{
 const secret=process.env.CRON_SECRET
 if(!secret)return NextResponse.json({error:'cron_auth_unavailable'},{status:503})
 if(!authorizedVipWorker(request.headers.get('authorization'),secret))return NextResponse.json({error:'unauthorized'},{status:401})
 try{
  const [{db},{runDecay,EXPIRE_SUBSCRIPTIONS_SQL}]=await Promise.all([import('@/lib/turso'),import('@/lib/maintenance-operations')])
  const deadline=Date.now()+45000
  // Independent scheduled observer: detects a stopped recovery route even when that route cannot alert.
  let recoveryWatch:{state:string}={state:'schedule_pending'}
  try{
   const interval=Number(process.env.RECOVERY_EXPECTED_INTERVAL_SECONDS)
   const {recoveryInstalled}=await import('@/lib/operational-recovery-schema')
   if(Number.isSafeInteger(interval)&&interval>=60&&interval<=86400&&await recoveryInstalled(db)){
    const health=await (await import('@/lib/operational-recovery-runner')).recoveryHealth(db,Math.min(86400,interval*2))
    recoveryWatch={state:health.healthy?'healthy':'stale'}
    if(!health.healthy){
     await (await import('@/lib/operational-recovery')).incident(db,'worker','coordinator','heartbeat_stale',health.evidence_version)
     const lane=(await import('@/lib/operational-recovery-services')).defaultRecoveryLanes().find(l=>l.name==='alerts')
     await lane?.run(db,'',Math.min(deadline,Date.now()+8000))
    }
   }
  }catch{recoveryWatch={state:'unavailable'}}

  const offers=await db.execute(EXPIRE_PHOTO_OFFERS_SQL),subscriptions=await db.execute(EXPIRE_SUBSCRIPTIONS_SQL)
  const decay=process.env.MAINTENANCE_DECAY_ENABLED==='true'?{
   tags:await runDecay(db,'tags',{deadline}),triggers:Date.now()<deadline?await runDecay(db,'triggers',{deadline}):{deferred:true}
  }:{enabled:false}
  // No authoritative moderation source: never promote, import or mutate pool membership.
  if(report.enabled){
   let decayOk=false
   try{
    if(!('enabled' in decay)){
     const jobs:Array<{name:string;result:{processed?:number;claimed?:boolean;completed?:boolean;deferred?:boolean}}>=[
      {name:'tags',result:decay.tags},{name:'triggers',result:decay.triggers}]
     const completed=new Set<string>()
     // Same no-claim result covers an already-completed day and an occupied lease.
     // Read-only observation after business transactions; never change the HTTP result.
     if(jobs.some(j=>j.result.claimed===false)){
      const saved=await db.execute({sql:"SELECT job,status FROM maintenance_runs WHERE period=unixepoch()/86400*86400 AND job IN('tags','triggers')",args:[]})
      for(const row of saved.rows)if(row.status==='completed')completed.add(String(row.job))
     }
     decayOk=jobs.every(j=>!j.result.deferred&&(j.result.completed===true||
      j.result.claimed===true&&Number(j.result.processed)>0||j.result.claimed===false&&completed.has(j.name)))
    }
   }catch{/* An unavailable observation cannot invalidate completed maintenance. */}
   report(recoveryWatch.state==='healthy'&&decayOk)
  }
  return NextResponse.json({ok:true,recovery_watch:recoveryWatch,expired_offers:offers.rowsAffected,expired_subscriptions:subscriptions.rowsAffected,decay,promotion:{enabled:false,reason:'moderation_unavailable'}})
 }catch{return NextResponse.json({error:'maintenance_unavailable'},{status:503})}
})
