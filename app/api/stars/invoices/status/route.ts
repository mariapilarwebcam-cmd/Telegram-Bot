import {withPrivateRoute} from '@/lib/private-route'
import {db} from '@/lib/turso'
import {starsCreditStatus} from '@/lib/stars-credit-status'
export const GET=withPrivateRoute('recovery',async(request:Request)=>{
 try{const owner=request.headers.get('x-telegram-id-validated')!,reference=new URL(request.url).searchParams.get('reference')??''
 const result=await starsCreditStatus(db,owner,reference);return Response.json(result.body,{status:result.status})
 }catch{return Response.json({error:'invoice_status_unavailable'},{status:503})}
})
