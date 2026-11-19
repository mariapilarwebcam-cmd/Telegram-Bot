import {withPrivateRoute} from '@/lib/private-route'
import {NextResponse} from 'next/server'
import {db} from '@/lib/turso'
import {recoverReport,FeedbackError} from '@/lib/content-feedback'
async function status(request:Request){
 try{const owner=request.headers.get('x-telegram-id-validated');if(!owner)return NextResponse.json({error:'unauthorized'},{status:401});const body=await request.json().catch(()=>null);if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>k!=='request_id'))throw new FeedbackError(400,'invalid_request_id');return NextResponse.json(await recoverReport(db,owner,body.request_id))}catch(error){if(error instanceof FeedbackError)return NextResponse.json({error:error.code,...error.extra},{status:error.status});return NextResponse.json({error:'feedback_unavailable'},{status:503})}
}
export const POST=withPrivateRoute('recovery',status)
