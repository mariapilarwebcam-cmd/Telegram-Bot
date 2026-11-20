// Read-only routing hints; existing processors remain the authority on intent, rights and effects.
import type {RequestClass} from './request-limits'
export async function recoveryRequest(owner:string,kind:RequestClass,body:any,pathname=''):Promise<boolean>{
 const path=pathname.replace(/\/$/,'')
 const allowed:Partial<Record<RequestClass,string[]>>={
  chat:['/api/chat','/api/chat/operations/send'],image:['/api/generate-image','/api/photos/opportunities/accept'],
  audio:['/api/generate-audio','/api/audio-operations/generate','/api/audio-operations/v2/generate'],
  spin:['/api/gacha/v2/spin'],purchase:['/api/check-crypto-payment','/api/subscription','/api/vip-ton/v2/invoice','/api/vip-ton/v2/confirm'],
  gift:['/api/gifts/process','/api/gifts/v2/process'],write:['/api/outfits/equip','/api/gifts/v2/assign','/api/exchange-gems/v2/convert']}
 if(!allowed[kind]?.includes(path))return false
 if(!body||typeof body!=='object')return false
 const {db}=await import('./turso')
 const row=async(sql:string,args:any[])=>(await db.execute({sql,args})).rows[0]
 const exists=async(name:string)=>!!await row("SELECT name FROM sqlite_schema WHERE type='table' AND name=?",[name])
 const request=body.request_id
 if(kind==='write'&&path==='/api/exchange-gems/v2/convert'&&typeof request==='string'&&request.length===36&&await exists('gem_exchange_operations'))return !!await row('SELECT request_id FROM gem_exchange_operations WHERE user_id=? AND request_id=?',[owner,request])
 if(kind==='purchase'&&path==='/api/vip-ton/v2/confirm'&&typeof request==='string'&&request.length===36&&await exists('vip_ton_intents')&&await exists('vip_processed_payments'))return !!await row('SELECT i.request_id FROM vip_ton_intents i JOIN vip_processed_payments p ON p.reference=i.reference AND p.telegram_id=i.telegram_id WHERE i.telegram_id=? AND i.request_id=?',[owner,request])
 if(kind==='purchase'&&path==='/api/vip-ton/v2/invoice'&&typeof request==='string'&&request.length===36&&await exists('vip_ton_intents'))return !!await row('SELECT request_id FROM vip_ton_intents WHERE telegram_id=? AND request_id=?',[owner,request])
 if(kind==='chat'&&typeof request==='string'&&request.length<=100&&await exists('chat_operations'))return !!await row('SELECT id FROM chat_operations WHERE user_id=? AND request_id=?',[owner,request])
 if((kind==='image'||kind==='audio')&&typeof request==='string'&&request.length<=100&&await exists('inventory_operation_results'))return !!await row('SELECT id FROM inventory_operation_results WHERE user_id=? AND operation_kind=? AND operation_key=?',[owner,kind,request])
 if(kind==='spin'&&typeof request==='string'&&request.length<=100&&await exists('gacha_spin_operations'))return !!await row('SELECT id FROM gacha_spin_operations WHERE user_id=? AND request_id=?',[owner,request.toLowerCase()])
 if(kind==='purchase'&&path==='/api/subscription'){
  if(body.action==='cancel')return true
  if(!['confirm','confirm_crypto'].includes(body.action)||typeof body.reference!=='string'||body.reference.length>200)return false
  const {findCreditedVip}=await import('./vip-subscription')
  return !!await findCreditedVip(db,body.reference,owner)
 }
 if(kind==='purchase'&&path==='/api/check-crypto-payment'&&typeof body.reference==='string'){
  const {parseCryptoReference}=await import('./crypto-invoices')
  const parsed=parseCryptoReference(body.reference)
  if(parsed?.legacy&&parsed.telegramId===owner){const {proveLegacyCryptoReplay}=await import('./db-queries');return await proveLegacyCryptoReplay(owner,body.reference,parsed.type)==='applied'}
 }
 if(kind==='purchase'&&typeof body.reference==='string'&&body.reference.length<=200&&await exists('crypto_invoices'))return !!await row('SELECT reference FROM crypto_invoices WHERE telegram_id=? AND reference=? AND consuming_payment_id IS NOT NULL',[owner,body.reference])
 if(kind==='gift'&&Number.isSafeInteger(body.event_id)&&await exists('gift_events')){
  const event=await row('SELECT id,photo_status FROM gift_events WHERE user_id=? AND id=?',[owner,body.event_id])
  if(!event)return false
  if(event.photo_status==='ready')return true
  if(await exists('gift_photo_operation_details'))return !!await row('SELECT event_id FROM gift_photo_operation_details WHERE event_id=? AND provider_started_at IS NOT NULL',[body.event_id])
 }
 if(kind==='write'&&typeof body.idempotency_key==='string'&&body.idempotency_key.length<=200&&await exists('gift_events'))return !!await row('SELECT id FROM gift_events WHERE user_id=? AND idempotency_key=?',[owner,body.idempotency_key])
 return false
}
