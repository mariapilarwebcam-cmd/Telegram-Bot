/** New recovery rails are disabled unless both global and rail opt-ins are explicit. */
export async function runPaymentReconciliation(){
 if(process.env.PAYMENT_RECONCILIATION_ENABLED!=='true')return {enabled:false}
 const result:{enabled:boolean;stars?:unknown;ton?:unknown;errors:string[]}={enabled:true,errors:[]}
 const deadline=Date.now()+45000
 if(process.env.STARS_PAYMENT_RECOVERY_ENABLED==='true'){
  const bot=process.env.TELEGRAM_BOT_TOKEN?.split(':')[0]
  if(!bot||!/^[1-9]\d{0,19}$/.test(bot))result.errors.push('stars_not_configured')
  else try{
   const [{db},{runStarsPaymentRecovery}]=await Promise.all([import('./turso'),import('./stars-payment-recovery')])
   const budget=Math.min(20000,deadline-Date.now())
   if(budget<1)result.errors.push('budget_exhausted')
   else result.stars=await runStarsPaymentRecovery(db,bot,{limit:5,budgetMs:budget,itemTimeoutMs:8000})
  }catch{result.errors.push('stars_schema_or_service_unavailable')}
 }
 if(process.env.TON_VERIFIED_RECOVERY_ENABLED==='true'){
  try{
   const {runVerifiedCryptoRecovery}=await import('./crypto-recovery-operations')
   const budget=Math.min(15000,deadline-Date.now())
   if(budget<100)result.errors.push('budget_exhausted')
   else result.ton=await runVerifiedCryptoRecovery({budgetMs:budget,maxItems:5,leaseMs:60000})
  }catch{result.errors.push('ton_schema_or_service_unavailable')}
 }
 // Counts/fixed classifications only. Never log receipts, provider bodies or credentials.
 console.info('[payment-recovery]',result)
 return result
}
