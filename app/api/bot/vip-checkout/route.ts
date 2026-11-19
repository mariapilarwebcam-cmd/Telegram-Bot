import { readBoundedJson, HttpBodyError } from '@/lib/request-body'
import { NextResponse } from 'next/server'
import { db } from '@/lib/turso'
import { authorizedVipWorker } from '@/lib/vip-inbox'
import { validateVipStarsCheckout } from '@/lib/vip-checkout'
export async function POST(request:Request){
 if(!authorizedVipWorker(request.headers.get('authorization'),process.env.VIP_PROCESSOR_SECRET))return NextResponse.json({ok:false},{status:401})
 const botId=process.env.TELEGRAM_BOT_TOKEN?.split(':')[0]
 if(!botId||!/^[1-9]\d{0,19}$/.test(botId))return NextResponse.json({ok:false},{status:503})
 let body:any
  try { body=await readBoundedJson(request,16*1024) }
  catch(error){ return NextResponse.json({error:error instanceof HttpBodyError?error.code:'invalid_json'}, {status:error instanceof HttpBodyError?error.status:400}) }
 if(!body||typeof body!=='object'||Array.isArray(body))return NextResponse.json({ok:false},{status:400})
 try{
  const result=await validateVipStarsCheckout(db,botId,body)
  return NextResponse.json(result,{status:result.ok?200:409})
 }catch{return NextResponse.json({ok:false,reason:'checkout_unavailable'},{status:503})}
}
