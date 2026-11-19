import {onboardingState,onboardingFlag,validOnboardingGender,validOnboardingInterest} from './onboarding-state'
import {USER_COLS} from './db-queries'
type SQL={execute(input:any):Promise<{rows:any[];rowsAffected:number}>}
type Tx=SQL&{commit():Promise<void>;rollback():Promise<void>;close?():void}
type DB=SQL&{transaction(mode:'write'):Promise<Tx>}
export class OnboardingError extends Error{
 constructor(public status:number,public code:string,public user:any=null){super(code)}
 get onboarding(){return onboardingState(this.user)}
}
export function validateOnboardingInput(step:unknown,value:unknown){
 if(typeof step!=='string'||typeof value!=='string'||
  !(step==='age'&&(value==='confirm'||value==='decline')||step==='gender'&&validOnboardingGender(value)||step==='interest'&&validOnboardingInterest(value)))throw new OnboardingError(400,'invalid_onboarding_input')
}
const readUser=async(db:SQL,owner:string)=>(await db.execute({sql:'SELECT '+USER_COLS+' FROM users WHERE telegram_id=?',args:[owner]})).rows[0]??null
export async function assertOnboardingReady(db:SQL,owner:string){
 const user=await readUser(db,owner)
 if(!onboardingState(user).complete)throw new OnboardingError(409,'onboarding_required',user)
 return user
}
export async function advanceOnboarding(db:DB,owner:string,step:unknown,value:unknown){
 validateOnboardingInput(step,value)
 const tx=await db.transaction('write');let committing=false
 try{
  const before=await readUser(tx,owner)
  if(!before)throw new OnboardingError(409,'onboarding_user_missing')
  if(step!=='age'&&!onboardingFlag(before.age_verified)||step==='interest'&&!validOnboardingGender(before.gender))throw new OnboardingError(409,'onboarding_out_of_order',before)
  let update:string|undefined,args:any[]=[]
  const now=new Date().toISOString()
  if(step==='age'&&value==='confirm'&&!onboardingFlag(before.age_verified)){
   update='UPDATE users SET age_verified=1,age_verified_at=COALESCE(age_verified_at,?),updated_at=? WHERE telegram_id=?';args=[now,now,owner]
  }else if(step==='gender'&&before.gender!==value){
   update="UPDATE users SET gender=?,updated_at=? WHERE telegram_id=? AND age_verified IN(1,'1')";args=[value,now,owner]
  }else if(step==='interest'&&(before.interested_in!==value||!onboardingFlag(before.onboarding_complete))){
   update="UPDATE users SET interested_in=?,onboarding_complete=1,updated_at=? WHERE telegram_id=? AND age_verified IN(1,'1') AND gender IN('male','female')";args=[value,now,owner]
  }
  if(update){const result=await tx.execute({sql:update,args});if(result.rowsAffected!==1)throw new OnboardingError(409,'onboarding_out_of_order',before)}
  const user=await readUser(tx,owner)
  if(!user)throw new OnboardingError(503,'onboarding_state_unavailable')
  const state=onboardingState(user)
  committing=true;await tx.commit()
  return {ok:true,user,onboarding:state,next:state.next,...(step==='age'&&value==='decline'?{declined:true}:{})}
 }catch(error){await tx.rollback().catch(()=>{});if(committing)throw new OnboardingError(503,'onboarding_commit_unconfirmed');throw error}
 finally{try{tx.close?.()}catch{/* The durable result remains authoritative; no retry or economic action. */}}
}
