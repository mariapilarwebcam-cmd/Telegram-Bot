export const F_SCENES=['garden','bedroom','bathroom','sunset_beach','kitchen_intimacy','post_workout'] as const
export type CommercialSignal={v:1|2;media?:'photo'|'audio';fit:'yes'|'no'|'unknown';scene:typeof F_SCENES[number]|null;source:{turn:number;start:number;end:number}}
export type CommercialDiagnostic='pending'|'preflight_blocked'|'f_missing'|'f_invalid'|'f_no_fit'|'offer_unavailable'|'offer_created'|'offer_not_finalized'
export type CommercialBlockReason='preference'|'affinity'|'scene'|'pending'|'cooldown'|'storage'|'policy'|'schema'|'error'
const photoNoun=/\b(?:fotos?|fotografias?|imagenes?|selfies?|photos?|photographs?|pictures?|pics?|images?)\b/u
const photoVeto=/\b(?:no|nunca|jamas|sin|never|don't|dont|do not|without|stop)\b/u
const photoHypothesis=/\b(?:yesterday|tomorrow|would|if|ayer|manana|antes|podria|hipotet\w*|ojala)\b/u
// A delivery/viewing verb must immediately govern a photographic noun phrase.
const photoObject=/^\s+(?:(?:un|una|unos|unas|la|las|el|los|otra|otras|tu|tus|a|an|the|your|another|some)\s+)?(?:(?:buena|bonita|nueva|reciente|casual|actual|nice|new|recent|latest|current|candid)\s+)?(?:fotos?|fotografias?|imagenes?|selfies?|photos?|photographs?|pictures?|pics?|images?)\b/u
const photoObjectTail=/^\s*[?.!]*$|^\s+(?:tuy[oa]s?|yours)\b(?:\s*[?.!]*$|\s+(?:de|del|en|con)\s+\S)|^\s+(?:de|del|en|con|of|from|in|at|with)\s+\S/u
const photoRequest=/^[¿¡\s]*(?:por favor\s*,?\s*|please\s*,?\s*)?(?:(?:(?:me puedes|me podrias|puedes|podrias)\s+)?(?:manda(?:r(?:me)?|me)?|envia(?:r(?:me)?|me)?|muestra(?:r(?:me)?|me)?|ensena(?:r(?:me)?|me)?)|me\s+(?:mandas|envias|muestras|ensenas|dejas ver)|(?:quiero|puedo)\s+ver|(?:(?:can|could|will)\s+you\s+(?:please\s+)?)?(?:send|show|give)\s+me|(?:can|could)\s+i\s+see|let me see|i want to see)\b/u
const immersivePhotoRequest=/^[¿¡\s]*(?:por favor\s*,?\s*|please\s*,?\s*)?(?:quiero|me gustaria|i want|i'd like|(?:can|could) i (?:get|have))\b/u
function classifyPhotoRequest(text:string,immersive:boolean):'positive'|'negative'|'ambiguous'|'none' {
 const normalized=text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('’',"'")
 if(!photoNoun.test(normalized))return 'none'
 if(photoVeto.test(normalized))return 'negative'
 if(photoHypothesis.test(normalized))return 'ambiguous'
 const request=photoRequest.exec(normalized)??(immersive?immersivePhotoRequest.exec(normalized):null)
 const politeShortRequest=immersive&&/(?:por favor|please)[?.!\s]*$/u.test(normalized)
 const rest=request?normalized.slice(request[0].length):politeShortRequest?' '+normalized.replace(/^[¿¡\s]+/u,''):''
 const object=photoObject.exec(rest)
 if(!object)return 'ambiguous'
 const tail=rest.slice(object[0].length).replace(/(?:,\s*|\s+)(?:por favor|please)(?=\s*[?.!]*$)/u,'')
 return photoObjectTail.test(tail)?'positive':'ambiguous'
}
export const naturalPhotoIntent=(text:string)=>classifyPhotoRequest(text,false)
export const immersivePhotoIntent=(text:string)=>classifyPhotoRequest(text,true)
const patterns:Record<string,RegExp>={garden:/\b(jardin|garden|flores|flowers)\b/,bedroom:/\b(habitacion|bedroom|dormitorio)\b/,bathroom:/\b(bano|bathroom|ducha|shower)\b/,sunset_beach:/\b(playa|beach|mar|ocean)\b/,kitchen_intimacy:/\b(cocina|cooking|kitchen|cocinar)\b/,post_workout:/\b(gym|gimnasio|workout|entrenar)\b/}
export function validateCommercialSignal(x:any,turns:readonly {role:string;content:string}[],natural=false):CommercialSignal|undefined{
 if(x?.v===2){
  if(Object.keys(x).some(k=>!['v','fit','scene','source','media'].includes(k))||!['photo','audio'].includes(x.media))return
  const source=turns[x.source?.turn]
  if(!source||!['user','assistant'].includes(source.role))return
  // Public visual activity may belong to the character; never derive purchasing propensity.
  const quoted=source.content.slice(x.source?.start,x.source?.end)
  const requestedPhoto=x.media==='photo'&&source.role==='user'
  const photoIntent=natural?naturalPhotoIntent:immersivePhotoIntent
  if(x.fit==='yes'&&source.role==='user'&&(requestedPhoto?
      photoIntent(source.content)!=='positive'||photoIntent(quoted)!=='positive'||sensitiveCommercialContext([source]):
      !/\b(audio|audios|voice|voz|foto|fotos|photo|photos|picture|pictures)\b/i.test(quoted)))return
  if(x.fit==='yes'&&source.role==='assistant'&&!/\b(i am|i'm|estoy|me encuentro|estamos|we are)\b/i.test(quoted))return
  if(x.fit==='yes'&&x.scene===null&&!requestedPhoto&&!/\b(audio|voice|voz|foto|photo|picture)\b/i.test(quoted))return
  if(/\b(yesterday|tomorrow|would|if |ayer|manana|antes|podria|hipotet|ojala|no estoy|not at|not in)\b/i.test(source.content.normalize('NFD').replace(/[\u0300-\u036f]/g,'')))return
  const without={v:1,fit:x.fit,scene:x.scene,source:x.source}
  const ordinary=validateCommercialSignal(without,turns.map((t,i)=>i===x.source.turn?{...t,role:'user'}:t))
  return ordinary?x:undefined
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
export function fInstruction(nonce:string,multimedia=false,hints=''){if(multimedia)return hints+ '\nAfter dialogue append <F:'+nonce+'> compact JSON {"v":2,"fit":"yes|no|unknown","media":"photo|audio","scene":null,"source":{"turn":0,"start":0,"end":1}}. Reuse supplied turns only; UTF16 span. Scene may be garden|bedroom|bathroom|sunset_beach|kitchen_intimacy|post_workout. Cite public present character activity or explicit multimedia interest; not sensitive memories, user vulnerability, emotional purchase propensity, negated/hypothetical plans. Dialogue first; no offer in reply; max384UTF8 bytes. Missing/truncated=no proposal.';return '\nAfter the normal dialogue append <F:'+nonce+'> then compact JSON {"v":1,"fit":"yes|no|unknown","scene":"garden|bedroom|bathroom|sunset_beach|kitchen_intimacy|post_workout|null","source":{"turn":0,"start":0,"end":1}}. Cite only a user turn in the provided conversation (zero-based excluding system); UTF16 offsets. No memory, inference of preferences, sensitive data or commercial claims. If inappropriate use fit=no. Maximum 384 UTF8 bytes. Dialogue first; no extra dialogue or offer in the appendix.'}

export function sensitiveCommercialContext(turns:readonly {role:string;content:string}[]){
 const latest=[...turns].reverse().find(t=>t.role==='user')?.content??''
 return /\b(lonel|depress|suicid|trauma|grief|soledad|deprim|abandono|abuso|desesper|sad|triste|vulnerab)/i.test(latest.normalize('NFD').replace(/[\u0300-\u036f]/g,''))
}

export function declinesPhotoDelivery(text:string){
 const normalized=text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('’',"'")
 return /\b(?:(?:prefiero )?no (?:te )?(?:puedo |quiero |voy a )?(?:mandar|enviar|mostrar|compartir)(?:te)?|(?:i (?:won't|can't|cannot|don't want to|will not|prefer not to)|i'd rather not) (?:send|share|show))\b[^.!?\n]{0,60}\b(?:fotos?|fotografias?|imagenes?|selfies?|photos?|photographs?|pictures?|pics?|images?)\b/u.test(normalized)
}
