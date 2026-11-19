import {withPrivateRoute} from '@/lib/private-route'
import {NextResponse} from 'next/server'
import {db} from '@/lib/turso'
import {setReaction,readReaction,FeedbackError} from '@/lib/content-feedback'
export const dynamic='force-dynamic'
function failure(error:unknown){
 if(error instanceof FeedbackError)return NextResponse.json({error:error.code,...error.extra},{status:error.status,headers:error.extra.retry_after?{'Retry-After':String(error.extra.retry_after)}:{}})
 console.error('[feedback] request_unconfirmed')
 return NextResponse.json({error:'feedback_unavailable'},{status:503})
}
async function change(request:Request){
 try{const owner=request.headers.get('x-telegram-id-validated');if(!owner)return NextResponse.json({error:'unauthorized'},{status:401});return NextResponse.json(await setReaction(db,owner,await request.json().catch(()=>null),new URL(request.url).pathname.replace(/\/$/,'').endsWith('/v2')))}catch(error){return failure(error)}
}
async function status(request:Request){
 try{const owner=request.headers.get('x-telegram-id-validated');if(!owner)return NextResponse.json({error:'unauthorized'},{status:401});const raw=new URL(request.url).searchParams.get('message_id');if(!raw||raw.length>16||!/^[1-9][0-9]*$/.test(raw))throw new FeedbackError(400,'invalid_message_id');return NextResponse.json(await readReaction(db,owner,Number(raw)))}catch(error){return failure(error)}
}
export const POST=withPrivateRoute('write',change)
export const GET=withPrivateRoute('read',status)
