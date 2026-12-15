import {composeTurboPrompt} from './runware-turbo-compositor'
import {resolveWardrobe,type WardrobeResolution} from './visual-wardrobe'
import {poolWardrobeSchema,wardrobeOne,type WardrobeSQL} from './pool-wardrobe-schema'
import {recentPhotoPresentations} from './photo-pool-matching'
export async function composeWardrobePhoto(tx:WardrobeSQL,owner:string,character:any,input:Parameters<typeof composeTurboPrompt>[0],varyPresentation=false){
 const recent=varyPresentation?await recentPhotoPresentations(tx,owner,input.characterKey):[]
 const recentPresentation=varyPresentation?recent.map(photo=>photo.fields):[]
 let available=false;try{available=await poolWardrobeSchema(tx)}catch{/* Safe historical composition. */}
 if(!available)return composeWithoutWardrobe()
 // The original composition and wardrobe still determine the economic quota key.
 const probe=composeTurboPrompt({...input,photoStyle:undefined,outfitKey:undefined,outfitPrompt:undefined})
 if(!probe.poolMatch)return composeWithoutWardrobe()
 const visual=await wardrobeOne(tx,'SELECT state_json,revision FROM visual_context_states WHERE user_id=? AND character_id=?',[owner,Number(character.id)])
 const sources=visual?JSON.parse(visual.state_json).fields?.clothing?.sources??[]:[]
 const source=probe.explicitPresentation.includes('clothing')?Number.MAX_SAFE_INTEGER:Math.max(0,...sources.filter((n:any)=>Number.isSafeInteger(n)))
 const explicitClothing=probe.poolMatch.hard.includes('clothing')
 const wardrobe=await resolveWardrobe(tx,{owner,character,level:input.maximumLevel?Math.min(input.maximumLevel,input.level):input.level,scene:probe.poolMatch.fields.scene??'',explicitClothing,normalClothing:probe.poolMatch.private?undefined:probe.poolMatch.fields.clothing,explicitSource:source,visualRevision:visual?.revision??-1})
 const resolved={...input,outfitKey:wardrobe.outfit,outfitPrompt:wardrobe.prompt,resolvedClothing:wardrobe.state?.normalClothing}
 const quotaComposition=composeTurboPrompt({...resolved,photoStyle:undefined})
 const keepClothing=explicitClothing||probe.poolMatch.hard.includes('scene')
 const composition=recent.length||input.photoStyle==='immersive'
  ?composeTurboPrompt({...resolved,recentPresentation,resolvedClothing:!recent.length||keepClothing?resolved.resolvedClothing:undefined}):quotaComposition
 return {composition,quotaComposition,wardrobe}

 function composeWithoutWardrobe(){
  const quotaComposition=composeTurboPrompt({...input,photoStyle:undefined})
  return {composition:recent.length||input.photoStyle!==undefined?composeTurboPrompt({...input,recentPresentation}):quotaComposition,quotaComposition,wardrobe:undefined as WardrobeResolution|undefined}
 }
}
