import { randomUUID } from 'node:crypto'
import type {Client} from '@libsql/client'
import {checkGiftSchema,GiftError,type Identity,type Context} from './gift-events'
import {processGiftPhoto,type GiftPhotoPlan,type GiftPhotoDependencies} from './gift-photo-operations'
import {getCharacterImageUrl} from './constants'
import {createImageProvider} from './image-provider-factory'
import {privatePhotoStorageReady,privatePhotoNamespace} from './photo-r2'
import {photoRightsSchemaPresent} from './photo-rights'
import {storeGeneratedImage,recoverStoredGeneratedImage} from './image-storage'
import {createOperationBudget} from './operation-budget'
type DB=Pick<Client,'execute'|'transaction'>
type SQL=Pick<Client,'execute'>
export const giftPhotoOperationsEnabled=()=>process.env.GIFT_EVENTS_ENABLED==='true'&&process.env.GIFT_PHOTO_OPERATIONS_ENABLED==='true'
const stop=(s:string):never=>{throw new GiftError(s)}
function configuration(){if(process.env.PHOTO_PRIVATE_DELIVERY_ENABLED!=='true'||!privatePhotoStorageReady())stop('photo_storage_unavailable');const base=process.env.NEXT_PUBLIC_ASSETS_BASE_URL;try{const u=new URL(base??'');if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)stop('gift_photo_reference_unavailable')}catch{stop('gift_photo_reference_unavailable')}}
export async function assertGiftAssignmentReady(tx:SQL){
 if(!giftPhotoOperationsEnabled())stop('gift_photo_operations_disabled')
 const s=await checkGiftSchema(tx);if(!s.compatible||!s.extended)stop('gift_photo_schema_unavailable')
 configuration();if(!await photoRightsSchemaPresent(tx))stop('photo_schema_unavailable')
 // Construction checks configuration only: no provider request and no promise of uptime.
 await createImageProvider({deadlineAt:Date.now()+1000,signal:new AbortController().signal})
}
async function prepare(tx:SQL,e:any):Promise<GiftPhotoPlan>{
 await assertGiftAssignmentReady(tx)
 const c=(await tx.execute({sql:'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',args:[e.character_id,e.user_id]})).rows[0]
 const o=(await tx.execute({sql:'SELECT name,prompt_tag FROM gacha_outfits WHERE id=?',args:[e.outfit_key]})).rows[0]
 if(!c||!o||typeof o.prompt_tag!=='string'||!o.prompt_tag.trim())stop('outfit_unavailable')
 const context:Context={userId:String(e.user_id),characterId:Number(e.character_id),eventId:Number(e.id),outfitKey:String(e.outfit_key),outfitName:String(o.name),outfitPrompt:String(o.prompt_tag),characterName:String(c.character_name),archetype:String(c.archetype),gender:String(c.gender)}
 const referenceImageUrl=getCharacterImageUrl(context.archetype,context.gender)
 try{const u=new URL(referenceImageUrl);if(u.protocol!=='https:'||u.username||u.password)stop('gift_photo_reference_unavailable')}catch{stop('gift_photo_reference_unavailable')}
 const selected=await createImageProvider({deadlineAt:Date.now()+1000,signal:new AbortController().signal})
 const prompt=['high quality anime illustration, solo, single character',context.gender==='male'?'1boy, male':'1girl, female','same character as the reference image, consistent face and hair','fully clothed, showing the gifted outfit, thankful expression',context.outfitPrompt,'natural pose, soft lighting, safe for work, no nudity, no explicit content'].join(', ')
 return {context,consumedInventoryId:Number(e.consumed_inventory_id),thankYouMessageId:Number(e.thank_you_message_id),providerId:selected.providerId,modelId:selected.modelId,prompt,referenceImageUrl,namespace:privatePhotoNamespace(),previewId:randomUUID()}
}
export function createDurableGiftPhotoWorker(db:DB,options?:{deadlineAt:number}){return {async process(identity:Identity){
 const deadlineAt=Math.min(options?.deadlineAt??Infinity,Date.now()+150000),budget=createOperationBudget(deadlineAt)
 const namespace=(plan:GiftPhotoPlan)=>{budget.check();if(!privatePhotoStorageReady()||plan.namespace!==privatePhotoNamespace())stop('photo_storage_unavailable')}
 const deps:GiftPhotoDependencies={db,enabled:giftPhotoOperationsEnabled,prepare,
  generate:async(plan,attempt)=>{budget.check();const selected=await createImageProvider({deadlineAt,signal:budget.signal});if(selected.providerId!==plan.providerId||selected.modelId!==plan.modelId)stop('gift_provider_snapshot_changed');return (await selected.provider.generate({prompt:plan.prompt,referenceImageUrl:plan.referenceImageUrl,level:1,attempt})).imageUrl},
  store:async(url,plan,attemptId,onPrepared)=>{namespace(plan);const c=plan.context;const a=await storeGeneratedImage(url,budget.signal,{characterKey:c.gender+'_'+c.archetype,category:'exclusive',metadata:{provenance:'gift',eventId:c.eventId,recipientUserId:c.userId,recipientCharacterId:c.characterId,outfit:c.outfitKey,level:1}},{identifiers:{originalId:attemptId,previewId:plan.previewId},onPrepared});return {...a,promptUsed:plan.prompt,level:1}},
  recover:async(manifest,plan)=>{namespace(plan);const a=await recoverStoredGeneratedImage(manifest,budget.signal);return a?{...a,promptUsed:plan.prompt,level:1}:null}}
 try{return await processGiftPhoto(deps,identity)}finally{budget.dispose()}
}}}
