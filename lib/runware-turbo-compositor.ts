import {poolMatchDescriptor,type PoolMatchDescriptor} from './photo-pool-matching'
import type {CharacterImageProfile} from '@/lib/character-image-profiles'
import {resolveTurboOutfit} from '@/lib/runware-turbo-outfits'
import {defaultPolicyOutfit,resolveContentPolicy} from '@/lib/content-policy'
import {mandatoryImageLimits} from '@/lib/character-image-composition'
import {characterVisualIdentity,VISUAL_IDENTITY_VERSION} from '@/lib/character-visual-identity'
import {resolveVisualPresentation,type VisualFields} from '@/lib/turbo-visual-context'
import type {ConversationStyle} from './conversation-style'
import {ARM_SELFIE,MIRROR_SELFIE} from './natural-photo-composition'
export const TURBO_COMPOSITOR_VERSION=10
const identityDirection="Preserve the character's original anatomy, body structure and proportions, original hair color, texture and type, and artistic style. When the face is in frame, show natural, well-defined facial features consistent with the character's identity, including the original eye color and shape."
export function turboTagPrefix(characterKey:string){
 if(!/^(female|male)_[a-z][a-z0-9_]{0,79}$/.test(characterKey))throw Error('turbo_character_invalid')
 return 'turbo:'+characterKey+':'
}
export function composeTurboPrompt(input:Readonly<{
 characterKey:string;photoStyle?:ConversationStyle;profile:CharacterImageProfile;gender:string;level:number;faceLevel?:number;
 resolvedClothing?:string;outfitKey?:string|null;outfitPrompt?:string|null;preferences?:readonly string[];hint?:string;isGiftPhoto?:boolean;isFantasyPass?:boolean;mood?:string;conversationHint?:string;maximumLevel?:number;
 semanticFields?:VisualFields;semantic?:boolean;semanticScope?:string;contextTurns?:readonly {role:string;content:string}[];memoryPresentation?:VisualFields;memoryExclusions?:VisualFields;privacyScope?:string;
 recentPresentation?:readonly Readonly<Record<string,string>>[];
}>){
 const {characterKey,profile,gender,level}=input,prefix=turboTagPrefix(characterKey)
 const phoneCapture=input.photoStyle==='natural'?1:undefined
 if(!['female','male'].includes(gender)||!characterKey.startsWith(gender+'_'))throw Error('turbo_character_invalid')
 const policy=resolveContentPolicy(level,{latestText:input.hint,maximumLevel:input.maximumLevel}),faceLevel=input.faceLevel??level
 resolveContentPolicy(faceLevel)
 const identity=characterVisualIdentity(characterKey)
 const outfit=input.outfitKey?resolveTurboOutfit({...input,level:policy.effectiveLevel}):undefined
 const visual=resolveVisualPresentation({...input,level:policy.effectiveLevel,outfitSelected:!!outfit})
 const fields={...visual.fields}
 if(!outfit&&input.resolvedClothing)fields.clothing=input.resolvedClothing
 if(outfit)fields.clothing=outfit.description
 // Strengthen only the requested presentation; catalog outfits remain authoritative.
 if(!outfit&&policy.effectiveLevel>=4&&fields.clothing?.includes('two-piece swimsuit'))fields.clothing=fields.clothing.replace('two-piece swimsuit','two-piece bikini set with a separate top and bottom, visible midriff between the two pieces, exactly two separate garments')
 if(fields.hairstyle==='hair arranged in a ponytail')fields.hairstyle='hair gathered and secured in a single ponytail, preserving original hair color, volume and texture, not worn loose over the shoulders'
 if(fields.camera==='full-length portrait')fields.camera='full-length portrait from head to feet, both feet in frame'
 if(fields.camera==='side-profile framing'&&fields.pose==='turning gently toward the camera')fields.pose='turning gently to one side'
 if(phoneCapture&&fields.camera!==ARM_SELFIE&&fields.camera!==MIRROR_SELFIE){
  const framing=fields.camera?.replace(/^handheld smartphone photo /,'').replace(/^handheld smartphone snapshot /,'')
  fields.camera='casual handheld point of view, '+framing+'. Camera and photographer entirely outside the frame. Only the character and scene are visible, with no stray hands, arms or devices'
 }
 const initialClothing=policy.effectiveLevel<=2
 if(initialClothing&&!fields.clothing)fields.clothing=defaultPolicyOutfit(gender,policy.effectiveLevel)
 const fabric=initialClothing?' with clearly defined garment edges, stitched seams and natural fabric folds':''
 const body=['one unmistakably adult '+(gender==='female'?'woman':'man')+', solo',
  ...identity.descriptors,fields.hairstyle,fields.clothing?'wearing '+fields.clothing+fabric:'',
  fields.pose,fields.expression,fields.scene,fields.lighting,fields.camera,
  identity.style].filter(Boolean).join(', ')
 const direction=body+'. '+identityDirection+' '+mandatoryImageLimits(policy.effectiveLevel)
 if(!profile.identity.trigger||direction.toLowerCase().includes(profile.identity.trigger.toLowerCase()))throw Error('turbo_trigger_collision')
 const prompt=profile.identity.trigger+', '+direction
 if(prompt.length>3000)throw Error('turbo_prompt_too_long')
 const sceneKey=fields.scene==='green garden with flowers'?'garden':fields.scene==='bedroom interior'?'bedroom':fields.scene==='bathroom interior'?'bathroom':fields.scene==='sunset beach with the sea in the background'?'sunset_beach':fields.scene==='kitchen interior'?'kitchen_intimacy':fields.scene==='gym interior'?'post_workout':fields.scene??'unspecified'
 let poolMatch:PoolMatchDescriptor|undefined
 try{poolMatch=poolMatchDescriptor({character:characterKey,profile,compositorVersion:TURBO_COMPOSITOR_VERSION,phoneCapture,level:policy.effectiveLevel,face:faceLevel,identity:[VISUAL_IDENTITY_VERSION,identity.version,identity.referenceSHA256],fields:fields as Record<string,string>,hard:[...visual.explicitSlots,...Object.keys(input.semanticFields??{}),...Object.keys(input.memoryPresentation??{}),...(outfit||input.resolvedClothing?['clothing']:[]),...(visual.sourceScene?['scene']:[])],outfit:outfit?.key??null,private:visual.memoryUsed})}catch{/* Descriptor capacity does not invalidate an otherwise valid historical prompt. */}
 return Object.freeze({explicitPresentation:visual.explicitSlots,poolMatch,prompt,sceneKey,outfitSignature:(outfit?outfit.key+':'+outfit.description:'unselected')+':v'+TURBO_COMPOSITOR_VERSION+':tone-'+policy.effectiveLevel,
  compositorVersion:TURBO_COMPOSITOR_VERSION,faceLevel,privateVisual:visual.memoryUsed,
  presentationSignature:JSON.stringify({fields,identityVersion:VISUAL_IDENTITY_VERSION,identityRevision:identity.version,descriptionPolicy:5,...(phoneCapture?{phoneCapture}:{}),identitySHA256:identity.referenceSHA256,mode:input.isGiftPhoto?'gift':input.isFantasyPass?'fantasy':'normal',privateScope:visual.privacyScope??null}),
  selectedTags:Object.freeze(visual.sourceScene&&!visual.memoryUsed?[prefix+sceneKey]:[])})
}
