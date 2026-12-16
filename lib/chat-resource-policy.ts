// One resource policy; never grants balances, prices, access or media rights.
export const RESOURCE_VERSION=2
export const RESOURCE_LIMITS=Object.freeze({output:650,newMessages:30,newDays:7,buyerDays:90,buyerPurchases:3,buyerDates:2,
 memoryJSON:4096,memoryOperationalReserve:864,workJSON:2048,relationshipBytes:8192,factBytes:160,maxFacts:24,suppressions:32,
 feedbackDays:30,feedbackSamples:3,feedbackSessionSeconds:1800,feedbackShortChars:140,feedbackLongChars:240,feedbackMargin:2,proposalBytes:640,
 learningWindow:96,catchupBytes:3072})
export type EconomicProfile='new_free'|'recurring_free'|'occasional'|'habitual'|'vip'
export const RESOURCE_PROFILES=Object.freeze({
 new_free:{historyRows:6,historyTokens:480,memoryTokens:96,memoryBytes:4096,items:8,consolidate:6,output:480,characters:180,feedbackRows:8},
 recurring_free:{historyRows:2,historyTokens:160,memoryTokens:64,memoryBytes:4096,items:8,consolidate:24,output:384,characters:140,feedbackRows:8},
 occasional:{historyRows:8,historyTokens:640,memoryTokens:192,memoryBytes:8192,items:12,consolidate:12,output:560,characters:220,feedbackRows:16},
 habitual:{historyRows:10,historyTokens:800,memoryTokens:288,memoryBytes:8192,items:16,consolidate:8,output:650,characters:280,feedbackRows:16},
 vip:{historyRows:12,historyTokens:960,memoryTokens:384,memoryBytes:8192,items:24,consolidate:6,output:650,characters:300,feedbackRows:32}
})
export const CHAT_LEVEL_CHAR_LIMITS:Readonly<Record<number,number>>=Object.freeze({1:180,2:180,3:220,4:250,5:300})
export const policyFor=(profile:EconomicProfile)=>RESOURCE_PROFILES[profile]
export const estimatedTokens=(text:string)=>Math.ceil(new TextEncoder().encode(text).length/3)
export function classifyEvidence(x:{vip:boolean;purchases:number;purchaseDays:number;everBuyer:boolean;messages:number;ageDays:number}):EconomicProfile{
 if(x.vip)return 'vip'
 if(x.purchases>=RESOURCE_LIMITS.buyerPurchases&&x.purchaseDays>=RESOURCE_LIMITS.buyerDates)return 'habitual'
 if(x.everBuyer)return 'occasional'
 return x.messages<RESOURCE_LIMITS.newMessages&&x.ageDays<RESOURCE_LIMITS.newDays?'new_free':'recurring_free'
}
export async function economicProfile(db:{execute:(q:any)=>Promise<any>},owner:string,vip:boolean):Promise<{profile:EconomicProfile;evidence:string}>{
 if(vip)return {profile:'vip',evidence:'existing_active_subscription'}
 try{
  const result=await db.execute({sql:`WITH verified AS (
   SELECT 'provider:'||COALESCE((SELECT r.provider_payment_id FROM crypto_invoices i JOIN crypto_payment_receipts r ON r.payment_id=i.consuming_payment_id AND r.invoice_reference=i.reference AND r.telegram_id=i.telegram_id WHERE i.reference=s.telegram_charge_id AND i.telegram_id=s.telegram_id AND r.status='applied'),s.telegram_charge_id) AS identity,COALESCE(s.applied_at,s.created_at) AS paid_at FROM star_purchases s
   WHERE s.telegram_id=? AND s.status='applied' AND s.telegram_charge_id IS NOT NULL AND
   (EXISTS(SELECT 1 FROM stars_payment_inbox r WHERE r.telegram_id=s.telegram_id AND r.telegram_charge_id=s.telegram_charge_id AND r.status='applied' AND r.identity_conflict=0 AND r.currency='XTR' AND r.total_amount=s.stars_amount)
   OR EXISTS(SELECT 1 FROM crypto_invoices i JOIN crypto_payment_receipts r ON r.payment_id=i.consuming_payment_id AND r.invoice_reference=i.reference AND r.telegram_id=i.telegram_id WHERE i.reference=s.telegram_charge_id AND i.telegram_id=s.telegram_id AND r.status='applied'))
   UNION ALL SELECT 'provider:'||p.provider_payment_id,p.applied_at FROM vip_processed_payments p JOIN subscriptions s ON s.id=p.subscription_id AND s.telegram_id=p.telegram_id WHERE p.telegram_id=?
  ),settled AS(SELECT identity,MIN(datetime(paid_at)) AS paid_at FROM verified GROUP BY identity) SELECT EXISTS(SELECT 1 FROM settled) AS buyer,
  (SELECT count(DISTINCT identity) FROM settled WHERE datetime(paid_at)>=datetime('now',?)) AS purchases,
  (SELECT count(DISTINCT date(paid_at)) FROM settled WHERE datetime(paid_at)>=datetime('now',?)) AS days,
  (EXISTS(SELECT 1 FROM star_purchases WHERE telegram_id=? AND status='applied') OR EXISTS(SELECT 1 FROM subscriptions WHERE telegram_id=? AND status IN('active','expired','cancelled') AND stars_paid>0 AND length(trim(telegram_charge_id))>0)) AS credited_history,
  (EXISTS(SELECT 1 FROM star_purchases WHERE telegram_id=?) OR EXISTS(SELECT 1 FROM subscriptions WHERE telegram_id=?)) AS attempts,
  (SELECT count(*) FROM conversation_history WHERE telegram_id=? AND role='user') AS messages,
  COALESCE((SELECT MAX(0,julianday('now')-julianday(created_at)) FROM users WHERE telegram_id=?),0) AS age,
  EXISTS(SELECT 1 FROM subscriptions WHERE telegram_id=? AND status='active' AND datetime(expires_at)>datetime('now')) AS active_vip`,
  args:[owner,owner,'-'+RESOURCE_LIMITS.buyerDays+' days','-'+RESOURCE_LIMITS.buyerDays+' days',owner,owner,owner,owner,owner,owner,owner]})
  const r=result.rows[0];if(!r)throw Error('profile_unavailable')
  return {profile:classifyEvidence({vip:!!r.active_vip,purchases:Number(r.purchases),purchaseDays:Number(r.days),everBuyer:!!r.buyer||!!r.credited_history,messages:Number(r.messages),ageDays:Number(r.age)}),evidence:r.active_vip?'existing_active_subscription':r.buyer?'verified_receipts':r.credited_history?'known_credited_history':r.attempts?'uncredited_attempts':'no_purchase_history'}
 }catch{return {profile:'occasional',evidence:'classification_unavailable_conservative'}}
}
export function selectRecentContext<T extends {role:string;content:string}>(rows:readonly T[],profile:EconomicProfile):T[]{
 const p=policyFor(profile),chosen=new Set<number>()
 // Mandatory floor: latest complete user -> assistant exchange is never clipped.
 let user=-1,assistant=-1
 for(let i=rows.length-1;i>=0;i--){
  if(rows[i].role==='assistant')assistant=i
  if(rows[i].role==='user'&&assistant>i){user=i;break}
 }
 if(user>=0&&assistant>user){chosen.add(user);chosen.add(assistant)}
 let used=[...chosen].reduce((n,i)=>n+estimatedTokens(rows[i].content),0)
 for(let i=rows.length-1;i>=0;i--){
  if(chosen.has(i))continue
  const cost=estimatedTokens(rows[i].content)
  if(chosen.size<p.historyRows&&used+cost<=p.historyTokens){chosen.add(i);used+=cost}
 }
 return [...chosen].sort((a,b)=>a-b).map(i=>rows[i])
}
export function visibleCharacterBudget(profile:EconomicProfile,level:number){return Math.min(policyFor(profile).characters,CHAT_LEVEL_CHAR_LIMITS[level]??CHAT_LEVEL_CHAR_LIMITS[1])}
export type TextUsage={model:string;model_basis:'provider_reported'|'requested';provider:string|null;profile:EconomicProfile|null;policy_version:number;max_output_tokens:number;
 input_tokens:number|null;output_tokens:number|null;reasoning_tokens:number|null;cached_tokens:number|null;reported_cost_usd:number|null;cost_basis:'provider_reported'|'unavailable';estimated_input_tokens:number;finish_reason:string|null}
export type ChatResourceOptions={profile:EconomicProfile;maxTokens:number;maxVisibleChars?:number;onUsage?:(usage:TextUsage)=>void}
export function completionBudget(profile:EconomicProfile,features:{D:boolean;F:boolean;V:boolean}){
 // Keep the approved initial caps. Offline fixtures are not provider/tokenizer certification.
 return Math.min(RESOURCE_LIMITS.output,policyFor(profile).output)
}

export function withResponseBudget(system:string,profile:EconomicProfile,level:number){
 const limit=visibleCharacterBudget(profile,level),pattern=/\b(Máximo |Maximo |Maximum )\d+( caracteres| characters)/
 return pattern.test(system)?system.replace(pattern,(_all,before,after)=>before+limit+after):system+'\nVisible reply: at most '+limit+' characters; complete natural dialogue before optional appendices.'
}

export const RELATIONSHIP_LIMITS=Object.freeze({jsonBytes:1536,sources:8,shortSeconds:1800,longSeconds:14400,shortTurns:2,longTurns:6})
