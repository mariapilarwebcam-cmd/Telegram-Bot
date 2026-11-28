import {recordIndividualFeedback,readIndividualFeedback} from '@/lib/narrative-feedback'
import {economicProfile} from '@/lib/chat-resource-policy'
import {withPrivateRoute} from '@/lib/private-route'
import {NextResponse} from 'next/server'
import {db} from '@/lib/turso'
import {setReaction,readReaction,FeedbackError} from '@/lib/content-feedback'
export const dynamic='force-dynamic'
function failure(error:unknown){
 if(error instanceof FeedbackError)return NextResponse.json({error:error.code,...error.extra},{status:error.status,headers:error.extra.retry_after?{'Retry-After':String(error.extra.retry_after)}:{}})
 if(error instanceof Error&&/^feedback_(?:conflict|expired)$/.test(error.message))return NextResponse.json({error:error.message},{status:409})
 if(error instanceof Error&&error.message==='feedback_invalid')return NextResponse.json({error:error.message},{status:400})
 console.error('[feedback] request_unconfirmed')
 return NextResponse.json({error:'feedback_unavailable'},{status:503})
}
async function change(request:Request){
 try{
  const owner=request.headers.get('x-telegram-id-validated');if(!owner)return NextResponse.json({error:'unauthorized'},{status:401})
  const body=await request.json().catch(()=>null)
  if(body&&Object.hasOwn(body,'feedback')){
   if(Object.keys(body).some(k=>!['message_id','feedback','expected_revision'].includes(k)))throw new FeedbackError(400,'invalid_reaction')
   const resource=await economicProfile(db,owner,false)
   return NextResponse.json(await recordIndividualFeedback(db,owner,body.message_id,body.feedback,body.expected_revision,resource.profile))
  }
  const ack=await setReaction(db,owner,body,new URL(request.url).pathname.replace(/\/$/,'').endsWith('/v2'))
  // The emoji publication remains independent of optional individual learning.
  try{await recordIndividualFeedback(db,owner,Number(ack.message_id),ack.reaction===null?0:1,0,'occasional','emoji',Number(ack.revision))}catch{}
  return NextResponse.json(ack)
 }catch(error){return failure(error)}
}
async function status(request:Request){
 try{
  const owner=request.headers.get('x-telegram-id-validated');if(!owner)return NextResponse.json({error:'unauthorized'},{status:401})
  const url=new URL(request.url),raw=url.searchParams.get('message_id')
  if(!raw||raw.length>16||!/^[1-9][0-9]*$/.test(raw))throw new FeedbackError(400,'invalid_message_id')
  return NextResponse.json(url.searchParams.get('individual')==='1'?await readIndividualFeedback(db,owner,Number(raw)):await readReaction(db,owner,Number(raw)))
 }catch(error){return failure(error)}
}
export const POST=withPrivateRoute('write',change)
export const GET=withPrivateRoute('read',status)
