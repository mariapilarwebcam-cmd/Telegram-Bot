import {getLevelFromMessages} from './levels'
import {readPhotoConversationStyle} from './photo-conversation-style'
import {writeCommercialTurnPresentation} from './chat-turn-presentation'
import {NATURAL_CONVERSATION_ENABLED,type ConversationStyle} from './conversation-style'
import {composeWardrobePhoto} from './image-presentation-selection'
import type {PoolMatchDescriptor} from './photo-pool-matching'
import type {WardrobeResolution} from './visual-wardrobe'
import {mediaAffinity} from './commercial-media-learning'
import {mediaPreflight,recordAction,mediaSchema,commercialState,vipPhotoOfferAccess} from './commercial-media'
import {prepareCommercialAudio} from './commercial-audio'
import type {EconomicProfile} from './chat-resource-policy'
import {COMMERCIAL_INTELLIGENCE_ENABLED,readCommercialContext,commercialVisualLevel,revalidateCommercialTerms,commercialAcceptanceReady} from './commercial-context'
import {commercialInvitation} from './commercial-copy'
import {spontaneousPhotoEnabled,spontaneousPhotoScene} from './spontaneous-photo'
import {commercialPhotoScene,immersivePhotoIntent,naturalPhotoIntent,type CommercialSignal,type CommercialBlockReason} from '@/lib/commercial-signals'
import { isOfficialCharacter } from '@/lib/character-catalog'
import { commercialPhotosEnabled,commercialPhotoPoolEnabled,commercialPhotoStorageReady,commercialPhotoGenerationReady } from '@/lib/commercial-events'
import { loadCommercialLearning,commercialAffinity,knownReuseCost,commercialExperiment,LEARNING_POLICY,type CommercialExperiment } from '@/lib/commercial-learning'
import type { Client } from '@libsql/client'
import type { PhotoSQL } from '@/lib/photo-rights'
import { commercialEpoch,appendCommercialEvent,commercialNonce,batchCommercialPhotoTags } from '@/lib/commercial-events'
import { listReusablePhotos } from '@/lib/photo-pool-delivery'
import { resolveImageGenerationProfile,isCharacterImageDeliveryEnabled } from '@/lib/image-generation-profile'
import { composeTurboPrompt } from '@/lib/runware-turbo-compositor'
import { buildTurboPoolKey } from '@/lib/runware-turbo-pool'
export const COMMERCIAL_LIMITS=Object.freeze({offerMessages:6,offerSeconds:3600,reminderSeconds:86400,reminderExpiry:7*86400,opportunitySeconds:86400})
const tables=['commercial_opportunity_schema','commercial_controls','commercial_opportunities','commercial_reminders']
export async function opportunitySchema(tx:PhotoSQL){
 const r=await tx.execute({sql:`SELECT name FROM sqlite_schema WHERE type='table' AND name IN (${tables.map(()=>'?').join(',')})`,args:tables})
 if(!r.rows.length)return false
 if(r.rows.length!==tables.length||!await commercialEpoch(tx))throw Error('commercial_opportunities_unavailable')
 const marker=await tx.execute({sql:'SELECT version FROM commercial_opportunity_schema WHERE id=1 AND version=15',args:[]});if(marker.rows.length!==1)throw Error('commercial_opportunities_unavailable')
 for(const sql of ['SELECT blocked,last_offer_sequence,last_offer_at,last_reminder_at FROM commercial_controls LIMIT 0','SELECT id,user_id,character_id,message_id,mode,image_id,context_json,invitation,status,request_id,result_json,expires_at FROM commercial_opportunities LIMIT 0','SELECT offer_id,user_id,character_id,message_id,expires_at FROM commercial_reminders LIMIT 0'])await tx.execute({sql,args:[]})
 return true
}
const normalize=(s:string)=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
export function photoIntent(text:string){
 const s=normalize(text),photo='(?:fotos?|fotografias?|imagenes?|photos?|pictures?|pics?)'
 const negative=/\b(deja de|dejame de|para de|not interested in)\b[^.!?]{0,55}\b(fotos?|fotografias?|imagenes?|photos?|pictures?|pics?)\b/.test(s)||new RegExp(`\\b(?:no|nunca|jamas)\\b[^.!?]{0,55}\\b${photo}\\b|\\b(?:no more|do not|don't|dont|stop|without)\\b[^.!?]{0,55}\\b${photo}\\b|\\b(?:sin|basta de)\\s+${photo}\\b`).test(s)
 const positive=!negative&&new RegExp(`\\b(?:quiero|muestra|mandame|enviame|ver|send|show|want)\\b[^.!?]{0,40}\\b${photo}\\b`).test(s)
 return {negative,positive}
}
const scenes:Record<string,{es:string;en:string}>={
 garden:{es:'en el jardin',en:'in the garden'},
 bedroom:{es:'en la habitacion',en:'in the bedroom'},
 bathroom:{es:'en el bano',en:'in the bathroom'},
 sunset_beach:{es:'en la playa',en:'at the beach'},
 kitchen_intimacy:{es:'en la cocina',en:'in the kitchen'},
 post_workout:{es:'despues de entrenar',en:'after a workout'},
}
export function conversationalPhotoContext(latest:string,history:{role:string;content:string}[]){
 if(contextScene(latest))return latest
 for(const turn of [...history].reverse())if(turn.role==='user'&&contextScene(turn.content))return turn.content
 return latest
}
export function contextScene(text:string){return Object.hasOwn(scenes,text)?text:commercialPhotoScene(text)}
type Context={photoStyle?:ConversationStyle;match?:PoolMatchDescriptor;wardrobe?:WardrobeResolution;f_version?:number;opportunity_id?:string;context_revision?:number;presentationLevel?:number;faceLevel?:number;characterKey:string;level:number;outfit:string|number|null;turbo:boolean;poolKey?:string;scene:string|null;privateMode:boolean;archetype:string;photoId?:string;media_revision?:number;decision?:Record<string,unknown>}
export async function commercialContext(tx:PhotoSQL,character:any,level:number,text:string,visual?:{presentationLevel:number;faceLevel:number},photoStyle?:ConversationStyle):Promise<Context>{
 const scene=contextScene(text),routing=resolveImageGenerationProfile(character),turbo=routing.mode==='identity_lora'
 const base:Context={characterKey:character.gender+'_'+character.archetype,level,outfit:character.equipped_outfit??null,turbo,scene,privateMode:process.env.PHOTO_PRIVATE_DELIVERY_ENABLED==='true',archetype:character.archetype,...(photoStyle?{photoStyle}:{})}
 if(turbo){
  if(!isCharacterImageDeliveryEnabled(routing))throw Error('commercial_opportunities_unavailable')
  const outfit=base.outfit?(await tx.execute({sql:'SELECT prompt_tag FROM gacha_outfits WHERE id=?',args:[base.outfit]})).rows[0]:null
  const resolved=await composeWardrobePhoto(tx,String(character.telegram_id),character,{photoStyle,faceLevel:visual?.faceLevel,characterKey:routing.characterKey,profile:routing.profile,gender:character.gender,level:visual?.presentationLevel??level,outfitKey:character.equipped_outfit,outfitPrompt:outfit?.prompt_tag as string|undefined,preferences:[],hint:scene??'',contextTurns:[]})
  const composition=resolved.composition
  if(resolved.wardrobe){base.match=composition.poolMatch;base.wardrobe=resolved.wardrobe;base.outfit=resolved.wardrobe.outfit}
  if(visual&&scene&&scene!==composition.sceneKey)throw Error('commercial_scene_unsupported')
  base.scene=composition.sceneKey;base.poolKey=buildTurboPoolKey({...composition,characterKey:routing.characterKey,profile:routing.profile,level:visual?.presentationLevel??level})
 }
 return base
}
async function candidates(tx:PhotoSQL,userId:string,context:Context,includeOwned=false){
 if(!commercialPhotoPoolEnabled())return []
 // Apply expiry before the pool LIMIT, without changing 016 membership or generation modalities.
 return listReusablePhotos(tx,{userId,photoStyle:context.photoStyle,characterKey:context.characterKey,level:context.presentationLevel??context.level,faceLevel:context.faceLevel,scene:context.f_version?context.scene:undefined,excludePending:!!context.f_version,excludeOpportunityId:context.opportunity_id,turbo:context.turbo,privateMode:context.privateMode,outfit:context.outfit,includeOwned,excludeExpiredOffers:true,tagKey:context.turbo?context.poolKey:undefined,...(context.match?{match:context.match}: {})})
}
function invitation(character:any,mode:string,scene:string|null,lang:string,explicit=false,experiment?:CommercialExperiment){
 const place=scene&&scenes[scene]?(lang==='en'?scenes[scene].en:scenes[scene].es):''
 const personal=explicit?(lang==='en'?'You said you liked this style. ':'Me dijiste que te gusta este estilo. '):''
 const ending=experiment?.id==='copy-v1'&&experiment.variant==='treatment'?(lang==='en'?' Take your time; you decide.':' Con calma; tu decides.'):''
 const persona=personal+(character.archetype==='model'?(lang==='en'?'A pose for this moment. ':'Una pose para este momento. '):'')
 return (lang==='en'?`${character.character_name}: ${persona}${mode==='pool'?`I have a photo ${place} that fits our conversation. Would you like to see it?`:`Would you like us to prepare a new photo ${place}? It has not been generated yet.`}`:`${character.character_name}: ${persona}${mode==='pool'?`Tengo una fotografia ${place} que encaja con nuestra conversacion. ¿Te apetece verla?`:`¿Te apetece que preparemos una foto nueva ${place}? Todavia no esta generada.`}`)+ending
}
/** Selection, invitation, frequency state and opportunity fact are one local SQL commit. No economics/provider. */
export async function prepareCommercialOpportunity(db:Pick<Client,'transaction'>,input:{userId:string;character:any;level:number;messageId:number;sequence:number;text:string;contextText:string;eligible:boolean;lang:string;privateReady:boolean;f?:boolean;presentationLevel?:number;faceLevel?:number;signal?:CommercialSignal;now?:number;profile?:EconomicProfile;explicit?:boolean;conversationStyle?:ConversationStyle;spontaneousUntil?:number;onBlocked?:(reason:CommercialBlockReason)=>void}){
 if(!NATURAL_CONVERSATION_ENABLED&&input.conversationStyle==='natural')return {enabled:false} as const
 const spontaneous=input.spontaneousUntil!==undefined
 if(spontaneous&&(!spontaneousPhotoEnabled()||!input.f||input.explicit||!input.profile||input.conversationStyle!=='immersive'||!input.signal?.scene||input.signal.media!=='photo'))return {enabled:false} as const
 if(!isOfficialCharacter(input.character?.gender,input.character?.archetype))return {enabled:false} as const
 if(!commercialPhotosEnabled()){input.onBlocked?.('storage');return {enabled:false} as const}
 if(input.profile&&input.signal?.v===2&&input.signal.media==='audio')return prepareCommercialAudio(db as any,input)
 const storageReady=input.privateReady&&await commercialPhotoStorageReady()&&(!input.f||await commercialAcceptanceReady(db as any))
 const generationReady=!spontaneous&&storageReady&&await commercialPhotoGenerationReady(input.character)
 const tx=await db.transaction('write');try{
  if(!await opportunitySchema(tx)){input.onBlocked?.('schema');await tx.rollback();return {enabled:false} as const}
  const {userId,character,messageId,sequence}=input,characterId=Number(character.id),now=input.now??Math.floor(Date.now()/1000)
  const message=await tx.execute({sql:"SELECT id FROM conversation_history WHERE id=? AND telegram_id=? AND character_id=? AND role='assistant'",args:[messageId,userId,characterId]});if(!message.rows.length)throw Error('commercial_context_not_found')
  const existing=await tx.execute({sql:'SELECT * FROM commercial_opportunities WHERE message_id=? AND user_id=? AND character_id=?',args:[messageId,userId,characterId]})
  if(existing.rows.length){const rejected=input.f?await tx.execute({sql:"SELECT id FROM commercial_events WHERE user_id=? AND character_id=? AND kind='explicit_rejection' AND operation_ref=? LIMIT 1",args:[userId,characterId,'opportunity:'+existing.rows[0].id]}):{rows:[]};await tx.rollback();if(rejected.rows.length)return {enabled:true} as const;const row=existing.rows[0];if(row.status==='ready'&&Number(row.expires_at)<=now)return {enabled:true} as const;return (storageReady&&(row.mode==='generate'?generationReady:commercialPhotoPoolEnabled()))?{enabled:true,opportunity:row} as const:{enabled:true} as const}
  if(spontaneous){
   const canonical=await tx.execute({sql:`SELECT o.message,o.response_text
    FROM chat_turn_presentations p JOIN chat_operations o ON o.id=p.operation_id
    JOIN conversation_history u ON u.id=p.user_message_id AND u.telegram_id=o.user_id AND u.character_id=o.character_id AND u.role='user' AND u.content=o.message
    JOIN conversation_history r ON r.id=p.assistant_message_id AND r.telegram_id=o.user_id AND r.character_id=o.character_id AND r.role='assistant' AND r.content=o.response_text
    WHERE p.assistant_message_id=? AND o.user_id=? AND o.character_id=? AND o.status='published' AND o.conversation_style='immersive'
     AND o.presentation_json IS NULL AND p.commercial_json IS NULL AND unixepoch()<?
     AND NOT EXISTS(SELECT 1 FROM conversation_history later WHERE later.telegram_id=o.user_id
      AND later.character_id=o.character_id AND later.id>p.assistant_message_id AND later.role IN('user','assistant'))`,
    args:[messageId,userId,characterId,input.spontaneousUntil!]})
   const turn=canonical.rows[0]
   if(!turn||spontaneousPhotoScene(String(turn.message),String(turn.response_text))!==input.signal?.scene){
    input.onBlocked?.('stale_evidence');await tx.rollback();return {enabled:true} as const
   }
  }
  await tx.execute({sql:'INSERT OR IGNORE INTO commercial_controls(user_id,character_id) VALUES(?,?)',args:[userId,characterId]})
  const immersivePhoto=input.f&&input.conversationStyle==='immersive'
  const immersiveIntent=immersivePhoto?immersivePhotoIntent(input.text):undefined
  if(immersiveIntent==='negative'||(immersivePhoto&&input.explicit&&immersiveIntent!=='positive')){
   input.onBlocked?.(immersiveIntent==='negative'?'preference':'request_ambiguous')
   await tx.rollback();return {enabled:true} as const
  }
  const mediaFrame=input.profile?await mediaPreflight(tx,userId,characterId,input.profile,sequence,input.explicit===true):null
  if(spontaneous&&mediaFrame?.spontaneousEligible!==true){input.onBlocked?.(mediaFrame?.spontaneousReason??'policy');await tx.rollback();return {enabled:true} as const}
  if(input.profile&&!mediaFrame?.eligible){input.onBlocked?.(mediaFrame?.reason??'schema');await tx.rollback();return {enabled:true} as const}
  if(mediaFrame?.state.blocked.includes('photo')){input.onBlocked?.('preference');await tx.rollback();return {enabled:true} as const}
  if(!input.explicit&&await mediaSchema(tx)){
   const preference=await commercialState(tx,userId,characterId)
   if(preference.state.vip_photo_pause&&(await vipPhotoOfferAccess(tx,userId,true,now)).ordinaryPhotosPaused){
    input.onBlocked?.('preference');await tx.rollback();return {enabled:true} as const
   }
  }
  const intent=photoIntent(input.text)
  if(!input.f&&(intent.negative||intent.positive))await tx.execute({sql:'UPDATE commercial_controls SET blocked=? WHERE user_id=? AND character_id=?',args:[intent.negative?1:0,userId,characterId]})
  const control=(await tx.execute({sql:'SELECT * FROM commercial_controls WHERE user_id=? AND character_id=?',args:[userId,characterId]})).rows[0]
  if(Number(control.blocked)||!storageReady){input.onBlocked?.(Number(control.blocked)?'preference':'storage');await tx.commit();return {enabled:true} as const}
  const fContext=input.f?await readCommercialContext(tx,userId,characterId):null
  if(input.f&&(!COMMERCIAL_INTELLIGENCE_ENABLED||input.signal?.fit!=='yes'||fContext?.blocked)){
    input.onBlocked?.(fContext?.blocked?'preference':'policy');await tx.commit();return {enabled:true} as const
  }
  const rejected=await tx.execute({sql:"SELECT created_at FROM commercial_events WHERE user_id=? AND character_id=? AND kind='explicit_rejection' ORDER BY id DESC LIMIT 1",args:[userId,characterId]})
  const strictPhotoRequest=input.f&&(input.conversationStyle==='natural'||input.conversationStyle==='immersive')
  const positive=strictPhotoRequest?(immersiveIntent??naturalPhotoIntent(input.text))==='positive':intent.positive
  const cooling=!(strictPhotoRequest?input.explicit&&positive:positive)&&rejected.rows.length&&now-Number(rejected.rows[0].created_at)<86400
  if(cooling){input.onBlocked?.('cooldown');await tx.commit();return {enabled:true} as const}
  const experiment=commercialExperiment({userId,characterId})
  // One reminder per offer ever; at most one per character/day, and never an inferred rejection.
  if(!spontaneous&&(!input.f||(fContext?.state.pace.value==='usual'&&fContext.state.preferences.length===0))&&!positive&&now-Number(control.last_reminder_at)>=COMMERCIAL_LIMITS.reminderSeconds&&sequence-Number(control.last_offer_sequence)>=COMMERCIAL_LIMITS.offerMessages){
   const epoch=await commercialEpoch(tx)
   const offer=await tx.execute({sql:`SELECT o.*,a.photo_id FROM photo_offers o JOIN photo_asset_aliases a ON a.image_id=o.image_id
    WHERE o.user_id=? AND o.character_id=? AND (o.source IS NOT 'pool' OR ?=1) AND o.state='locked' AND o.id>? AND o.image_id>? AND typeof(o.created_at)='integer' AND o.created_at>0 AND o.created_at<=9007199254740991 AND o.created_at<=? AND o.created_at>=?
    AND EXISTS(SELECT 1 FROM commercial_events s WHERE s.kind='offer_shown' AND s.offer_id=o.id AND s.user_id=o.user_id)
    AND NOT EXISTS(SELECT 1 FROM commercial_events e WHERE e.user_id=o.user_id AND e.photo_id=a.photo_id AND e.kind IN('acquisition_confirmed','explicit_rejection'))
    AND NOT EXISTS(SELECT 1 FROM commercial_reminders r WHERE r.offer_id=o.id)
    AND NOT EXISTS(SELECT 1 FROM commercial_events z WHERE z.event_key='reminder-eligible:'||o.id) ORDER BY o.id LIMIT 1`,args:[userId,characterId,commercialPhotoPoolEnabled()?1:0,epoch!.offer_floor,epoch!.image_floor,now-43200,now+600-86400]})
   if(offer.rows.length){const o=offer.rows[0];
    if(experiment.id==='reminder-holdout-v1'){
      await appendCommercialEvent(tx,{key:'reminder-eligible:'+o.id,userId,characterId,offerId:Number(o.id),photoId:String(o.photo_id),imageId:Number(o.image_id),messageId,kind:'opportunity_detected',payload:{purpose:'reminder_eligibility',experiment}})
      if(experiment.variant==='control'){
        await tx.execute({sql:'UPDATE commercial_controls SET last_reminder_at=?,last_offer_sequence=?,last_offer_at=? WHERE user_id=? AND character_id=?',args:[now,sequence,now,userId,characterId]})
        await tx.commit();return {enabled:true} as const
      }
    }
    await tx.execute({sql:'INSERT INTO commercial_reminders(offer_id,user_id,character_id,message_id,expires_at) VALUES(?,?,?,?,?)',args:[Number(o.id),userId,characterId,messageId,Math.min(now+86400,Number(o.created_at)+86400)]})
    await appendCommercialEvent(tx,{key:'reminder:'+o.id,userId,characterId,offerId:Number(o.id),photoId:String(o.photo_id),imageId:Number(o.image_id),messageId,kind:'reminder_prepared'})
    if(mediaFrame)await recordAction(tx,userId,characterId,'photo','offer:'+o.id,messageId,sequence,mediaFrame.explicit)
    const text=input.lang==='en'?`${character.character_name}: The photo I sent is still there, if you feel like seeing it. No rush.`:`${character.character_name}: La foto que te envie sigue ahi, por si te apetece verla. Sin prisa.`
    await tx.execute({sql:'UPDATE commercial_controls SET last_reminder_at=?,last_offer_sequence=?,last_offer_at=? WHERE user_id=? AND character_id=?',args:[now,sequence,now,userId,characterId]})
    const reminder={offer_id:Number(o.id),message_id:messageId,text,expires_at:Math.min(now+86400,Number(o.created_at)+86400)}
    await writeCommercialTurnPresentation(tx,userId,characterId,messageId,{kind:'reminder',reminder})
    await tx.commit();return {enabled:true,reminder} as const}
  }
  if(!mediaFrame&&((!input.explicit&&!input.eligible)||!input.explicit&&(sequence-Number(control.last_offer_sequence)<COMMERCIAL_LIMITS.offerMessages||now-Number(control.last_offer_at)<COMMERCIAL_LIMITS.offerSeconds))){
    input.onBlocked?.(!input.eligible?'policy':'cooldown');await tx.commit();return {enabled:true} as const
  }
  if(input.f&&input.signal?.scene&&contextScene(input.contextText)&&input.signal.scene!==contextScene(input.contextText)){
    input.onBlocked?.('scene');await tx.commit();return {enabled:true} as const
  }
  const renderLevel=fContext?Math.min(input.presentationLevel??input.level,commercialVisualLevel(input.level,fContext.state)):input.level
  let context:Context
  try{
   context=await commercialContext(tx,character,input.level,input.signal?.scene??input.contextText,input.f?{presentationLevel:renderLevel,faceLevel:input.faceLevel??input.level}:undefined,input.conversationStyle??await readPhotoConversationStyle(tx,userId))
  }catch(error){
   if(!(error instanceof Error)||error.message!=='commercial_scene_unsupported')throw error
   input.onBlocked?.('scene');await tx.rollback();return {enabled:true} as const
  }
  if(mediaFrame)Object.assign(context,{media_revision:mediaFrame.revision})
  if(input.f)Object.assign(context,{f_version:1,context_revision:fContext!.revision,presentationLevel:renderLevel,faceLevel:input.faceLevel??input.level})
  if(fContext?.state.preferences.some(t=>t.tag==='scene:'+context.scene&&t.choice==='avoid')){
    input.onBlocked?.('preference');await tx.commit();return {enabled:true} as const
  }
  if(input.f){const pending=await tx.execute({sql:"SELECT pending.id FROM commercial_opportunities pending WHERE user_id=? AND character_id=? AND status IN('ready','started') AND (status='started' OR expires_at>?) AND (status='started' OR NOT EXISTS(SELECT 1 FROM commercial_events rejected WHERE rejected.user_id=pending.user_id AND rejected.character_id=pending.character_id AND rejected.kind='explicit_rejection' AND rejected.operation_ref='opportunity:'||pending.id)) AND json_extract(context_json,'$.scene') IS ? AND json_extract(context_json,'$.outfit') IS ? LIMIT 1",args:[userId,characterId,now,context.scene,context.outfit]});if(pending.rows.length){input.onBlocked?.('pending');await tx.commit();return {enabled:true} as const}}

  // An inventory product promises a NEW generation, including invalid legacy rows which must not fall through economically.
  const tokens=await tx.execute({sql:"SELECT item_type FROM user_inventory WHERE user_id=? AND item_type IN('photo_token','fantasy_pass') ORDER BY item_type LIMIT 1",args:[userId]})
  // The chat presents the dedicated pass action in place of a photo card.
  if(immersivePhoto&&tokens.rows[0]?.item_type==='fantasy_pass'){
   input.onBlocked?.('fantasy_pass');await tx.rollback();return {enabled:true} as const
  }
  let selected:any=null,selectedScene:string|null=context.scene,selectedAffinity=0,explicitPreference=false
  const learning=await loadCommercialLearning(tx,{userId,characterId},now,mediaFrame?(await commercialState(tx,userId,characterId)).state.barriers?.photoEvent??0:undefined)
  if(mediaFrame&&(await mediaAffinity(tx,userId,characterId,'photo',context.scene)).veto){input.onBlocked?.('preference');await tx.commit();return {enabled:true} as const}
  if(mediaFrame?.state.preferences.some(t=>t.tag==='scene:'+context.scene&&t.choice==='avoid')){
    input.onBlocked?.('preference');await tx.commit();return {enabled:true} as const
  }
  if(context.scene&&commercialAffinity(learning,['scene:'+context.scene]).veto){
    input.onBlocked?.('affinity');await tx.commit();return {enabled:true} as const
  }
  if(!tokens.rows.length){const options=await candidates(tx,userId,context)
   const epoch=await commercialEpoch(tx),tagsByPhoto=await batchCommercialPhotoTags(tx,options,epoch!)
   const ranked=[]
   for(const row of options){const metadata=JSON.parse(String(row.metadata_json)),scene=String(metadata.scene??''),tags=tagsByPhoto.get(String(row.canonical_id))??[]
    if(context.scene&&scene!==context.scene)continue
    if(metadata.commercial_epoch!==epoch!.token)continue
    if(!scenes[scene])continue // No unsupported claims in an invitation.
    const preference=commercialAffinity(learning,tags)
    if(preference.veto)continue
    if(!context.scene&&preference.affinity<LEARNING_POLICY.minPoolAffinity)continue
    if(fContext&&tags.some(tag=>fContext.state.preferences.some(t=>t.tag===tag&&t.choice==='avoid')))continue
    const relevance=(context.scene?10:1)+(fContext&&tags.some(tag=>fContext.state.preferences.some(t=>t.tag===tag&&t.choice==='prefer'))?1:0)
    ranked.push({row,scene,relevance,preference,cost:knownReuseCost(metadata)})
   }
   ranked.sort((a,b)=>b.relevance-a.relevance||b.preference.affinity-a.preference.affinity||(a.cost!==null&&b.cost!==null?a.cost-b.cost:0)||Number(a.row.times_used??0)-Number(b.row.times_used??0)||Number(a.row.id)-Number(b.row.id));if(ranked[0]){selected=ranked[0].row;selectedScene=ranked[0].scene;selectedAffinity=ranked[0].preference.affinity;explicitPreference=ranked[0].preference.explicit}
  }
  const decision={policy_version:LEARNING_POLICY.version,affinity:selectedAffinity,explicit_preference:explicitPreference,projection_consistent:learning?.projectionConsistent??false,experiment}
  if(!selected&&!generationReady){input.onBlocked?.('storage');await tx.rollback();return {enabled:true} as const}
  if(spontaneous&&Date.now()>=input.spontaneousUntil!*1000){input.onBlocked?.('stale_evidence');await tx.rollback();return {enabled:true} as const}
  const mode=selected?'pool':'generate',id=commercialNonce(),text=input.f?commercialInvitation(character,mode,selectedScene,input.lang,renderLevel,immersivePhoto?{messageId,requested:input.explicit===true}:undefined):invitation(character,mode,selectedScene,input.lang,explicitPreference,experiment)
  await tx.execute({sql:'INSERT INTO commercial_opportunities(id,user_id,character_id,message_id,mode,image_id,context_json,invitation,expires_at) VALUES(?,?,?,?,?,?,?,?,?)',args:[id,userId,characterId,messageId,mode,selected?Number(selected.id):null,JSON.stringify({...context,...(input.f?{opportunity_id:id}:{}),scene:selectedScene,...(selected?{photoId:String(selected.canonical_id)}:{}),decision}),text,now+COMMERCIAL_LIMITS.opportunitySeconds]})
  if(mediaFrame)await recordAction(tx,userId,characterId,'photo',id,messageId,sequence,mediaFrame.explicit)
  await appendCommercialEvent(tx,{key:'opportunity:'+messageId,userId,characterId,messageId,kind:'opportunity_detected',payload:{opportunity_id:id,mode,scene:selectedScene,decision}})
  await tx.execute({sql:'UPDATE commercial_controls SET last_offer_sequence=?,last_offer_at=? WHERE user_id=? AND character_id=?',args:[sequence,now,userId,characterId]})
  await writeCommercialTurnPresentation(tx,userId,characterId,messageId,{kind:'offer',offer:{
    id,mode,invitation:text,message_id:messageId,expires_at:now+COMMERCIAL_LIMITS.opportunitySeconds,...(spontaneous?{spontaneous:true}:{}),
  }})
  const opportunity=(await tx.execute({sql:'SELECT * FROM commercial_opportunities WHERE id=?',args:[id]})).rows[0];await tx.commit();return {enabled:true,opportunity} as const
 }catch(error){await tx.rollback().catch(()=>{});throw error}
}
export async function readOpportunity(tx:PhotoSQL,userId:string,characterId:number,id:string){
 if(!await opportunitySchema(tx))throw Error('commercial_opportunities_unavailable')
 const r=await tx.execute({sql:'SELECT o.* FROM commercial_opportunities o JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id WHERE o.id=? AND o.user_id=? AND o.character_id=?',args:[id,userId,characterId]})
 if(!r.rows.length)throw Error('commercial_context_not_found');return r.rows[0]
}
export async function validatePoolOpportunity(tx:PhotoSQL,userId:string,character:any,level:number,id:string){
 const row=await readOpportunity(tx,userId,Number(character.id),id)
 if(row.status==='published')throw Error('commercial_opportunity_published')
 if(row.status!=='ready'||Number(row.expires_at)<=Math.floor(Date.now()/1000))throw Error('commercial_opportunity_expired')
 const control=await tx.execute({sql:'SELECT blocked FROM commercial_controls WHERE user_id=? AND character_id=?',args:[userId,Number(character.id)]});if(Number(control.rows[0]?.blocked))throw Error('commercial_opportunity_declined')
 const inventory=await tx.execute({sql:"SELECT id FROM user_inventory WHERE user_id=? AND item_type IN('photo_token','fantasy_pass') LIMIT 1",args:[userId]});if(inventory.rows.length)throw Error('commercial_opportunity_context_changed')
 const latest=(await tx.execute({sql:'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',args:[Number(character.id),userId]})).rows[0];if(!latest)throw Error('commercial_context_not_found')
 const stored=JSON.parse(String(row.context_json)) as Context
 if(!NATURAL_CONVERSATION_ENABLED&&stored.photoStyle==='natural')throw Error('commercial_opportunity_context_changed')
 await revalidateCommercialTerms(tx,userId,Number(character.id),stored)
 const current=await commercialContext(tx,latest,level,stored.scene??'',stored.f_version?{presentationLevel:stored.presentationLevel!,faceLevel:stored.faceLevel!}:undefined,stored.photoStyle)
 const {decision:_decision,media_revision,f_version,context_revision,presentationLevel,faceLevel,opportunity_id,...identity}=stored
 if(JSON.stringify({...current,...(stored.photoId?{photoId:stored.photoId}:{})})!==JSON.stringify(identity))throw Error('commercial_opportunity_context_changed')
 const candidate=(await candidates(tx,userId,stored,true)).find(r=>Number(r.id)===Number(row.image_id))
 if(!candidate||String(candidate.canonical_id)!==stored.photoId)throw Error('commercial_opportunity_context_changed')
 const metadata=JSON.parse(String(candidate.metadata_json)),epoch=await commercialEpoch(tx)
 if(metadata.scene!==stored.scene||metadata.commercial_epoch!==epoch!.token)throw Error('commercial_opportunity_context_changed')
}
export async function finishOpportunity(tx:PhotoSQL,id:string,result:any){
 const r=await tx.execute({sql:"UPDATE commercial_opportunities SET status='published',result_json=? WHERE id=? AND status<>'published'",args:[JSON.stringify(result),id]});if(r.rowsAffected!==1)throw Error('commercial_opportunity_published')
}
/** Caller owns the write transaction: claim and economic reservation commit together. */
export async function claimGenerationOpportunityTx(tx:PhotoSQL,userId:string,character:any,level:number,id:string,requestId:string,admitted?:()=>void){
 if(!isOfficialCharacter(character?.gender,character?.archetype))throw Error('character_archived')
 if(!commercialPhotosEnabled())throw Error('commercial_photo_services_unavailable')
 // Protected callers already hold a provider admission; validate it without external IO inside SQL.
 if(admitted)admitted();else if(!await commercialPhotoGenerationReady(character))throw Error('commercial_photo_services_unavailable')
 const row=await readOpportunity(tx,userId,Number(character.id),id)
 if(row.status!=='ready')throw Error('commercial_opportunity_pending')
 if(row.mode!=='generate'||Number(row.expires_at)<=Math.floor(Date.now()/1000))throw Error('commercial_opportunity_expired')
 const blocked=await tx.execute({sql:'SELECT blocked FROM commercial_controls WHERE user_id=? AND character_id=?',args:[userId,Number(character.id)]});if(Number(blocked.rows[0]?.blocked))throw Error('commercial_opportunity_declined')
 const latest=(await tx.execute({sql:'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',args:[Number(character.id),userId]})).rows[0];if(!latest)throw Error('commercial_context_not_found')
 await validateGenerationContext(tx,userId,latest,level,JSON.parse(String(row.context_json)) as Context)
 const claimed=await tx.execute({sql:"UPDATE commercial_opportunities SET status='started',request_id=? WHERE id=? AND status='ready'",args:[requestId,id]})
 if(claimed.rowsAffected!==1)throw Error('commercial_opportunity_pending')
 return row
}
async function validateGenerationContext(tx:PhotoSQL,userId:string,character:any,level:number,terms:Context){
 if(!NATURAL_CONVERSATION_ENABLED&&terms.photoStyle==='natural')throw Error('commercial_opportunity_context_changed')
 await revalidateCommercialTerms(tx,userId,Number(character.id),terms)
 const current=await commercialContext(tx,character,level,terms.scene??'',terms.f_version?{presentationLevel:terms.presentationLevel!,faceLevel:terms.faceLevel!}:undefined,terms.photoStyle)
 const {decision:_decision,media_revision,f_version,context_revision,presentationLevel,faceLevel,opportunity_id,...identity}=terms
 if(JSON.stringify(identity)!==JSON.stringify(current))throw Error('commercial_opportunity_context_changed')
}
export async function claimGenerationOpportunity(db:Pick<Client,'transaction'>,userId:string,character:any,level:number,id:string,requestId:string){
 const tx=await db.transaction('write')
 try{const row=await claimGenerationOpportunityTx(tx,userId,character,level,id,requestId);await tx.commit();return row}
 catch(error){await tx.rollback().catch(()=>{});throw error}
}

export async function activeCommercialState(tx:PhotoSQL,userId:string,characterId:number,character?:any,offerId?:string){
 if(!commercialPhotosEnabled()||!await commercialPhotoStorageReady())return {}
 const catalogOwner=character??(await tx.execute({sql:'SELECT gender,archetype FROM user_characters WHERE id=? AND telegram_id=?',args:[characterId,userId]})).rows[0]
 if(!catalogOwner||!isOfficialCharacter(catalogOwner.gender,catalogOwner.archetype))return {}
 if(!await opportunitySchema(tx))return {}
 const launchFilter=NATURAL_CONVERSATION_ENABLED?'':
  " AND (o.status='started' OR CASE WHEN json_valid(o.context_json) THEN COALESCE(json_extract(o.context_json,'$.photoStyle'),'immersive')<>'natural' ELSE 0 END)"
 const rows=await tx.execute({sql:"SELECT o.id,o.mode,o.invitation,o.message_id,o.expires_at,o.status,o.context_json FROM commercial_opportunities o JOIN commercial_controls c ON c.user_id=o.user_id AND c.character_id=o.character_id WHERE o.user_id=? AND o.character_id=? AND c.blocked=0 AND NOT EXISTS(SELECT 1 FROM commercial_events rejected WHERE rejected.user_id=o.user_id AND rejected.character_id=o.character_id AND rejected.kind='explicit_rejection' AND rejected.operation_ref='opportunity:'||o.id) AND o.status IN('ready','started') AND (o.status='started' OR o.expires_at>unixepoch())"+launchFilter+(offerId?' AND o.id=?':'')+" ORDER BY o.created_at DESC,o.message_id DESC LIMIT 1",args:[userId,characterId,...(offerId?[offerId]:[])]})
 const reminders=offerId?{rows:[]}:await tx.execute({sql:"SELECT r.offer_id,r.message_id,MIN(r.expires_at,o.created_at+86400-599) expires_at FROM commercial_reminders r JOIN commercial_controls c ON c.user_id=r.user_id AND c.character_id=r.character_id JOIN photo_offers o ON o.id=r.offer_id JOIN photo_asset_aliases a ON a.image_id=o.image_id WHERE r.user_id=? AND r.character_id=? AND (o.source IS NOT 'pool' OR ?=1) AND c.blocked=0 AND o.state='locked' AND typeof(o.created_at)='integer' AND o.created_at>0 AND o.created_at<=unixepoch()-43200 AND o.created_at>=unixepoch()+600-86400 AND r.expires_at>unixepoch() AND NOT EXISTS(SELECT 1 FROM commercial_events e WHERE e.user_id=r.user_id AND e.photo_id=a.photo_id AND e.kind IN('acquisition_confirmed','explicit_rejection'))",args:[userId,characterId,commercialPhotoPoolEnabled()?1:0]})
 const selected=rows.rows[0]
 if(!selected)return {commercial_offer:null,commercial_reminders:reminders.rows}
 const owner=character??(await tx.execute({sql:'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',args:[characterId,userId]})).rows[0]
 const {context_json,...presentation}=selected
 let available=selected.mode==='pool'?commercialPhotoPoolEnabled():!!owner&&await commercialPhotoGenerationReady(owner)
 if(available&&selected.status==='ready')try{
  const terms=JSON.parse(String(context_json)) as Context
  const count=(await tx.execute({sql:"SELECT count(*) AS n FROM conversation_history WHERE telegram_id=? AND character_id=? AND role='user'",args:[userId,characterId]})).rows[0]
  const level=getLevelFromMessages(Number(count?.n??0)).level
  if(selected.mode==='pool')await validatePoolOpportunity(tx,userId,owner,level,String(selected.id))
  else await validateGenerationContext(tx,userId,owner,level,terms)
 }catch{available=false}
 return {commercial_offer:available?presentation:null,commercial_reminders:reminders.rows}
}
