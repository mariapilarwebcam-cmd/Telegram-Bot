import {commercialPhotoScene,immersivePhotoIntent,sensitiveCommercialContext} from './commercial-signals'
import {sceneCues} from './immersive-scene-state'
import {normalize,safeSource} from './narrative-memory-policy'

export const spontaneousPhotoEnabled=()=>process.env.COMMERCIAL_SPONTANEOUS_PHOTOS_ENABLED==='true'

export function spontaneousPhotoScene(user:string,reply:string){
 if(immersivePhotoIntent(user)!=='none'||!safeSource(user)||!safeSource(reply)||
    sensitiveCommercialContext([{role:'user',content:user},{role:'assistant',content:reply}]))return null
 if(/\b(?:fotos?|fotografias?|photos?|pictures?|imagenes?|images?)\b/.test(normalize(reply)))return null
 const places=sceneCues(user,'user').filter(cue=>['place','leave','clear','proposal','reject'].includes(cue.kind))
 const place=places.length===1&&places[0].kind==='place'?commercialPhotoScene(places[0].text):null
 if(!place)return null
 const mentioned=commercialPhotoScene(reply)
 if(mentioned&&mentioned!==place)return null
 const incompatible=sceneCues(reply,'assistant').some(cue=>['leave','clear','proposal','reject'].includes(cue.kind)||
    cue.kind==='place'&&commercialPhotoScene(cue.text)!==place)
 return incompatible?null:place
}
