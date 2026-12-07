import { TON_DIGITAL_PURCHASES_ENABLED } from '@/lib/digital-purchase-policy'
import { withPrivateRoute } from '@/lib/private-route'
// app/api/ton-pay/create-transfer/route.ts

import { NextResponse } from 'next/server'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { assertCryptoInvoiceSchema,getCryptoInvoice,getCryptoReceipts,getCryptoReviews,getLastPurchase,claimCryptoInvoiceDispatch } from '@/lib/db-queries'
import { parseCryptoReference,validateCryptoInvoice } from '@/lib/crypto-invoices'
import { beginCell, toNano, Address } from '@ton/core'
import { TonClient, JettonMaster } from '@ton/ton'

const USDT_MASTER_ADDRESS = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs'
const client = new TonClient({ endpoint: 'https://toncenter.com/api/v2/jsonRPC' })

async function bl12_POST(request: Request) {
  try {
    const auth=await authenticateTelegramRequest(request)
    if(auth.ok===false)return NextResponse.json({error:auth.error},{status:auth.status})
    if (!TON_DIGITAL_PURCHASES_ENABLED) {
      return NextResponse.json({ error: 'stars_required' }, { status: 403 })
    }
    const tid=auth.telegramId

    const body = await request.json().catch(() => ({}))
    let { amount, recipientAddr, reference, senderAddr } = body
    let savedUnits: number | undefined
    let firstTimeOnly=false
    if (typeof reference==='string' && reference.startsWith('TABOO_')) {
      const parsed=parseCryptoReference(reference)
      if(!parsed || parsed.telegramId!==tid)return NextResponse.json({error:'Referencia no autorizada'},{status:403})
      if(parsed.legacy)return NextResponse.json({error:'Factura legacy requiere revision',review_required:true},{status:409})
      await assertCryptoInvoiceSchema()
      const invoice=await getCryptoInvoice(reference,tid)
      if(!invoice)return NextResponse.json({error:'Factura no encontrada'},{status:404})
      const {plan}=validateCryptoInvoice(invoice,tid)
      if((await getCryptoReceipts(reference,tid)).length || (await getCryptoReviews(reference,tid)).length ||
         (plan.first_time_only && await getLastPurchase(tid))){
        return NextResponse.json({error:'Reconciliar la factura antes de otro pago',reference},{status:409})
      }
      if(invoice.wallet_dispatched===1)return NextResponse.json({error:'Reconciliar la factura antes de otro pago',reference},{status:409})
      firstTimeOnly=!!plan.first_time_only
      savedUnits=invoice.expected_amount_units
      amount=savedUnits/1000000
      recipientAddr=invoice.recipient
    } else if (typeof reference!=='string' || !reference.startsWith('VIP_')) {
      return NextResponse.json({error:'Referencia no autorizada'},{status:400})
    }

    // Durable VIP identities may only dispatch through their versioned contract.
    if(typeof reference==='string' && reference.startsWith('VIP_')){
      const {db}=await import('@/lib/turso')
      const schema=await db.execute("SELECT name FROM sqlite_schema WHERE type='table' AND name='vip_ton_intents'")
      if(schema.rows.length){
        const durable=await db.execute({sql:'SELECT reference FROM vip_ton_intents WHERE reference=?',args:[reference]})
        if(durable.rows.length)return NextResponse.json({error:'vip_ton_versioned_dispatch_required'},{status:409})
      }
    }

    if (!amount || !recipientAddr || !reference || !senderAddr) {
      return NextResponse.json(
        { error: 'Faltan parámetros: amount, recipientAddr, reference, senderAddr' },
        { status: 400 }
      )
    }

    const numericAmount = Number(amount)
    if (isNaN(numericAmount)) {
      return NextResponse.json({ error: 'El monto debe ser un número válido' }, { status: 400 })
    }

    // 1. Obtener la dirección de la billetera de USDT (Jetton Wallet) del usuario
    const jettonMaster = client.open(JettonMaster.create(Address.parse(USDT_MASTER_ADDRESS)))
    const userJettonWalletAddress = await jettonMaster.getWalletAddress(Address.parse(senderAddr))

    // 2. Construir el cuerpo del mensaje (Payload de transferencia USDT)
    const forwardPayload = beginCell()
      .storeUint(0, 32) // 0 indica que es un comentario de texto
      .storeStringTail(reference) // El reference para identificar el pago
      .endCell()

    // ✅ FIX CRÍTICO: USDT tiene 6 decimales en la red TON. 
    // toNano() usa 9 decimales (para TON), lo cual enviaba 1000x más USDT.
    // Usamos BigInt(numericAmount * 1_000_000) para enviar la cantidad exacta.
    const usdtAmountInUnits = savedUnits===undefined ? BigInt(Math.round(numericAmount * 1_000_000)) : BigInt(savedUnits)

    const payload = beginCell()
      .storeUint(0xf8a7ea5, 32) // Opcode para transferencia de Jetton
      .storeUint(0, 64) // query_id
      .storeCoins(usdtAmountInUnits) // ✅ Cantidad correcta en unidades mínimas (6 decimales)
      .storeAddress(Address.parse(recipientAddr)) // Destinatario
      .storeAddress(Address.parse(senderAddr)) // Dirección de respuesta (quien envía)
      .storeBit(0) // custom_payload (null)
      .storeCoins(toNano('0.05')) // forward_ton_amount (gas para el forward)
      .storeBit(1) // forward_payload (inline)
      .storeRef(forwardPayload) // El comentario
      .endCell()

    if(savedUnits!==undefined && !await claimCryptoInvoiceDispatch(reference,tid,firstTimeOnly)){
      return NextResponse.json({error:'Reconciliar la factura antes de otro pago',reference},{status:409})
    }
    return NextResponse.json({
      // La dirección a la que se enviará el mensaje es la Jetton Wallet del usuario
      address: userJettonWalletAddress.toString({ bounceable: true, testOnly: false }),
      // ✅ Gas en TON para la transacción (0.06 TON es suficiente)
      amount: toNano('0.06').toString(), 
      payload: payload.toBoc().toString('base64'),
    })
  } catch (error: any) {
    console.error('[ton-pay] transfer_unavailable')
    return NextResponse.json(
      { error: 'transfer_unavailable' },
      { status: 500 }
    )
  }
}

export const POST=withPrivateRoute('purchase',bl12_POST)
