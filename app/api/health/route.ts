import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'

export const dynamic='force-dynamic'
export const runtime='nodejs'
const headers={'Cache-Control':'private, no-store, max-age=0',Pragma:'no-cache',Vary:'x-admin-secret','X-Content-Type-Options':'nosniff'}
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers})
function authorized(request:Request){
  const secret=process.env.ADMIN_API_SECRET,provided=request.headers.get('x-admin-secret')
  if(!secret||!provided)return false
  const expected=Buffer.from(secret),received=Buffer.from(provided)
  return expected.length===received.length&&timingSafeEqual(expected,received)
}
export async function GET(request:Request){
  // Query parameters never authenticate. Liveness remains an operator-only endpoint.
  if(!authorized(request))return reply({error:'unauthorized'},401)
  const mode=new URL(request.url).searchParams.get('mode')??'ready'
  if(mode==='live')return reply({status:'alive',mode:'live'})
  if(mode!=='ready')return reply({error:'invalid_health_mode'},400)
  const required=['TURSO_DATABASE_URL','TURSO_AUTH_TOKEN','TELEGRAM_BOT_TOKEN','UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN']
  if(required.some(name=>!process.env[name]?.trim()))return reply({status:'not_ready',mode:'ready',code:'required_configuration_missing'},503)
  try{
    // Explicit readiness request only; no background timers or provider/R2 probes.
    const {query}=await import('@/lib/turso')
    const result=await query<{ok:number}>('SELECT 1 AS ok')
    if(Number(result[0]?.ok)!==1)return reply({status:'not_ready',mode:'ready',code:'database_unavailable'},503)
    return reply({status:'ready',mode:'ready',database:'available',scope:'database_and_required_configuration',verification:'redis_and_telegram_configuration_only'})
  }catch{return reply({status:'not_ready',mode:'ready',code:'database_unavailable'},503)}
}
