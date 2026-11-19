import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
export const dynamic='force-dynamic'
export const runtime='nodejs'
const headers={'Cache-Control':'private, no-store, max-age=0',Pragma:'no-cache',Vary:'x-admin-secret','X-Content-Type-Options':'nosniff'}
function authorized(request:Request){
  const secret=process.env.ADMIN_API_SECRET,provided=request.headers.get('x-admin-secret')
  if(!secret||!provided)return false
  const expected=Buffer.from(secret),received=Buffer.from(provided)
  return expected.length===received.length&&timingSafeEqual(expected,received)
}
export async function GET(request:Request){
  if(!authorized(request))return NextResponse.json({error:'unauthorized'},{status:401,headers})
  const names=['TURSO_DATABASE_URL','TURSO_AUTH_TOKEN','TELEGRAM_BOT_TOKEN','TELEGRAM_WEBHOOK_SECRET','ADMIN_API_SECRET',
    'OPENROUTER_API_KEY','DEEPINFRA_TOKEN','RUNWARE_API_KEY','NEXT_PUBLIC_ASSETS_BASE_URL',
    'PHOTO_R2_ACCOUNT_ID','PHOTO_R2_ACCESS_KEY_ID','PHOTO_R2_SECRET_ACCESS_KEY','PHOTO_R2_BUCKET_NAME',
    'AUDIO_R2_ACCOUNT_ID','AUDIO_R2_ACCESS_KEY_ID','AUDIO_R2_SECRET_ACCESS_KEY','AUDIO_R2_BUCKET_NAME'] as const
  const env=Object.fromEntries(names.map(name=>[name,!!process.env[name]]))
  const required=['TURSO_DATABASE_URL','TURSO_AUTH_TOKEN','TELEGRAM_BOT_TOKEN','ADMIN_API_SECRET']
  const missing=required.filter(name=>!process.env[name])
  // Presence is configuration evidence only, never a provider/storage availability claim.
  return NextResponse.json({status:missing.length?'missing_vars':'configured',scope:'configuration_only',missing,env},{status:missing.length?503:200,headers})
}
