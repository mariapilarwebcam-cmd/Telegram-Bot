import { withPrivateRoute } from '@/lib/private-route'
import { NextResponse } from 'next/server'
import { db } from '@/lib/turso'
import { getUser } from '@/lib/db-queries'
import { onboardingState } from '@/lib/onboarding-state'
import { attributeReferral,recoverReferralBenefits,notifyRegistrationReferral,retainRegistrationReferral } from '@/lib/registration-referrals'
import { REFERRAL_MIN_MESSAGES } from '@/lib/constants'
async function bl12_POST(request:Request){
 try{
  const owner=request.headers.get('x-telegram-id-validated')
  if(!owner)return NextResponse.json({error:'No autorizado'},{status:401})
  const body=await request.json().catch(()=>({}))
  const code=String(body.referral_code||'').replace('@','').trim()
  if(!code)return NextResponse.json({error:'Código inválido'},{status:400})
  const user=await getUser(owner)
  if(!user)return NextResponse.json({error:'referral_user_missing'},{status:409})
  if(!onboardingState(user).complete){
   // Preserve an invitation during registration without attributing or settling it here.
   if(!/^[a-z0-9_-]{1,64}$/i.test(code))return NextResponse.json({error:'invalid_referral_code'},{status:400})
   if(!await retainRegistrationReferral(db,owner,code))return NextResponse.json({error:'referral_not_confirmed'},{status:409})
   return NextResponse.json({ok:true,durable:true,pending:true})
  }
  const result=await attributeReferral(db,owner,code)
  if(result.status==='review_required')return NextResponse.json({error:'referral_review_required'},{status:409})
  if(result.status!=='created'&&result.status!=='existing')return NextResponse.json({error:'referral_not_confirmed'},{status:409})
  if(result.status==='created')await notifyRegistrationReferral(db,result.referrerId)
  const reward=await recoverReferralBenefits(db,owner)
  return NextResponse.json({ok:true,durable:true,already:result.status==='existing',
   pending:result.status==='created',paid:result.paid||reward.status==='applied'||reward.status==='already_paid',
   message:'Referido registrado. Se pagará cuando envíe '+REFERRAL_MIN_MESSAGES+' mensajes.'})
 }catch(error:any){
  if(error?.message==='referral_self')return NextResponse.json({error:'No puedes referirte a ti mismo',code:'referral_self'},{status:400})
  if(error?.message==='referral_code_invalid')return NextResponse.json({error:'Código inválido',code:'referral_code_invalid'},{status:404})
  if(error?.message==='referral_user_missing')return NextResponse.json({error:'referral_user_missing'},{status:409})
  console.warn('[referral] registration not confirmed')
  return NextResponse.json({error:'referral_unavailable'},{status:503})
 }
}

export const POST=withPrivateRoute('write',bl12_POST,'registration')
