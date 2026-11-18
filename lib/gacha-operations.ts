import { awardGacha, GachaRewardError, type GachaTx } from './gacha-rewards'
type Tx = GachaTx & {commit():Promise<void>;rollback():Promise<void>;close():void}
export type GachaDB = {transaction(mode:'write'|'read'):Promise<Tx>}
export type SpinIntent = {protocol:1;kind:'standard';interested_in:string|null}
export type SpinInput = {request_id:string;intent:SpinIntent}
export function parseSpinInput(value:unknown):SpinInput {
 const b=value as any,i=b?.intent
 if(!b||Object.keys(b).sort().join(',')!=='intent,request_id'||typeof b.request_id!=='string'||
  !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(b.request_id)||
  !i||Object.keys(i).sort().join(',')!=='interested_in,kind,protocol'||i.protocol!==1||i.kind!=='standard'||
  !(i.interested_in===null||(typeof i.interested_in==='string'&&i.interested_in.length>0&&i.interested_in.length<=32)))throw Error('invalid_spin_input')
 return {request_id:b.request_id.toLowerCase(),intent:{protocol:1,kind:'standard',interested_in:i.interested_in}}
}
const tables=['gacha_spin_operations','gacha_operations_user_history','gacha_operations_no_replace','gacha_operations_evidence','gacha_operations_no_update','gacha_operations_no_delete']
async function requireSchema(tx:Tx){
 const objects=await tx.execute({sql:"SELECT name FROM sqlite_master WHERE name IN (?,?,?,?,?,?)",args:tables})
 if(objects.rows.length!==tables.length)throw Error('gacha_schema_unavailable')
 await tx.execute({sql:'SELECT intent_json,snapshot_json,history_id,gem_transaction_id,result_json FROM gacha_spin_operations LIMIT 0',args:[]})
}
async function lookup(tx:Tx,owner:string,input:SpinInput){
 const row=(await tx.execute({sql:'SELECT intent_json,result_json FROM gacha_spin_operations WHERE user_id=? AND request_id=?',args:[owner,input.request_id]})).rows[0]
 if(!row)return null
 if(row.intent_json!==JSON.stringify(input.intent))throw Error('gacha_intent_conflict')
 return JSON.parse(row.result_json)
}
const safeError=(error:unknown)=>error instanceof Error?error.message:''
export async function reconcileSpin(db:GachaDB,owner:string,input:SpinInput){
 let tx:Tx|undefined
 try {tx=await db.transaction('read');await requireSchema(tx);const result=await lookup(tx,owner,input);await tx.commit();return result?{status:200,body:result}:{status:404,body:{error:'gacha_operation_not_found',request_id:input.request_id}}}
 catch(e){await tx?.rollback().catch(()=>{});return {status:safeError(e)==='gacha_intent_conflict'?409:503,body:{error:safeError(e)==='gacha_intent_conflict'?'gacha_intent_conflict':'gacha_reconciliation_unavailable',request_id:input.request_id}}}
 finally{tx?.close()}
}
export async function spinOnce(db:GachaDB,owner:string,input:SpinInput){
 let tx:Tx|undefined,committing=false
 try {
  tx=await db.transaction('write');await requireSchema(tx)
  const prior=await lookup(tx,owner,input)
  if(prior){await tx.commit();return {status:200,body:prior}}
  const user=(await tx.execute({sql:'SELECT * FROM users WHERE telegram_id=?',args:[owner]})).rows[0]
  if(!user)throw Error('gacha_user_unavailable')
  if((user.interested_in??null)!==input.intent.interested_in)throw Error('gacha_intent_conflict')
  const prize=await awardGacha(tx,owner,user)
  const balances=(await tx.execute({sql:'SELECT bonus_gems FROM users WHERE telegram_id=?',args:[owner]})).rows[0]
  if(!balances||!Number.isSafeInteger(prize.result.remaining_gems)||!Number.isSafeInteger(prize.result.remaining_purchased_gems)||!Number.isSafeInteger(balances.bonus_gems)||!Number.isSafeInteger(prize.historyId)||prize.historyId<1||
   (prize.cost>0&&(!Number.isSafeInteger(prize.ledgerId)||prize.ledgerId!<1)))throw Error('gacha_evidence_unavailable')
  const result={...prize.result,protocol:1,request_id:input.request_id,reward_quantity:prize.reward.quantity,
   outfit_rarity:prize.reward.effectiveRarity,remaining_bonus_gems:balances.bonus_gems}
  await tx.execute({sql:"INSERT INTO gacha_spin_operations(user_id,request_id,intent_json,status,snapshot_json,reward_type,item_key,quantity,tier,outfit_rarity,history_id,gem_transaction_id,result_json) VALUES(?,?,?,'succeeded',?,?,?,?,?,?,?,?,?)",args:[owner,input.request_id,JSON.stringify(input.intent),JSON.stringify(prize.snapshot),prize.reward.type,prize.reward.key,prize.reward.quantity,prize.reward.tier,prize.reward.effectiveRarity,prize.historyId,prize.ledgerId,JSON.stringify(result)]})
  committing=true;await tx.commit();return {status:200,body:result}
 }catch(e){
  await tx?.rollback().catch(()=>{});tx?.close();tx=undefined
  if(committing){const recovered=await reconcileSpin(db,owner,input);return recovered.status===200?recovered:{status:503,body:{error:'gacha_commit_uncertain',request_id:input.request_id}}}
  if(e instanceof GachaRewardError)return {status:402,body:{error:'insufficient_gems',retry_safe:true}}
  if(safeError(e)==='gacha_intent_conflict')return {status:409,body:{error:'gacha_intent_conflict'}}
  return {status:503,body:{error:'gacha_operation_unconfirmed',request_id:input.request_id}}
 }finally{tx?.close()}
}
