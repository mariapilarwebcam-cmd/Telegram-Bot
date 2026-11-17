import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { NextResponse } from 'next/server'
import { POST as sendChat } from '../../route'
export const maxDuration=60
// A distinct path makes old servers fail with404, never accept an unrecognised replay.
export async function POST(request:Request){
 const auth=await authenticateTelegramRequest(request)
 if(auth.ok===false)return NextResponse.json({error:auth.error},{status:auth.status})
 const headers=new Headers(request.headers);headers.set('x-telegram-id-validated',auth.telegramId)
 return sendChat(new Request(request,{headers}))
}
