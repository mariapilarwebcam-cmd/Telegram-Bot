import {withPrivateRoute} from '@/lib/private-route'
import {NextResponse} from 'next/server'
import {db} from '@/lib/turso'
import {ensureUser} from '@/lib/db-queries'
import {recoverReferralBenefits} from '@/lib/registration-referrals'
import {advanceOnboarding,validateOnboardingInput,OnboardingError} from '@/lib/onboarding'
export const dynamic='force-dynamic'
async function onboarding(request:Request){
 try{
  const owner=request.headers.get('x-telegram-id-validated')
  if(!owner)return NextResponse.json({error:'unauthorized'},{status:401})
  const body=await request.json().catch(()=>null)
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['step','value'].includes(k)))throw new OnboardingError(400,'invalid_onboarding_input')
  validateOnboardingInput(body.step,body.value)
  if(!await ensureUser(owner))throw new OnboardingError(503,'onboarding_user_unavailable')
  const result=await advanceOnboarding(db,owner,body.step,body.value)
  // Existing recovery stays outside the transition and cannot undo its durable state.
  if((body.step==='age'&&body.value==='confirm')||
    (body.step==='interest'&&result.onboarding.complete&&result.user.pending_referral_code))await recoverReferralBenefits(db,owner)
  return NextResponse.json(result)
 }catch(error){
  if(error instanceof OnboardingError)return NextResponse.json({error:error.code,user:error.user,onboarding:error.onboarding,next:error.onboarding.next},{status:error.status})
  return NextResponse.json({error:'onboarding_unavailable'},{status:503})
 }
}
export const POST=withPrivateRoute('write',onboarding,'registration')
