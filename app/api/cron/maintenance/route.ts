import {authorizedVipWorker} from '@/lib/vip-inbox'
import {EXPIRE_PHOTO_OFFERS_SQL} from '@/lib/photo-offer-validity'
import {NextResponse} from 'next/server'
export const dynamic='force-dynamic'
export const maxDuration=60
export async function GET(request:Request){
 const secret=process.env.CRON_SECRET
 if(!secret)return NextResponse.json({error:'cron_auth_unavailable'},{status:503})
 if(!authorizedVipWorker(request.headers.get('authorization'),secret))return NextResponse.json({error:'unauthorized'},{status:401})
 try{
  const [{db},{runDecay,EXPIRE_SUBSCRIPTIONS_SQL}]=await Promise.all([import('@/lib/turso'),import('@/lib/maintenance-operations')])
  const deadline=Date.now()+45000
  const offers=await db.execute(EXPIRE_PHOTO_OFFERS_SQL),subscriptions=await db.execute(EXPIRE_SUBSCRIPTIONS_SQL)
  const decay=process.env.MAINTENANCE_DECAY_ENABLED==='true'?{
   tags:await runDecay(db,'tags',{deadline}),triggers:Date.now()<deadline?await runDecay(db,'triggers',{deadline}):{deferred:true}
  }:{enabled:false}
  // No authoritative moderation source: never promote, import or mutate pool membership.
  return NextResponse.json({ok:true,expired_offers:offers.rowsAffected,expired_subscriptions:subscriptions.rowsAffected,decay,promotion:{enabled:false,reason:'moderation_unavailable'}})
 }catch{return NextResponse.json({error:'maintenance_unavailable'},{status:503})}
}
