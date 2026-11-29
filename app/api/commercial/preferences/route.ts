import {withPrivateRoute} from '@/lib/private-route'
import {authenticateTelegramRequest} from '@/lib/telegram-auth'
import {db} from '@/lib/turso'
import {mutateCommercial,commercialState,mediaSchema,mediaOwner} from '@/lib/commercial-media'
const headers={'Cache-Control':'private, no-store',Vary:'Authorization'}
async function get(request:Request){
 const auth=await authenticateTelegramRequest(request);if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status,headers})
 const character=Number(new URL(request.url).searchParams.get('character_id'))
 if(!Number.isSafeInteger(character)||character<1)return Response.json({error:'invalid_character'},{status:400,headers})
 const tx=await db.transaction('read');try{
 if(!await mediaSchema(tx))return Response.json({enabled:false},{headers})
 await mediaOwner(tx,auth.telegramId,character)
 return Response.json(await commercialState(tx,auth.telegramId,character),{headers})
 }catch{return Response.json({error:'commercial_preferences_unavailable'},{status:409,headers})}finally{await tx.rollback();tx.close?.()}
}
async function post(request:Request){
 const auth=await authenticateTelegramRequest(request);if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status,headers})
 try{
 const x=await request.json();if(!x||Object.keys(x).some(k=>!['character_id','revision','change'].includes(k))||!Number.isSafeInteger(x.character_id)||x.character_id<1||!Number.isSafeInteger(x.revision)||x.revision<0||!x.change||Object.keys(x.change).some(k=>!['type','tag','media','value'].includes(k)))return Response.json({error:'invalid_preference'},{status:400,headers})
 const r=await mutateCommercial(db,auth.telegramId,x.character_id,x.revision,x.change);return Response.json(r,{headers})
 }catch{return Response.json({error:'commercial_preferences_conflict'},{status:409,headers})}
}
export const GET=withPrivateRoute('read',get)
export const POST=withPrivateRoute('write',post)
