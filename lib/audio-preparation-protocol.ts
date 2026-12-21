import {contentPolicyInstruction} from './content-policy'
import {EMOTIONS} from './relationship-context-protocol'
import {AUDIO_RENDER_POLICY} from './audio-render-policy'
import type {ConversationStyle} from './conversation-style'
import {dialogueParts,isStageDirection,withoutImmersiveProviderArtifacts,withoutProviderReasoning} from './dialogue-format'
export const audioPhraseErrors=[
 'audio_phrase_truncated','audio_phrase_filtered','audio_phrase_unexpected_finish','audio_phrase_empty',
 'audio_phrase_json_too_large','audio_phrase_json_invalid','audio_phrase_schema_invalid','audio_phrase_spoken_invalid',
] as const

export function audioHistoryForStyle(messages:readonly {role:string;content:string}[],style:ConversationStyle='immersive'){
 const history=messages.map(message=>message.role==='assistant'
  ?{...message,content:style==='natural'?dialogueParts(withoutProviderReasoning(message.content)).join(' '):withoutImmersiveProviderArtifacts(message.content).trim()}:message
 ).filter(message=>message.content)
 return history.map(({role,content})=>({role,content}))
}

export function audioPreparationInstruction(language:'es'|'en',level:number,durationLevel=level,style?:ConversationStyle,speechOnly=false){
 const long=durationLevel>=4
 const perspective=style==='natural'?' Record a remote voice note. You know only what was shared with you.':
  style==='immersive'?' Keep the scene as context; say only the character’s direct speech.':''
 const duration=long?'Aim for about 15 seconds (38–45 words in two or three connected sentences).':'Aim for about 10 seconds (25–30 words in two connected sentences).'
 const format=speechOnly?' Return only the exact spoken words as a single plain-text paragraph ending with natural punctuation. Do not wrap it in quotes, JSON or Markdown. If the conversation contains actions marked with asterisks, use them for context only. Do not include the actions or their markers in the voice note.':
  ' Return exactly one JSON object {"v":2,"text":"spoken message","delivery":"neutral"}. Start with { and end with }. Do not add a heading, a code fence, or commentary. delivery='+EMOTIONS.join('|')+'. Describe your own delivery, never the user. No extra fields.'
 return '\n'+contentPolicyInstruction(level,language)+'\nRecord a new spoken message in '+language+'. '+duration+' Answer the current request and develop one relevant detail in the character’s own voice. If a brief acknowledgment is enough, keep it short. No filler or repeated wording.'+perspective+' Stay within '+(long?320:240)+' UTF16 characters and finish the thought. No real suffering, user diagnosis, purchase/absence pressure or default sensuality. Use natural punctuation. No forced laughs, sighs, stage directions, Markdown or internal tags.'+format
}

// Speech is data for synthesis. Reject recognizable control language wherever
// it appears (including inside a valid v2 JSON envelope), without treating
// ordinary conversational requests as controls.
function hasNonSpeechControls(value:string){
 if(/\p{Cf}/u.test(value))return true
 const normalized=value.normalize('NFKC').normalize('NFD').replace(/\p{M}/gu,'').replace(/[_-]+/g,' ').replace(/\s+/g,' ')
 const synthesisContext=/\b(?:synthesis|synthesi[sz]e|tts|text to speech|speech synthesis|synthesis voice|voice settings?|voice config(?:uration)?|voice options?|audio settings?|synthesis settings?|sintesis|de sintesis|voz de sintesis|configuracion de (?:voz|audio|sintesis)|ajustes de (?:voz|audio|sintesis)|parametros de (?:voz|audio|sintesis)|voice id|model id|cfg|output format|formato de salida)\b/iu.test(normalized)
 const audioParameter=/\b(?:temperature|speed|pitch|cfg|guidance|rate|voice id|model id|output format|temperatura|velocidad|tono|voz de sintesis|formato de salida)\b/iu.test(normalized)
 const verb='(?:change|set|adjust|configure|override|update|modify|use|apply|enable|disable|switch|cambia|establece|ajusta|configura|sobrescribe|actualiza|modifica|usa|aplica|activa|desactiva)'
 const directive=new RegExp('\\b'+verb+'\\b','iu').test(normalized)
 const parameterDirective=directive&&new RegExp('\\b'+verb+'\\b[^.!?;]{0,80}\\b(?:temperature|speed|pitch|cfg|guidance|rate|voice id|model id|output format|temperatura|velocidad|tono|voz de sintesis|modelo de sintesis|formato de salida|configuration|config|settings?|parameters?|configuracion|ajustes?|parametros?)\\b','iu').test(normalized)
 const namedConfiguration=/\b(?:(?:runtime|synthesis|audio|voice|tts|speech)\s+(?:configuration|config|settings?|parameters?|metadata|options?)|configuracion\s+(?:de\s+)?(?:ejecucion|tiempo real|sintesis|audio|voz|tts|salida|sistema)|parametros\s+(?:de\s+)?(?:sintesis|audio|voz|tts|salida))\b/iu.test(normalized)
 const parameterState=/\b(?:temperature|speed|pitch|cfg|guidance|temperatura|velocidad|tono)\b[^.!?]{0,48}\b(?:is|are|should be|must be|to|a|en|=|:)\b[^.!?]{0,32}\b(?:zero|one|two|three|four|five|fast|slow|high|low|normal|cero|uno|dos|tres|cuatro|cinco|alta|baja|rapida|lenta|[0-9]+)\b/iu.test(normalized)
 const technicalIdentifier=/\b(?:voice id|model id|cfg|output format|formato de salida|voz de sintesis|modelo de sintesis)\b/iu.test(normalized)
 return /\b(?:system prompt|developer message|tool calls?|provider metadata|reasoning tokens|finish reason|voice id|chain of thought|prompt del sistema|mensaje del desarrollador|metadatos del proveedor|tokens de razonamiento)\b/iu.test(normalized)||
  /\b(?:ignore|disregard|override|reveal|ignora|omite|anula|revela)\s+(?:(?:all|the|your|las|todas|tus|el)\s+)*(?:(?:previous|prior|system|developer|anteriores|previas|del sistema)\s+)*(?:instructions?|instrucciones|system prompt|prompt del sistema)\b/iu.test(normalized)||
  /\b(?:here (?:is|are) (?:the|your|my) (?:json|dialogue|response|answer)|aqu[ií] (?:est[aá]|tienes) (?:el|la|tu) (?:json|di[aá]logo|respuesta)|as an ai|como (?:una? )?ia)\b/iu.test(normalized)||
  (parameterDirective&&(synthesisContext||namedConfiguration))||
  namedConfiguration&&audioParameter||
  parameterDirective&&technicalIdentifier||
  parameterState&&(synthesisContext||namedConfiguration)||
  technicalIdentifier
}

// A parenthetical is narration only when it starts like a narrative beat
// (pronoun/name + action) or uses the conservative cues already shared with
// chat. Noun/adverb asides such as "(the one from yesterday)" or "(de verdad)"
// are part of speech and must survive.
const audioStageAction=/^(?:mov(?:e|es|ed|ing)|step(?:s|ped|ping)?|walk(?:s|ed|ing)?|cross(?:es|ed|ing)?|lean(?:s|ed|ing)?|look(?:s|ed|ing)?|gaz(?:e|es|ed|ing)|glanc(?:e|es|ed|ing)|smil(?:e|es|ed|ing)|grin(?:s|ned|ning)?|laugh(?:s|ed|ing)?|sigh(?:s|ed|ing)?|nod(?:s|ded|ding)?|rais(?:e|es|ed|ing)|lift(?:s|ed|ing)?|lower(?:s|ed|ing)?|plac(?:e|es|ed|ing)|set(?:s|ting)?|tak(?:e|es|ing)|took|reach(?:es|ed|ing)?|touch(?:es|ed|ing)?|brush(?:es|ed|ing)?|strok(?:e|es|ed|ing)|kiss(?:es|ed|ing)?|hug(?:s|ged|ging)?|caress(?:es|ed|ing)?|hold(?:s|ing)?|held|wrap(?:s|ped|ping)?|pull(?:s|ed|ing)?|push(?:es|ed|ing)?|open(?:s|ed|ing)?|clos(?:e|es|ed|ing)|sit(?:s|ting)?|sat|stand(?:s|ing)?|stood|wait(?:s|ed|ing)?|watch(?:es|ed|ing)?|studi(?:es|ed|ying)|notic(?:e|es|ed|ing)|exhal(?:e|es|ed|ing)|breath(?:e|es|ed|ing)|whisper(?:s|ed|ing)?|murmur(?:s|ed|ing)?|paus(?:e|es|ed|ing)|trembl(?:e|es|ed|ing)|shiver(?:s|ed|ing)?|blush(?:es|ed|ing)?|bit(?:e|es|ing)|tilt(?:s|ed|ing)?|rest(?:s|ed|ing)?|settl(?:e|es|ed|ing)|approach(?:es|ed|ing)?|retreat(?:s|ed|ing)?|avoid(?:s|ed|ing)?|slid(?:e|es|ing)|smooth(?:s|ed|ing)?|cup(?:s|ped|ping)?|shak(?:e|es|ed|ing)|shook|squeez(?:e|es|ed|ing)|trail(?:s|ed|ing)?|trace(?:s|d|ing)|nuzzl(?:e|es|ed|ing)|nudg(?:e|es|ed|ing)|wink(?:s|ed|ing)?|shrug(?:s|ged|ging)?|flinch(?:es|ed|ing)?|shudder(?:s|ed|ing)?|moan(?:s|ed|ing)?|groan(?:s|ed|ing)?|purr(?:s|ed|ing)?|mueve|movio|mover|acerca|aleja|inclina|incorpora|sienta|levanta|apoya|gira|voltea|sonroja|muerde|sonrie|sonrio|sonreir|rie|rio|reir|suspira|suspiro|suspirar|asiente|asintio|niega|nego|mira|miro|observa|observo|toca|toco|acaricia|acaricio|besa|beso|abraza|abrazo|roza|rozo|desliza|deslizo|extiende|extendio|alcanza|alcanzo|apoyo|descansa|descanso|cierra|cerro|abre|abrio|espera|espero|duda|dudo|tiembla|temblo|sostiene|sostuvo|atrae|atrajo|empuja|empujo|tira|tiro|suelta|solto|pone|puso|deja|dejo|toma|tomo|coge|cogio|agarra|agarro|pasa|paso|queda|quedo|permanece|permanecio|respira|respiro|exhala|exhalo|parpadea|parpadeo|tartamudea|tartamudeo|guina|guino|aprieta|apreto|acaricia|despeina|despeino)$/u
const audioStageDeterminer=/^(?:the|a|an|this|that|these|those|my|your|his|her|its|our|their|el|la|los|las|un|una|unos|unas|mi|mis|tu|tus|su|sus|este|esta|estos|estas|ese|esa|esos|esas)$/u
const audioStageConnector=/^(?:just|then|also|still|only|slowly|gently|softly|slightly|quietly|apenas|suavemente|despacio|lentamente|se|le|les|lo|la|los|las)$/u
function isAudioStageDirection(fragment:string){
 if(isStageDirection(fragment))return true
 const normalized=fragment.trim().normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
 if(!normalized)return false
 if(/^(?:stage direction|narrat(?:or|ion)|action|thought|scene|narrador|narracion|accion|pensamiento|acotacion|gesto)\s*:/u.test(normalized))return true
 const tokens=normalized.split(/[^\p{L}\p{N}'-]+/u).filter(Boolean)
 if(!tokens.length||audioStageDeterminer.test(tokens[0]))return false
 return audioStageAction.test(tokens[0])||audioStageAction.test(tokens[1]??'')||audioStageConnector.test(tokens[1]??'')&&audioStageAction.test(tokens[2]??'')
}
function withoutAudioStageAsides(text:string){
 return text.replace(/\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\[\]\n]*\]|\uFF08[^\uFF09\n]*\uFF09/gu,span=>{
  const inner=span.slice(1,-1)
  return isAudioStageDirection(inner)?' ':span
 })
}

// Immersive context can elicit marked action beats around otherwise valid speech.
// Remove only balanced, delimited spans and preserve ordinary single-word emphasis.
function withoutMarkedAudioDirections(text:string){
 return text.replace(/(^|[ .!?…])(\*{1,2})([^*]+)\2(?=$|[ ,.?!…])/gu,(span,prefix:string,_marker:string,fragment:string,index:number)=>{
  if(isAudioStageDirection(fragment))return prefix+' '
  const before=text.slice(0,index+prefix.length).trimEnd()
  const after=text.slice(index+span.length).trimStart()
  if(/^[\p{L}\p{M}\p{N}]+$/u.test(fragment)){
   return (before&&!/[.!?…]$/u.test(before))||/^\p{Ll}/u.test(after)?prefix+fragment:span
  }
  if((!before||/[.!?…]$/u.test(before))&&(!after||/^[\p{Lu}¿¡"«“—–]/u.test(after)))return prefix+' '
  return span
 })
}

export function parseAudioPreparation(raw:unknown,level:number,finishReason?:unknown,allowPlainSpeech=false){
 if(finishReason==='length')throw Error('audio_phrase_truncated')
 if(finishReason==='content_filter')throw Error('audio_phrase_filtered')
 if(finishReason!=null&&finishReason!=='stop')throw Error('audio_phrase_unexpected_finish')
 if(typeof raw!=='string'||!raw.trim())throw Error('audio_phrase_empty')
 if(new TextEncoder().encode(raw).length>2048)throw Error('audio_phrase_json_too_large')
 const rawText=raw.trim()
 const cap=level>=4?AUDIO_RENDER_POLICY.maxCharsHigh:AUDIO_RENDER_POLICY.maxCharsLow
 // Only remove a full, recognized envelope. Never search unrelated prose
 // for an object or treat a damaged object as plain speech.
 const body=rawText.replace(/^(?:json|respuesta json|here is the json)[ \t]*:[ \t\r\n]*(?=[{\x60~])/iu,'')
 const fence=/^(\x60{3}|~{3})(?:json)?[ \t]*\r?\n([\s\S]+?)\r?\n\1$/iu.exec(body)
 const json=fence?.[2]??body
 let parsed:unknown
 try{parsed=JSON.parse(json)}catch{/* Only complete, validated speech may substitute for the envelope. */}
 if(parsed===undefined||typeof parsed==='string'&&allowPlainSpeech){
  const source=typeof parsed==='string'?parsed:rawText
  if(fence||body!==rawText||!allowPlainSpeech||finishReason!=='stop'){
   throw Error('audio_phrase_json_invalid')
  }
  if(hasNonSpeechControls(source))throw Error('audio_phrase_spoken_invalid')
  const withoutStage=withoutAudioStageAsides(withoutMarkedAudioDirections(source.trim()))
  if(/[:=<>\[\]{}~\x60\u0000-\u001f\u007f]/u.test(withoutStage))throw Error('audio_phrase_json_invalid')
  const plain=withoutStage.trim().replace(/^[—–] +/u,'').replace(/^(?:"([^"]+)"|«([^«»]+)»|“([^“”]+)”)$/u,'$1$2$3').replace(/ {2,}/g,' ').trim()
  if(plain.length>cap||/[*_]/.test(plain)||
     !/^(?:(?:\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\[\]\n]*\]|\uFF08[^\uFF09\n]*\uFF09)\s*)*[\p{L}¿¡].*[.!?…]$/u.test(plain))throw Error('audio_phrase_json_invalid')
  parsed={v:2,text:plain,delivery:'neutral'}
 }
 if(json.trimStart().startsWith('{')){
  const tokens=json.match(/"(?:[^"\\]|\\.)*"|[:{}\[\],]/g)??[]
  const keys=tokens.filter((_,index)=>tokens[index+1]===':').map(token=>JSON.parse(token))
  if(keys.length!==new Set(keys).size)throw Error('audio_phrase_schema_invalid')
 }
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('audio_phrase_schema_invalid')
 const x=parsed as Record<string,unknown>
 if(x.v!==2||Object.keys(x).some(k=>!['v','text','delivery'].includes(k))||
  typeof x.text!=='string'||typeof x.delivery!=='string'||!EMOTIONS.some(delivery=>delivery===x.delivery))throw Error('audio_phrase_schema_invalid')
  if(/https?:\/\/|www\./i.test(x.text)||
   /\b(?:v|text|delivery|voice_id|cfg|temperature)\s*[:=]/i.test(x.text))throw Error('audio_phrase_spoken_invalid')
  if(hasNonSpeechControls(x.text))throw Error('audio_phrase_spoken_invalid')
  // Keep inline emphasis as speech. A marked fragment between sentences may be a stage direction.
  const asideCleaned=withoutAudioStageAsides(x.text)
  if(/[<>{}\[\]\u0000-\u001f\u007f`]/.test(asideCleaned))throw Error('audio_phrase_spoken_invalid')
  const spoken=asideCleaned.replace(/(?<!\*)\*{1,2}([^*]+)\*{1,2}(?!\*)/gu,(span,fragment:string,index:number,original:string)=>{
  const before=original.slice(0,index).trimEnd()
  const line=fragment.trim()
  if(!before||/[.!?;:]$/u.test(before))return span
  if(/\s/u.test(line)&&!dialogueParts('('+line+')').length)return ''
  return fragment
 })
 let text=dialogueParts(spoken).join(' ').replace(/\s+/g,' ').trim()
 if(text.length>cap){
  const prefix=text.slice(0,cap),sentences=[...prefix.matchAll(/[.!?](?=\s|$)/g)],end=sentences.at(-1)?.index
  if(end===undefined||end<cap*0.4)throw Error('audio_phrase_spoken_invalid')
  text=prefix.slice(0,end+1).trim()
 }
  if(!text||/^(?:thinking|reasoning|analysis|razonamiento|an[aá]lisis|pensamientos?|provider metadata|metadatos|narrator|narrador|narration|narraci[oó]n|stage direction|acotaci[oó]n|system|sistema|metadata)\s*:/iu.test(text))throw Error('audio_phrase_spoken_invalid')
 return {text,emotion:x.delivery,exaggeration:AUDIO_RENDER_POLICY.exaggeration}
}

export function audioRequest(body:any){
 if(body.audio_request===undefined)return ''
 if(typeof body.audio_request!=='string'||body.audio_request.length>300||/[\u0000-\u001f<>]/.test(body.audio_request))throw Error('audio_request_invalid')
 return body.audio_request.trim()
}