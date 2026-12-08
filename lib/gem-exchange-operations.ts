// Durable identities project the existing gem_transactions ledger; never a second ledger.
import {creditAcquiredMessages} from './acquired-messages'
import type {Client,Transaction} from '@libsql/client'
export const validExchangeId=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)
export const validExchangeAmount=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=2&&v%2===0&&Number.isSafeInteger(v/2*3)
type SQL=Pick<Client,'execute'>
export async function exchangeSchemaReady(db:SQL){
 const names=['gem_exchange_operations','exchange_identity_immutable','exchange_no_replace','exchange_no_delete','exchange_ledger_immutable','exchange_ledger_no_delete','exchange_receipt_valid','exchange_ledger_no_replace']
 const found=await db.execute({sql:'SELECT name FROM sqlite_schema WHERE name IN ('+names.map(()=>'?').join(',')+')',args:names})
 if(found.rows.length!==names.length)throw Error('exchange_schema_unavailable')
 await db.execute('SELECT user_id,request_id,gems,messages,ledger_id,result_json FROM gem_exchange_operations LIMIT 0')
}
export async function recoverGemExchange(db:SQL,owner:string,requestId:string){
 if(!validExchangeId(requestId))throw Error('invalid_operation_input')
 await exchangeSchemaReady(db)
 const row=(await db.execute({sql:'SELECT * FROM gem_exchange_operations WHERE user_id=? AND request_id=?',args:[owner,requestId]})).rows[0]
 return row?{row,result:JSON.parse(String(row.result_json))}:null
}
export async function convertGems(db:Pick<Client,'execute'|'transaction'>,owner:string,requestId:string,gems:number){
 if(!validExchangeId(requestId)||!validExchangeAmount(gems))throw Error('invalid_operation_input')
 await exchangeSchemaReady(db)
 let tx:Transaction|undefined,committing=false
 try{
  tx=await db.transaction('write')
  const prior=(await tx.execute({sql:'SELECT * FROM gem_exchange_operations WHERE user_id=? AND request_id=?',args:[owner,requestId]})).rows[0]
  if(prior){if(Number(prior.gems)!==gems)throw Error('exchange_intent_conflict');const result=JSON.parse(String(prior.result_json));await tx.rollback();return result}
  const messages=gems/2*3
  const changed=await tx.execute({sql:"UPDATE users SET gems=gems-?,purchased_gems=MAX(COALESCE(purchased_gems,0)-?,0),bonus_gems=COALESCE(bonus_gems,0)+?,updated_at=datetime('now') WHERE telegram_id=? AND typeof(gems)='integer' AND gems>=? AND typeof(COALESCE(bonus_gems,0))='integer' AND COALESCE(bonus_gems,0)>=0 AND COALESCE(bonus_gems,0)<=? RETURNING gems,bonus_gems",args:[gems,gems,messages,owner,gems,Number.MAX_SAFE_INTEGER-messages]})
  if(changed.rows.length!==1)throw Error('insufficient_gems')
  const ledger=await tx.execute({sql:'INSERT INTO gem_transactions(telegram_id,amount,transaction_type,description) VALUES(?,?,?,?)',args:[owner,-gems,'exchange',`Cambio de ${gems} gemas por ${messages} mensajes`]})
  const ledgerId=Number(ledger.lastInsertRowid)
  if(!Number.isSafeInteger(ledgerId)||ledgerId<=0)throw Error('exchange_ledger_unconfirmed')
  const result={success:true,protocol:'exchange_v2',request_id:requestId,remaining_gems:Number(changed.rows[0].gems),remaining_bonus_gems:Number(changed.rows[0].bonus_gems),exchanged:{gems,messages}}
  await tx.execute({sql:'INSERT INTO gem_exchange_operations(user_id,request_id,gems,messages,ledger_id,result_json) VALUES(?,?,?,?,?,?)',args:[owner,requestId,gems,messages,ledgerId,JSON.stringify(result)]})
  await creditAcquiredMessages(tx,owner,messages)
  committing=true;await tx.commit();return result
 }catch(error){
  await tx?.rollback().catch(()=>{})
  if(committing){
   tx?.close();tx=undefined
   try{const saved=await recoverGemExchange(db,owner,requestId);if(saved){if(Number(saved.row.gems)!==gems)throw Error('exchange_intent_conflict');return saved.result}}catch{/* Never guess whether commit persisted. */}
   throw Error('exchange_commit_uncertain')
  }
  throw error
 }finally{tx?.close()}
}
