import {withPrivateRoute} from '@/lib/private-route'
import {authenticateTelegramRequest} from '@/lib/telegram-auth'
import {db} from '@/lib/turso'
import {readNotificationPreference,saveNotificationPreference} from '@/lib/notification-preferences'
const headers={'Cache-Control':'private, no-store',Vary:'Authorization'}
async function handle(request:Request){
 const auth=await authenticateTelegramRequest(request)
 if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status,headers})
 try{
  const preference=request.method==='GET'?await readNotificationPreference(db,auth.telegramId):await saveNotificationPreference(db,auth.telegramId,await request.json())
  return Response.json({ok:true,preference},{headers})
 }catch(e){const code=e instanceof Error?e.message:'';const status=code==='notification_preference_conflict'?409:code==='invalid_notification_preference'?400:code==='notification_user_ineligible'?403:503
  return Response.json({error:status===503?'notification_preferences_unavailable':code},{status,headers})}
}
export const GET=withPrivateRoute('read',handle)
export const PUT=withPrivateRoute('write',handle)
