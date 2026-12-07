import { TON_DIGITAL_PURCHASES_ENABLED } from '@/lib/digital-purchase-policy'
import { withPrivateRoute } from '@/lib/private-route'
import { NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { assertCryptoInvoiceSchema,getCryptoInvoiceByRequest,createCryptoInvoiceRecord,
  getCryptoReceipts,getLastPurchase,getUser } from '@/lib/db-queries'
import { resolveCryptoPurchase } from '@/lib/gem-payments'
import { CRYPTO_PACKAGES,MESSAGE_PACKAGES,HYBRID_PACKAGES } from '@/lib/constants'
import { canonicalCryptoRecipient,CRYPTO_USDT_MASTER,validateCryptoInvoice,type CryptoInvoice } from '@/lib/crypto-invoices'

async function bl12_POST(request:Request) {
  try {
    const auth=await authenticateTelegramRequest(request)
    if(auth.ok===false)return NextResponse.json({error:auth.error},{status:auth.status})
    if (!TON_DIGITAL_PURCHASES_ENABLED) {
      return NextResponse.json({ error: 'stars_required' }, { status: 403 })
    }
    const owner=auth.telegramId,body=await request.json().catch(()=>({}))
    const type=body.package_type??'gems',index=body.package_id,requestId=body.request_id
    if(!['gems','messages','hybrid'].includes(type)||!Number.isSafeInteger(index)||index<0 ||
       typeof requestId!=='string'||! /^[a-zA-Z0-9_-]{16,100}$/.test(requestId)){
      return NextResponse.json({error:'Solicitud de factura invalida'},{status:400})
    }
    await assertCryptoInvoiceSchema()
    const existing=await getCryptoInvoiceByRequest(owner,requestId)
    if(existing && (existing.package_type!==type||existing.package_index!==index)){
      return NextResponse.json({error:'La solicitud identifica otro producto',reason:'invoice_intent_conflict'},{status:409})
    }
    let invoice=existing
    if(!invoice){
      const catalog=type==='gems'?CRYPTO_PACKAGES:type==='messages'?MESSAGE_PACKAGES:HYBRID_PACKAGES
      const pkg=catalog[index]
      if(!pkg)return NextResponse.json({error:'Paquete no valido'},{status:400})
      if(!await getUser(owner))return NextResponse.json({error:'Usuario no encontrado'},{status:404})
      if(pkg.first_time_only && await getLastPurchase(owner)){
        return NextResponse.json({error:'Paquete no disponible',reason:'first_time_ineligible'},{status:409})
      }
      const reference=`TABOO_${owner}_${type}_${index}_${randomBytes(16).toString('hex')}`
      const resolved=resolveCryptoPurchase({package_type:type,package_index:index,reference})
      if(!resolved.ok)return NextResponse.json({error:'Paquete no valido'},{status:400})
      const plan={...resolved.plan,first_time_only:Boolean(pkg.first_time_only)}
      const units=Math.round(pkg.usdt*1000000)
      const configured=process.env.TON_RECIPIENT_WALLET || process.env.NEXT_PUBLIC_TON_RECIPIENT_WALLET ||
        'UQCt76T3JPW3WrpsfIz6Tc1eVrvkrQpwV0-3sk1so4P8Vd4-'
      // When both are configured, never issue instructions to a different owner.
      if(process.env.TON_RECIPIENT_WALLET && process.env.NEXT_PUBLIC_TON_RECIPIENT_WALLET &&
         canonicalCryptoRecipient(process.env.TON_RECIPIENT_WALLET)!==canonicalCryptoRecipient(process.env.NEXT_PUBLIC_TON_RECIPIENT_WALLET)){
        throw Error('crypto_recipient_configuration_mismatch')
      }
      const display={usdt:units/1000000,gems:'gems' in pkg?pkg.gems:0,messages:'messages' in pkg?pkg.messages:0,
        bonus:'bonus' in pkg?pkg.bonus:0,crypto_bonus:'crypto_bonus' in pkg?pkg.crypto_bonus:0,
        first_time_bonus:'first_time_bonus' in pkg?pkg.first_time_bonus:0,total_gems:plan.credit_gems,
        total_messages:plan.credit_messages,is_hybrid:type==='hybrid',is_messages:type==='messages'}
      const draft:CryptoInvoice={reference,telegram_id:owner,request_id:requestId,package_type:type,
        package_index:index,expected_amount_units:units,currency:'USDT',network:'mainnet',jetton_master:CRYPTO_USDT_MASTER,
        recipient:canonicalCryptoRecipient(configured),plan_json:JSON.stringify(plan),display_json:JSON.stringify(display),
        format_version:1,consuming_payment_id:null}
      validateCryptoInvoice(draft,owner)
      invoice=await createCryptoInvoiceRecord(draft)
      if(invoice.package_type!==type||invoice.package_index!==index){
        return NextResponse.json({error:'La solicitud identifica otro producto',reason:'invoice_intent_conflict'},{status:409})
      }
    }
    const terms=validateCryptoInvoice(invoice,owner)
    // A known receipt resumes confirmation, never asks the wallet to pay again.
    if(invoice.wallet_dispatched===1 || (await getCryptoReceipts(invoice.reference,owner)).length){
      return NextResponse.json({status:'pending',reference:invoice.reference})
    }
    if(terms.plan.first_time_only && await getLastPurchase(owner)){
      return NextResponse.json({error:'Paquete no disponible',reason:'first_time_ineligible',reference:invoice.reference},{status:409})
    }
    return NextResponse.json({status:'issued',payment_data:{
      reference:invoice.reference,amount:invoice.expected_amount_units/1000000,recipientAddr:invoice.recipient
    },package:terms.display})
  }catch{
    return NextResponse.json({error:'Servicio de facturas no disponible',reason:'crypto_invoice_unavailable'},{status:503})
  }
}

export const POST=withPrivateRoute('purchase',bl12_POST)
