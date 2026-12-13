import {loadTurboVisualContext,assertVisualRequest,assertVisualFresh} from './turbo-visual-context'
import {readPhotoConversationStyle} from './photo-conversation-style'
import {buildImagePrompt} from './image-prompt'
import {composeTurboPrompt} from './runware-turbo-compositor'
import {resolveImageGenerationProfile,resolveCharacterImageIdentity} from './image-generation-profile'
import type {ImageGenerationRequest,ImageProviderId} from './image-provider'
import { createHash, randomUUID } from 'node:crypto'
import type {Client} from '@libsql/client'
import {checkGiftSchema,GiftError,type Identity,type Context} from './gift-events'
import {processGiftPhoto,type GiftPhotoPlan,type GiftPhotoDependencies} from './gift-photo-operations'
import {getCharacterImageUrl} from './constants'
import {prepareNewImageGenerationAdmission,revalidateNewImageGenerationAdmission,type NewImageGenerationAdmission} from './image-provider-admission'
import {privatePhotoStorageReady,privatePhotoNamespace} from './photo-r2'
import {photoRightsSchemaPresent} from './photo-rights'
import {storeGeneratedImage,recoverStoredGeneratedImage} from './image-storage'
import {createOperationBudget} from './operation-budget'

type DB=Pick<Client,'execute'|'transaction'>
type SQL=Pick<Client,'execute'>
type GiftScope={userId:string;characterId:number;outfitKey:string}
export const giftPhotoOperationsEnabled=()=>process.env.GIFT_EVENTS_ENABLED==='true'&&process.env.GIFT_PHOTO_OPERATIONS_ENABLED==='true'
const stop=(s:string):never=>{throw new GiftError(s)}
function configuration(){if(process.env.PHOTO_PRIVATE_DELIVERY_ENABLED!=='true'||!privatePhotoStorageReady())stop('photo_storage_unavailable');const base=process.env.NEXT_PUBLIC_ASSETS_BASE_URL;try{const u=new URL(base??'');if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)stop('gift_photo_reference_unavailable')}catch{stop('gift_photo_reference_unavailable')}}
async function dependenciesReady(tx:SQL){
 if(!giftPhotoOperationsEnabled())stop('gift_photo_operations_disabled')
 const s=await checkGiftSchema(tx);if(!s.compatible||!s.extended)stop('gift_photo_schema_unavailable')
 configuration();if(!await photoRightsSchemaPresent(tx))stop('photo_schema_unavailable')
}
function admissionConfiguration(){return createHash('sha256').update(JSON.stringify([
 'GIFT_EVENTS_ENABLED','GIFT_PHOTO_OPERATIONS_ENABLED','IMAGE_PROVIDER','IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED',
 'RUNWARE_API_KEY','CHARACTER_IMAGE_PROFILES_ENABLED','CHARACTER_IMAGE_PROFILE_ALLOWLIST','WIRO_API_KEY',
 'RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL','RUNWARE_TURBO_IMG2IMG_PILOT',
 'NEXT_PUBLIC_ASSETS_BASE_URL','PHOTO_PRIVATE_DELIVERY_ENABLED','PHOTO_R2_ACCOUNT_ID','PHOTO_R2_ACCESS_KEY_ID',
 'PHOTO_R2_SECRET_ACCESS_KEY','PHOTO_R2_BUCKET_NAME','PHOTO_R2_PRIVATE_CONFIRMED','PHOTO_R2_SHARED_BUCKET_POLICY',
 'PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED','AUDIO_R2_BUCKET_NAME','R2_BUCKET_NAME','R2_ACCOUNT_ID'
 ].map(k=>[k,process.env[k]??null]))).digest('hex')}
async function character(tx:SQL,scope:Pick<GiftScope,'userId'|'characterId'>){
 const c=(await tx.execute({sql:'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',args:[scope.characterId,scope.userId]})).rows[0]
 if(!c)stop('character_not_found')
 return c
}
async function requestFor(tx:SQL,scope:GiftScope,proof:NewImageGenerationAdmission){
 const c=await character(tx,scope)
 const o=(await tx.execute({sql:'SELECT name,prompt_tag FROM gacha_outfits WHERE id=?',args:[scope.outfitKey]})).rows[0]
 if(!o||typeof o.prompt_tag!=='string'||!o.prompt_tag.trim())stop('outfit_unavailable')
 const gender=String(c.gender),archetype=String(c.archetype)
 const routing=resolveImageGenerationProfile({gender,archetype}),turbo=routing.mode==='identity_lora'?routing:undefined
 if(proof.providerId!==(turbo?'runware':routing.providerId)||(turbo&&proof.modelId!==turbo.profile.model))stop('gift_provider_snapshot_changed')
 const referenceImageUrl=getCharacterImageUrl(archetype,gender)
 try{const u=new URL(referenceImageUrl);if(u.protocol!=='https:'||u.username||u.password)stop('gift_photo_reference_unavailable')}catch{stop('gift_photo_reference_unavailable')}
 const base=resolveCharacterImageIdentity({gender,archetype},referenceImageUrl)
 const identity=turbo?{...base,mode:'identity_lora' as const,version:turbo.profile.version,profile:turbo.profile}:base
 const photoStyle=await readPhotoConversationStyle(tx,scope.userId)
 const visual=turbo?await loadTurboVisualContext(tx,scope.userId,scope.characterId,1,undefined,gender):undefined
 const composition=turbo?composeTurboPrompt({photoStyle,semanticFields:visual?.semanticFields,semantic:visual?.semantic,semanticScope:visual?.semanticScope,contextTurns:visual?.messages,memoryPresentation:visual?.memoryPresentation,memoryExclusions:visual?.memoryExclusions,privacyScope:visual?.privacyScope,maximumLevel:visual?.policy.effectiveLevel,characterKey:turbo.characterKey,profile:turbo.profile,gender,level:1,faceLevel:1,outfitKey:scope.outfitKey,outfitPrompt:String(o.prompt_tag),isGiftPhoto:true}):undefined
 const prompt=buildImagePrompt({photoStyle,character:{gender,archetype},level:1,faceVisibility:'hidden',userHint:'',isGiftPhoto:true,isFantasyPass:false,outfitPrompt:String(o.prompt_tag),userTopTagsPrompt:'',mood:'',identityLora:!!turbo,turboComposition:composition,identityEvidence:turbo?(proof.referenceContract?'reference_lora':'lora'):'reference'})
 const request:Omit<ImageGenerationRequest,'attempt'>={prompt,referenceImageUrl,level:1,identity,...(proof.referenceContract?{referenceContract:proof.referenceContract}:{})}
 return {c,o,photoStyle,request,guard:visual?(db:SQL)=>assertVisualFresh(db,scope.userId,scope.characterId,1,gender,visual):undefined}
}
// Ownership and new provider readiness precede inventory consumption. Replays bypass this API.
export async function assertGiftAssignmentReady(db:SQL,scope?:GiftScope){
 await dependenciesReady(db)
 const configurationAtAdmission=admissionConfiguration()
 const c=scope?await character(db,scope):undefined
 const proof=await prepareNewImageGenerationAdmission(c?{character:{gender:String(c.gender),archetype:String(c.archetype)}}:{})
 const initial=scope?await requestFor(db,scope,proof):undefined
 if(admissionConfiguration()!==configurationAtAdmission)stop('gift_provider_snapshot_changed')
 return async(tx:SQL)=>{
  if(admissionConfiguration()!==configurationAtAdmission)stop('gift_provider_snapshot_changed')
  await dependenciesReady(tx)
  if(scope&&JSON.stringify((await requestFor(tx,scope,proof)).request)!==JSON.stringify(initial!.request))stop('gift_provider_snapshot_changed')
  if(admissionConfiguration()!==configurationAtAdmission)stop('gift_provider_snapshot_changed')
 }
}
async function prepare(tx:SQL,e:any,selected:NewImageGenerationAdmission,onGuard?:(guard:((db:SQL)=>Promise<void>)|undefined)=>void):Promise<GiftPhotoPlan>{
 await dependenciesReady(tx)
 const {c,o,photoStyle,request,guard}=await requestFor(tx,{userId:String(e.user_id),characterId:Number(e.character_id),outfitKey:String(e.outfit_key)},selected)
 onGuard?.(guard)
 const context:Context={userId:String(e.user_id),characterId:Number(e.character_id),eventId:Number(e.id),outfitKey:String(e.outfit_key),outfitName:String(o.name),outfitPrompt:String(o.prompt_tag),characterName:String(c.character_name),archetype:String(c.archetype),gender:String(c.gender)}
 return {photoStyle,context,consumedInventoryId:Number(e.consumed_inventory_id),thankYouMessageId:Number(e.thank_you_message_id),providerId:selected.providerId,modelId:selected.modelId,prompt:request.prompt,referenceImageUrl:request.referenceImageUrl,namespace:privatePhotoNamespace(),previewId:randomUUID(),generation:{version:2,request}}
}
export function createDurableGiftPhotoWorker(db:DB,options?:{deadlineAt:number;recoverOnly?:boolean;initialOnly?:boolean}){return {async process(identity:Identity){
 const deadlineAt=Math.min(options?.deadlineAt??Infinity,Date.now()+150000),budget=createOperationBudget(deadlineAt)
 const namespace=(plan:GiftPhotoPlan)=>{budget.check();if(!privatePhotoStorageReady()||plan.namespace!==privatePhotoNamespace())stop('photo_storage_unavailable')}
 let proof:NewImageGenerationAdmission|undefined,visualGuard:(()=>Promise<void>)|undefined
 const eventSignature=(e:any)=>JSON.stringify([String(e.user_id),Number(e.character_id),Number(e.id),String(e.outfit_key),Number(e.consumed_inventory_id),Number(e.thank_you_message_id)])
 const deps:GiftPhotoDependencies={db,recoverOnly:options?.recoverOnly,initialOnly:options?.initialOnly,enabled:giftPhotoOperationsEnabled,prepare:async(tx,e)=>{if(!proof)return stop('gift_photo_admission_required');return prepare(tx,e,proof,guard=>{visualGuard=guard?()=>guard(db):undefined})},
  admit:async(e,prior)=>{
   if(options?.recoverOnly)stop('recovery_generation_forbidden')
   budget.check();await dependenciesReady(db)
   const configurationAtAdmission=admissionConfiguration()
   const c=await character(db,{userId:String(e.user_id),characterId:Number(e.character_id)})
   // Old reference-only snapshots never gain a LoRA or a new prompt during recovery.
   proof=await prepareNewImageGenerationAdmission(prior&&!prior.generation?{}:{character:{gender:String(c.gender),archetype:String(c.archetype)}})
   const admittedProof=proof,signature=eventSignature(e)
   const matches=(plan:GiftPhotoPlan)=>plan.providerId===admittedProof.providerId&&plan.modelId===admittedProof.modelId&&
    eventSignature({user_id:plan.context.userId,character_id:plan.context.characterId,id:plan.context.eventId,outfit_key:plan.context.outfitKey,consumed_inventory_id:plan.consumedInventoryId,thank_you_message_id:plan.thankYouMessageId})===signature
   if(prior&&!matches(prior))stop('gift_provider_snapshot_changed')
   const assertContext=(event:any)=>{budget.check();configuration();if(!giftPhotoOperationsEnabled())stop('gift_photo_operations_disabled');if(eventSignature(event)!==signature||admissionConfiguration()!==configurationAtAdmission)stop('gift_provider_snapshot_changed')}
   assertContext(e)
   return {assertContext,prepareInvocation:async plan=>{
    assertContext(e);if(!matches(plan))stop('gift_provider_snapshot_changed')
    const selected=await revalidateNewImageGenerationAdmission(admittedProof,{deadlineAt,signal:budget.signal})
    if(selected.providerId!==plan.providerId||selected.modelId!==plan.modelId)stop('gift_provider_snapshot_changed')
    const generation=plan.generation
    let request:Omit<ImageGenerationRequest,'attempt'>
    if(generation){
     if(generation.version!==2||Object.keys(generation).some(k=>!['version','request'].includes(k))||!generation.request)stop('gift_provider_snapshot_changed')
     request=generation.request
     const identity=request.identity,key=String(c.gender)+'_'+String(c.archetype)
     if(!identity)return stop('gift_provider_snapshot_changed')
     if(Object.keys(request).some(k=>!['prompt','referenceImageUrl','level','identity','referenceContract'].includes(k))||
      request.prompt!==plan.prompt||request.referenceImageUrl!==plan.referenceImageUrl||request.referenceImageUrl!==getCharacterImageUrl(String(c.archetype),String(c.gender))||request.level!==1||
      !identity||!Number.isSafeInteger(identity.version)||identity.version<1||identity.characterKey!==key||identity.referenceImageUrl!==request.referenceImageUrl||
      JSON.stringify(request.referenceContract)!==JSON.stringify(selected.provider.referenceContract))stop('gift_provider_snapshot_changed')
     if(selected.identityProfile){
      if(identity.mode!=='identity_lora')return stop('gift_provider_snapshot_changed')
      if(identity.version!==selected.identityProfile.profile.version||
       JSON.stringify(identity.profile)!==JSON.stringify(selected.identityProfile.profile))stop('gift_provider_snapshot_changed')
     }else if(selected.providerId!=='wiro'||identity.mode!=='reference')stop('gift_provider_snapshot_changed')
    }else{
     if(selected.identityProfile)stop('gift_provider_snapshot_changed')
     request={prompt:plan.prompt,referenceImageUrl:plan.referenceImageUrl,level:1}
    }
    assertContext(e);let invoked=false
    return async attempt=>{if(visualGuard)await visualGuard();if(invoked)stop('gift_invocation_consumed');invoked=true;assertContext(e);return (await selected.provider.generate({...request,attempt})).imageUrl}
   }}
  },
  store:async(url,plan,attemptId,onPrepared)=>{namespace(plan);const c=plan.context;const a=await storeGeneratedImage(url,budget.signal,{characterKey:c.gender+'_'+c.archetype,category:'exclusive',metadata:{provenance:'gift',photoStyle:plan.photoStyle,eventId:c.eventId,recipientUserId:c.userId,recipientCharacterId:c.characterId,outfit:c.outfitKey,level:1}},{identifiers:{originalId:attemptId,previewId:plan.previewId},onPrepared,providerId:plan.providerId as ImageProviderId});return {...a,promptUsed:plan.prompt,level:1}},
  recover:async(manifest,plan)=>{namespace(plan);const a=await recoverStoredGeneratedImage(manifest,budget.signal);return a?{...a,promptUsed:plan.prompt,level:1}:null}}
 try{return await processGiftPhoto(deps,identity)}finally{budget.dispose()}
}}}
