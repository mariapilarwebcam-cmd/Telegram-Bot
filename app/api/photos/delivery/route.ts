import { withPrivateRoute } from '@/lib/private-route'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { photoReference } from '@/lib/photo-contracts'
import { authorizedPhotoDelivery } from '@/lib/photo-catalog'
import { privatePhotoStorageReady,privatePhotoSigningConfiguration,checkPrivatePhotoAvailable } from '@/lib/photo-r2'
import { presignPrivatePhoto } from '@/lib/photo-signing'
export const runtime='nodejs'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Pragma:'no-cache',Expires:'0',Vary:'Authorization','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers})
async function bl12_POST(request:Request){try{
 const auth=await authenticateTelegramRequest(request);if(auth.ok===false)return reply({error:auth.error},auth.status)
 const b=await request.json().catch(()=>null)
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['photo_id','variant'].includes(k))||typeof b.photo_id!=='string'||!['original','preview'].includes(b.variant))return reply({error:'invalid_photo_reference'},400)
 let reference:string;try{reference=photoReference(b.photo_id,b.variant)}catch{return reply({error:'invalid_photo_reference'},400)}
 if(!privatePhotoStorageReady())return reply({error:'photo_storage_unavailable'},503)
 const authorized=await authorizedPhotoDelivery(auth.telegramId,b.photo_id,b.variant)
 if(!authorized)return reply({error:'photo_not_found'},404)
 if(!authorized.signed)return reply({kind:'proxy',reference})
 const available=await checkPrivatePhotoAvailable(authorized.key)
 if(available!=='available')return reply({error:'photo_object_'+available},available==='missing'?404:available==='timeout'?504:503)
 const c=privatePhotoSigningConfiguration()
 const signed=await presignPrivatePhoto({...c,key:authorized.key})
 // Issuing a URL is not proof of a download. Client observation remains separate.
 return reply({kind:'signed',url:signed.url,expires_at:signed.expires_at})
}catch{return reply({error:'photo_delivery_unavailable'},503)}}

export const POST=withPrivateRoute('read',bl12_POST)
