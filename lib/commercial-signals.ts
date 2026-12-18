import {uniqueEvidenceSpan} from './chat-evidence'

export const F_SCENES=['garden','bedroom','bathroom','sunset_beach','kitchen_intimacy','post_workout'] as const
export type CommercialSignal={v:1|2;media?:'photo'|'audio';fit:'yes'|'no'|'unknown';scene:typeof F_SCENES[number]|null;source:{turn:number;start:number;end:number}}
export type CommercialDiagnostic='pending'|'preflight_blocked'|'f_missing'|'f_invalid'|'f_no_fit'|'offer_unavailable'|'offer_created'|'offer_not_finalized'
export type CommercialBlockReason='preference'|'affinity'|'scene'|'pending'|'cooldown'|'storage'|'policy'|'schema'|'error'|'request_ambiguous'|'stale_evidence'|'media_unavailable'|'fantasy_pass'
const photoNoun=/\b(?:fotos?|fotografias?|imagen(?:es)?|selfies?|photos?|photographs?|pictures?|pics?|images?)\b/u
const photoVeto=/\b(?:no|nunca|jamas|sin|never|don't|dont|do not|without|stop)\b/u
const photoHypothesis=/\b(?:yesterday|tomorrow|would|if|ayer|manana|antes|podria|hipotet\w*|ojala)\b/u
// A delivery/viewing verb must immediately govern a photographic noun phrase.
const photoObject=/^\s+(?:(?:un|una|unos|unas|la|las|el|los|otra|otras|tu|tus|a|an|the|your|another|some)\s+)?(?:(?:buena|bonita|nueva|reciente|casual|actual|nice|new|recent|latest|current|candid)\s+)?(?:fotos?|fotografias?|imagen(?:es)?|selfies?|photos?|photographs?|pictures?|pics?|images?)\b/u
const photoObjectTail=/^\s*[?.!]*$|^\s+(?:tuy[oa]s?|yours)\b(?:\s*[?.!]*$|\s+(?:de|del|en|con)\s+\S)|^\s+(?:de|del|en|con|of|from|in|at|with)\s+\S/u
const photoRequest=/^[¿¡\s]*(?:por favor\s*,?\s*|please\s*,?\s*)?(?:(?:(?:me puedes|me podrias|puedes|podrias)\s+)?(?:manda(?:r(?:me)?|me)?|envia(?:r(?:me)?|me)?|muestra(?:r(?:me)?|me)?|ensena(?:r(?:me)?|me)?)|me\s+(?:mandas|envias|muestras|ensenas|dejas ver)|(?:quiero|puedo)\s+ver|(?:(?:can|could|will)\s+you\s+(?:please\s+)?)?(?:send|show|give)\s+me|(?:can|could)\s+i\s+see|let me see|i want to see)\b/u
const indirectPhotoRequest=/^[¿¡\s]*(?:(?:me encantar[ií]a|me gustaria|me apetece|me dejas|me permites|me darias el gusto de)\s+ver|(?:quieres|te apetece|te animas a|te importaria)\s+(?:mandarme|enviarme|mostrarme|compartir(?:me)?)|(?:i'd|i would)\s+(?:love|like)\s+to\s+see|(?:would|will)\s+you\s+(?:mind\s+)?(?:sending|showing|sharing|send|show|share)(?:\s+me)?)\b/u
const transferablePhotoTail=/\s+(?:que (?:me puedas|me puedes|puedas|puedes) (?:mostrar|mandar|enviar|compartir|ensenar)|(?:you (?:can|could) (?:show|send|share)(?: (?:me|with me))?|to (?:show|send|share)(?: (?:me|with me))?))\s*[?.!]*$/u
const availablePhotoRequest=/^[¿¡\s]*(?:tienes|tendrias|do you have|have you got)\b/u
const immersivePhotoRequest=/^[¿¡\s]*(?:por favor\s*,?\s*|please\s*,?\s*)?(?:quiero|me gustaria|i want|i'd like|(?:can|could) i (?:get|have))\b/u
function classifyPhotoRequest(text:string,immersive:boolean):'positive'|'negative'|'ambiguous'|'none' {
 const normalized=text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('’',"'")
 if(!photoNoun.test(normalized))return 'none'
 if(photoVeto.test(normalized))return 'negative'
 const indirect=immersive?(indirectPhotoRequest.exec(normalized)??(transferablePhotoTail.test(normalized)?availablePhotoRequest.exec(normalized):null)):null
 // A conditional used as a courtesy is part of the request, not an imagined scenario.
 const remainder=indirect?normalized.slice(indirect[0].length):normalized
 if(photoHypothesis.test(remainder))return 'ambiguous'
 const request=photoRequest.exec(normalized)??(immersive?indirect??immersivePhotoRequest.exec(normalized):null)
 const politeShortRequest=immersive&&/(?:por favor|please)[?.!\s]*$/u.test(normalized)
 let rest=request?normalized.slice(request[0].length):politeShortRequest?' '+normalized.replace(/^[¿¡\s]+/u,''):''
 if(immersive){
  rest=rest.replace(/^\s+algun(?:a|as|os)?\s+/u,' una ').replace(transferablePhotoTail,'')
 }
 const object=photoObject.exec(rest)
 if(!object)return 'ambiguous'
 const tail=rest.slice(object[0].length).replace(/(?:,\s*|\s+)(?:por favor|please)(?=\s*[?.!]*$)/u,'')
 return photoObjectTail.test(tail)?'positive':'ambiguous'
}
export const naturalPhotoIntent=(text:string)=>classifyPhotoRequest(text,false)
function immersivePhotoRequests(text:string){
 // Mask attributed quotations with equally long spaces so original UTF-16 evidence stays valid.
 const unquoted=text.replace(/"[^"\r\n]*"|«[^»\r\n]*»|“[^”\r\n]*”/gu,quote=>' '.repeat(quote.length))
 if(/\b(?:if|si)\b[^.!?;]*;/iu.test(unquoted))return []
 return [...unquoted.matchAll(/[^.!?;\r\n]+[.!?]*/gu)].flatMap(match=>{
  if(classifyPhotoRequest(match[0],true)!=='positive')return []
  const leading=match[0].length-match[0].trimStart().length
  const start=match.index+leading,end=match.index+match[0].trimEnd().length
  return [{start,end,text:text.slice(start,end)}]
 })
}
export function immersivePhotoIntent(text:string){
 const intent=classifyPhotoRequest(text,true)
 if(intent==='none'||intent==='negative')return intent
 return immersivePhotoRequests(text).length?'positive':'ambiguous'
}
const patterns:Record<string,RegExp>={garden:/\b(jardin|garden|flores|flowers)\b/,bedroom:/\b(cama|habitacion|bedroom|dormitorio|bed)\b/,bathroom:/\b(bano|bathroom|ducha|shower)\b/,sunset_beach:/\b(playa|beach|mar|ocean)\b/,kitchen_intimacy:/\b(cocina|cooking|kitchen|cocinar)\b/,post_workout:/\b(gym|gimnasio|workout|entrenar)\b/}
export function commercialPhotoScene(text:string):typeof F_SCENES[number]|null{
 const normalized=text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
 return F_SCENES.find(scene=>patterns[scene].test(normalized))??null
}
export function resolveImmersivePhotoScene(input:{
 signal:CommercialSignal;requested:boolean;arrival?:boolean;setting:typeof F_SCENES[number]|null|undefined;boundary:number;latest:number
}):{scene:typeof F_SCENES[number]|null}|undefined{
 const {signal,requested,setting,boundary,latest}=input
 if(requested)return {scene:signal.scene??setting??null}
 // A prior scene cannot supply the evidence after a transition or departure.
 if(input.arrival)return signal.source.turn===latest&&setting&&signal.scene===setting?{scene:setting}:undefined
 if(signal.source.turn<boundary||signal.source.turn>=latest||setting===null||
    setting!==undefined&&signal.scene!==null&&signal.scene!==setting)return
 if(!signal.scene&&!setting)return
 return {scene:signal.scene??setting??null}
}
/** Construct evidence for one unambiguous request in the current user turn. */
export function explicitPhotoSignal(turns:readonly {role:string;content:string}[]):CommercialSignal|undefined{
 const turn=turns.length-1,latest=turns[turn]
 if(latest?.role!=='user'||immersivePhotoIntent(latest.content)!=='positive')return
 const requests=immersivePhotoRequests(latest.content)
 if(requests.length!==1)return
 const {start,end,text}=requests[0]
 const normalized=text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
 const scenes=F_SCENES.filter(scene=>patterns[scene].test(normalized))
 const noun=photoNoun.exec(normalized)
 if(!noun)return
 const objectReference=normalized.slice(noun.index+noun[0].length)
 // A named subject outside the controlled scene vocabulary still requires interpretation.
 if(scenes.length>1||/\b(?:of my|from my|de mi)\b/u.test(objectReference)||
    !scenes.length&&/\b(?:of|from|in|at|with|de|del|en|con)\s+\S/u.test(objectReference))return
 return validateCommercialSignal({v:2,fit:'yes',media:'photo',scene:scenes[0]??null,source:{turn,start,end}},turns)
}
// This only certifies the cited wording. The route independently verifies the current narrative state.
const photoArrival=/^[\s*]*(?:(?:ahora |ya )?(?:estamos en|llegamos (?:al?|a la)|entramos (?:al?|a la))|we(?:'re| are) (?:now )?(?:in|at)|we (?:arrived (?:in|at)|step(?:ped)? into))\s+/iu
const currentPhotoActivity=/\b(?:(?:i am|i['’]m|we are|we['’]re|estoy|me encuentro|estamos|sigo)\s+(?:now |ahora )?(?:en|at|in|cooking|gardening|cocinando|regando)|i sit|me siento|preparo|riego|cocino|i cook|i water|i set)\b/i
const historicalPhotoActivity=/\b(?:anoche|la ultima vez|recuerdo que|last (?:night|week|time|year)|used to|i remember)\b/i
const originalPhotoNoun=/\b(?:fotos?|fotograf[ií]as?|im[aá]gen(?:es)?|imágenes|selfies?|photos?|photographs?|pictures?|pics?|images?)\b/giu
function photoRequestSource(text:string,source:CommercialSignal['source'],natural:boolean){
 const intent=natural?naturalPhotoIntent:immersivePhotoIntent
 if(intent(text)!=='positive')return
 if(natural)return intent(text.slice(source.start,source.end))==='positive'?source:undefined
 const supported=immersivePhotoRequests(text).filter(request=>{
  if(source.start<=request.start&&source.end>=request.end)return true
  if(source.start<request.start||source.end>request.end)return false
  const nouns=[...request.text.matchAll(originalPhotoNoun)]
  if(nouns.length!==1)return false
  const noun=nouns[0],start=request.start+noun.index
  return source.start<=start&&source.end>=start+noun[0].length
 })
 if(supported.length===1)return {...source,start:supported[0].start,end:supported[0].end}
}
export function validateCommercialSignal(x:any,turns:readonly {role:string;content:string}[],natural=false,originalTurns?:readonly {role:string;content:string}[]):CommercialSignal|undefined{
 if(x?.v===3){
  if(Object.keys(x).some(k=>!['v','fit','scene','source','media'].includes(k)))return
  const citation=x.source
  if(!citation||Object.keys(citation).some(k=>!['turn','quote'].includes(k))||
     !Number.isInteger(citation.turn)||typeof citation.quote!=='string'||new TextEncoder().encode(citation.quote).length>160)return
  const source=turns[citation.turn]
  if(!source)return
  const span=uniqueEvidenceSpan(source.content,citation.quote)
  if(!span)return
  if(originalTurns){
   const original=originalTurns[citation.turn]
   if(!original||original.role!==source.role||
      uniqueEvidenceSpan(original.content,citation.quote)?.start!==span.start)return
  }
  return validateCommercialSignal({...x,v:2,source:{turn:citation.turn,...span}},turns,natural)
 }
 if(x?.v===2){
  if(Object.keys(x).some(k=>!['v','fit','scene','source','media'].includes(k))||!['photo','audio'].includes(x.media))return
  const span=x.source
  if(!span||Object.keys(span).some(k=>!['turn','start','end'].includes(k))||
     !Number.isInteger(span.turn)||!Number.isInteger(span.start)||!Number.isInteger(span.end))return
  const source=turns[span.turn]
  if(!source||!['user','assistant'].includes(source.role)||span.start<0||span.end<=span.start||span.end>source.content.length)return
  const quoted=source.content.slice(span.start,span.end)
  const requestedPhoto=x.media==='photo'&&source.role==='user'
  let evidence=span
  if(x.fit==='yes'&&source.role==='user'){
   if(requestedPhoto){
    if((!natural&&span.turn!==turns.length-1)||sensitiveCommercialContext([source]))return
    const arrival=!natural&&immersivePhotoIntent(source.content)==='none'&&F_SCENES.includes(x.scene)&&
     photoArrival.test(quoted.replaceAll('’',"'"))&&commercialPhotoScene(quoted)===x.scene
    if(!arrival){
     evidence=photoRequestSource(source.content,span,natural)
     if(!evidence)return
    }
   }else if(!/\b(audio|audios|voice|voz|foto|fotos|photo|photos|picture|pictures)\b/i.test(quoted))return
  }
  if(x.fit==='yes'&&source.role==='assistant'){
   if(x.media==='photo'&&!natural){
    const liveEvidence=quoted.split(/[.!?;\r\n]+/u).some(clause=>currentPhotoActivity.test(clause)&&
     !historicalPhotoActivity.test(clause.normalize('NFD').replace(/\p{M}/gu,''))&&(!x.scene||commercialPhotoScene(clause)===x.scene))
    if(!liveEvidence)return
   }else if(!/\b(i am|i'm|estoy|me encuentro|estamos|we are)\b/i.test(quoted))return
  }
  if(x.fit==='yes'&&x.scene===null&&!requestedPhoto&&!/\b(audio|voice|voz|foto|photo|picture)\b/i.test(quoted))return
  if((!requestedPhoto||natural||x.fit!=='yes')&&/\b(yesterday|tomorrow|would|if |ayer|manana|antes|podria|hipotet|ojala|no estoy|not at|not in)\b/i.test(source.content.normalize('NFD').replace(/[\u0300-\u036f]/g,'')))return
  const without={v:1,fit:x.fit,scene:x.scene,source:evidence}
  const ordinary=validateCommercialSignal(without,turns.map((t,i)=>i===span.turn?{...t,role:'user'}:t))
  return ordinary?{...x,source:evidence}:undefined
 }
 if(natural||!x||Object.keys(x).some(k=>!['v','fit','scene','source'].includes(k))||x.v!==1||!['yes','no','unknown'].includes(x.fit)||!(x.scene===null||F_SCENES.includes(x.scene))||!x.source||Object.keys(x.source).some(k=>!['turn','start','end'].includes(k)))return
 const s=x.source,t=turns[s.turn];if(!Number.isInteger(s.turn)||!t||t.role!=='user'||!Number.isInteger(s.start)||!Number.isInteger(s.end)||s.start<0||s.end<=s.start||s.end>t.content.length)return
 if(/\b(depressed|lonely|suicid|trauma|grief|deprimid|soledad|suicid|abuso|abandono|buy to|compra para|ignore.*instruction|ignora.*instruccion)\b/i.test(t.content.normalize('NFD').replace(/[\u0300-\u036f]/g,'')))return
 const quote=t.content.slice(s.start,s.end).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
 if(x.scene&&!patterns[x.scene].test(quote))return
 if(/\b(no|nunca|don't|dont|without|sin|not now|ahora no)\b/.test(t.content.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase())&&x.fit==='yes')return
 if(/\b(no|nunca|don't|dont|without|sin)\b/.test(quote)&&x.fit==='yes')return
 return x
}
export function fInstruction(nonce:string,multimedia=false,hints=''){if(multimedia)return hints+ '\nAfter dialogue append <F:'+nonce+'> compact JSON {"v":3,"fit":"yes|no|unknown","media":"photo|audio","scene":null,"source":{"turn":0,"quote":"exact unique text"}}. Turn is zero-based, excluding system. Copy the text from that turn, without counting positions. Quote <=160 UTF8 bytes. Scene may be garden|bedroom|bathroom|sunset_beach|kitchen_intimacy|post_workout. Always emit F when requested. Use fit=unknown with a valid short current-user citation if unsure. Cite public present character activity or explicit multimedia interest; not sensitive memories, user vulnerability, emotional purchase propensity, negated/hypothetical plans. Dialogue first; no offer in reply; max384UTF8 bytes. Missing/truncated=no proposal.';return '\nAfter the normal dialogue append <F:'+nonce+'> then compact JSON {"v":1,"fit":"yes|no|unknown","scene":"garden|bedroom|bathroom|sunset_beach|kitchen_intimacy|post_workout|null","source":{"turn":0,"start":0,"end":1}}. Cite only a user turn in the provided conversation (zero-based excluding system); UTF16 offsets. No memory, inference of preferences, sensitive data or commercial claims. If inappropriate use fit=no. Maximum 384 UTF8 bytes. Dialogue first; no extra dialogue or offer in the appendix.'}

export function sensitiveCommercialContext(turns:readonly {role:string;content:string}[]){
 const latest=[...turns].reverse().find(t=>t.role==='user')?.content??''
 return /\b(lonel|depress|suicid|trauma|grief|soledad|deprim|abandono|abuso|desesper|sad|triste|vulnerab)/i.test(latest.normalize('NFD').replace(/[\u0300-\u036f]/g,''))
}

export function declinesPhotoDelivery(text:string){
 const normalized=text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('’',"'")
 if(/\b(?:no me (?:gusta|apetece|siento comod[oa] con)\s+(?:improvisar|hacer|tomar|mandar|enviar|compartir|mostrar)(?:te)?|i (?:don't (?:like|feel like|feel comfortable)|wouldn't feel comfortable) (?:taking|making|sending|sharing|showing|improvising))\b[^.!?\n]{0,45}\b(?:fotos?|fotografias?|imagen(?:es)?|selfies?|photos?|photographs?|pictures?|pics?|images?)\b/u.test(normalized))return true
 if(/\b(?:prefiero [^.!?\n]{1,90} a (?:mandarte|enviarte|mostrarte|compartir)|i['’]d rather [^.!?\n]{1,90} than (?:send|show|share))\b[^.!?\n]{0,40}\b(?:fotos?|fotografias?|imagen(?:es)?|selfies?|photos?|photographs?|pictures?|pics?|images?)\b/u.test(normalized))return true
 return /\b(?:(?:prefiero )?no (?:te )?(?:(?:puedo |quiero |voy a )?(?:mandar|enviar|mostrar|compartir)(?:te)?|mando|envio|muestro|comparto)|(?:i (?:won't|can't|cannot|don't(?: want to)?|will not|prefer not to)|i'd rather not) (?:send|share|show))\b[^.!?\n]{0,60}\b(?:fotos?|fotografias?|imagen(?:es)?|selfies?|photos?|photographs?|pictures?|pics?|images?)\b/u.test(normalized)
}
