import {reviewPromotionAcceptance,synchronizeAudioCommerce} from './commercial-audio'
import {AUDIO_OPERATION_WINDOW_MS,newAudioVoiceSnapshot} from './audio-render-policy'
import {resolveConversationLanguage} from './conversation-language'
import {launchVoiceSnapshot} from './audio-voice-contract-v3'
import {audioHistoryForStyle,audioRequest} from './audio-preparation-protocol'
import {effectiveConversationStyle} from './conversation-style'
import {loadMultimediaConversation} from '@/lib/multimedia-context'
import {audioCharacterPrompt} from '@/lib/multimedia-personality'
// BL08 HTTP adapter. No provider work from replay/reconciliation and no legacy debit fallback.
import {db} from '@/lib/turso'
import {audioContext,audioFingerprint,lookupAudio,reconcileAudio,hasExtendedAudioOperation} from '@/lib/audio-operations'
import {handleLegacyAudioOperation,reconcileLegacyAudioOperation,type AudioLegacyDependencies,type AudioLegacyInput,type AudioLegacyPlan,type AudioLegacyReply} from '@/lib/audio-legacy-operations'
import {generateShortAudioLine,generateAudio,assertDurableAudioProvidersReady,type DurableAudioProviderSnapshot} from '@/lib/ai'
import {storeAudio,recoverStoredAudio,type AudioArtifactManifest} from '@/lib/audio-storage'
import {privateAudioStorageReady,privateAudioNamespace} from '@/lib/audio-r2'
import {publishAudioOperation} from '@/lib/inventory-operations-http'
import type {InventoryOperationTx} from '@/lib/inventory-operations'
type Scope={owner:string;characterId:number;requestId:string}
type Input=Scope&{body:any;signal?:AbortSignal;deadlineAt?:number}
const one=async(tx:InventoryOperationTx,sql:string,args:any[]=[]) => (await tx.execute({sql,args})).rows[0] as any
export const protectedAudioEnabled=()=>process.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED==='true'&&process.env.AUDIO_LEGACY_OPERATIONS_ENABLED==='true'
function safeError(error:unknown):AudioLegacyReply{
 const code=error instanceof Error?error.message:''
 const known=['audio_voice_not_configured','audio_voice_configuration_invalid','audio_request_invalid','idempotency_conflict','operation_conflict','character_archived','character_not_found','insufficient_gems','audio_token_unavailable','inventory_legacy_invalid','invalid_request_id','audio_vip_cycle_invalid','audio_vip_quota_invalid']
 return {status:code==='audio_request_invalid'?400:code.startsWith('audio_voice_')?503:code==='character_archived'?410:code==='character_not_found'?404:['insufficient_gems','audio_token_unavailable'].includes(code)?402:known.includes(code)?409:503,body:{error:known.includes(code)?code:'audio_operation_unavailable',retry_safe:false}}
}
function dependencies(i:Input,ready:boolean):AudioLegacyDependencies{
 const deadlineAt=i.deadlineAt??Date.now()+50000
 const signal=(phase:AbortSignal)=>AbortSignal.any([phase,...(i.signal?[i.signal]:[]),AbortSignal.timeout(Math.max(1,deadlineAt-Date.now()))])
 const namespace=(plan:AudioLegacyPlan)=>{if(privateAudioNamespace()!==plan.storageNamespace)throw Error('audio_storage_context_changed')}
 return {db,ready:()=>ready,deadlineAt,requestSignal:i.signal,
  prepare:async(tx,s)=>{
   assertDurableAudioProvidersReady()
   if(!privateAudioStorageReady())throw Error('audio_storage_unavailable')
   const character=s.character,languageContext=await resolveConversationLanguage(tx,i.owner,character.gender==='male'?'male':'female',s.user.language),lang=languageContext.language
   const providerConfig=languageContext.installed?launchVoiceSnapshot(languageContext.voice):newAudioVoiceSnapshot(character.gender,character.archetype),request=audioRequest(i.body)
   const style=effectiveConversationStyle(s.user.conversation_style)
   // 039 added the user's style and verified display bubbles in the same migration.
   const conversation=await loadMultimediaConversation(tx,i.owner,i.characterId,s.level,request,true,
    style==='natural'&&s.user.conversation_style!==undefined)
   const history=audioHistoryForStyle(conversation.messages,style).slice(-3)
   const effectiveLevel=Math.min(conversation.policy.effectiveLevel,s.commercial?.presentationLevel??s.level)
   const prompt=audioCharacterPrompt({gender:character.gender,archetype:character.archetype,level:effectiveLevel,language:lang,name:character.character_name,userName:s.user.first_name,userGender:s.user.gender,linguisticInstruction:languageContext.instruction,immersiveLevel:style==='immersive'?s.level:undefined})+(conversation.relationshipPrompt?'\n'+conversation.relationshipPrompt:'')+(conversation.memoryPrompt?'\n'+conversation.memoryPrompt:'')
   return {...(s.commercial?{commercial:s.commercial}:{}),presentationLevel:effectiveLevel,audioSnapshot:{messages:[...(history.length?history:[{role:'user',content:'...'}]),...(request?[{role:'user',content:request}]:[])],prompt,level:s.level,lang,gender:character.gender==='male'?'male':'female',style},providerConfig,storageNamespace:privateAudioNamespace()}
  },
  generatePhrase:async(plan,attempt,phase,providerDeadlineAt)=>{
   const s=plan.audioSnapshot
   return generateShortAudioLine(s.messages,s.prompt,s.lang,plan.providerConfig?.version===2||plan.providerConfig?.version===3?s.level:plan.presentationLevel??s.level,phase,{attemptId:attempt.attemptId,snapshot:plan.providerConfig as DurableAudioProviderSnapshot,deadlineAt:providerDeadlineAt,presentationLevel:plan.presentationLevel??s.level,conversationStyle:s.style})
  },
  tts:async(phrase,plan,attempt,phase,providerDeadlineAt)=>generateAudio(phrase.text,plan.audioSnapshot.gender,plan.audioSnapshot.lang,phrase.exaggeration,phase,{attemptId:attempt.attemptId,snapshot:plan.providerConfig as DurableAudioProviderSnapshot,deadlineAt:providerDeadlineAt}),
  store:async(id,data,plan,onPrepared,phase)=>{namespace(plan);return storeAudio(id,data,signal(phase),{onPrepared,includeBase64:false})},
  recover:async(manifest,plan,phase)=>{namespace(plan);const stored=await recoverStoredAudio(manifest as AudioArtifactManifest,signal(phase));if(!stored)throw Error('audio_artifact_unavailable');return stored},
  publish:async(tx,{operation,plan,selection,detail},beforePublish)=>{
   const reference='/api/audio-operations/content?operation_id='+operation.id
   const transcript=String(detail.phrase_text).replace(/\[\[audio:[^\]]*\]\]/g,'')
   await publishAudioOperation(tx,{operationId:operation.id,telegramId:i.owner,characterId:i.characterId,audioR2Key:operation.audio_r2_key!,messageContent:transcript+'\n\n[[audio:'+reference+']]',
    beforePublish:async(_tx,result)=>beforePublish({message_id:result.messageId,audio_url:reference})})
  }
 }
}
async function publicReply(i:Scope,result:AudioLegacyReply):Promise<AudioLegacyReply>{
 if(result.status!==200)return result
 const d=await one(db,"SELECT d.snapshot_json,a.phrase_text,a.emotion FROM multimedia_operation_details d JOIN inventory_operation_results o ON o.id=d.operation_id JOIN inventory_audio_details a ON a.operation_id=o.id WHERE o.user_id=? AND o.character_id=? AND o.operation_kind='audio' AND o.operation_key=?",[i.owner,i.characterId,i.requestId])
 const terms=JSON.parse(String(d.snapshot_json)).terms,f=terms.economicSelection.funding
 const user=await one(db,'SELECT gems,purchased_gems FROM users WHERE telegram_id=?',[i.owner])
 return {...result,body:{...result.body,audio_text:d.phrase_text,emotion:d.emotion,level:terms.plan.audioSnapshot.level,cost:f.kind==='gems'?f.units:0,free_token_used:f.kind==='inventory',vip_token_used:f.kind==='vip_audio',remaining_gems:Number(user.gems),remaining_purchased_gems:Number(user.purchased_gems),idempotency_scope:'audio_multimedia_v1'}}
}
export async function dispatchProtectedAudio(i:Input):Promise<AudioLegacyReply>{
 const deadlineAt=Math.min(i.deadlineAt??Infinity,Date.now()+AUDIO_OPERATION_WINDOW_MS)
 try{
  if(!Number.isSafeInteger(i.characterId)||i.characterId<=0||typeof i.requestId!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(i.requestId)||(i.body.audio_token_only!==undefined&&typeof i.body.audio_token_only!=='boolean'))return {status:400,body:{error:'invalid_operation_input'}}
  const input:AudioLegacyInput={...i,fingerprint:audioFingerprint(i.characterId,i.body),audioTokenOnly:i.body.audio_token_only===true,...(i.body.commercial_opportunity_id?{commercialOpportunityId:i.body.commercial_opportunity_id}:{})}
  const extended=await hasExtendedAudioOperation({telegramId:i.owner,characterId:i.characterId,requestId:i.requestId})
  if(!extended){
   const schema=await one(db,"SELECT name FROM sqlite_master WHERE name='inventory_operation_results' AND type='table'")
   if(schema){const historic=await lookupAudio({telegramId:i.owner,characterId:i.characterId,requestId:i.requestId,fingerprint:input.fingerprint});if(historic)return historic}
   if(!protectedAudioEnabled())return {status:503,body:{error:'audio_operations_disabled'}}
   if(!privateAudioStorageReady())return {status:503,body:{error:'audio_storage_unavailable'}}
   try{assertDurableAudioProvidersReady()}catch{return {status:503,body:{error:'audio_services_unavailable'}}}
  }
  if(!extended&&input.commercialOpportunityId)await reviewPromotionAcceptance(db,i.owner,i.characterId,input.commercialOpportunityId)
  const result=await handleLegacyAudioOperation(input,dependencies({...i,deadlineAt},!extended))
  if(!result)return {status:503,body:{error:'audio_operation_unavailable',retry_safe:false}}
  const reply=await publicReply(i,result)
  try{await synchronizeAudioCommerce(db,i.owner,i.characterId)}catch{/* Optional evidence never reaches compensation or provider paths. */}
  return reply
 }catch(error){return safeError(error)}
}
export async function reconcileProtectedAudio(i:Scope&{signal?:AbortSignal;deadlineAt?:number}):Promise<AudioLegacyReply>{
 try{
  const extended=await hasExtendedAudioOperation({telegramId:i.owner,characterId:i.characterId,requestId:i.requestId})
  if(!extended)return reconcileAudio({telegramId:i.owner,characterId:i.characterId,requestId:i.requestId})
  const result=await reconcileLegacyAudioOperation(i,dependencies({...i,body:{}},false))
  return result?await publicReply(i,result):{status:409,body:{error:'operation_unknown',retry_safe:false}}
 }catch(error){return safeError(error)}
}
