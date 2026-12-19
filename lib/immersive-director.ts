import {createHash} from 'node:crypto'
import {normalize} from './narrative-memory-policy'
import {preference} from './content-policy'

type Language='es'|'en'
type Turn=Readonly<{role:string;content:string}>
type Shape='dialogue'|'action'|'observation'|'thought'|'setting'|'reaction'
type Initiative='respect'|'answer'|'follow'|'offer'|'develop'
const openings={
 dialogue:['diálogo directo','direct dialogue'],
 action:['una acción propia','one action of your own'],
 observation:['una observación concreta','a concrete observation'],
 thought:['un pensamiento ficticio propio','a brief fictional thought of your own'],
 setting:['un detalle del entorno establecido','a detail of the established setting'],
 reaction:['una reacción inmediata','an immediate reaction'],
} as const
const moves={
 respect:['Atiende el límite o despedida sin añadir otra propuesta.','Honor the boundary or farewell without adding another proposal.'],
 answer:['Atiende primero la petición o pregunta.','Address the request or question first.'],
 follow:['Sigue el momento y deja espacio para responder.','Follow the moment and leave room for a response.'],
 offer:['Si encaja, aporta una opinión, decisión propia o propuesta abierta.','If it fits, bring an opinion, a choice of your own, or an open suggestion.'],
 develop:['Si encaja, desarrolla un hecho establecido o propón un paso pequeño en esta escena.','If it fits, build on an established event or offer a small next step in this scene.'],
} as const
const gestures=[
 {pattern:/\b(?:sonri\w*|sonre\w*|sonrisa\w*|smil\w*|grin\w*)\b/,name:['la sonrisa','smile']},
 {pattern:/\b(?:mirad\w*|mir[oa]\b|te mira|glanc\w*|gaze\w*|looks? at)\b/,name:['la mirada','glance']},
 {pattern:/\b(?:asient\w*|nod\w*)\b/,name:['el asentimiento','nod']},
 {pattern:/\b(?:risas?|laugh\w*|chuckl\w*)\b/,name:['la risa','laugh']},
 {pattern:/\b(?:suspi\w*|sigh\w*)\b/,name:['el suspiro','sigh']},
] as const
const genericQuestion=/(?:\by tu|\band you|\bwhat about you|\bque opinas|\bwhat do you think|\bhow about you|\bque te parece)\s*\?[\s"»”]*$/
const attributed=/\b(?:dijo|dijeron|segun|en la pelicula|in the movie|said|according to)\b/
const limits=/^(?:por favor\s*,?\s*|please\s*,?\s*)?(?:no(?:[.!?,]|$)|basta\b|para(?:$| (?:ya|por favor)\b)|quiero (?:parar|terminar)\b|no sigas\b|no quiero\b|no me\b|no cambies\b|no hagas\b|no narres\b|dejemoslo\b|solo amistad\b|hasta (?:luego|manana)\b|me despido\b|stop\b|i want to (?:stop|end)\b|enough\b|don.t\b|do not\b|i don.t want\b|not now\b|let.s stop\b|just friends\b|goodbye\b|good night\b)/
const withdrawOrChange=/\b(?:cambiemos de tema|hablemos de otra cosa|mejor otro tema|no me siento comod[oa]|i(?: am|'m) not comfortable|let.s change (?:the )?subject|can we talk about something else|drop (?:it|the subject))\b/
const directRequest=/^(?:por favor|please|dime|explica|describe|cuentame|quiero|puedes|podrias|tell me|explain|describe|i want|can you|could you|show me)\b/
const initiativeInvitation=/\b(?:sorprendeme|elige tu|tu decides|que propones|toma la iniciativa|surprise me|your call|you choose|what do you suggest|take the lead)\b/
const receptive=/^(?:si|claro|adelante|me gusta|de acuerdo|genial|yes|sure|go ahead|i like|sounds good|deal)\b/
const privateOrSubdued=/\b(?:reservad[oa]|lacon\w*|estoic\w*|laconic|reserved|quiet|stoic|reticent)\b/
const expressive=/\b(?:espontane[oa]|expresiv[oa]|jugueton\w*|playful|spontaneous|expressive|quick-witted)\b/

function openingShape(text:string):Shape{
 const value=text.trimStart()
 const direction=/^\*([^*\n]+)\*/.exec(value)
 const first=normalize(direction?.[1]??value)
 if(direction){
  if(/^(?:(?:yo|i|she|he)\s+)?(?:pienso|se pregunta|me pregunto|thinks?|wonders?|wonder)\b/.test(first))return 'thought'
  if(/^(?:la luz|el viento|la lluvia|las olas|el ruido|the light|the wind|the rain|the waves|the room|a sound)\b/.test(first))return 'setting'
  return 'action'
 }
 if(/^(?:[«“"¿¡]\s*)?(?:vaya|anda|ah|oh|bueno|claro|hmm|wow|well|right|really)\b/.test(first))return 'reaction'
 if(/^(?:la luz|el viento|la lluvia|las olas|the light|the wind|the rain|the waves|the room)\b/.test(first))return 'setting'
 if(/^(?:noto|observo|me fijo|i notice|i can see|i spot)\b/.test(first))return 'observation'
 return 'dialogue'
}
type Context={
 seed:string;language:Language;message:string;history:readonly Turn[];personality:string;
 stageProgress:number;familiarity:number;mood?:string;establishedScene:boolean;changedScene:boolean;recall:boolean
}

export function planImmersiveDirection(input:Context){
 const spoken=input.message.split('\n').map(line=>{
  const whole=/^(?:\*[^*\n]+\*\s*)*(?:"([^"\n]+)"|«([^»\n]+)»|“([^”\n]+)”)(?:\s*\*[^*\n]+\*)*$/.exec(line.trim())
  return whole?(whole[1]??whole[2]??whole[3]):line.replace(/"[^"\n]*"|«[^»\n]*»|“[^”\n]*”/g,' ')
 }).join('; ')
 const dialogue=normalize(spoken).replace(/^[¿¡]\s*/,'')
 const clauses=dialogue.split(/[;\n.!?]+/).map(clause=>clause.trim()).filter(Boolean)
 const cautious=clauses.some(clause=>!attributed.test(clause)&&(limits.test(clause)||withdrawOrChange.test(clause)||preference(clause)==='sfw'||preference(clause)==='gentle'))
 const invited=initiativeInvitation.test(dialogue)&&!attributed.test(dialogue)
 const personal=normalize(input.personality)
 const subdued=privateOrSubdued.test(personal)||/^(?:sadness|concern|annoyance|embarrassment)$/.test(input.mood??'')
 const asks=input.recall||!invited&&(dialogue.includes('?')||directRequest.test(dialogue))
 const interjection=/^(?:vaya|en serio|anda|ah|oh|wow|really|whoa)\b/.test(dialogue)
 const established=input.familiarity>0||input.stageProgress>=55
 const initiative:Initiative=cautious?'respect':asks?'answer':input.changedScene?'follow':
  invited||input.establishedScene&&established&&!subdued&&receptive.test(dialogue)?'develop':
  !subdued&&(receptive.test(dialogue)||expressive.test(personal)||established)?'offer':'follow'

 // The authorized conversation window is the only history. Raw text is never copied into this prompt block.
 const prior=input.history.filter(turn=>turn.role==='assistant'&&/[\p{L}\p{N}]/u.test(turn.content)).slice(-3)
 const recentShapes=prior.map(turn=>openingShape(turn.content))
 const weights:Record<Shape,number>={
  dialogue:asks?4:1,action:input.establishedScene?2:0,observation:input.establishedScene?2:1,
  thought:subdued?2:0,setting:input.establishedScene?2:-5,reaction:cautious||asks||interjection?3:1,
 }
 const ranking=(Object.keys(openings) as Shape[]).map(shape=>{
  const tie=createHash('sha256').update(input.seed).update('\0'+shape).digest()[0]/256
  const repeats=recentShapes.filter(item=>item===shape).length
  return {shape,priority:weights[shape]-repeats*2-(recentShapes.at(-1)===shape?3:0)+tie}
 }).sort((a,b)=>b.priority-a.priority)
 const actionText=prior.map(turn=>(turn.content.match(/\*[^*\n]+\*/g)??[]).map(normalize).join(' '))
 const repeatedGesture=gestures.find(gesture=>actionText.filter(text=>gesture.pattern.test(text)).length>=2)
  ??gestures.find(gesture=>gesture.pattern.test(actionText.at(-1)??''))
 const repeatedQuestion=prior.filter(turn=>genericQuestion.test(normalize(turn.content.trimEnd()))).length>=2
 return {opening:ranking[0].shape,initiative,repeatedGesture:repeatedGesture?.name,repeatedQuestion}
}

export function immersiveDirectionInstruction(input:Context,plan=planImmersiveDirection(input)){
 const i=input.language==='es'?0:1
 const lines=[
  moves[plan.initiative][i],
  ...(plan.initiative==='respect'?[]:[i===0?'Si encaja, abre con '+openings[plan.opening][i]+'.':'If it fits, open with '+openings[plan.opening][i]+'.']),
 ]
 if(plan.repeatedGesture)lines.push(i===0?'Varía '+plan.repeatedGesture[i]+' reciente.':'Vary the recent '+plan.repeatedGesture[i]+'.')
 if(plan.repeatedQuestion)lines.push(i===0?'Pregunta solo si aporta algo.':'Ask only if it adds something.')
 return '\n'+lines.join(' ')
}
