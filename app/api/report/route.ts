import {withPrivateRoute} from '@/lib/private-route'
import {NextResponse} from 'next/server'
import {db} from '@/lib/turso'
import {submitReport,FeedbackError} from '@/lib/content-feedback'
function failure(error:unknown){
 if(error instanceof FeedbackError)return NextResponse.json({error:error.code,...error.extra},{status:error.status,headers:error.extra.retry_after?{'Retry-After':String(error.extra.retry_after)}:{}})
 console.error('[feedback] request_unconfirmed')
 return NextResponse.json({error:'feedback_unavailable'},{status:503})
}
async function submit(request:Request){
 try{const owner=request.headers.get('x-telegram-id-validated');if(!owner)return NextResponse.json({error:'unauthorized'},{status:401});const body=await request.json().catch(()=>null);const result=await submitReport(db,owner,body);if(body?.reason==='minor_safety')console.error('[report] priority_report_received',{report_id:result.report_id});return NextResponse.json(result)}catch(error){return failure(error)}
}
export const POST=withPrivateRoute('write',submit)
