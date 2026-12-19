import {writeCommercialTurnPresentation} from './chat-turn-presentation'
import {COMMERCIAL_POLICY as P,type MediaKind} from './commercial-policy'
import {commercialState,mediaSchema,mediaOne,mediaOwner,mediaPreflight,mediaEvent,recordAction,type MediaDB} from './commercial-media'
export async function prepareCommercialFollowup(db:MediaDB,input:{user:string;character:number;message:number;sequence:number;profile:any;latest:string;language:string;name:string}){
 // Only continue a currently mentioned medium; no revival of private old conversation or context.
 const medium:MediaKind|undefined=/\b(audio|voz|voice)\b/i.test(input.latest)?'audio':/\b(foto|fotos|photo|photos|picture)\b/i.test(input.latest)?'photo':undefined
 if(!medium)return null
 const tx=await db.transaction('write');try{
 const frame=await mediaPreflight(tx,input.user,input.character,input.profile,input.sequence)
 if(!frame?.eligible||frame.state.blocked.includes(medium)){await tx.rollback();return null}
 const r=await mediaOne(tx,`SELECT a.reference,a.message_id,a.operation_id,a.created_at FROM commercial_media_events a
 WHERE a.user_id=? AND a.character_id=? AND a.media=? AND a.kind='acquired' AND a.source='server' AND a.created_at BETWEEN ? AND ?
 AND a.id>(SELECT COALESCE(floor_id,0) FROM commercial_learning_states WHERE user_id=? AND character_id=? UNION ALL SELECT 0 LIMIT 1)
 AND NOT EXISTS(SELECT 1 FROM commercial_followups f WHERE f.user_id=a.user_id AND f.character_id=a.character_id AND f.media=a.media AND f.reference=a.reference AND f.purpose='followup')
 AND NOT EXISTS(SELECT 1 FROM commercial_media_events f WHERE f.user_id=a.user_id AND f.character_id=a.character_id AND f.kind IN('followup','rejected') AND f.created_at>?)
 ORDER BY a.id DESC LIMIT 1`,[input.user,input.character,medium,frame.now-P.followupDays*P.day,frame.now-P.followupSeconds,input.user,input.character,frame.now-P.week])
 if(!r){await tx.rollback();return null}
 const turns=await mediaOne(tx,"SELECT count(*) n FROM conversation_history WHERE telegram_id=? AND character_id=? AND role='user' AND id>?",[input.user,input.character,r.message_id])
 if(Number(turns.n)<P.followupTurns){await tx.rollback();return null}
 const message=await mediaOne(tx,"SELECT id FROM conversation_history WHERE id=? AND telegram_id=? AND character_id=? AND role='assistant'",[input.message,input.user,input.character]);if(!message)throw Error('commercial_source_invalid')
 const text=input.name+': '+(input.language==='en'?(medium==='audio'?'What did you think of the audio?':'What did you think of the photo?'):(medium==='audio'?'Que te parecio el audio?':'Que te parecio la foto?'))
 await tx.execute({sql:"INSERT INTO commercial_followups(user_id,character_id,media,reference,purpose,message_id) VALUES(?,?,?,?,'followup',?)",args:[input.user,input.character,medium,r.reference,input.message]})
 await mediaEvent(tx,{user:input.user,character:input.character,media:medium,reference:r.reference,kind:'followup',key:'followup:'+input.message,source:'server',message:input.message,sequence:input.sequence})
 await recordAction(tx,input.user,input.character,medium,r.reference,input.message,input.sequence)
 await writeCommercialTurnPresentation(tx,input.user,input.character,input.message,{kind:'followup',text})
 await tx.commit();return text
 }catch(e){await tx.rollback().catch(()=>{});throw e}finally{tx.close?.()}
}
export async function matureCommercialExposures(db:MediaDB,user:string,character:number,now=Math.floor(Date.now()/1000)){
 const tx=await db.transaction('write');try{
 if(!await mediaSchema(tx)){await tx.rollback();return 0}
 await mediaOwner(tx,user,character)
 const current=await commercialState(tx,user,character)
 if(!current.enabled){await tx.rollback();return 0}
 const exposures=(await tx.execute({sql:`SELECT e.* FROM commercial_media_events e WHERE e.user_id=? AND e.character_id=? AND e.kind='presented' AND e.id>? AND e.message_id>? AND e.created_at<? AND e.created_at>?
 AND NOT EXISTS(SELECT 1 FROM commercial_media_events later WHERE later.user_id=e.user_id AND later.character_id=e.character_id AND later.reference=e.reference AND later.kind IN('opened','acquired','rejected','unanswered'))
 AND (SELECT count(*) FROM conversation_history h WHERE h.telegram_id=e.user_id AND h.character_id=e.character_id AND h.role='user' AND h.id>e.message_id)>=3 ORDER BY e.id LIMIT 5`,
 args:[user,character,current.floor,current.state.barriers?.message??0,now-P.opportunitySeconds,now-P.inactivityDays*P.day]})).rows
 let n=0
 for(const e of exposures){
 const audio=await mediaOne(tx,'SELECT status,expires_at FROM commercial_audio_opportunities WHERE id=? AND user_id=?',[e.reference,user])
 const photo=audio?null:await mediaOne(tx,'SELECT status,expires_at FROM commercial_opportunities WHERE id=? AND user_id=?',[e.reference,user])
 const o=audio??photo
 if(!o||o.status!=='ready'||o.expires_at>now)continue
 await mediaEvent(tx,{user,character,media:e.media,reference:e.reference,kind:'expired',key:'expired:'+e.reference,source:'server',message:e.message_id,now})
 await mediaEvent(tx,{user,character,media:e.media,reference:e.reference,kind:'unanswered',key:'unanswered:'+e.reference,source:'server',message:e.message_id,now})
 n++
 }
 const state=await mediaOne(tx,'SELECT floor_id FROM commercial_learning_states WHERE user_id=? AND character_id=?',[user,character])
 const weak=await mediaOne(tx,"SELECT count(DISTINCT reference) n FROM commercial_media_events WHERE user_id=? AND character_id=? AND kind='unanswered' AND id>? AND created_at>? AND NOT EXISTS(SELECT 1 FROM commercial_media_events p WHERE p.user_id=? AND p.character_id=? AND p.kind IN('acquired','interest') AND p.id>? AND p.created_at>?)",[user,character,state?.floor_id??0,now-P.inactivityDays*P.day,user,character,state?.floor_id??0,now-P.inactivityDays*P.day])
 if(Number(weak.n)>=P.unproductiveFirst+P.unproductiveNext){
  await tx.execute({sql:"INSERT OR IGNORE INTO commercial_learning_states(user_id,character_id) VALUES(?,?)",args:[user,character]})
  await tx.execute({sql:'UPDATE commercial_learning_states SET paused_until=?,revision=revision+1 WHERE user_id=? AND character_id=? AND paused_until=0',args:[now+P.pauseSeconds,user,character]})
 }
 // Bounded retention for auxiliary observations only; economic evidence and uncertain reservations are untouched.
 const old=(await tx.execute({sql:"SELECT id FROM commercial_media_events WHERE user_id=? AND character_id=? AND created_at<? AND kind IN('presented','opened','delivered','play_started','play_ended','expired','unanswered') ORDER BY id LIMIT 20",args:[user,character,now-P.retentionDays*P.day]})).rows
 for(const e of old)await tx.execute({sql:'DELETE FROM commercial_media_events WHERE id=?',args:[e.id]})
 await tx.commit();return n
 }catch(e){await tx.rollback().catch(()=>{});throw e}finally{tx.close?.()}
}
