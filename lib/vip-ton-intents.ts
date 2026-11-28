import type { Client, Transaction } from '@libsql/client'
import { Address } from '@ton/core'
import { randomUUID } from 'node:crypto'
import { findCreditedVip, confirmVipCrypto } from './vip-subscription'

export const VIP_TON_MASTER='EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs'
export const vipTonUuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x)
export type VipTonRow={telegram_id:string;request_id:string;reference:string;plan:string;days:number;expected_amount_units:number;currency:string;network:string;recipient:string;jetton_master:string;wallet_dispatched:number;dispatch_sender:string|null}
export async function requireVipTonSchema(db:Pick<Client,'execute'>){
 const names=['vip_ton_intents','vip_ton_identity_immutable','vip_ton_no_replace','vip_ton_no_delete','vip_ton_invoice_match','vip_ton_dispatch_once','vip_ton_invoice_immutable','vip_ton_invoice_no_replace','vip_ton_invoice_no_delete']
 const rows=await db.execute({sql:'SELECT name FROM sqlite_schema WHERE name IN ('+names.map(()=>'?').join(',')+')',args:names})
 if(rows.rows.length!==names.length)throw Error('vip_ton_schema_unavailable')
 await db.execute('SELECT telegram_id,request_id,reference,plan,days,expected_amount_units,currency,network,recipient,jetton_master,wallet_dispatched,dispatch_sender FROM vip_ton_intents LIMIT 0')
}
export async function readVipTonIntent(db:Pick<Client,'execute'>,owner:string,requestId:string){
 if(!vipTonUuid(requestId))throw Error('invalid_request_id')
 await requireVipTonSchema(db)
 return (await db.execute({sql:'SELECT * FROM vip_ton_intents WHERE telegram_id=? AND request_id=?',args:[owner,requestId]})).rows[0] as unknown as VipTonRow|undefined
}
export async function findVipTonReference(db:Pick<Client,'execute'>,owner:string,reference:string){
 return (await db.execute({sql:'SELECT * FROM vip_ton_intents WHERE telegram_id=? AND reference=?',args:[owner,reference]})).rows[0] as unknown as VipTonRow|undefined
}
function mainnetAddress(raw:string){
 if(Address.isFriendly(raw)&&Address.parseFriendly(raw).isTestOnly)throw Error('vip_ton_configuration_invalid')
 return Address.parse(raw).toRawString()
}
async function write<T>(db:Client,fn:(tx:Transaction)=>Promise<T>):Promise<T>{
 const tx=await db.transaction('write');let committing=false
 try{const value=await fn(tx);committing=true;await tx.commit();return value}
 catch(error){try{await tx.rollback()}catch{};if(committing)throw Error('vip_ton_commit_uncertain');throw error}
 finally{tx.close()}
}
export async function createVipTonIntent(db:Client,owner:string,requestId:string,plan:{id:string;days:number;amountUnits:number},recipient:string){
 if(!vipTonUuid(requestId))throw Error('invalid_request_id')
 await requireVipTonSchema(db)
 const original=await readVipTonIntent(db,owner,requestId)
 if(original){if(original.plan!==plan.id)throw Error('vip_ton_intent_conflict');return original}
 const target=mainnetAddress(recipient)
 if(!['weekly','monthly','quarterly','annual'].includes(plan.id)||!Number.isSafeInteger(plan.amountUnits)||plan.amountUnits<=0)throw Error('vip_ton_configuration_invalid')
 try{return await write(db,async tx=>{
  const previous=(await tx.execute({sql:'SELECT * FROM vip_ton_intents WHERE telegram_id=? AND request_id=?',args:[owner,requestId]})).rows[0] as unknown as VipTonRow|undefined
  if(previous){if(previous.plan!==plan.id)throw Error('vip_ton_intent_conflict');return previous}
  // Preserve the existing historical-cancellation admission rule on this stream.
  const uncertain=await tx.execute({sql:"SELECT id FROM subscriptions WHERE telegram_id=? AND status='cancelled' AND (datetime(expires_at)>datetime('now') OR datetime(expires_at) IS NULL) LIMIT 1",args:[owner]})
  if(uncertain.rows.length)throw Error('historical_cancellation_review')
  const user=await tx.execute({sql:'SELECT telegram_id FROM users WHERE telegram_id=?',args:[owner]});if(!user.rows.length)throw Error('vip_ton_user_unavailable')
  const reference='VIP_'+plan.id+'_'+owner+'_'+randomUUID()
  await tx.execute({sql:"INSERT INTO vip_invoices(reference,telegram_id,payment_method,plan,days,expected_amount_units,currency) VALUES(?,?,'crypto',?,?,?,'USDT')",args:[reference,owner,plan.id,plan.days,plan.amountUnits]})
  await tx.execute({sql:"INSERT INTO vip_ton_intents(telegram_id,request_id,reference,plan,days,expected_amount_units,currency,network,recipient,jetton_master) VALUES(?,?,?,?,?,?,'USDT','ton-mainnet',?,?)",args:[owner,requestId,reference,plan.id,plan.days,plan.amountUnits,target,VIP_TON_MASTER]})
  return (await tx.execute({sql:'SELECT * FROM vip_ton_intents WHERE telegram_id=? AND request_id=?',args:[owner,requestId]})).rows[0] as unknown as VipTonRow
 })}catch(error){if((error as Error).message==='vip_ton_commit_uncertain'){const saved=await readVipTonIntent(db,owner,requestId);if(saved){if(saved.plan!==plan.id)throw Error('vip_ton_intent_conflict');return saved}}throw error}
}
export function vipTonPresentation(row:VipTonRow){return {protocol:'vip_ton_v2',request_id:row.request_id,reference:row.reference,plan:row.plan,days:row.days,amount_units:row.expected_amount_units,currency:row.currency,network:row.network,recipient:row.recipient,jetton_master:row.jetton_master,wallet_dispatched:row.wallet_dispatched===1}}
export async function vipTonStatus(db:Client,owner:string,requestId:string){
 const row=await readVipTonIntent(db,owner,requestId);if(!row)return null
 const credited=await findCreditedVip(db,row.reference,owner)
 return {...vipTonPresentation(row),status:credited?'paid':'pending',...(credited?{subscription:credited}:{})}
}
export async function claimVipTonDispatch(db:Client,row:VipTonRow,sender:string){
 const source=mainnetAddress(sender)
 return write(db,async tx=>{
  const credited=await tx.execute({sql:'SELECT reference FROM vip_processed_payments WHERE reference=? AND telegram_id=?',args:[row.reference,row.telegram_id]})
  if(credited.rows.length)return false
  const result=await tx.execute({sql:'UPDATE vip_ton_intents SET wallet_dispatched=1,dispatch_sender=? WHERE telegram_id=? AND request_id=? AND reference=? AND wallet_dispatched=0',args:[source,row.telegram_id,row.request_id,row.reference]})
  return result.rowsAffected===1
 })
}
export async function confirmVipTonIntent(db:Client,owner:string,requestId:string,body:{trace_id?:unknown;discovery_cursor?:unknown},worker?:{fetcher:typeof fetch;beforeApply:()=>Promise<boolean>}){
 const row=await readVipTonIntent(db,owner,requestId);if(!row)return null
 const credited=await findCreditedVip(db,row.reference,owner)
 if(credited)return {...vipTonPresentation(row),status:'paid',already:true,subscription:credited}
 if(row.network!=='ton-mainnet'||row.jetton_master!==VIP_TON_MASTER||row.currency!=='USDT')throw Error('vip_ton_snapshot_invalid')
 return {...vipTonPresentation(row),...await confirmVipCrypto(db,owner,{reference:row.reference,plan:row.plan,trace_id:body.trace_id,discovery_cursor:body.discovery_cursor},row.recipient,worker)}
}
