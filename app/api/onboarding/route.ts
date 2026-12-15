import {withPrivateRoute} from '@/lib/private-route'
import {NextResponse} from 'next/server'
import {db} from '@/lib/turso'
import {getUser} from '@/lib/db-queries'
import {recoverReferralBenefits} from '@/lib/registration-referrals'
import {advanceOnboarding,validateOnboardingInput,OnboardingError} from '@/lib/onboarding'
import {onboardingState} from '@/lib/onboarding-state'
import {readLinguisticPreferences} from '@/lib/linguistic-preferences'
import {publicVoiceOptions} from '@/lib/audio-launch-catalog'
import {effectiveConversationStyle,isConversationStyle,NATURAL_CONVERSATION_ENABLED} from '@/lib/conversation-style'
export const dynamic='force-dynamic'
async function onboarding(request:Request){
 try{
  const owner=request.headers.get('x-telegram-id-validated')
  if(!owner)return NextResponse.json({error:'unauthorized'},{status:401})
  if(request.method==='GET'){
   const user=await getUser(owner)
   if(onboardingState(user).complete){
    const {rows}=await db.execute({sql:'SELECT conversation_style FROM users WHERE telegram_id=?',args:[owner]})
    if(rows.length!==1)throw Error('account_unavailable')
    return NextResponse.json({ok:true,style:effectiveConversationStyle(rows[0].conversation_style)})
   }
   if(onboardingState(user).next!=='preferences')throw new OnboardingError(409,'onboarding_out_of_order',user)
   const {installed,preferences}=await readLinguisticPreferences(db,owner,user.language)
   if(!installed)throw Error('linguistic_schema_missing')
   return NextResponse.json({ok:true,preferences,options:publicVoiceOptions()})
  }
  const body=await request.json().catch(()=>null)
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['step','value'].includes(k)))throw new OnboardingError(400,'invalid_onboarding_input')
  validateOnboardingInput(body.step,body.value)
  const result=await advanceOnboarding(db,owner,body.step,body.value)
  // Existing recovery stays outside the transition and cannot undo its durable state.
  if((body.step==='age'&&body.value==='confirm')||
    (body.step==='preferences'&&result.onboarding.complete&&result.user.pending_referral_code))await recoverReferralBenefits(db,owner)
  return NextResponse.json(result)
 }catch(error){
  if(error instanceof OnboardingError)return NextResponse.json({error:error.code,user:error.user,onboarding:error.onboarding,next:error.onboarding.next},{status:error.status})
  return NextResponse.json({error:'onboarding_unavailable'},{status:503})
 }
}
export const POST=withPrivateRoute('write',onboarding,'registration')
export const GET=withPrivateRoute('read',onboarding,'registration')
export const PUT=withPrivateRoute('write',async(request:Request)=>{
 const owner=request.headers.get('x-telegram-id-validated')
 if(!owner)return NextResponse.json({error:'unauthorized'},{status:401})
 const body=await request.json().catch(()=>null)
 if(!body||typeof body!=='object'||Object.keys(body).join()!=='style'||!isConversationStyle(body.style))
  return NextResponse.json({error:'conversation_style_invalid'},{status:400})
 if(!NATURAL_CONVERSATION_ENABLED)return body.style==='immersive'
  ?NextResponse.json({ok:true,style:'immersive'})
  :NextResponse.json({error:'conversation_style_unavailable'},{status:409})
 const {rows}=await db.execute({sql:'UPDATE users SET conversation_style=? WHERE telegram_id=? RETURNING conversation_style',args:[body.style,owner]})
 if(rows.length!==1)return NextResponse.json({error:'account_unavailable'},{status:503})
 return NextResponse.json({ok:true,style:rows[0].conversation_style})
})
