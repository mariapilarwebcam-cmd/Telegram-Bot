import {withCronMonitoring} from '@/lib/cron-monitor'
import {authorizedVipWorker} from '@/lib/vip-inbox'
import {runRecovery,inventoryActivation} from '@/lib/operational-recovery-runner'
import {defaultRecoveryLanes} from '@/lib/operational-recovery-services'
import {measureRecovery} from '@/lib/recovery-db-metrics'
import {db} from '@/lib/turso'
import {conversationLearningHealth} from '@/lib/conversation-learning-jobs'
import {recoveryWorkLanes} from '@/lib/operational-recovery-lanes'
export const dynamic='force-dynamic'
export const maxDuration=60
// Schedule is prepared separately; frequency requires owner confirmation of the Vercel plan.
export const GET=withCronMonitoring('payment-reconciliation',async(request,report)=>{
 if(!authorizedVipWorker(request.headers.get('authorization'),process.env.CRON_SECRET))return Response.json({error:'unauthorized'},{status:401})
 try{
  const {value,metrics}=await measureRecovery(async()=>{
   const result=await runRecovery(db,defaultRecoveryLanes(),45000,{workLanes:sql=>recoveryWorkLanes(sql,{bot:process.env.TELEGRAM_BOT_TOKEN?.split(':')[0],stars:process.env.PAYMENT_RECONCILIATION_ENABLED==='true'&&process.env.STARS_PAYMENT_RECOVERY_ENABLED==='true',ton:process.env.PAYMENT_RECONCILIATION_ENABLED==='true'&&process.env.TON_VERIFIED_RECOVERY_ENABLED==='true'})})
   if(!('busy' in result))await inventoryActivation(db)
   return result
  })
  const learning=await conversationLearningHealth(db).catch(()=>undefined)
  if(learning?.age_alert)console.warn('[conversation-learning]',{code:'candidate_age_exceeded',oldest_seconds:learning.oldest_seconds,pending:learning.pending,exhausted:learning.exhausted})
  if(Number(learning?.exhausted)>0)console.warn('[conversation-learning]',{code:'candidates_exhausted',exhausted:learning.exhausted,pending:learning.pending,oldest_seconds:learning.oldest_seconds})
  console.info('[operational-recovery]',{...metrics,...value,...(learning?{learning}:{})})
  report(!('busy' in value)&&'errors' in value&&value.errors===0)
  return Response.json({...value,database:metrics,...(learning?{learning}:{})},{status:'errors' in value&&value.errors?503:200})
 }catch{return Response.json({error:'recovery_unavailable'},{status:503})}
})
