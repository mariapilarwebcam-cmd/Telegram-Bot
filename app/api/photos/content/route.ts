import { withPrivateRoute } from '@/lib/private-route'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { authorizedPhotoKey } from '@/lib/photo-catalog'
import { privatePhotoStorageReady,getPrivatePhoto } from '@/lib/photo-r2'
import { parsePhotoReference } from '@/lib/photo-contracts'
export const runtime='nodejs'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Pragma:'no-cache',Expires:'0',Vary:'Authorization',
 'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'}
const reply=(error:string,status:number)=>Response.json({error},{status,headers})
async function bl12_GET(request:Request){try{
  const auth=await authenticateTelegramRequest(request)
  if(auth.ok===false)return reply(auth.error,auth.status)
  const url=new URL(request.url),ref=parsePhotoReference(url.pathname+url.search)
  if(!ref)return reply('invalid_photo_reference',400)
  if(!privatePhotoStorageReady())return reply('photo_storage_unavailable',503)
  const key=await authorizedPhotoKey(auth.telegramId,ref.photoId,ref.variant)
  if(!key)return reply('photo_not_found',404)
  const bytes=await getPrivatePhoto(key,AbortSignal.any([request.signal,AbortSignal.timeout(30000)]))
  if(!bytes)return reply('photo_not_found',404)
  try{await (await import('@/lib/commercial-observations')).observeCommercialContent((await import('@/lib/turso')).db,auth.telegramId,ref.photoId,ref.variant==='preview')}catch{/* Best-effort read telemetry never triggers generation or payment. */}
  return new Response(new Uint8Array(bytes),{headers:{...headers,'Content-Type':'image/webp',
    'Content-Length':String(bytes.length),'Content-Disposition':'inline; filename="photo.webp"'}})
}catch{return reply('photo_unavailable',503)}}
export const GET=withPrivateRoute('read',bl12_GET)
