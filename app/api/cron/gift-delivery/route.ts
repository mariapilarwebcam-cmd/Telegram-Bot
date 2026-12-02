import {withCronMonitoring} from '@/lib/cron-monitor'
import {authorizedVipWorker} from '@/lib/vip-inbox'
import {db} from '@/lib/turso'
import {dispatchOriginalGiftDeliveries} from '@/lib/gift-delivery-dispatch'
import {createDurableGiftPhotoWorker,giftPhotoOperationsEnabled} from '@/lib/gift-photo-adapter'
export const dynamic='force-dynamic'
export const maxDuration=60
// Schedule this independently from recovery with the scheduler chosen by the owner.
export const GET=withCronMonitoring('gift-delivery',async(request,report)=>{
 if(!authorizedVipWorker(request.headers.get('authorization'),process.env.CRON_SECRET))return Response.json({error:'unauthorized'},{status:401})
 if(!giftPhotoOperationsEnabled())return Response.json({disabled:true})
 try{
  const result=await dispatchOriginalGiftDeliveries(db,(identity,deadlineAt)=>createDurableGiftPhotoWorker(db,{deadlineAt,initialOnly:true}).process(identity))
  report(!('busy' in result)&&'errors' in result&&result.errors===0)
  return Response.json(result,{status:'errors' in result&&result.errors?503:200})
 }catch{return Response.json({error:'gift_dispatch_unavailable'},{status:503})}
})
