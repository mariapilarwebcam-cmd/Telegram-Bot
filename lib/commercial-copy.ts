import {createHash} from 'node:crypto'
import {CHARACTER_PERSONALITIES} from './character-personalities'
export function commercialInvitation(character:{gender:string;archetype:string;character_name:string},mode:string,scene:string|null,language:string,level:number,turn?:{messageId:number;requested:boolean}){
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
 if(turn){
  const seed=createHash('sha256').update(key+':'+turn.messageId).digest()[0]
  const setting=place?' '+place:''
  const openings=turn.requested
   ?es?['Sobre la foto que me pediste.','Volviendo a tu idea de la foto.']:['About that photo you asked for.','Back to your idea for a photo.']
   :es?['Este momento da para una foto.','Me dan ganas de guardar este momento en una foto.','Se me ocurre una foto para esta escena.']
      :['This feels like a moment for a photo.','I feel like keeping this moment in a photo.','I have an idea for a photo of this scene.']
  // The card and the invitation are published together, after availability checks.
  const available=es?[`Hay una foto${setting} que puedes ver.`,'Si te apetece verla, aquí está la opción.',`Puedes ver una foto${setting} si quieres.`]
     :[`There’s a photo${setting} you can see.`,'If you feel like seeing it, here’s the option.',`You can see a photo${setting} if you’d like.`]
  const generated=es?[`Si te apetece, podemos preparar una foto${setting}.`,`Podemos hacer una foto nueva${setting} si quieres.`,`¿Te apetece que preparemos una foto${setting}?`]
     :[`If you like, we can make a photo${setting}.`,`We can make a new photo${setting} if you want.`,`Would you like us to make a photo${setting}?`]
  const choices=mode==='pool'?available:generated
  return character.character_name+': '+openings[(seed+hash)%openings.length]+' '+choices[(hash+Math.floor(seed/openings.length))%choices.length]
 }
 return character.character_name+': '+(mode==='pool'?(es?starts[hash]+' '+place+'. La fotografia esta disponible. Te apetece verla?':starts[hash]+' '+place+'. The photo is available. Would you like to see it?'):starts[hash]+' '+place+(es?'. Te apetece? Todavia no esta generada.':'. Would you like that? It has not been generated yet.'))
}
