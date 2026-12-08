import { withPrivateRoute } from '@/lib/private-route'
import { NextResponse } from 'next/server'
import { db } from '@/lib/turso'
import { getUser, getUserByUsernameOrCode } from '@/lib/db-queries'
import { onboardingState } from '@/lib/onboarding-state'
import { attributeReferral,recoverReferralBenefits } from '@/lib/registration-referrals'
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
   if(user.pending_referral_code===code)return NextResponse.json({ok:true,durable:true,pending:true})
   if(user.referred_by||user.pending_referral_code)return NextResponse.json({error:'referral_not_confirmed'},{status:409})
   const referrer=await getUserByUsernameOrCode(code)
   if(!referrer)throw Error('referral_code_invalid')
   if(String(referrer.telegram_id)===owner)throw Error('referral_self')
   const saved=await db.execute({
    sql:"UPDATE users SET pending_referral_code=? WHERE telegram_id=? AND (referred_by IS NULL OR referred_by='') AND (pending_referral_code IS NULL OR pending_referral_code='') RETURNING pending_referral_code",
    args:[code,owner]
   })
   if(saved.rows[0]?.pending_referral_code!==code)return NextResponse.json({error:'referral_not_confirmed'},{status:409})
   return NextResponse.json({ok:true,durable:true,pending:true})
  }
  const result=await attributeReferral(db,owner,code)
  if(result.status==='review_required')return NextResponse.json({error:'referral_review_required'},{status:409})
  if(result.status!=='created'&&result.status!=='existing')return NextResponse.json({error:'referral_not_confirmed'},{status:409})
  const reward=await recoverReferralBenefits(db,owner)
  return NextResponse.json({ok:true,durable:true,already:result.status==='existing',
   pending:result.status==='created',paid:result.paid||reward.status==='applied'||reward.status==='already_paid',
   message:'Referido registrado. Se pagará cuando envíe '+REFERRAL_MIN_MESSAGES+' mensajes.'})
 }catch(error:any){
  if(error?.message==='referral_self')return NextResponse.json({error:'No puedes referirte a ti mismo'},{status:400})
  if(error?.message==='referral_code_invalid')return NextResponse.json({error:'Código inválido'},{status:404})
  if(error?.message==='referral_user_missing')return NextResponse.json({error:'referral_user_missing'},{status:409})
  console.warn('[referral] registration not confirmed')
  return NextResponse.json({error:'referral_unavailable'},{status:503})
 }
}

export const POST=withPrivateRoute('write',bl12_POST,'registration')
