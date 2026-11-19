import {authorizedVipWorker} from '@/lib/vip-inbox'
import {NextResponse} from 'next/server'
export const dynamic='force-dynamic'
export const maxDuration=60
export async function GET(request:Request){
 const secret=process.env.CRON_SECRET
 if(!secret)return NextResponse.json({error:'cron_auth_unavailable'},{status:503})
 if(!authorizedVipWorker(request.headers.get('authorization'),secret))return NextResponse.json({error:'unauthorized'},{status:401})
 if(process.env.PROACTIVE_NOTIFICATIONS_ENABLED!=='true')return NextResponse.json({enabled:false})
 const token=process.env.TELEGRAM_BOT_TOKEN,appUrl=process.env.MINI_APP_URL||process.env.NEXT_PUBLIC_APP_URL
 if(!token||!appUrl)return NextResponse.json({error:'proactive_not_configured'},{status:503})
 try{const [{db},{runProactiveNotifications}]=await Promise.all([import('@/lib/turso'),import('@/lib/proactive-notifications')]);const result=await runProactiveNotifications(db,{token,appUrl});return NextResponse.json(result,{status:result.errors?503:200})}
 catch{return NextResponse.json({error:'proactive_unavailable'},{status:503})}
}
