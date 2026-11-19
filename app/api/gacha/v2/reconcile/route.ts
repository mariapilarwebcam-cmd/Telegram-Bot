import { withPrivateRoute } from '@/lib/private-route'
import { NextResponse } from 'next/server'
import { db } from '@/lib/turso'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { parseSpinInput, reconcileSpin } from '@/lib/gacha-operations'
export const runtime='nodejs'
export const maxDuration=30
const headers={'Cache-Control':'private, no-store','Vary':'Authorization'}
async function bl12_POST(request:Request){
 try{
  const auth=await authenticateTelegramRequest(request)
  if(auth.ok===false)return NextResponse.json({error:auth.error},{status:auth.status,headers})
  if(Number(request.headers.get('content-length')??0)>2048)return NextResponse.json({error:'invalid_spin_input'},{status:400,headers})
  let input
  try{input=parseSpinInput(await request.json())}catch{return NextResponse.json({error:'invalid_spin_input'},{status:400,headers})}
  const response=await reconcileSpin(db,auth.telegramId,input)
  return NextResponse.json(response.body,{status:response.status,headers})
 }catch{return NextResponse.json({error:'gacha_operation_unconfirmed'},{status:503,headers})}
}

export const POST=withPrivateRoute('recovery',bl12_POST)
