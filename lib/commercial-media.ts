import {randomUUID} from 'node:crypto'
import {COMMERCIAL_POLICY as P,commercialWindow,commercialTag,type MediaKind} from './commercial-policy'
import type {EconomicProfile} from './chat-resource-policy'
import type {CommercialBlockReason} from './commercial-signals'
import {mediaSchema,mediaOwner,mediaOne,type MediaSQL} from './commercial-media-schema'
export {mediaSchema,mediaOne,mediaOwner}
export type MediaDB=MediaSQL&{transaction:(mode:'write'|'read')=>Promise<any>}
export type Preference={tag:string;choice:'prefer'|'avoid';source:number;at:number}
export type CommercialState={v:1;preferences:Preference[];blocked:MediaKind[];vip_photo_pause?:true;barriers?:{operation:number;photoEvent:number;message?:number}}
export async function commercialState(tx:MediaSQL,user:string,character:number){
 const row=await mediaOne(tx,'SELECT * FROM commercial_learning_states WHERE user_id=? AND character_id=?',[user,character])
 const state:CommercialState=row?JSON.parse(row.state_json):{v:1,preferences:[],blocked:[]}
 if(state.v!==1||Object.keys(state).some(k=>!['v','preferences','blocked','vip_photo_pause','barriers'].includes(k))||!Array.isArray(state.preferences)||state.preferences.length>P.maxPreferences||!Array.isArray(state.blocked)||state.blocked.some(x=>!['photo','audio'].includes(x))||state.vip_photo_pause!==undefined&&state.vip_photo_pause!==true||new Set(state.preferences.map(x=>x.tag)).size!==state.preferences.length||state.barriers&&(!Number.isSafeInteger(state.barriers.operation)||state.barriers.operation<0||!Number.isSafeInteger(state.barriers.photoEvent)||state.barriers.photoEvent<0)||state.preferences.some(x=>!commercialTag(x.tag)||!['prefer','avoid'].includes(x.choice)||!Number.isSafeInteger(x.source)||x.source<0||!Number.isSafeInteger(x.at)||x.at<0))throw Error('commercial_state_invalid')
 return {state,revision:Number(row?.revision??0),floor:Number(row?.floor_id??0),enabled:row?!!row.enabled:true,pausedUntil:Number(row?.paused_until??0),exists:!!row}
}
export async function vipPhotoOfferAccess(tx:MediaSQL,user:string,pause=false,now=Math.floor(Date.now()/1000)){
 const subscription=await mediaOne(tx,`SELECT
  EXISTS(SELECT 1 FROM subscriptions WHERE telegram_id=? AND status='active' AND unixepoch(expires_at)>?) AS active,
  (SELECT MAX(CASE WHEN status='cancelled' THEN unixepoch(cancelled_at) ELSE unixepoch(expires_at) END)
   FROM subscriptions WHERE telegram_id=? AND status IN('active','expired','cancelled')) AS ended`,[user,now,user])
 const active=Boolean(subscription?.active),ended=Number(subscription?.ended??0)
 return {can_pause_photo_offers:active,ordinaryPhotosPaused:pause&&(active||ended>0&&now-ended<P.rejectionSeconds)}
}
export async function mediaEvent(tx:MediaSQL,e:{user:string;character:number;media:MediaKind;reference:string;kind:string;key:string;source:'server'|'client'|'explicit';message?:number;operation?:number;sequence?:number;payload?:Record<string,unknown>;now?:number}){
 await mediaOwner(tx,e.user,e.character)
 const payload=JSON.stringify(e.payload??{})
 if(new TextEncoder().encode(payload).length>P.eventBytes)throw Error('commercial_event_capacity')
 const old=await mediaOne(tx,'SELECT * FROM commercial_media_events WHERE event_key=?',[e.key])
 const args=[e.key,e.user,e.character,e.media,e.reference,e.kind,e.message??null,e.operation??null,e.sequence??0,e.source,payload,e.now??Math.floor(Date.now()/1000)]
 if(!old)await tx.execute({sql:'INSERT INTO commercial_media_events(event_key,user_id,character_id,media,reference,kind,message_id,operation_id,sequence,source,payload_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(event_key) DO NOTHING',args})
 const row=old??await mediaOne(tx,'SELECT * FROM commercial_media_events WHERE event_key=?',[e.key])
 const saved=[row?.event_key,row?.user_id,row?.character_id,row?.media,row?.reference,row?.kind,row?.message_id,row?.operation_id,row?.sequence,row?.source,row?.payload_json]
 if(JSON.stringify(saved)!==JSON.stringify(args.slice(0,11)))throw Error('commercial_event_conflict')
 return Number(row.id)
}
export async function mutateCommercial(db:MediaDB,user:string,character:number,expected:number,change:{type:'prefer'|'avoid'|'forget'|'clear'|'enabled'|'block'|'resume'|'vip_photo_offers';tag?:string;media?:MediaKind;value?:boolean},includePhotoAccess=false){
 const tx=await db.transaction('write');try{
 if(!await mediaSchema(tx))throw Error('commercial_media_unavailable')
 await mediaOwner(tx,user,character);const r=await commercialState(tx,user,character)
 if(r.revision!==expected)throw Error('commercial_revision_conflict')
 const s=structuredClone(r.state),now=Math.floor(Date.now()/1000)
 const access=includePhotoAccess||change.type==='vip_photo_offers'?await vipPhotoOfferAccess(tx,user,false,now):undefined
 let enabled=r.enabled,floor=r.floor
 if(change.type==='clear'||change.type==='forget'||change.type==='enabled'&&change.value===false){
  // A monotonic source barrier excludes prior events from future inference, without retaining deleted text.
  s.barriers={operation:Number((await mediaOne(tx,'SELECT COALESCE(MAX(id),0) n FROM inventory_operation_results')).n),photoEvent:Number((await mediaOne(tx,'SELECT COALESCE(MAX(id),0) n FROM commercial_events')).n),message:Number((await mediaOne(tx,'SELECT COALESCE(MAX(id),0) n FROM conversation_history WHERE telegram_id=? AND character_id=?',[user,character])).n)}
  floor=Number((await mediaOne(tx,'SELECT COALESCE(MAX(id),0) n FROM commercial_media_events WHERE user_id=? AND character_id=?',[user,character])).n)
 }
 if(change.type==='clear'||change.type==='forget'||change.type==='enabled'&&change.value===false)await tx.execute({sql:"DELETE FROM commercial_media_events WHERE user_id=? AND character_id=? AND kind='preference' AND (? IS NULL OR json_extract(payload_json,'$.tag')=?)",args:[user,character,change.type==='forget'?change.tag:null,change.type==='forget'?change.tag:null]})
 if(change.type==='vip_photo_offers'){
  if(typeof change.value!=='boolean')throw Error('commercial_change_invalid')
  if(!access?.can_pause_photo_offers)throw Error('commercial_photo_vip_required')
  if(change.value)delete s.vip_photo_pause
  else s.vip_photo_pause=true
 }else if(change.type==='clear'){s.preferences=[]}
 else if(change.type==='enabled'){if(typeof change.value!=='boolean')throw Error('commercial_change_invalid');enabled=change.value;if(!enabled)s.preferences=[]}
 else if(['prefer','avoid','forget'].includes(change.type)){
  if(!commercialTag(change.tag))throw Error('commercial_change_invalid')
  s.preferences=s.preferences.filter(x=>x.tag!==change.tag)
  if(change.type!=='forget'){
   const evidence=await mediaEvent(tx,{user,character,media:change.tag==='medium:audio'?'audio':'photo',reference:'preference:'+randomUUID(),kind:'preference',key:'preference:'+randomUUID(),source:'explicit',payload:{tag:change.tag,choice:change.type},now})
   s.preferences.push({tag:change.tag,choice:change.type as 'prefer'|'avoid',source:evidence,at:now})
  }
 }else if(change.type==='block'||change.type==='resume'){
  if(!['photo','audio'].includes(change.media!))throw Error('commercial_change_invalid')
  s.blocked=s.blocked.filter(x=>x!==change.media);if(change.type==='block')s.blocked.push(change.media!)
 }else throw Error('commercial_change_invalid')
 const legacy=await mediaOne(tx,'SELECT * FROM commercial_controls WHERE user_id=? AND character_id=?',[user,character])
 if(legacy&&change.media==='photo'&&(change.type==='block'||change.type==='resume'))await tx.execute({sql:'UPDATE commercial_controls SET blocked=? WHERE user_id=? AND character_id=?',args:[change.type==='block'?1:0,user,character]})
 if(legacy?.context_json&&['forget','clear','enabled','prefer','avoid'].includes(change.type)){
  const old=JSON.parse(legacy.context_json)
  if(Array.isArray(old.preferences)&&(change.type!=='enabled'||change.value===false)){
   old.preferences=old.preferences.filter((x:any)=>change.type==='forget'||change.type==='prefer'||change.type==='avoid'?x.tag!==change.tag:false)
   if(JSON.stringify(old)!==legacy.context_json){
    const update=await tx.execute({sql:'UPDATE commercial_controls SET context_json=?,context_revision=context_revision+1 WHERE user_id=? AND character_id=? AND context_revision=?',args:[JSON.stringify(old),user,character,legacy.context_revision]})
    if(update.rowsAffected!==1)throw Error('commercial_revision_conflict')
   }
  }
 }
 const json=JSON.stringify(s);if(s.preferences.length>P.maxPreferences||new TextEncoder().encode(json).length>P.stateBytes)throw Error('commercial_state_capacity')
 if(!r.exists)await tx.execute({sql:'INSERT INTO commercial_learning_states(user_id,character_id) VALUES(?,?)',args:[user,character]})
 const saved=await tx.execute({sql:'UPDATE commercial_learning_states SET state_json=?,enabled=?,floor_id=?,revision=revision+1 WHERE user_id=? AND character_id=? AND revision=?',args:[json,enabled?1:0,floor,user,character,expected]})
 if(saved.rowsAffected!==1)throw Error('commercial_revision_conflict')
 await tx.commit();return {...r,state:s,enabled,floor,revision:expected+1,...(access?{can_pause_photo_offers:access.can_pause_photo_offers}:{})}
 }catch(e){await tx.rollback().catch(()=>{});throw e}finally{tx.close?.()}
}
export async function windowState(tx:MediaSQL,user:string,character:number,sequence:number,now=Math.floor(Date.now()/1000)){
 const counts=await mediaOne(tx,`SELECT
 COALESCE(SUM(CASE WHEN character_id=? AND kind='action' AND created_at>? THEN 1 ELSE 0 END),0) daily,
 COALESCE(SUM(CASE WHEN character_id=? AND kind='action' THEN 1 ELSE 0 END),0) weekly,
 COALESCE(SUM(CASE WHEN kind='action' AND created_at>? THEN 1 ELSE 0 END),0) globalDaily,
 COALESCE(SUM(CASE WHEN kind='action' THEN 1 ELSE 0 END),0) globalWeekly,
 COALESCE(MAX(CASE WHEN character_id=? AND kind='action' THEN created_at END),0) lastAt,
 COALESCE(MAX(CASE WHEN character_id=? AND kind='action' THEN sequence END),-1000000) lastSequence
 FROM commercial_media_events WHERE user_id=? AND kind='action' AND created_at>?`,
 [character,now-P.day,character,now-P.day,character,character,user,now-P.week])
 const r=await commercialState(tx,user,character)
 const weak=await mediaOne(tx,"SELECT count(DISTINCT reference) n FROM commercial_media_events WHERE user_id=? AND character_id=? AND kind='unanswered' AND id>? AND created_at>? AND NOT EXISTS(SELECT 1 FROM commercial_media_events p WHERE p.user_id=? AND p.character_id=? AND p.kind IN('acquired','interest') AND p.id>? AND p.created_at>?)",[user,character,r.floor,now-P.inactivityDays*P.day,user,character,r.floor,now-P.inactivityDays*P.day])
 return {...Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,Number(v)])),daily:Number(counts.daily),weekly:Number(counts.weekly),globalDaily:Number(counts.globalDaily),globalWeekly:Number(counts.globalWeekly),lastAt:Number(counts.lastAt),lastSequence:Number(counts.lastSequence),sequence,now,unproductive:Number(weak.n),pausedUntil:r.pausedUntil,r}
}
export async function mediaPreflight(tx:MediaSQL,user:string,character:number,profile:EconomicProfile,sequence:number,explicit=false){
 if(!await mediaSchema(tx))return null
 await mediaOwner(tx,user,character)
 const x=await windowState(tx,user,character,sequence)
 const old=await mediaOne(tx,'SELECT blocked,last_offer_at,last_offer_sequence FROM commercial_controls WHERE user_id=? AND character_id=?',[user,character])
 if(old){x.lastAt=Math.max(x.lastAt,Number(old.last_offer_at));x.lastSequence=Math.max(x.lastSequence,Number(old.last_offer_sequence))}
 const declined=await mediaOne(tx,"SELECT created_at FROM commercial_media_events WHERE user_id=? AND character_id=? AND kind='rejected' ORDER BY id DESC LIMIT 1",[user,character])
 const pending=await mediaOne(tx,`SELECT id FROM commercial_audio_opportunities WHERE user_id=? AND character_id=? AND (status='started' OR status='ready' AND expires_at>? AND revision=?)
 UNION ALL SELECT id FROM commercial_opportunities WHERE user_id=? AND character_id=? AND (status='started' OR status='ready' AND expires_at>? AND (json_extract(context_json,'$.media_revision') IS NULL OR json_extract(context_json,'$.media_revision')=?)) AND NOT EXISTS(SELECT 1 FROM commercial_events e WHERE e.user_id=? AND e.character_id=? AND e.kind='explicit_rejection' AND e.operation_ref='opportunity:'||commercial_opportunities.id) LIMIT 1`,[user,character,x.now,x.r.revision,user,character,x.now,x.r.revision,user,character])
 const blocked=[...x.r.state.blocked,...x.r.state.preferences.filter(p=>p.choice==='avoid'&&p.tag.startsWith('medium:')).map(p=>p.tag.slice(7) as MediaKind),...(old?.blocked?['photo' as const]:[])]
 const failure=(requested:boolean):CommercialBlockReason|undefined=>
  !x.r.enabled||new Set(blocked).size>=2?'preference':pending?'pending':
  ((declined&&!requested&&x.now-Number(declined.created_at)<P.rejectionSeconds)||!commercialWindow(profile,x,requested))?'cooldown':undefined
 const reason=failure(explicit),spontaneousReason=explicit?failure(false):reason
 return {eligible:!reason,reason,spontaneousEligible:!spontaneousReason,spontaneousReason,revision:x.r.revision,state:{...x.r.state,blocked:[...new Set(blocked)]},enabled:x.r.enabled,explicit,profile,sequence,now:x.now,unproductive:x.unproductive}
}
export async function recordAction(tx:MediaSQL,user:string,character:number,media:MediaKind,reference:string,message:number,sequence:number,explicit=false){
 if(explicit){await mediaEvent(tx,{user,character,media,reference,kind:'interest',key:'explicit:'+message,source:'server',message,sequence});return}
 await mediaEvent(tx,{user,character,media,reference,kind:'action',key:'action:'+message,source:'server',message,sequence})
}
export async function observeMedia(db:MediaDB,user:string,input:{character:number;media:MediaKind;reference:string;kind:string}){
 if(!['presented','opened','delivered','play_started','play_ended','rejected'].includes(input.kind)||input.media==='photo'&&input.kind.startsWith('play_'))throw Error('commercial_observation_invalid')
 const tx=await db.transaction('write');try{
 if(!await mediaSchema(tx))throw Error('commercial_media_unavailable')
 await mediaOwner(tx,user,input.character)
 let operation:number|undefined,message:number|undefined
 if(input.media==='audio'&&/^audio-message:[1-9][0-9]*$/.test(input.reference)){
  const row=await mediaOne(tx,"SELECT id FROM inventory_operation_results WHERE user_id=? AND character_id=? AND audio_message_id=? AND operation_kind='audio' AND status='succeeded'",[user,input.character,Number(input.reference.slice(14))])
  if(!row)throw Error('commercial_context_not_found')
  input={...input,reference:'audio:'+row.id}
 }
 let o=await mediaOne(tx,'SELECT * FROM commercial_audio_opportunities WHERE id=? AND user_id=? AND character_id=?',[input.reference,user,input.character])
 if(input.media==='audio'&&/^audio:[1-9][0-9]*$/.test(input.reference)){
  const operationId=Number(input.reference.slice(6));o=await mediaOne(tx,'SELECT * FROM commercial_audio_opportunities WHERE operation_id=? AND user_id=? AND character_id=?',[operationId,user,input.character])
  if(o)input={...input,reference:String(o.id)}
 }
 const receipt=await mediaOne(tx,'SELECT id FROM commercial_media_events WHERE event_key=? AND user_id=? AND character_id=? AND media=? AND reference=? AND kind=? AND source=\'client\'',['client:'+input.kind+':'+user+':'+input.reference,user,input.character,input.media,input.reference,input.kind])
 if(receipt){await tx.rollback();return {ok:true}}
 if(input.media==='audio'&&o){message=o.message_id;operation=o.operation_id
  if(['delivered','play_started','play_ended'].includes(input.kind)){
   const acquired=await mediaOne(tx,"SELECT id FROM inventory_operation_results WHERE id=? AND user_id=? AND character_id=? AND operation_kind='audio' AND status='succeeded' AND refunded=0 AND published_at IS NOT NULL",[operation??0,user,input.character]);if(!acquired)throw Error('commercial_context_not_found')
  }else if(o.status!=='ready'||o.expires_at<=Math.floor(Date.now()/1000))throw Error('commercial_context_not_found')
 }else{
  const kind=input.media==='audio'?'audio':'photo'
  const publication=await mediaOne(tx,"SELECT message_id,operation_id FROM commercial_media_events WHERE user_id=? AND character_id=? AND media=? AND reference=? AND kind='published' AND source='server'",[user,input.character,kind,input.reference])
  if(!publication||!['delivered','play_started','play_ended'].includes(input.kind))throw Error('commercial_context_not_found')
  message=publication.message_id;operation=publication.operation_id
 }
 if(input.kind==='play_ended'&&!await mediaOne(tx,"SELECT id FROM commercial_media_events WHERE user_id=? AND character_id=? AND reference=? AND kind='play_started'",[user,input.character,input.reference]))throw Error('commercial_observation_order')
 if(input.kind==='rejected'&&o)await tx.execute({sql:"UPDATE commercial_audio_opportunities SET status='rejected' WHERE id=? AND status='ready'",args:[o.id]})
 await mediaEvent(tx,{user,character:input.character,media:input.media,reference:input.reference,kind:input.kind,key:'client:'+input.kind+':'+user+':'+input.reference,source:'client',message,operation})
 await tx.commit();return {ok:true}
 }catch(e){await tx.rollback().catch(()=>{});throw e}finally{tx.close?.()}
}
export const mediaUUID=()=>randomUUID()
