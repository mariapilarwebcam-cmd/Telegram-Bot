import { VIP_PLAN_DAYS,vipHistoricalCancellationExists } from './vip-payments'
type SQL={execute(input:any):Promise<{rows:any[]}>}
export async function validateVipStarsCheckout(db:SQL,expectedBotId:string,facts:{
 bot_id:unknown;telegram_id:unknown;invoice_payload:unknown;currency:unknown;total_amount:unknown
}){
 if(facts.bot_id!==expectedBotId||typeof facts.telegram_id!=='string'||!/^[1-9]\d{0,19}$/.test(facts.telegram_id)||
  typeof facts.invoice_payload!=='string'||facts.invoice_payload.length>200||facts.currency!=='XTR'||
  !Number.isSafeInteger(facts.total_amount)||Number(facts.total_amount)<=0)return {ok:false,reason:'invalid_identity_or_amount'}
 const invoice=(await db.execute({sql:'SELECT * FROM vip_invoices WHERE reference=?',args:[facts.invoice_payload]})).rows[0]
 if(!invoice)return {ok:false,reason:'invoice_missing'}
 const parts=facts.invoice_payload.split('_'),plan=invoice.plan as keyof typeof VIP_PLAN_DAYS
 if(parts.length<5||parts[0]!=='vip'||parts[1]!=='sub'||parts[2]!==plan||parts[3]!==facts.telegram_id||
  invoice.telegram_id!==facts.telegram_id||invoice.payment_method!=='stars'||invoice.currency!=='XTR'||
  !Object.prototype.hasOwnProperty.call(VIP_PLAN_DAYS,plan)||invoice.days!==VIP_PLAN_DAYS[plan]||
  !Number.isSafeInteger(invoice.expected_amount_units)||invoice.expected_amount_units!==facts.total_amount)return {ok:false,reason:'invoice_mismatch'}
 const consumed=await db.execute({sql:'SELECT 1 FROM vip_processed_payments WHERE reference=? LIMIT 1',args:[facts.invoice_payload]})
 if(consumed.rows.length)return {ok:false,reason:'invoice_already_applied'}
 const received=await db.execute({sql:'SELECT 1 FROM vip_payment_inbox WHERE invoice_reference=? LIMIT 1',args:[facts.invoice_payload]})
 if(received.rows.length)return {ok:false,reason:'invoice_payment_pending_or_review'}
 if(await vipHistoricalCancellationExists(db,facts.telegram_id))return {ok:false,reason:'historical_cancellation_review'}
 return {ok:true}
}
