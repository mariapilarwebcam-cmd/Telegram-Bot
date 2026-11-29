import {withPrivateRoute} from '@/lib/private-route'
import {authenticateTelegramRequest} from '@/lib/telegram-auth'
import {db} from '@/lib/turso'
import {observeMedia} from '@/lib/commercial-media'
const headers={'Cache-Control':'private, no-store',Vary:'Authorization'}
async function post(request:Request){
 const auth=await authenticateTelegramRequest(request);if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status,headers})
 try{
 const x=await request.json()
 if(!x||Object.keys(x).some(k=>!['character_id','media','reference','kind'].includes(k))||!Number.isSafeInteger(x.character_id)||x.character_id<1||!['audio','photo'].includes(x.media)||typeof x.reference!=='string'||x.reference.length>160||typeof x.kind!=='string')return Response.json({error:'invalid_commercial_event'},{status:400,headers})
 return Response.json(await observeMedia(db,auth.telegramId,{character:x.character_id,media:x.media,reference:x.reference,kind:x.kind}),{headers})
 }catch{return Response.json({error:'commercial_observation_unavailable'},{status:409,headers})}
}
export const POST=withPrivateRoute('write',post)
