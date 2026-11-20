import type {Client} from '@libsql/client'
import {proveAppliedPurchase} from './db-queries'
export async function starsCreditStatus(db:Client,owner:string,reference:string){
 if(!/^stars_v1_[a-f0-9]{32}$/.test(reference))return {status:400,body:{error:'invalid_invoice_reference'}}
 const invoice=(await db.execute({sql:'SELECT * FROM stars_invoices WHERE invoice_payload=? AND telegram_id=?',args:[reference,owner]})).rows[0]
 if(!invoice)return {status:404,body:{error:'invoice_not_found'}}
 const receipts=(await db.execute({sql:`SELECT * FROM stars_payment_inbox WHERE bot_id=? AND invoice_payload=? AND telegram_id=?`,args:[invoice.bot_id,reference,owner]})).rows
 const applied=receipts.find(r=>r.status==='applied'&&r.identity_conflict===0&&r.telegram_charge_id===invoice.consuming_charge_id&&r.currency===invoice.currency&&r.total_amount===invoice.total_amount&&r.plan_json===invoice.plan_json&&r.applied_at)
 if(applied){const proof=await proveAppliedPurchase({telegram_id:owner,telegram_charge_id:String(applied.telegram_charge_id)},JSON.parse(String(invoice.plan_json)));if(proof.state==='applied')return {status:200,body:{status:'paid',reference}}}
 return {status:200,body:{status:receipts.some(r=>r.status==='review_required'||r.identity_conflict!==0)?'review_required':'pending',reference}}
}
