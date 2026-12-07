import { TON_DIGITAL_PURCHASES_ENABLED } from './digital-purchase-policy'
import { authenticateTelegramRequest } from './telegram-auth'
import { db } from './turso'
import { VIP_PLANS,usdtToUnits } from './constants'
import { VIP_PURCHASES_ENABLED } from './vip-availability'
import { readVipTonIntent,createVipTonIntent,vipTonPresentation,vipTonStatus,confirmVipTonIntent,claimVipTonDispatch,VIP_TON_MASTER } from './vip-ton-intents'
import { beginCell,toNano,Address } from '@ton/core'
import { TonClient,JettonMaster } from '@ton/ton'

export async function vipTonHttp(request:Request,action:'invoice'|'status'|'confirm'|'transfer'){
 try{
  const auth=await authenticateTelegramRequest(request)
  if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status})
  if (!TON_DIGITAL_PURCHASES_ENABLED && (action === 'invoice' || action === 'transfer')) {
   return Response.json({ error: 'stars_required' }, { status: 403 })
  }
  const body=await request.json().catch(()=>null),owner=auth.telegramId,requestId=body?.request_id
  const previous=await readVipTonIntent(db,owner,requestId)
  if(action==='invoice'){
   if(previous){if(previous.plan!==body.plan)return Response.json({error:'vip_ton_intent_conflict'},{status:409});return Response.json(await vipTonStatus(db,owner,requestId))}
   if(!VIP_PURCHASES_ENABLED)return Response.json({error:'vip_purchases_disabled'},{status:503})
   const plan=VIP_PLANS.find(p=>p.id===body.plan)
   if(!plan)return Response.json({error:'invalid_vip_plan'},{status:400})
   const recipient=process.env.TON_RECIPIENT_WALLET
   if(!recipient)return Response.json({error:'vip_ton_configuration_unavailable'},{status:503})
   return Response.json(vipTonPresentation(await createVipTonIntent(db,owner,requestId,{id:plan.id,days:plan.days,amountUnits:usdtToUnits(plan.crypto_price)},recipient)))
  }
  if(!previous)return Response.json({error:'vip_ton_intent_not_found',protocol:'vip_ton_v2'},{status:404})
  if(action==='status')return Response.json(await vipTonStatus(db,owner,requestId))
  if(action==='confirm')return Response.json(await confirmVipTonIntent(db,owner,requestId,{trace_id:body.trace_id,discovery_cursor:body.discovery_cursor}))
  const status=await vipTonStatus(db,owner,requestId)
  if(status?.status==='paid'||previous.wallet_dispatched===1)return Response.json({error:'vip_ton_reconcile_required',request_id:requestId},{status:409})
  if(previous.network!=='ton-mainnet'||previous.jetton_master!==VIP_TON_MASTER||previous.currency!=='USDT')throw Error('vip_ton_snapshot_invalid')
  const sender=body.sender_address
  if(typeof sender!=='string'||sender.length>100)throw Error('invalid_sender')
  if(Address.isFriendly(sender)&&Address.parseFriendly(sender).isTestOnly)throw Error('invalid_sender')
  const account=Address.parse(sender)
  const rpc=new TonClient({endpoint:'https://toncenter.com/api/v2/jsonRPC',timeout:10000})
  const wallet=await rpc.open(JettonMaster.create(Address.parse(previous.jetton_master))).getWalletAddress(account)
  const forward=beginCell().storeUint(0,32).storeStringTail(previous.reference).endCell()
  const payload=beginCell().storeUint(0xf8a7ea5,32).storeUint(0,64).storeCoins(BigInt(previous.expected_amount_units))
   .storeAddress(Address.parse(previous.recipient)).storeAddress(account).storeBit(0).storeCoins(toNano('0.05')).storeBit(1).storeRef(forward).endCell()
  // The marker commits BEFORE returning a payload that can open a wallet.
  // Losing this response is uncertain, never permission to repeat dispatch.
  if(!await claimVipTonDispatch(db,previous,sender))return Response.json({error:'vip_ton_reconcile_required',request_id:requestId},{status:409})
  return Response.json({protocol:'vip_ton_v2',request_id:requestId,reference:previous.reference,address:wallet.toString({bounceable:true,testOnly:false}),amount:toNano('0.06').toString(),payload:payload.toBoc().toString('base64')})
 }catch(error){
  const code=error instanceof Error?error.message:''
  const status=code==='invalid_request_id'||code==='invalid_sender'?400:code==='vip_ton_intent_conflict'||code==='historical_cancellation_review'?409:503
  return Response.json({error:status===503?'vip_ton_unavailable':code},{status})
 }
}
