import { REFERRAL_MESSAGES,REFERRAL_MIN_MESSAGES,REFERRAL_PURCHASE_COMMISSION_PCT } from './constants'

type SQL={execute(input:{sql:string;args:any[]}):Promise<any>}
type Tx=SQL&{commit():Promise<void>;rollback():Promise<void>;close?():void}
export type RegistrationDB=SQL&{transaction(mode:'write'):Promise<Tx>}
async function row(db:SQL,sql:string,args:any[]=[]){return (await db.execute({sql,args})).rows[0]??null}
async function atomic<T>(db:RegistrationDB,work:(tx:Tx)=>Promise<T>):Promise<T>{
 const tx=await db.transaction('write');let committing=false
 try{const result=await work(tx);committing=true;await tx.commit();return result}
 catch(error){let rollbackError:unknown;try{await tx.rollback()}catch(e){rollbackError=e}
  if(committing)throw new Error('registration_commit_uncertain',{cause:error})
  if(rollbackError)throw new Error('registration_rollback_uncertain',{cause:{error,rollbackError}})
  throw error
 }finally{tx.close?.()}
}
export async function createRegisteredUser(db:RegistrationDB,data:{
 telegram_id:string;first_name?:string;username?:string|null;language?:string;
 referral_code:string;pending_referral_code?:string|null
}){
 return atomic(db,async tx=>{
  const existing=await row(tx,'SELECT * FROM users WHERE telegram_id=?',[data.telegram_id])
  if(existing)return existing
  const seen=await row(tx,'SELECT telegram_id FROM telegram_ids_seen WHERE telegram_id=?',[data.telegram_id])
  await tx.execute({sql:'INSERT INTO telegram_ids_seen(telegram_id) VALUES(?) ON CONFLICT(telegram_id) DO NOTHING',args:[data.telegram_id]})
  await tx.execute({sql:
   'INSERT INTO users(telegram_id,first_name,username,language,gems,purchased_gems,bonus_gems,referral_code,referred_by,total_referrals,paying_referrals_count,hook_messages_remaining,hook_used,age_verified,pending_referral_code,gender,interested_in,onboarding_complete,photo_tokens,photo_tokens_at) VALUES(?,?,?,?,0,0,?,?,NULL,0,0,0,0,0,?,NULL,NULL,0,1,unixepoch())',
   args:[data.telegram_id,data.first_name||'User',data.username||null,data.language||'es',seen?0:10,data.referral_code,data.pending_referral_code||null]})
  const created=await row(tx,'SELECT * FROM users WHERE telegram_id=?',[data.telegram_id])
  if(!created)throw Error('registration_user_not_confirmed')
  return created
 })
}

async function identity(tx:SQL,owner:string){
 const user=await row(tx,'SELECT telegram_id,referred_by,pending_referral_code,age_verified FROM users WHERE telegram_id=?',[owner])
 if(!user)throw Error('referral_user_missing')
 const referral=await row(tx,'SELECT id,referrer_id,reward_paid FROM referrals WHERE referred_id=?',[owner])
 const linked=user.referred_by
 if((!!linked)!=(!!referral)||(referral&&String(referral.referrer_id)!==String(linked)))return {user,referral,review:true}
 if(referral&&(String(linked)===owner||!await row(tx,'SELECT telegram_id FROM users WHERE telegram_id=?',[String(linked)])))return {user,referral,review:true}
 return {user,referral,review:false}
}

const cleanReferralCode=(code:unknown)=>typeof code==='string'?code.replace('@','').trim():''
async function findReferrer(tx:SQL,code:string){
 if(!code)return null
 return await row(tx,'SELECT telegram_id FROM users WHERE LOWER(username)=LOWER(?) LIMIT 1',[code])??
  await row(tx,'SELECT telegram_id FROM users WHERE referral_code=? LIMIT 1',[code])
}

export async function retainRegistrationReferral(db:RegistrationDB,owner:string,code:string){
 return atomic(db,async tx=>{
  const state=await identity(tx,owner)
  if(state.review||state.referral)return false
  const pending=cleanReferralCode(state.user.pending_referral_code)
  const prior=await findReferrer(tx,pending)
  if(prior&&String(prior.telegram_id)!==owner)return pending===code

  const replacement=await findReferrer(tx,code)
  if(!replacement)throw Error('referral_code_invalid')
  if(String(replacement.telegram_id)===owner)throw Error('referral_self')
  const saved=await tx.execute({
   sql:"UPDATE users SET pending_referral_code=? WHERE telegram_id=? AND (referred_by IS NULL OR referred_by='') AND pending_referral_code IS ? RETURNING pending_referral_code",
   args:[code,owner,state.user.pending_referral_code??null],
  })
  return saved.rows[0]?.pending_referral_code===code
 })
}

export async function attributeReferral(db:RegistrationDB,owner:string,explicitCode?:string){
 return atomic(db,async tx=>{
  const state=await identity(tx,owner)
  if(state.review)return {status:'review_required' as const}
  if(state.referral){
   if(state.user.pending_referral_code)await tx.execute({sql:'UPDATE users SET pending_referral_code=NULL WHERE telegram_id=?',args:[owner]})
   return {status:'existing' as const,referrerId:String(state.referral.referrer_id),paid:Number(state.referral.reward_paid)===1}
  }
  // Stored bot intent is only applied once age has been confirmed. Explicit API keeps its prior contract.
  if(explicitCode===undefined&&!state.user.age_verified)return {status:'pending' as const}
  const pending=cleanReferralCode(state.user.pending_referral_code)
  const explicit=cleanReferralCode(explicitCode)
  if(!pending&&!explicit)return {status:'none' as const}
  let referrer=await findReferrer(tx,pending)
  if(explicit&&explicit!==pending&&(!referrer||String(referrer.telegram_id)===owner))referrer=await findReferrer(tx,explicit)
  if(!referrer)throw Error('referral_code_invalid')
  if(String(referrer.telegram_id)===owner)throw Error('referral_self')
  await tx.execute({sql:'INSERT INTO referrals(referrer_id,referred_id,reward_paid,referred_message_count) VALUES(?,?,0,0)',args:[String(referrer.telegram_id),owner]})
  const update=await tx.execute({sql:"UPDATE users SET referred_by=?,pending_referral_code=NULL,updated_at=? WHERE telegram_id=? AND (referred_by IS NULL OR referred_by='')",args:[String(referrer.telegram_id),new Date().toISOString(),owner]})
  if(update.rowsAffected!==1)throw Error('referral_link_not_confirmed')
  return {status:'created' as const,referrerId:String(referrer.telegram_id),paid:false}
 })
}
export async function settleReferralReward(db:RegistrationDB,owner:string){
 return atomic(db,async tx=>{
  const state=await identity(tx,owner)
  if(state.review)return {status:'review_required'}
  const referral=state.referral
  if(!referral)return {status:'not_linked'}
  if(Number(referral.reward_paid)===1)return {status:'already_paid'}
  if(referral.reward_paid===null||Number(referral.reward_paid)!==0)return {status:'review_required'}
  const count=await row(tx,"SELECT COUNT(*) AS n FROM conversation_history WHERE telegram_id=? AND role='user'",[owner])
  const total=Number(count?.n)
  if(!Number.isSafeInteger(total)||total<0)throw Error('referral_history_unavailable')
  await tx.execute({sql:'UPDATE referrals SET referred_message_count=MAX(COALESCE(referred_message_count,0),?) WHERE id=?',args:[total,referral.id]})
  if(total<REFERRAL_MIN_MESSAGES)return {status:'not_eligible'}
  const claim=await tx.execute({sql:"UPDATE referrals SET reward_paid=1,reward_paid_at=datetime('now') WHERE id=? AND reward_paid=0",args:[referral.id]})
  if(claim.rowsAffected!==1)throw Error('referral_claim_not_confirmed')
  const credit=await tx.execute({sql:'UPDATE users SET bonus_gems=COALESCE(bonus_gems,0)+?,total_referrals=COALESCE(total_referrals,0)+1,updated_at=? WHERE telegram_id=?',args:[REFERRAL_MESSAGES,new Date().toISOString(),String(referral.referrer_id)]})
  if(credit.rowsAffected!==1)throw Error('referral_referrer_missing')
  await tx.execute({sql:"INSERT INTO gem_transactions(telegram_id,amount,transaction_type,description,charge_id) VALUES(?,?,'referral',?,?)",
   args:[String(referral.referrer_id),REFERRAL_MESSAGES,'Referido verificado ('+REFERRAL_MIN_MESSAGES+'+ mensajes)','referral:'+referral.id+':reward']})
  return {status:'applied'}
 })
}
/** Recovery is optional to the already committed operation; it never calls AI or debits chat. */
export async function recoverReferralBenefits(db:RegistrationDB,owner:string){
 try{
  const attribution=await attributeReferral(db,owner)
  if(attribution.status==='review_required')return {status:'review_required'}
  if(attribution.status==='created')await notifyRegistrationReferral(db,attribution.referrerId)
  return await settleReferralReward(db,owner)
 }catch(error:any){
  const review=['referral_self','referral_code_invalid','referral_user_missing'].includes(error?.message)
  console.warn('[referral] recovery deferred:',review?'review_required':'unavailable')
  return {status:review?'review_required':'unavailable'}
 }
}

/** Move the bot's existing first-attribution notice to the successful Mini App transition. */
export async function notifyRegistrationReferral(db:RegistrationDB,referrerId:string){
 const token=process.env.TELEGRAM_BOT_TOKEN
 if(!token)return
 try{
  const referrer=await row(db,'SELECT language FROM users WHERE telegram_id=?',[referrerId])
  if(!referrer)return
  const es=referrer.language!=='en'
  const text=es
   ? `🎉 ¡Alguien usó tu código!\n\n💬 Recibirás ${REFERRAL_MESSAGES} mensajes cuando mande ${REFERRAL_MIN_MESSAGES} mensajes.\n\n💎 Y ${REFERRAL_PURCHASE_COMMISSION_PCT}% de todo lo que compre.`
   : `🎉 Someone used your code!\n\n💬 You'll receive ${REFERRAL_MESSAGES} messages once they send ${REFERRAL_MIN_MESSAGES} messages.\n\n💎 Plus ${REFERRAL_PURCHASE_COMMISSION_PCT}% of everything they buy.`
  await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(1500),headers:{'Content-Type':'application/json'},
   body:JSON.stringify({chat_id:referrerId,text}),
  })
 }catch{/* Keep the attribution durable without retrying an uncertain Telegram delivery. */}
}
