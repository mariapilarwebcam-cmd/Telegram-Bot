const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs')
const {compile}=require('./helpers/photo-rights-harness.cjs')
function load(env={}){const calls=[];const lib=compile('lib/payment-reconciliation.ts',{
 './turso':{db:{}},'./stars-payment-recovery':{runStarsPaymentRecovery:async(_db,bot,opt)=>{calls.push(['stars',bot,opt]);return{applied:1}}},
 './crypto-recovery-operations':{runVerifiedCryptoRecovery:async opt=>{calls.push(['ton',opt]);return{paid:1}}}
},env);return{lib,calls}}
test('all recovery stays OFF by default and ignores nonliteral opt-in',async()=>{
 for(const env of [{},{PAYMENT_RECONCILIATION_ENABLED:'1',STARS_PAYMENT_RECOVERY_ENABLED:'true',TON_VERIFIED_RECOVERY_ENABLED:'true'}]){
  const h=load(env);assert.equal((await h.lib.runPaymentReconciliation()).enabled,false);assert.equal(h.calls.length,0)
 }
})
test('global opt-in alone never enables either payment rail',async()=>{
 const h=load({PAYMENT_RECONCILIATION_ENABLED:'true'})
 assert.equal((await h.lib.runPaymentReconciliation()).enabled,true);assert.equal(h.calls.length,0)
})
test('explicit independent rails have fixed bounded server options',async()=>{
 const h=load({PAYMENT_RECONCILIATION_ENABLED:'true',STARS_PAYMENT_RECOVERY_ENABLED:'true',TON_VERIFIED_RECOVERY_ENABLED:'true',TELEGRAM_BOT_TOKEN:'999:synthetic'})
 const result=await h.lib.runPaymentReconciliation();assert.equal(result.errors.length,0)
 assert.equal(h.calls.length,2);assert.equal(h.calls[0][2].limit,5);assert.equal(h.calls[1][1].maxItems,5)
 assert(h.calls[0][2].budgetMs<=20000);assert(h.calls[1][1].budgetMs<=15000)
})
test('eight approved cron entries remain and scheduler authenticates before coordinator and activation checks',async()=>{
 const config=JSON.parse(fs.readFileSync('vercel.json','utf8'));assert.equal(config.crons.filter(x=>x.path==='/api/cron/payment-reconciliation').length,1);assert.equal(config.crons.find(x=>x.path==='/api/cron/payment-reconciliation').schedule,'*/5 * * * *');assert.equal(config.crons.length,8)
 let calls=0
 let activations=0
 const route=compile('app/api/cron/payment-reconciliation/route.ts',{'@/lib/vip-inbox':{authorizedVipWorker:(h,s)=>!!s&&h==='Bearer '+s},'@/lib/operational-recovery-runner':{runRecovery:async(_db,_lanes,budget)=>{calls++;assert.equal(budget,45000);return {errors:0}},inventoryActivation:async()=>{activations++}},'@/lib/operational-recovery-services':{defaultRecoveryLanes:()=>[]},'@/lib/operational-recovery-lanes':{recoveryWorkLanes:()=>[]},'@/lib/recovery-db-metrics':{measureRecovery:async work=>({value:await work(),metrics:{queries:0}})},'@/lib/turso':{db:{}}},{CRON_SECRET:'synthetic'})

 assert.equal((await route.GET(new Request('https://local.invalid/cron'))).status,401);assert.equal(calls,0);assert.equal(activations,0)
 assert.equal((await route.GET(new Request('https://local.invalid/cron',{headers:{Authorization:'Bearer synthetic'}}))).status,200)
 assert.equal(calls,1);assert.equal(activations,1)
})
