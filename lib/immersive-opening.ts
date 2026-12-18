import {createHash} from 'node:crypto'
import {OPENING_LINES,renderOpeningLine} from './constants'
import {presentImmersiveReply} from './dialogue-format'
import {immersivePersonalInterests} from './immersive-personal-interests'

export function immersiveOpening(input:{
 owner:string;characterId:number;gender:string;archetype:string;name:string;language:'es'|'en';userGender?:string|null
}){
 const {owner,characterId,gender,archetype,name,language,userGender}=input
 const template=OPENING_LINES[archetype]?.[language]
 const original=template?presentImmersiveReply(renderOpeningLine(template,name,gender,userGender)).text:''
 const personal=immersivePersonalInterests(gender+'_'+archetype,language)
 const direct=language==='es'?'«Me alegra que podamos hablar un rato.»':'“I’m glad we have a moment to talk.”'
 const interest=personal
  ? language==='es'
   ? `«Si tengo tiempo para mí, disfruto de ${personal}.»`
   : `“When I have time to myself, I go back to ${personal}.”`
  : direct
 const staged=/^(\*[^*\n]+\*)\s+((?:"|«|“)[\s\S]+)$/.exec(original)
 const alternate=staged?staged[2]+'\n\n'+staged[1]:direct
 const candidates=[...new Set([original,alternate,interest].filter(Boolean))]
 const index=createHash('sha256').update(JSON.stringify([owner,characterId,gender,archetype])).digest().readUInt32BE(0)%candidates.length
 return candidates[index]
}
