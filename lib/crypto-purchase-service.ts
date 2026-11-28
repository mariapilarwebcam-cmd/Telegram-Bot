import { discoverAndVerifyTonUsdtPayment } from '@/lib/ton-usdt-verifier'
import { parseCryptoReference,validateCryptoInvoice } from '@/lib/crypto-invoices'
import { assertCryptoInvoiceSchema,getUser,getCryptoInvoice,getCryptoReceipts,getCryptoReviews,recordCryptoReview,recordCryptoReceipt,
  proveLegacyCryptoReplay,proveAppliedPurchase,applyGemPurchaseAtomic,resolveCommissionTarget,
  type CommissionTarget } from '@/lib/db-queries'

export interface CryptoPurchaseServiceOptions {
  fetcher?: typeof fetch
  verifiedOnly?: boolean
  recoveryLeaseToken?: string
  beforeApply?: () => Promise<boolean>
}
const reply=(body:Record<string,any>,init?:{status:number})=>({body,status:init?.status??200})
// Caller supplies the authenticated owner (HTTP) or owner loaded from durable invoice (worker).
export async function checkCryptoPurchase(owner:string,reference:unknown,options:CryptoPurchaseServiceOptions={}) {
  try{
    if(typeof reference!=='string')return reply({error:'Reference invalido'},{status:400})
    const parsed=parseCryptoReference(reference)
    if(!parsed)return reply({error:'Reference invalido'},{status:400})
    if(parsed.telegramId!==owner)return reply({error:'Reference no coincide con la sesi\u00f3n'},{status:403})
    const paidReplay=async()=>{
      const user=await getUser(owner)
      return reply({status:'paid',already:true,remaining_gems:user?.gems||0,
        remaining_purchased_gems:user?.purchased_gems||0,remaining_bonus_gems:user?.bonus_gems||0})
    }
    const review=(reason:string)=>reply({status:'error',reason,review_required:true,reference})
    if(options.verifiedOnly && parsed.legacy)return reply({status:'error',reason:'crypto_recovery_ineligible',review_required:true})
    if(parsed.legacy){
      // Deliberately works without017 or the current catalogue.
      const proof=await proveLegacyCryptoReplay(owner,reference,parsed.type)
      if(proof==='applied')return await paidReplay()
      await recordCryptoReview(reference,owner,proof==='absent'?'legacy_invoice_terms_missing':'legacy_purchase_unproven')
      return review(proof==='absent'?'legacy_invoice_terms_missing':'legacy_purchase_unproven')
    }
    await assertCryptoInvoiceSchema()
    const invoice=await getCryptoInvoice(reference,owner)
    if(!invoice){
      await recordCryptoReview(reference,owner,'crypto_invoice_not_found')
      return review('crypto_invoice_not_found')
    }
    const {plan}=validateCryptoInvoice(invoice,owner)
    const previous=await proveAppliedPurchase({telegram_id:owner,telegram_charge_id:reference},plan)
    let receipts=await getCryptoReceipts(reference,owner)
    if(previous.state==='applied'){
      if(receipts.some(r=>r.payment_id===invoice.consuming_payment_id&&r.status==='applied'))return await paidReplay()
      await recordCryptoReview(reference,owner,'crypto_applied_evidence_conflict')
      return review('crypto_applied_evidence_conflict')
    }
    if(previous.reason!=='purchase_absent'){
      await recordCryptoReview(reference,owner,'crypto_purchase_unproven')
      return review('crypto_purchase_unproven')
    }
    const reviews=await getCryptoReviews(reference,owner)
    if(options.verifiedOnly && reviews.length)return review('crypto_recovery_ineligible')
    if(reviews.some(r=>r.reason==='ambiguous_payment'))return review('ambiguous_payment')
    if(receipts.length>1){
      await recordCryptoReview(reference,owner,'ambiguous_payment')
      return review('ambiguous_payment')
    }
    if(receipts[0]?.status==='review_required')return review(receipts[0].reason||'crypto_review_required')
    let receipt=receipts[0]
    if(options.verifiedOnly && (!receipt || receipts.length!==1 || receipt.status!=='verified'))return review('crypto_recovery_ineligible')
    if(!receipt){
      const result=await discoverAndVerifyTonUsdtPayment({
        fetch:options.fetcher??fetch,recipient:invoice.recipient,apiKey:process.env.TONAPI_KEY
      },{reference,expectedAmountUnits:invoice.expected_amount_units})
      if(result.status==='rejected'){
        if(result.reason==='ambiguous_payment'){
          await recordCryptoReview(reference,owner,result.reason)
          return review(result.reason)
        }
        return reply({status:'pending',reason:result.reason==='provider_unavailable'?'tonapi_error':result.reason})
      }
      receipt=await recordCryptoReceipt(reference,owner,result.evidence)
    }
    if(!await getUser(owner))return reply({error:'Usuario no encontrado'},{status:404})
    let commission:CommissionTarget|null=null
    try{
      const resolved=await resolveCommissionTarget(owner,plan.credit_gems+Math.floor(plan.credit_messages/3))
      if(resolved.status==='resolved')commission=resolved.target
      else if(resolved.status==='referrer_missing'){
        await recordCryptoReview(reference,owner,'commission_referrer_missing')
        return review('commission_referrer_missing')
      }
    }catch{
      return reply({status:'error',reason:'commission_lookup_failed',reference,retryable:true},{status:503})
    }
    let result
    try{
      if(options.beforeApply && !await options.beforeApply())return reply({status:'error',reason:'crypto_recovery_lease_lost',retryable:true},{status:503})
      result=await applyGemPurchaseAtomic({telegram_id:owner,telegram_charge_id:reference,
        is_first_purchase:false,plan,crypto_receipt:{payment_id:receipt.payment_id,...(options.verifiedOnly?{require_no_reviews:true as const,lease_token:options.recoveryLeaseToken}:{})},
        ...(commission?{commission}:{})})
    }catch{
      return reply({status:'error',reason:'credit_failed',reference,review_required:true})
    }
    if(result.status==='duplicate')return await paidReplay()
    if(result.status==='conflict')return review(result.reason)
    if(result.status==='user_missing')return reply({error:'Usuario no encontrado'},{status:404})
    return reply({status:'paid',package_index:invoice.package_index,usdt_amount:invoice.expected_amount_units/1000000,commission_applied:result.commission_applied,
      commission_pending:result.commission_note==='commission_transient_failure',
      amount_added:plan.type==='messages'?plan.credit_messages:plan.credit_gems,
      gems_added:plan.credit_gems,messages_added:plan.credit_messages,is_messages:plan.type==='messages',
      is_hybrid:plan.type==='hybrid',remaining_gems:result.gems,
      remaining_purchased_gems:result.purchased_gems,remaining_bonus_gems:result.bonus_gems})
  }catch{
    return reply({status:'error',reason:'crypto_invoice_unavailable',retryable:true},{status:503})
  }
}
