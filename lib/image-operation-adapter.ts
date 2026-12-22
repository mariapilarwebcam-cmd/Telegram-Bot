import {readPhotoConversationStyle} from '@/lib/photo-conversation-style'
import type {ConversationStyle} from '@/lib/conversation-style'
import type {PoolContext} from '@/lib/multimedia-existing-artifacts'
import {composeWardrobePhoto} from '@/lib/image-presentation-selection'
import {assertWardrobeFresh,publishWardrobe} from '@/lib/visual-wardrobe'
import {projectPoolMatch} from '@/lib/photo-pool-index'
import {loadTurboVisualContext,assertVisualRequest,assertVisualFresh} from '@/lib/turbo-visual-context'
import {loadMultimediaConversation} from '@/lib/multimedia-context'
// HTTP integration of the shared durable contract. No fallback or economic ledger here.
import {db} from '@/lib/turso'
import {imageCommercialDB,repairImageCommercialEvents} from '@/lib/image-commercial-events'
import {handleImageOperation,reconcileImageOperation,type ImageOperationDependencies,type ImageEconomicSelection,type ImagePlan} from '@/lib/image-operations'
import {readMultimediaIntent} from '@/lib/multimedia-operations'
import {hasExtendedImageOperation,publishImageOperation,replayForOperation} from '@/lib/inventory-operations-http'
import {storeGeneratedImage,recoverStoredGeneratedImage} from '@/lib/image-storage'
import {prepareNewImageGenerationAdmission,revalidateNewImageGenerationAdmission} from '@/lib/image-provider-admission'
import {privatePhotoStorageReady} from '@/lib/photo-r2'
import {getCharacterImageUrl} from '@/lib/constants'
import {resolveCharacterImageIdentity,resolveImageGenerationProfile,isCharacterImageDeliveryEnabled} from '@/lib/image-generation-profile'
import {buildImagePrompt,extractMoodFromConversation,getLevelBucket,calculateDynamicHeatScore} from '@/lib/image-prompt'
import {getFaceVisibility,getLevelFromMessages} from '@/lib/levels'
import {buildTagKey} from '@/lib/r2-upload'
import {composeTurboPrompt} from '@/lib/runware-turbo-compositor'
import {buildTurboPoolKey} from '@/lib/runware-turbo-pool'
import {commercialPhotosEnabled,commercialPhotoPoolEnabled,commercialPhotoStorageReady,commercialPhotoGenerationReady} from '@/lib/commercial-activation'
import {beginPhotoPoolGeneration} from '@/lib/commercial-events'
import {readOpportunity,validatePoolOpportunity,claimGenerationOpportunityTx,finishOpportunity} from '@/lib/commercial-opportunities'
import {findReusablePhoto,listReusablePhotos,publishExistingPhotoRows} from '@/lib/photo-pool-delivery'
import {verifyExistingPoolPhoto} from '@/lib/multimedia-existing-artifacts'
import {hasPhotoRight,resolveCanonicalPhoto} from '@/lib/photo-rights'
import type {InventoryOperationTx} from '@/lib/inventory-operations'

type Input={owner:string;characterId:number;requestId?:string;fingerprint:string;body:any;recent:string[];userHint:string;signal:AbortSignal;deadlineAt:number}
const one=async(tx:InventoryOperationTx,sql:string,args:any[]=[]) => (await tx.execute({sql,args})).rows[0] as any
const inputOperation=(i:Input)=>({owner:i.owner,characterId:i.characterId,requestId:i.requestId??'',fingerprint:i.fingerprint,body:{isDirectRequest:i.body.is_direct_request===true,isFantasyPass:i.body.is_fantasy_pass===true}})
const responseError=(e:unknown)=>{
 const code=e instanceof Error?e.message:''
 const known=['media_generation_active','insufficient_gems','spending_rest','inventory_legacy_invalid','fantasy_pass_unavailable','character_archived','character_not_found','vip_cycle_invalid','image_context_limit','operation_conflict','idempotency_conflict','invalid_commercial_opportunity','commercial_opportunity_expired','commercial_opportunity_context_changed','commercial_opportunity_pending','commercial_opportunity_declined']
 return {status:code==='insufficient_gems'?402:code==='character_archived'?410:known.includes(code)?409:503,body:{error:known.includes(code)?code:'image_operation_unavailable',retry_safe:false}}
}
async function publicReply(i:{owner:string;characterId:number;requestId:string},reply:Awaited<ReturnType<typeof reconcileImageOperation>>){
 if(reply.status!==200)return reply
 const data=await one(db,"SELECT d.snapshot_json FROM multimedia_operation_details d JOIN inventory_operation_results o ON o.id=d.operation_id WHERE o.user_id=? AND o.character_id=? AND o.operation_kind='image' AND o.operation_key=?",[i.owner,i.characterId,i.requestId])
 const selection=JSON.parse(String(data.snapshot_json)).terms.economicSelection
 const balance=await one(db,'SELECT gems,purchased_gems FROM users WHERE telegram_id=?',[i.owner])
 return {...reply,body:{...reply.body,level:selection.level,cost:selection.funding.kind==='gems'?selection.funding.units:0,free:selection.source==='free'||selection.source==='inventory',vip_quota:selection.source==='vip',photo_token_used:selection.funding.kind==='inventory'&&selection.funding.itemType==='photo_token',remaining_gems:Number(balance.gems),remaining_purchased_gems:Number(balance.purchased_gems)}}
}
function dependencies(i:Input,ready:boolean):ImageOperationDependencies{
 let existingWardrobe:import('./visual-wardrobe').WardrobeResolution|undefined
 let poolTicket:Awaited<ReturnType<typeof beginPhotoPoolGeneration>>|undefined
 let preparePool=false
 let visualGuard:(()=>Promise<void>)|undefined
 let prepared:{proof:Awaited<ReturnType<typeof prepareNewImageGenerationAdmission>>;character:{gender:string;archetype:string};routing:ReturnType<typeof resolveImageGenerationProfile>;reference:string}|undefined
 const assertContext=(character:any)=>{
  if(!prepared||!commercialPhotosEnabled()||!privatePhotoStorageReady()||process.env.PHOTO_PRIVATE_DELIVERY_ENABLED!=='true')throw Error('image_admission_context_changed')
  if(character.gender!==prepared.character.gender||character.archetype!==prepared.character.archetype||
   JSON.stringify(resolveImageGenerationProfile(character))!==JSON.stringify(prepared.routing)||getCharacterImageUrl(character.archetype,character.gender)!==prepared.reference)throw Error('image_provider_snapshot_changed')
 }
 const combined=(signal:AbortSignal)=>AbortSignal.any([i.signal,signal,AbortSignal.timeout(Math.max(1,i.deadlineAt-Date.now()))])
 const buildPlan=async(tx:InventoryOperationTx,s:ImageEconomicSelection,origin?:'generated'|'existing_verified',existingContext?:Readonly<PoolContext>):Promise<ImagePlan>=>{
  let hint=i.userHint
  let opportunity:any
  if(i.body.commercial_opportunity_id){
   if(typeof i.body.commercial_opportunity_id!=='string'||i.body.is_direct_request===true||i.body.is_fantasy_pass===true||hint)throw Error('invalid_commercial_opportunity')
   opportunity=await readOpportunity(tx,i.owner,i.characterId,i.body.commercial_opportunity_id)
   if(opportunity.mode==='pool'&&origin!=='existing_verified')throw Error('existing_pool_unavailable')
   if(opportunity.mode==='pool'){
    await validatePoolOpportunity(tx,i.owner,s.character,s.level,String(opportunity.id))
    const claimed=await tx.execute({sql:"UPDATE commercial_opportunities SET status='started',request_id=? WHERE id=? AND status='ready'",args:[i.requestId!,opportunity.id]})
    if(claimed.rowsAffected!==1)throw Error('commercial_opportunity_pending')
   }
   else await claimGenerationOpportunityTx(tx,i.owner,s.character,s.level,String(opportunity.id),i.requestId!,()=>assertContext(s.character))
   hint=JSON.parse(String(opportunity.context_json)).scene??''
  }
  const c=s.character
  const fTerms=opportunity?JSON.parse(String(opportunity.context_json)):null
  const photoStyle:ConversationStyle=opportunity?(fTerms.photoStyle??'immersive'):
   existingContext?(existingContext.photoStyle??'immersive'):await readPhotoConversationStyle(tx,i.owner)
  const renderLevel=fTerms?.f_version===1?Math.min(s.level,fTerms.presentationLevel):s.level,faceLevel=fTerms?.f_version===1?fTerms.faceLevel:s.level
  if(fTerms?.f_version===1&&faceLevel>s.level)throw Error('commercial_opportunity_context_changed')
  if(origin!=='existing_verified')assertContext(c)
  const routing=origin==='existing_verified'?undefined:prepared!.routing,turbo=routing?.mode==='identity_lora'?routing:undefined
  if(turbo&&!isCharacterImageDeliveryEnabled(turbo))throw Error('turbo_delivery_disabled')
  const outfit=c.equipped_outfit?await one(tx,'SELECT prompt_tag FROM gacha_outfits WHERE id=?',[c.equipped_outfit]):null
  const events=await import('@/lib/commercial-events'),epoch=await events.commercialEpoch(tx)
  const conversation=origin==='existing_verified'?null:turbo&&!opportunity?await loadTurboVisualContext(tx,i.owner,i.characterId,s.level,hint,c.gender,s.messageCount):await loadMultimediaConversation(tx,i.owner,i.characterId,s.level,hint,c.gender)
  const visualMemory=conversation&&'memoryPresentation' in conversation?conversation as Awaited<ReturnType<typeof loadTurboVisualContext>>:undefined
  if(visualMemory)visualGuard=()=>assertVisualFresh(db,i.owner,i.characterId,visualMemory.policy.effectiveLevel,c.gender,visualMemory)
  const recent=conversation?.messages.map(m=>m.content)??[]
  const conversationHint=conversation?.messages.filter(m=>m.role==='user').at(-1)?.content??''
  const maximumLevel=conversation?.policy.effectiveLevel
  const heat=await calculateDynamicHeatScore(recent,false,async(sql,args)=>(await tx.execute({sql,args})).rows as any)
  const mood=extractMoodFromConversation(conversation?.messages??[],heat),levelBucket=getLevelBucket(s.level)
  const prefix=turbo?'turbo:'+turbo.characterKey+':':''
  const preferences=turbo&&!epoch&&!opportunity&&origin!=='existing_verified'?(await tx.execute({sql:'SELECT tag FROM user_tag_scores WHERE user_id=? AND score>0 AND substr(tag,1,?)=? ORDER BY score DESC,tag ASC LIMIT 3',args:[i.owner,prefix.length,prefix]})).rows.map(r=>String(r.tag)):[]
  if(turbo&&!opportunity)assertVisualRequest(hint,maximumLevel??renderLevel,!!c.equipped_outfit,photoStyle)
  const visualSelection=turbo?await composeWardrobePhoto(tx,i.owner,c,{photoStyle,semanticFields:visualMemory?.semanticFields,semantic:visualMemory?.semantic,semanticScope:visualMemory?.semanticScope,faceLevel,characterKey:turbo.characterKey,profile:turbo.profile,gender:c.gender,level:renderLevel,outfitKey:c.equipped_outfit,outfitPrompt:outfit?.prompt_tag,preferences,hint,mood:opportunity?undefined:mood,conversationHint:opportunity?undefined:conversationHint,contextTurns:opportunity?undefined:conversation?.messages,memoryPresentation:visualMemory?.memoryPresentation,memoryExclusions:visualMemory?.memoryExclusions,privacyScope:visualMemory?.privacyScope,maximumLevel,isFantasyPass:i.body.is_fantasy_pass===true,visualProgress:opportunity?undefined:visualMemory?.visualProgress},true):undefined
  const composition=visualSelection?.composition,wardrobe=visualSelection?.wardrobe
  const poolKey=turbo?buildTurboPoolKey({...composition!,characterKey:turbo.characterKey,profile:turbo.profile,level:renderLevel}):undefined
  const tagKey=poolKey??buildTagKey(c.archetype,c.gender,mood||'default',levelBucket)
  const quotaTagKey=turbo&&visualSelection?buildTurboPoolKey({...visualSelection.quotaComposition,characterKey:turbo.characterKey,profile:turbo.profile,level:renderLevel}):tagKey
  if(origin==='existing_verified')return {photoStyle,wardrobe:opportunity?JSON.parse(String(opportunity.context_json)).wardrobe:existingWardrobe,prompt:'existing_verified',tagKey,mood,levelBucket,character:c,level:s.level,direct:i.body.is_direct_request===true,userHint:hint,opportunityId:opportunity?.id??null}
  const selected=prepared!.proof
  const reference=getCharacterImageUrl(c.archetype,c.gender),base=resolveCharacterImageIdentity(c,reference)
  const identity=turbo?{...base,mode:'identity_lora',version:turbo.profile.version,profile:turbo.profile}:base
  const tags=turbo||epoch?[]:(await tx.execute({sql:'SELECT tag FROM user_tag_scores WHERE user_id=? AND score>0 ORDER BY score DESC LIMIT 3',args:[i.owner]})).rows.map(r=>String(r.tag))
  const prompt=buildImagePrompt({photoStyle,character:c,level:renderLevel,faceVisibility:getFaceVisibility(faceLevel),userHint:hint,isFantasyPass:i.body.is_fantasy_pass===true,isGiftPhoto:false,outfitPrompt:outfit?.prompt_tag?outfit.prompt_tag+', ':'',userTopTagsPrompt:tags.length?'user favorite elements: '+tags.join(', '):'',mood,conversationHint,maximumLevel,turboComposition:composition,identityLora:!!turbo,identityEvidence:turbo?(selected.referenceContract?'reference_lora':'lora'):'reference'})
  return {photoStyle,wardrobe,poolMatch:composition?.poolMatch,resolvedOutfit:wardrobe?wardrobe.outfit:c.equipped_outfit??null,privateVisual:composition?.privateVisual??false,renderLevel,faceLevel,prompt,tagKey,quotaTagKey,mood,levelBucket,character:c,level:s.level,direct:i.body.is_direct_request===true,inventory:s.source==='inventory',userHint:hint,poolKey,turbo:!!turbo,scene:composition?.sceneKey??mood,profileVersion:turbo?.profile.version??null,
   providerId:selected.providerId,modelId:selected.modelId,providerRequest:{prompt,referenceImageUrl:reference,level:renderLevel,identity,...(selected.referenceContract?{referenceContract:selected.referenceContract}:{})},opportunityId:opportunity?.id??null}
 }
 const findPoolPhoto=async(context:PoolContext)=>{
  const query={...context,userId:i.owner,privateMode:true}
  const available=await findReusablePhoto(db,query)
  if(available)return {...available,requiresAcquiredRight:false}
  // Exhaust compatible acquired originals before falling through to generation.
  if(i.body.is_direct_request===true){
   const acquired=await listReusablePhotos(db,{...query,includeOwned:true,excludePending:false})
   for(const image of acquired){
    if(await hasPhotoRight(db,i.owner,await resolveCanonicalPhoto(db,Number(image.id)),false))return {...image,requiresAcquiredRight:true}
   }
  }
  return null
 }
 const poolContext=(context:PoolContext,requiresRight:boolean):PoolContext=>requiresRight?{...context,excludePending:false,requireOwned:true}:context
 const deps:ImageOperationDependencies={db:imageCommercialDB(db,{owner:i.owner,characterId:i.characterId,requestId:i.requestId??''}),ready:()=>ready,prepare:buildPlan,
  admitGenerated:async character=>{
   i.signal.throwIfAborted();if(Date.now()>=i.deadlineAt-15000)throw Error('operation_deadline_exceeded')
   const routing=resolveImageGenerationProfile(character),reference=getCharacterImageUrl(character.archetype,character.gender)
   const proof=await prepareNewImageGenerationAdmission({character})
   if(!await commercialPhotoGenerationReady(character))throw Error('image_generation_services_unavailable')
   prepared={proof,character:{gender:character.gender,archetype:character.archetype},routing:JSON.parse(JSON.stringify(routing)),reference}
   assertContext(character)
   preparePool=commercialPhotoPoolEnabled()
   return {assertContext,prepareInvocation:async(plan,signal)=>{
    if(!prepared)throw Error('image_admission_required')
    assertContext(plan.character)
    const combinedSignal=combined(signal);combinedSignal.throwIfAborted()
    const selected=await revalidateNewImageGenerationAdmission(prepared.proof,{deadlineAt:i.deadlineAt-15000,signal:combinedSignal})
    const reference=getCharacterImageUrl(plan.character.archetype,plan.character.gender),base=resolveCharacterImageIdentity(plan.character,reference)
    const identity=selected.identityProfile?{...base,mode:'identity_lora',version:selected.identityProfile.profile.version,profile:selected.identityProfile.profile}:base
    if(JSON.stringify(selected.provider.referenceContract)!==JSON.stringify(plan.providerRequest?.referenceContract)||selected.providerId!==plan.providerId||selected.modelId!==plan.modelId||
     JSON.stringify(identity)!==JSON.stringify(plan.providerRequest?.identity)||reference!==plan.providerRequest?.referenceImageUrl||(plan.renderLevel??plan.level)!==plan.providerRequest?.level)throw Error('image_provider_snapshot_changed')
    // Reservation and A1 revalidation are confirmed; no epoch writes on economic rejection.
    // The ticket becomes durable in the artifact manifest before PUT, never by rewriting the snapshot.
    if(preparePool)poolTicket=await beginPhotoPoolGeneration(db)
    combinedSignal.throwIfAborted()
    let invoked=false
    return async attempt=>{if(plan.wardrobe)await assertWardrobeFresh(db,i.owner,i.characterId,plan.wardrobe);if(visualGuard)await visualGuard();if(invoked)throw Error('image_invocation_consumed');invoked=true;combinedSignal.throwIfAborted();return selected.provider.generate({...plan.providerRequest,attempt})}
   }}
  },
  settleFailures:true,signal:i.signal,deadlineAt:i.deadlineAt,
  lookupRunwareResult:async(reference,signal)=>(await import('./runware')).lookupRunwareImageTask(reference,combined(signal)),
  store:async(url,plan,onPrepared,signal)=>{
   const category=plan.inventory?'exclusive':plan.privateVisual||plan.userHint?'private':plan.turbo?'reusable':'unclassified'
   return storeGeneratedImage(url,combined(signal),{characterKey:plan.character.gender+'_'+plan.character.archetype,category,metadata:{provenance:'generated',photoStyle:plan.photoStyle,model:plan.modelId,provider:plan.providerId,level:plan.renderLevel??plan.level,faceLevel:plan.faceLevel??plan.level,outfit:plan.resolvedOutfit??null,poolMatch:plan.poolMatch??null,scene:plan.scene,profileVersion:plan.profileVersion,poolKey:plan.poolKey??null},poolTicket}, {onPrepared,providerId:plan.providerId})
  },
  recover:async(manifest,signal,repair)=>{
   const stored=await recoverStoredGeneratedImage(manifest,combined(signal),repair)
   if(!stored)throw Error('image_artifact_unavailable')
   return stored
  },
  publish:async(tx,{operation,plan,selection,stored},beforePublish)=>{
   const c=plan.character,preview=stored.imageUrl.replace('&variant=original','&variant=preview')
   const content='*'+c.character_name+' te env\u00eda una foto*\n\n![Selfie]('+ (selection.locked?'locked:pending@'+preview:stored.imageUrl)+')'
   await publishImageOperation(tx,{operationId:operation.id,telegramId:i.owner,characterId:i.characterId,
    image:{tagKey:plan.tagKey,archetype:c.archetype,gender:c.gender,mood:plan.mood,levelBucket:plan.levelBucket,r2Key:stored.r2Key,blurR2Key:stored.blurR2Key,characterKey:c.archetype+'_'+c.gender,maxLevel:selection.level,imageUrl:stored.imageUrl,promptUsed:plan.prompt,firstUserId:i.owner},
    offer:plan.direct?null:{priceGems:selection.locked?selection.price:0,source:'generated'},messageContent:content,
    provenance:{source:'generated',operationRef:'multimedia:v1:'+operation.id,classification:selection.source==='inventory'?'exclusive':plan.userHint?'private':undefined,mode:selection.source==='gems'?'gems':selection.source==='vip'?'vip':selection.source==='inventory'?'inventory':'free'},
    beforePublish:async(t,r)=>{
     const photoId=stored.manifest!.catalog.id
     await t.execute({sql:'INSERT INTO photo_asset_aliases(image_id,photo_id,evidence_json) VALUES(?,?,?)',args:[r.imageId,photoId,JSON.stringify({source:'durable_private_publication'})]})
     if(r.offerId)await t.execute({sql:'INSERT INTO photo_offer_details(offer_id,photo_id,context_json) VALUES(?,?,?)',args:[r.offerId,photoId,JSON.stringify({source:'generated',level:selection.level})]})
     if(r.locked)await t.execute({sql:'UPDATE conversation_history SET content=? WHERE id=?',args:['*'+c.character_name+' te env\u00eda una foto*\n\n![Selfie](locked:'+r.offerId+'@'+preview+')',r.messageId]})
     const result={image_url:stored.imageUrl,is_locked:r.locked,blur_url:r.locked?preview:undefined,offer_id:r.offerId,offer_price_gems:r.locked?selection.price:undefined,message_id:r.messageId,source:'generated',level:selection.level,cost:selection.source==='gems'?selection.price:0,free:selection.firstPhoto,vip_quota:selection.source==='vip',photo_token_used:selection.source==='inventory'}
     await beforePublish(result)
     if(plan.opportunityId)await finishOpportunity(t,plan.opportunityId,{...result,image_url:r.locked?undefined:result.image_url})
    }})
  },
  existing:{
   choose:async()=>{
    if(i.body.is_fantasy_pass===true||!commercialPhotoPoolEnabled())return null
    const c=await one(db,'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',[i.characterId,i.owner]);if(!c)return null
    const stock=await one(db,"SELECT id FROM user_inventory WHERE user_id=? AND item_type='photo_token' LIMIT 1",[i.owner]);if(stock)return null
    const n=Number((await one(db,"SELECT COUNT(*) AS n FROM conversation_history WHERE telegram_id=? AND character_id=? AND role='user'",[i.owner,i.characterId])).n)
    const level=getLevelFromMessages(n).level
    const routing=resolveImageGenerationProfile(c),turbo=routing.mode==='identity_lora'
    let context:any={characterKey:c.gender+'_'+c.archetype,level,turbo,outfit:c.equipped_outfit??null,tagKey:undefined as string|undefined}
    let image:any
    if(turbo&&!i.body.commercial_opportunity_id){
     // Cheap superset only: absence cannot hide an eligible image. Privacy,
     // exact rights, wardrobe and provenance are still validated on every hit.
     // Each search executes this again; no evidence crosses SQL transactions.
     let possible=true
     try{possible=!!await one(db,`SELECT 1 FROM photo_assets p JOIN photo_asset_aliases a ON a.photo_id=p.id JOIN generated_images gi ON gi.id=a.image_id
       WHERE p.character_key=? AND p.category='reusable' AND gi.status='active' AND gi.max_level BETWEEN 1 AND ? LIMIT 1`,[context.characterKey,level])}catch{/* Unknown schema is not evidence of an empty pool. */}
     if(!possible)return null
    }
    if(i.body.commercial_opportunity_id){
     const op=await readOpportunity(db,i.owner,i.characterId,i.body.commercial_opportunity_id)
     if(op.mode!=='pool')return null
     const saved=JSON.parse(String(op.context_json));context={...context,level:saved.presentationLevel??level,tagKey:saved.poolKey,photoStyle:saved.photoStyle,...(saved.match?{match:saved.match,wardrobe:saved.wardrobe,outfit:saved.match.outfit}:{}),...(saved.f_version===1?{faceLevel:saved.faceLevel,scene:saved.scene,excludePending:true,excludeOpportunityId:String(op.id)}:{})};image={id:op.image_id}
    }else{
     const existingPhotoStyle=await readPhotoConversationStyle(db,i.owner)
     context={...context,photoStyle:existingPhotoStyle}
     if(turbo){
       const conversation=await loadTurboVisualContext(db,i.owner,i.characterId,level,i.userHint,c.gender,n)
      const outfit=c.equipped_outfit?await one(db,'SELECT prompt_tag FROM gacha_outfits WHERE id=?',[c.equipped_outfit]):null
      assertVisualRequest(i.userHint,conversation.policy.effectiveLevel,!!c.equipped_outfit,existingPhotoStyle)
       const resolved=await composeWardrobePhoto(db,i.owner,c,{photoStyle:existingPhotoStyle,characterKey:routing.characterKey,profile:routing.profile,gender:c.gender,level,faceLevel:level,outfitKey:c.equipped_outfit,outfitPrompt:outfit?.prompt_tag,hint:i.userHint,semanticFields:conversation.semanticFields,semantic:conversation.semantic,semanticScope:conversation.semanticScope,memoryPresentation:conversation.memoryPresentation,memoryExclusions:conversation.memoryExclusions,privacyScope:conversation.privacyScope,maximumLevel:conversation.policy.effectiveLevel,contextTurns:conversation.messages,visualProgress:conversation.visualProgress},true)
      if(resolved.wardrobe){
       existingWardrobe=resolved.wardrobe
       context={...context,level:conversation.policy.effectiveLevel,faceLevel:level,match:resolved.composition.poolMatch,outfit:resolved.wardrobe.outfit,wardrobe:resolved.wardrobe,excludePending:true,tagKey:buildTurboPoolKey({...resolved.composition,characterKey:routing.characterKey,profile:routing.profile,level:conversation.policy.effectiveLevel})}
       visualGuard=()=>assertVisualFresh(db,i.owner,i.characterId,conversation.policy.effectiveLevel,c.gender,conversation)
       image=await findPoolPhoto(context)
       return image?{verify:async()=>{await visualGuard?.();return verifyExistingPoolPhoto(db,{owner:i.owner,characterId:i.characterId,imageId:Number(image.id),context:poolContext(context,image.requiresAcquiredRight===true)})}}:null
      }
     }
     if(i.userHint)return null
     // Reuse the existing scene/profile context filters; never select historical/static images.
     const commerce=await import('@/lib/commercial-events'),epoch=await commerce.commercialEpoch(db)
     const conversation=await loadMultimediaConversation(db,i.owner,i.characterId,level)
     const recent=conversation.messages.map(m=>m.content)
     const heat=await calculateDynamicHeatScore(recent,false,async(sql,args)=>(await db.execute({sql,args})).rows as any)
     const mood=extractMoodFromConversation(conversation.messages,heat)
     if(turbo&&!mood)return null
     const cp=await (await import('@/lib/commercial-opportunities')).commercialContext(db,c,level,recent.join(' '),undefined,existingPhotoStyle)
     context={...context,tagKey:turbo?cp.poolKey:buildTagKey(c.archetype,c.gender,mood||'default',getLevelBucket(level))}
     image=await findPoolPhoto(context)
    }
    return image?{verify:()=>verifyExistingPoolPhoto(db,{owner:i.owner,characterId:i.characterId,imageId:Number(image.id),context:poolContext(context,image.requiresAcquiredRight===true)})}:null
   },
   publish:async(tx,context,{plan,selection})=>{
    const photo=await resolveCanonicalPhoto(tx,context.imageId)
    const stored=!plan.direct?await one(tx,'SELECT f.id,f.price_gems FROM photo_offers f JOIN photo_asset_aliases a ON a.image_id=f.image_id WHERE f.user_id=? AND f.character_id=? AND a.photo_id=? ORDER BY f.id LIMIT 1',[i.owner,i.characterId,photo.id]):undefined
    const r=await publishExistingPhotoRows(tx,{userId:i.owner,characterId:i.characterId,imageId:context.imageId,characterName:plan.character.character_name,direct:!!plan.direct,price:selection.price,source:'pool',level:selection.level},photo,selection.locked&&!context.owned,stored)
    if(plan.opportunityId)await finishOpportunity(tx,plan.opportunityId,{image_url:r.locked?undefined:r.original,blur_url:r.locked?r.preview:undefined,is_locked:r.locked,offer_id:r.offerId,message_id:r.messageId,source:'pool'})
    return r
   }
  }
 }
 return deps
}
export async function dispatchProtectedImage(i:Input){
 try{
  // Existing identity is always dispatched, even when all sale/writer gates are OFF.
  const previous=await hasExtendedImageOperation({telegramId:i.owner,characterId:i.characterId,requestId:i.requestId})
  if(!previous&&i.requestId){
   const schema=await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='inventory_operation_results'")
   const old=schema?await readMultimediaIntent(db,i.owner,'image',i.requestId):null
   if(old){
    if(old.character_id!==i.characterId||old.request_fingerprint!==i.fingerprint)return {status:409,body:{error:'idempotency_conflict'}}
    return replayForOperation(old)
   }
  }
  let ready=false
  if(!previous){
   const opportunity=i.body.commercial_opportunity_id?await readOpportunity(db,i.owner,i.characterId,i.body.commercial_opportunity_id):null
   if(opportunity?.status==='published')return {status:200,body:JSON.parse(String(opportunity.result_json))}
   if(!commercialPhotosEnabled()||!await commercialPhotoStorageReady())return {status:503,body:{error:'commercial_photo_services_unavailable'}}
   if(i.body.photo_protocol!==1)return {status:409,body:{error:'photo_client_update_required'}}
   const c=await one(db,'SELECT gender,archetype FROM user_characters WHERE id=? AND telegram_id=?',[i.characterId,i.owner])
   if(!c)return {status:404,body:{error:'character_not_found'}}
   if(opportunity?.mode==='pool'&&!commercialPhotoPoolEnabled())return {status:503,body:{error:'commercial_photo_pool_disabled'}}
   if(!i.requestId)return {status:400,body:{error:'request_id_required'}}
   ready=true
  }
  const result=await handleImageOperation(inputOperation(i),dependencies(i,ready))
  if(!result||!i.requestId)return result
  const scope={owner:i.owner,characterId:i.characterId,requestId:i.requestId}
  const eventsReady=await repairImageCommercialEvents(db,scope)
  try{
   const op=await readMultimediaIntent(db,i.owner,'image',i.requestId)
   if(op?.status==='succeeded'){
    const d=await one(db,'SELECT snapshot_json,artifact_manifest_json FROM multimedia_operation_details WHERE operation_id=?',[op.id])
    const plan=JSON.parse(d.snapshot_json).terms.plan,manifest=d.artifact_manifest_json?JSON.parse(d.artifact_manifest_json):null
    if(plan.poolMatch&&manifest?.catalog?.id)await projectPoolMatch(db,manifest.catalog.id,plan.poolMatch)
    if(plan.wardrobe&&plan.wardrobe.enabled){const tx=await db.transaction('write');try{await publishWardrobe(tx,i.owner,i.characterId,plan.wardrobe);await tx.commit()}catch{await tx.rollback().catch(()=>{})}finally{tx.close?.()}}
   }
  }catch{/* Optional projections cannot reach provider, debit or refund paths. */}
  const reply=await publicReply(scope,result)
  return eventsReady==='ready'?reply:{...reply,body:{...reply.body,...(eventsReady==='review'?{commercial_learning_review_required:true}:{commercial_events_pending:true})}}
 }catch(e){return responseError(e)}
}
export async function reconcileProtectedImage(input:{owner:string;characterId:number;requestId:string;signal?:AbortSignal;deadlineAt?:number}){
 if(!await hasExtendedImageOperation({telegramId:input.owner,characterId:input.characterId,requestId:input.requestId}))return null
 try{
  const row=await readMultimediaIntent(db,input.owner,'image',input.requestId)
  if(!row||row.character_id!==input.characterId)return {status:409,body:{error:'idempotency_conflict'}}
  const detail=await one(db,'SELECT snapshot_json FROM multimedia_operation_details WHERE operation_id=?',[row.id]);const terms=JSON.parse(String(detail.snapshot_json)).terms
  const i:Input={...input,fingerprint:row.request_fingerprint,body:{is_direct_request:terms.plan.direct},userHint:'',recent:[],signal:input.signal??new AbortController().signal,deadlineAt:input.deadlineAt??Date.now()+45000}
  const result=await reconcileImageOperation(inputOperation(i),dependencies(i,false))
  const eventsReady=await repairImageCommercialEvents(db,input)
  const reply=await publicReply(input,result)
  return eventsReady==='ready'?reply:{...reply,body:{...reply.body,...(eventsReady==='review'?{commercial_learning_review_required:true}:{commercial_events_pending:true})}}
 }catch(e){return responseError(e)}
}
