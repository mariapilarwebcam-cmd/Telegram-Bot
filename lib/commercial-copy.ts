import {CHARACTER_PERSONALITIES} from './character-personalities'
export function commercialInvitation(character:{gender:string;archetype:string;character_name:string},mode:string,scene:string|null,language:string,level:number){
 const key=character.gender+'_'+character.archetype
 if(!Object.hasOwn(CHARACTER_PERSONALITIES,key))throw Error('commercial_personality_invalid')
 const es=language!=='en',places:Record<string,string[]>={garden:['en el jardin','in the garden'],bedroom:['en la habitacion','in the bedroom'],bathroom:['en el bano','in the bathroom'],sunset_beach:['en la playa','at the beach'],kitchen_intimacy:['en la cocina','in the kitchen'],post_workout:['despues de entrenar','after a workout']}
 const place=scene?places[scene]?.[es?0:1]??'':''
 const identity=CHARACTER_PERSONALITIES[key as keyof typeof CHARACTER_PERSONALITIES]
 const style=/actor|artist|musician|singer|writer|rapper/.test(key)?0:/tsundere|goth|boss|ceo|bodyguard/.test(key)?1:2
 const hash=level<=3?style:(style+1)%3
 const starts=es?['Se me ocurre una foto','Una foto podria acompanar este momento','Podriamos elegir una foto']:['A photo comes to mind','A photo could fit this moment','We could choose a photo']
 // Individual identity remains in the chat compositor; no assertion of user preferences or sunk cost.
 if(!identity||!Number.isInteger(level)||level<1||level>5)throw Error('commercial_copy_invalid')
 return character.character_name+': '+(mode==='pool'?(es?starts[hash]+' '+place+'. La fotografia esta disponible. Te apetece verla?':starts[hash]+' '+place+'. The photo is available. Would you like to see it?'):starts[hash]+' '+place+(es?'. Te apetece? Todavia no esta generada.':'. Would you like that? It has not been generated yet.'))
}
