import {withCronMonitoring} from '@/lib/cron-monitor'
import {authorizedVipWorker} from '@/lib/vip-inbox'
import {db} from '@/lib/turso'
import {recoveryHealth} from '@/lib/operational-recovery-runner'
export const dynamic='force-dynamic'
export const maxDuration=30
export const GET=withCronMonitoring('recovery-health',async(request,report)=>{
 if(!authorizedVipWorker(request.headers.get('authorization'),process.env.CRON_SECRET))return Response.json({error:'unauthorized'},{status:401})
 const interval=Number(process.env.RECOVERY_EXPECTED_INTERVAL_SECONDS)
 if(!Number.isSafeInteger(interval)||interval<60||interval>86400)return Response.json({error:'recovery_schedule_not_confirmed'},{status:503})
 try{const health=await recoveryHealth(db,interval*2>86400?86400:interval*2);report(health.healthy===true);return Response.json(health,{status:health.healthy?200:503})}
 catch{return Response.json({healthy:false,reason:'health_unavailable'},{status:503})}
})
