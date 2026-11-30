import {mediaAffinity} from './commercial-media-learning'
import {newAudioVoiceSnapshot} from './audio-render-policy'
import {resolveConversationLanguage} from './conversation-language'
import {launchVoiceSnapshot} from './audio-voice-contract-v3'
import {privateAudioStorageReady} from './audio-r2'
import {assertDurableAudioProvidersReady} from './ai'
import {getAudioCost} from './levels'
import {mediaSchema,mediaOne,mediaOwner,mediaPreflight,commercialState,mediaEvent,recordAction,mediaUUID,type MediaDB} from './commercial-media'
import {reviewAudioPromotionCampaign,reserveAudioPromotion,linkPromotionOperation,settleAudioPromotion,promotionConfiguration} from './commercial-promotions'
import {COMMERCIAL_POLICY as P} from './commercial-policy'
export async function audioCommercialReady(character:any,context?:Awaited<ReturnType<typeof resolveConversationLanguage>>){
 try{if(!(process.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED==='true'&&process.env.AUDIO_LEGACY_OPERATIONS_ENABLED==='true')||!privateAudioStorageReady())return false;assertDurableAudioProvidersReady();if(context?.installed)launchVoiceSnapshot(context.voice);else newAudioVoiceSnapshot(character.gender,character.archetype);return true}catch{return false}
}
async function commercialLanguage(db:MediaDB,user:string,character:any){
 const u=await mediaOne(db,'SELECT language FROM users WHERE telegram_id=?',[user])
 return resolveConversationLanguage(db,user,character.gender==='male'?'male':'female',u?.language)
}
export async function prepareCommercialAudio(db:MediaDB,input:any){
 if(!await audioCommercialReady(input.character,await commercialLanguage(db,input.userId,input.character)))return {enabled:true}
 const tx=await db.transaction('write');try{
 const {userId:user,character,sequence,messageId:message}=input,id=Number(character.id)
 const existing=await mediaOne(tx,'SELECT * FROM commercial_audio_opportunities WHERE message_id=? AND user_id=? AND character_id=?',[message,user,id])
 if(existing){await tx.rollback();return {enabled:true,opportunity:existing.status==='ready'&&existing.expires_at>Math.floor(Date.now()/1000)?existing:undefined}}
 const frame=await mediaPreflight(tx,user,id,input.profile,sequence,input.explicit===true)
 if(!frame?.eligible||frame.state.blocked.includes('audio')){await tx.rollback();return {enabled:true}}
 const affinity=await mediaAffinity(tx,user,id,'audio',input.signal?.scene??null)
 if(affinity.veto){await tx.rollback();return {enabled:true}}
 const publication=await mediaOne(tx,"SELECT id FROM conversation_history WHERE id=? AND telegram_id=? AND character_id=? AND role='assistant'",[message,user,id]);if(!publication)throw Error('commercial_source_invalid')
 const voice=newAudioVoiceSnapshot(character.gender,character.archetype),opportunity=mediaUUID()
 const config=promotionConfiguration()
 const prior=await mediaOne(tx,"SELECT id FROM inventory_operation_results WHERE user_id=? AND operation_kind='audio' AND status='succeeded' LIMIT 1",[user])
 const claimed=await mediaOne(tx,'SELECT budget_key FROM commercial_promotion_budgets WHERE user_id=? AND campaign=?',[user,config.campaign])
 const promo=config.enabled&&!prior&&!claimed
 const context={v:1,revision:frame.revision,voice_id:voice.tts.voice_id,profile:voice.voice.profile,level:input.level,presentationLevel:input.presentationLevel??input.level,scene:input.signal?.scene??null,price:promo?0:getAudioCost(input.level),campaign:promo?config.campaign:null}
 const es=input.lang!=='en',invitation=character.character_name+': '+(promo?(es?'Si te apetece, puedo preparar una muestra de audio gratuita.':'If you like, I can prepare a free audio sample.'):(es?'Podria contartelo en un audio. Puedes consultar las opciones antes de aceptarlo.':'I could tell you in an audio. You can review the options before accepting.'))
 await tx.execute({sql:'INSERT INTO commercial_audio_opportunities(id,user_id,character_id,message_id,mode,revision,context_json,invitation,expires_at) VALUES(?,?,?,?,?,?,?,?,?)',args:[opportunity,user,id,message,promo?'audio_promo':'audio',frame.revision,JSON.stringify(context),invitation,frame.now+P.opportunitySeconds]})
 await recordAction(tx,user,id,'audio',opportunity,message,sequence,frame.explicit)
 await tx.execute({sql:'UPDATE conversation_history SET content=content||? WHERE id=?',args:['\n\n'+invitation,message]})
 await tx.commit();return {enabled:true,opportunity:{id:opportunity,mode:promo?'audio_promo':'audio',invitation,message_id:message,price:context.price}}
 }catch(e){await tx.rollback().catch(()=>{});throw e}finally{tx.close?.()}
}
// Called only from the new-intent economy transaction, never from recovery.
export async function claimCommercialAudio(tx:any,input:{owner:string;characterId:number;requestId:string;commercialOpportunityId?:string},character:any,level:number){
 if(!input.commercialOpportunityId)return null
 if(!await mediaSchema(tx))throw Error('commercial_media_unavailable')
 await mediaOwner(tx,input.owner,input.characterId)
 const o=await mediaOne(tx,'SELECT * FROM commercial_audio_opportunities WHERE id=? AND user_id=? AND character_id=?',[input.commercialOpportunityId,input.owner,input.characterId])
 if(!o||o.status!=='ready'||o.expires_at<=Math.floor(Date.now()/1000))throw Error('commercial_opportunity_expired')
 const state=await commercialState(tx,input.owner,input.characterId),terms=JSON.parse(o.context_json),voice=newAudioVoiceSnapshot(character.gender,character.archetype)
 if(!state.enabled||state.state.blocked.includes('audio')||state.revision!==o.revision||terms.level!==level||terms.voice_id!==voice.tts.voice_id||terms.profile!==voice.voice.profile)throw Error('commercial_opportunity_context_changed')
 if(o.mode==='audio_promo'){
  const config=promotionConfiguration();if(config.campaign!==terms.campaign)throw Error('commercial_promotion_disabled')
  await reserveAudioPromotion(tx,{user:input.owner,opportunity:o.id,request:input.requestId},config)
 }
 const updated=await tx.execute({sql:"UPDATE commercial_audio_opportunities SET status='started',request_id=? WHERE id=? AND status='ready'",args:[input.requestId,o.id]})
 if(updated.rowsAffected!==1)throw Error('commercial_opportunity_pending')
 if(!Number.isInteger(terms.presentationLevel)||terms.presentationLevel<1||terms.presentationLevel>level||terms.price!==(o.mode==='audio_promo'?0:getAudioCost(level)))throw Error('commercial_opportunity_context_changed')
 return {id:String(o.id),promo:o.mode==='audio_promo',presentationLevel:Number(terms.presentationLevel)}
}
export async function bindCommercialAudio(tx:any,input:any,operation:number){
 if(!input.commercialOpportunityId)return
 const r=await tx.execute({sql:"UPDATE commercial_audio_opportunities SET operation_id=? WHERE id=? AND user_id=? AND character_id=? AND request_id=? AND status='started' AND operation_id IS NULL",args:[operation,input.commercialOpportunityId,input.owner,input.characterId,input.requestId]})
 if(r.rowsAffected!==1)throw Error('commercial_operation_link_conflict')
 await linkPromotionOperation(tx,input.owner,input.commercialOpportunityId,input.requestId,operation)
}
// Optional projection AFTER publication. Its failure cannot enter provider/refund paths.
export async function synchronizeAudioCommerce(db:MediaDB,user:string,character:number){
 const tx=await db.transaction('write');try{
 if(!await mediaSchema(tx)){await tx.rollback();return}
 await mediaOwner(tx,user,character)
 const state=await commercialState(tx,user,character)
 if(!state.enabled){await tx.rollback();return}
 const unresolved=(await tx.execute({sql:"SELECT a.*,o.status operation_status,o.refunded FROM commercial_audio_opportunities a JOIN inventory_operation_results o ON o.id=a.operation_id WHERE a.user_id=? AND a.character_id=? AND a.status='started' AND o.status IN('review','failed') LIMIT 5",args:[user,character]})).rows
 for(const a of unresolved){
  await mediaEvent(tx,{user,character,media:'audio',reference:a.id,kind:'unknown',key:'audio-unknown:'+a.operation_id,source:'server',operation:Number(a.operation_id)})
  if(a.operation_status==='failed'&&Number(a.refunded)===1)await tx.execute({sql:"UPDATE commercial_audio_opportunities SET expires_at=created_at+1,status='ready' WHERE id=? AND status='started'",args:[a.id]})
 }
 const rows=(await tx.execute({sql:"SELECT o.*,d.snapshot_json FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id WHERE o.user_id=? AND o.character_id=? AND o.operation_kind='audio' AND o.status='succeeded' AND o.refunded=0 AND o.published_at IS NOT NULL ORDER BY o.id DESC LIMIT 10",args:[user,character]})).rows
 for(const o of rows){
 if(Number(o.id)<=(state.state.barriers?.operation??0))continue
 const terms=JSON.parse(o.snapshot_json).terms,opportunity=await mediaOne(tx,'SELECT * FROM commercial_audio_opportunities WHERE operation_id=? AND user_id=?',[o.id,user])
 const reference=opportunity?.id??'audio:'+o.id,now=Number(o.published_at)
 if(!Number.isSafeInteger(now))continue
 // No narrative content, private object key or provider URL in commercial evidence.
 for(const kind of ['acquired','published'])await mediaEvent(tx,{user,character,media:'audio',reference,kind,key:'audio:'+kind+':'+o.id,source:'server',message:Number(o.audio_message_id),operation:Number(o.id),payload:{funding:terms.economicSelection?.funding?.kind??'unknown',scene:opportunity?JSON.parse(opportunity.context_json).scene:null},now})
 if(opportunity?.mode==='audio_promo')await settleAudioPromotion(tx,Number(o.id))
 if(opportunity)await tx.execute({sql:"UPDATE commercial_audio_opportunities SET status='published' WHERE id=? AND status='started'",args:[opportunity.id]})
 }
 await tx.commit()
 }catch(e){await tx.rollback().catch(()=>{});throw e}finally{tx.close?.()}
}

export async function activeCommercialAudio(tx:any,user:string,character:number){
 if(!await mediaSchema(tx))return null
 const state=await commercialState(tx,user,character)
 if(!state.enabled||state.state.blocked.includes('audio'))return null
 const c=await mediaOne(tx,'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',[character,user])
 if(!c||!await audioCommercialReady(c,await commercialLanguage(tx,user,c)))return null
 const o=await mediaOne(tx,"SELECT * FROM commercial_audio_opportunities WHERE user_id=? AND character_id=? AND revision=? AND (status='started' OR status='ready' AND expires_at>unixepoch()) ORDER BY created_at DESC LIMIT 1",[user,character,state.revision])
 if(!o)return null
 return {id:o.id,mode:o.mode,invitation:o.invitation,message_id:o.message_id,expires_at:o.expires_at,status:o.status,price:JSON.parse(o.context_json).price}
}

export async function reviewPromotionAcceptance(db:MediaDB,user:string,character:number,opportunity:string){
 const o=await mediaOne(db,"SELECT id FROM commercial_audio_opportunities WHERE id=? AND user_id=? AND character_id=? AND mode='audio_promo' AND status='ready'",[opportunity,user,character])
 if(o)await reviewAudioPromotionCampaign(db)
}
