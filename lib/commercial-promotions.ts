import {COMMERCIAL_POLICY as P} from './commercial-policy'
import {mediaSchema,mediaOne,type MediaSQL} from './commercial-media-schema'
export function promotionConfiguration(env:Record<string,string|undefined>=process.env){
 const number=(key:string,fallback:number)=>{const s=env[key];if(s===undefined)return fallback;if(!/^[0-9]+$/.test(s))return NaN;return Number(s)}
 const max=number('COMMERCIAL_AUDIO_PROMO_MAX_MICROUSD',P.promoMaxMicrousd),daily=number('COMMERCIAL_AUDIO_PROMO_DAILY_MICROUSD',P.promoDailyMicrousd),monthly=number('COMMERCIAL_AUDIO_PROMO_MONTHLY_MICROUSD',P.promoMonthlyMicrousd),bound=number('COMMERCIAL_AUDIO_PROMO_INTEGRAL_BOUND_MICROUSD',0)
 const campaign=env.COMMERCIAL_AUDIO_PROMO_CAMPAIGN??'',proof=env.COMMERCIAL_AUDIO_PROMO_COST_EVIDENCE_SHA256??''
 const enabled=env.COMMERCIAL_AUDIO_PROMO_ENABLED==='true'&&env.COMMERCIAL_AUDIO_PROMO_OWNER_AUTHORIZED==='true'&&/^[a-z0-9_-]{1,80}$/i.test(campaign)&&/^[a-f0-9]{64}$/.test(proof)&&[max,daily,monthly,bound].every(n=>Number.isSafeInteger(n)&&n>0)&&bound<=max&&max<=daily&&daily<=monthly
 return {enabled,campaign,max,daily,monthly,bound,pauseSeconds:number('COMMERCIAL_AUDIO_PROMO_REVIEW_PAUSE_SECONDS',P.promoPauseSeconds)}
}
export async function reserveAudioPromotion(tx:MediaSQL,x:{user:string;opportunity:string;request:string;now?:number},config=promotionConfiguration()){
 if(!config.enabled||!Number.isSafeInteger(config.pauseSeconds)||config.pauseSeconds<0)throw Error('commercial_promotion_disabled')
 const now=x.now??Math.floor(Date.now()/1000),iso=new Date(now*1000).toISOString(),once='once:'+config.campaign+':'+x.user
 const control=await mediaOne(tx,'SELECT paused_until FROM commercial_promotion_budgets WHERE budget_key=?',['review:'+config.campaign])
 if(Number(control?.paused_until??0)>now)throw Error('commercial_promotion_paused')
 const prior=await mediaOne(tx,'SELECT * FROM commercial_promotion_budgets WHERE budget_key=?',[once])
 if(prior){if(prior.opportunity_id===x.opportunity&&prior.request_id===x.request)return;throw Error('commercial_promotion_already_claimed')}
 const eligible=await mediaOne(tx,"SELECT id FROM inventory_operation_results WHERE user_id=? AND operation_kind='audio' AND status='succeeded' LIMIT 1",[x.user])
 if(eligible)throw Error('commercial_promotion_ineligible')
 const keys=[['day:'+iso.slice(0,10),config.daily],['month:'+iso.slice(0,7),config.monthly]] as const
 for(const [key,limit] of keys){
  await tx.execute({sql:"INSERT OR IGNORE INTO commercial_promotion_budgets(budget_key,campaign,state) VALUES(?,?,'counter')",args:[key,'global']})
  const saved=await tx.execute({sql:'UPDATE commercial_promotion_budgets SET reserved_microusd=reserved_microusd+? WHERE budget_key=? AND paused_until<=? AND reserved_microusd+spent_microusd+?<=?',args:[config.bound,key,now,config.bound,limit]})
  if(saved.rowsAffected!==1)throw Error('commercial_promotion_budget')
 }
 await tx.execute({sql:"INSERT INTO commercial_promotion_budgets(budget_key,campaign,user_id,opportunity_id,request_id,reserved_microusd,period_keys_json,state) VALUES(?,?,?,?,?,?,?,'held')",args:[once,config.campaign,x.user,x.opportunity,x.request,config.bound,JSON.stringify(keys.map(([key])=>key))]})
}
export async function linkPromotionOperation(tx:MediaSQL,user:string,opportunity:string,request:string,operation:number){
 await tx.execute({sql:"UPDATE commercial_promotion_budgets SET operation_id=? WHERE user_id=? AND opportunity_id=? AND request_id=? AND state='held' AND operation_id IS NULL",args:[operation,user,opportunity,request]})
}
// Unknown outcomes retain reservations. No automatic release, regeneration or economic retry.
export async function pauseUnproductiveCampaign(tx:MediaSQL,campaign:string,pauseSeconds=P.promoPauseSeconds,now=Math.floor(Date.now()/1000)){
 if(!Number.isSafeInteger(pauseSeconds)||pauseSeconds<0)throw Error('commercial_promotion_disabled')
 const control=await mediaOne(tx,'SELECT samples,paused_until FROM commercial_promotion_budgets WHERE budget_key=?',['review:'+campaign])
 if(Number(control?.paused_until??0)>now)return false
 // Individual receipts also cover late publications with older operation IDs.
 const group=(await tx.execute({sql:`SELECT DISTINCT o.id,o.user_id,o.published_at FROM commercial_promotion_budgets b JOIN inventory_operation_results o ON o.id=b.operation_id
 WHERE b.campaign=? AND b.user_id=o.user_id AND b.user_id IS NOT NULL AND o.status='succeeded' AND o.refunded=0 AND o.published_at IS NOT NULL AND o.published_at<=?
 AND NOT EXISTS(SELECT 1 FROM commercial_promotion_budgets r WHERE r.budget_key='review-sample:'||?||':'||o.id)
 ORDER BY o.published_at,o.id LIMIT ?`,args:[campaign,now-7*86400,campaign,P.promoReviewSamples]})).rows
 if(group.length<P.promoReviewSamples)return false
 let converted=false
 for(const o of group){
  const paid=await mediaOne(tx,"SELECT id FROM commercial_media_events WHERE user_id=? AND kind='acquired' AND source='server' AND json_extract(payload_json,'$.funding')='gems' AND created_at>=? AND created_at<=? LIMIT 1",[o.user_id,o.published_at,Number(o.published_at)+7*86400])
  converted ||= !!paid
 }
 for(const o of group)await tx.execute({sql:"INSERT INTO commercial_promotion_budgets(budget_key,campaign,operation_id,state,samples) VALUES(?,?,?,'counter',1)",args:['review-sample:'+campaign+':'+o.id,campaign,o.id]})
 await tx.execute({sql:"INSERT INTO commercial_promotion_budgets(budget_key,campaign,state,samples,paused_until) VALUES(?,?,'counter',?,?) ON CONFLICT(budget_key) DO UPDATE SET samples=commercial_promotion_budgets.samples+excluded.samples,paused_until=excluded.paused_until",args:['review:'+campaign,campaign,group.length,converted?Number(control?.paused_until??0):now+pauseSeconds]})
 return !converted
}
// Commit review metadata independently BEFORE economic admission. A subsequent
// acceptance rollback must preserve this pause and every reviewed-sample receipt.
export async function reviewAudioPromotionCampaign(db:{transaction:(mode:'write')=>Promise<any>},config=promotionConfiguration(),now=Math.floor(Date.now()/1000)){
 if(!config.enabled)return false
 const tx=await db.transaction('write');try{
  if(!await mediaSchema(tx))throw Error('commercial_media_unavailable')
  const paused=await pauseUnproductiveCampaign(tx,config.campaign,config.pauseSeconds,now)
  await tx.commit();return paused
 }catch(e){await tx.rollback().catch(()=>{});throw e}finally{tx.close?.()}
}

export async function settleAudioPromotion(tx:MediaSQL,operation:number){
 const row=await mediaOne(tx,"SELECT * FROM commercial_promotion_budgets WHERE operation_id=? AND user_id IS NOT NULL AND state='held'",[operation])
 if(!row)return
 const completed=await mediaOne(tx,"SELECT published_at FROM inventory_operation_results WHERE id=? AND status='succeeded' AND refunded=0 AND published_at IS NOT NULL",[operation])
 if(!completed)return
 // Integral billed cost is unknown: account the reserved bound conservatively, not as an invoice.
 // Reserve-period keys are frozen in the per-user row so settlement never changes another day's budget.
 const period=JSON.parse(String(row.period_keys_json))
 for(const key of period){
  const r=await tx.execute({sql:'UPDATE commercial_promotion_budgets SET reserved_microusd=reserved_microusd-?,spent_microusd=spent_microusd+? WHERE budget_key=? AND reserved_microusd>=?',args:[row.reserved_microusd,row.reserved_microusd,key,row.reserved_microusd]})
  if(r.rowsAffected!==1)throw Error('commercial_promotion_budget_inconsistent')
 }
 await tx.execute({sql:"UPDATE commercial_promotion_budgets SET spent_microusd=reserved_microusd,reserved_microusd=0,state='settled' WHERE budget_key=? AND state='held'",args:[row.budget_key]})
}
