import { NextResponse } from 'next/server'
import { authorizedVipWorker } from '@/lib/vip-inbox'
import { runPaymentReconciliation } from '@/lib/payment-reconciliation'
export const dynamic='force-dynamic'
export const maxDuration=60
// Deliberately absent from vercel.json; production scheduling requires separate approval.
export async function GET(request:Request){
 if(!authorizedVipWorker(request.headers.get('authorization'),process.env.CRON_SECRET))return NextResponse.json({error:'No autorizado'},{status:401})
 const result=await runPaymentReconciliation()
 return NextResponse.json(result,{status:'errors' in result&&result.errors?.length?503:200})
}
