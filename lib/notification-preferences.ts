import {atomic,automationSchema,one,query,type AutomationDB} from './automation-schema'
export function validTimeZone(zone:unknown):zone is string{
 if(typeof zone!=='string'||zone.length>100||!/^[A-Za-z0-9_+/-]+$/.test(zone))return false
 try{new Intl.DateTimeFormat('en',{timeZone:zone}).format();return true}catch{return false}
}
export function notificationWindow(zone:unknown,now:number){
 if(!validTimeZone(zone))return false
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}).format(new Date(now*1000)))
 return hour>=10&&hour<20
}
export async function readNotificationPreference(db:AutomationDB,owner:string){
 await automationSchema(db)
 const row=await one(db,'SELECT enabled,timezone,version FROM notification_preferences WHERE user_id=?',[owner])
 return row?{enabled:row.enabled===1,timezone:row.timezone as string|null,version:Number(row.version)}:{enabled:false,timezone:null,version:0}
}
export async function saveNotificationPreference(db:AutomationDB,owner:string,input:any){
 if(!input||Object.keys(input).some(k=>!['enabled','timezone','version'].includes(k))||typeof input.enabled!=='boolean'||!Number.isSafeInteger(input.version)||input.version<0||
  (input.enabled&&!validTimeZone(input.timezone))||(!input.enabled&&input.timezone!==null&&!validTimeZone(input.timezone)))throw Error('invalid_notification_preference')
 await automationSchema(db)
 return atomic(db,async tx=>{
  const user=await one(tx,'SELECT age_verified FROM users WHERE telegram_id=?',[owner]);if(!user||input.enabled&&Number(user.age_verified)!==1)throw Error('notification_user_ineligible')
  const old=await one(tx,'SELECT version FROM notification_preferences WHERE user_id=?',[owner])
  if(Number(old?.version??0)!==input.version)throw Error('notification_preference_conflict')
  if(old)await query(tx,'UPDATE notification_preferences SET enabled=?,timezone=?,version=version+1,confirmed_at=CASE WHEN ?=1 THEN unixepoch() ELSE confirmed_at END,updated_at=unixepoch() WHERE user_id=? AND version=?',[input.enabled?1:0,input.timezone,input.enabled?1:0,owner,input.version])
  else await query(tx,'INSERT INTO notification_preferences(user_id,enabled,timezone,version,confirmed_at) VALUES(?,?,?,1,CASE WHEN ?=1 THEN unixepoch() ELSE NULL END)',[owner,input.enabled?1:0,input.timezone,input.enabled?1:0])
  const saved=await one(tx,'SELECT enabled,timezone,version FROM notification_preferences WHERE user_id=?',[owner])
  if(!saved||Boolean(saved.enabled)!==input.enabled||saved.timezone!==input.timezone||Number(saved.version)!==input.version+1)throw Error('notification_preference_unconfirmed')
  return {enabled:Boolean(saved.enabled),timezone:saved.timezone as string|null,version:Number(saved.version)}
 })
}
