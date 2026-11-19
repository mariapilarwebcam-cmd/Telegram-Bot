import { withPrivateRoute } from '@/lib/private-route'
import { NextResponse } from 'next/server'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { checkCryptoPurchase } from '@/lib/crypto-purchase-service'

async function bl12_POST(request:Request) {
  try {
    const auth=await authenticateTelegramRequest(request)
    if(auth.ok===false)return NextResponse.json({error:auth.error},{status:auth.status})
    const body=await request.json().catch(()=>({}))
    const result=await checkCryptoPurchase(auth.telegramId,body.reference)
    return NextResponse.json(result.body,{status:result.status})
  } catch {
    return NextResponse.json({status:'error',reason:'crypto_invoice_unavailable',retryable:true},{status:503})
  }
}

export const POST=withPrivateRoute('purchase',bl12_POST)
