import {composeTurboPrompt} from './runware-turbo-compositor'
import {resolveWardrobe,type WardrobeResolution} from './visual-wardrobe'
import {poolWardrobeSchema,wardrobeOne,type WardrobeSQL} from './pool-wardrobe-schema'
export async function composeWardrobePhoto(tx:WardrobeSQL,owner:string,character:any,input:Parameters<typeof composeTurboPrompt>[0]){
 let available=false;try{available=await poolWardrobeSchema(tx)}catch{/* Safe historical composition. */}
 if(!available)return {composition:composeTurboPrompt(input),wardrobe:undefined as WardrobeResolution|undefined}
 const probe=composeTurboPrompt({...input,outfitKey:undefined,outfitPrompt:undefined})
 if(!probe.poolMatch)return {composition:composeTurboPrompt(input),wardrobe:undefined}
 const visual=await wardrobeOne(tx,'SELECT state_json,revision FROM visual_context_states WHERE user_id=? AND character_id=?',[owner,Number(character.id)])
 const sources=visual?JSON.parse(visual.state_json).fields?.clothing?.sources??[]:[]
 const source=probe.explicitPresentation.includes('clothing')?Number.MAX_SAFE_INTEGER:Math.max(0,...sources.filter((n:any)=>Number.isSafeInteger(n)))
 const wardrobe=await resolveWardrobe(tx,{owner,character,level:input.maximumLevel?Math.min(input.maximumLevel,input.level):input.level,scene:probe.poolMatch.fields.scene??'',explicitClothing:probe.poolMatch.hard.includes('clothing'),normalClothing:probe.poolMatch.private?undefined:probe.poolMatch.fields.clothing,explicitSource:source,visualRevision:visual?.revision??-1})
 const composition=composeTurboPrompt({...input,outfitKey:wardrobe.outfit,outfitPrompt:wardrobe.prompt,resolvedClothing:wardrobe.state?.normalClothing})
 return {composition,wardrobe}
}
