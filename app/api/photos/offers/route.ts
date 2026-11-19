import { withPrivateRoute } from '@/lib/private-route'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { photoOfferCurrent } from '@/lib/photo-offer-validity'
import { db } from '@/lib/turso'
import { privatePhotoReferenceForKey } from '@/lib/photo-contracts'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Authorization'}
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers})
// Read-only metadata: never calls unlock, generation, quota, preferences or providers.
async function bl12_GET(request:Request){try{
 const auth=await authenticateTelegramRequest(request)
 if(auth.ok===false)return reply({error:auth.error},auth.status)
 const params=new URL(request.url).searchParams,values=params.getAll('offer_id')
 if([...params.keys()].some(k=>k!=='offer_id') || values.length!==1 || !/^[1-9][0-9]*$/.test(values[0]) || !Number.isSafeInteger(Number(values[0])))return reply({error:'invalid_offer_id'},400)
 const result=await db.execute({sql:`SELECT o.id,o.price_gems,o.state,o.image_id,o.character_id,o.created_at,unixepoch() now,i.r2_key FROM photo_offers o
   JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id
   LEFT JOIN generated_images i ON i.id=o.image_id WHERE o.id=? AND o.user_id=?`,args:[Number(values[0]),auth.telegramId]})
 const row=result.rows[0]
 if(!row)return reply({error:'offer_not_found'},404)
 const price=Number(row.price_gems)
 if(!Number.isSafeInteger(price)||price<0)return reply({error:'invalid_offer_price'},503)
 // Private originals can be recovered on reload after an unlock; no public object keys are serialized.
 const rights=await import('@/lib/photo-rights')
 const epoch=await (await import('@/lib/commercial-events')).commercialEpoch(db)
 if(epoch&&(Number(row.id)<=epoch.offer_floor||Number(row.image_id)<=epoch.image_floor))return reply({error:'commercial_test_history_excluded'},409)
 const acquired=row.image_id?await rights.readGrantedPhoto(db,auth.telegramId,Number(row.image_id),Number(row.character_id)):null
 if(epoch&&!acquired&&row.state==='unlocked')return reply({error:'photo_delivery_requires_reconciliation'},409)
 let content:string|null=acquired?rights.photoDeliveryReference(acquired):null
 if(!content&&row.state==='unlocked'&&typeof row.r2_key==='string'){
   content=privatePhotoReferenceForKey(row.r2_key)
   // Historical public delivery remains explicitly legacy; never fall back for a private key.
   if(!content&&!row.r2_key.startsWith('private-photos/')&&/^[a-zA-Z0-9_./-]+$/.test(row.r2_key)){
     const base=process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.replace(/\/$/,'')
     if(base)content=base+'/'+row.r2_key
   }
 }
 return reply({offer_id:Number(row.id),price_gems:price,state:acquired||content?'unlocked':row.state==='locked'&&!photoOfferCurrent(row.created_at,Number(row.now))?'expired':row.state,expires_at:typeof row.created_at==='number'?row.created_at+86400:null,...(content?{image_url:content}:{})})
}catch{return reply({error:'offer_unavailable'},503)}}
export const GET=withPrivateRoute('read',bl12_GET)
