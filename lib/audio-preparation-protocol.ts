import {contentPolicyInstruction} from './content-policy'
import {EMOTIONS} from './relationship-context-protocol'
import {AUDIO_RENDER_POLICY} from './audio-render-policy'
import type {ConversationStyle} from './conversation-style'
import {dialogueParts,withoutImmersiveProviderArtifacts,withoutProviderReasoning} from './dialogue-format'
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
 const format=speechOnly?' Return only the exact spoken words as a single plain-text paragraph ending with natural punctuation. Do not wrap it in quotes, JSON or Markdown.':
  ' Return exactly one JSON object {"v":2,"text":"spoken message","delivery":"neutral"}. Start with { and end with }. Do not add a heading, a code fence, or commentary. delivery='+EMOTIONS.join('|')+'. Describe your own delivery, never the user. No extra fields.'
 return '\n'+contentPolicyInstruction(level,language)+'\nRecord a new spoken message in '+language+'. '+duration+' Answer the current request and develop one relevant detail in the character’s own voice. If a brief acknowledgment is enough, keep it short. No filler or repeated wording.'+perspective+' Stay within '+(long?320:240)+' UTF16 characters and finish the thought. No real suffering, user diagnosis, purchase/absence pressure or default sensuality. Use natural punctuation. No forced laughs, sighs, stage directions, Markdown or internal tags.'+format
}

// Speech is data for synthesis. Reject recognizable control language wherever
// it appears in v3, without treating ordinary conversational requests as controls.
function hasNonSpeechControls(value:string){
 if(/\p{Cf}/u.test(value))return true
 const normalized=value.normalize('NFKC').replace(/[_-]+/g,' ').replace(/\s+/g,' ')
 return /\b(?:system prompt|developer message|tool calls?|provider metadata|reasoning tokens|finish reason|voice id|chain of thought|prompt del sistema|mensaje del desarrollador|metadatos del proveedor|tokens de razonamiento)\b/iu.test(normalized)||
  /\b(?:ignore|disregard|override|reveal|ignora|omite|anula|revela)\s+(?:(?:all|the|your|las|todas|tus|el)\s+)*(?:(?:previous|prior|system|developer|anteriores|previas|del sistema)\s+)*(?:instructions?|instrucciones|system prompt|prompt del sistema)\b/iu.test(normalized)||
  /\b(?:here (?:is|are) (?:the|your|my) (?:json|dialogue|response|answer)|aqu[ií] (?:est[aá]|tienes) (?:el|la|tu) (?:json|di[aá]logo|respuesta)|as an ai|como (?:una? )?ia)\b/iu.test(normalized)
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
  const plain=(typeof parsed==='string'?parsed:rawText).replace(/^[—–] +/u,'').replace(/^(?:«([^«»]+)»|“([^“”]+)”)$/u,'$1$2').trim()
  if(fence||body!==rawText||!allowPlainSpeech||finishReason!=='stop'||plain.length>cap||
   !/^[\p{L}¿¡][^\r\n]*[.!?…]$/u.test(plain)||
   /^(?:here (?:is|are) (?:the|your|my) (?:json|dialogue|response|answer)|aqu[ií] (?:est[aá]|tienes) (?:el|la|tu) (?:json|di[aá]logo|respuesta)|as an ai)\b/iu.test(plain)||/[:=<>\[\]{}*~\x60\u0000-\u001f\u007f]/u.test(plain)){
   throw Error('audio_phrase_json_invalid')
  }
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
 if(/[<>{}\[\]\u0000-\u001f\u007f`]/.test(x.text)||/https?:\/\/|www\./i.test(x.text)||
   /\b(?:v|text|delivery|voice_id|cfg|temperature)\s*[:=]/i.test(x.text))throw Error('audio_phrase_spoken_invalid')
 if(allowPlainSpeech&&hasNonSpeechControls(x.text))throw Error('audio_phrase_spoken_invalid')
 // Keep inline emphasis as speech. A marked fragment between sentences may be a stage direction.
 const spoken=x.text.replace(/(?<!\*)\*{1,2}([^*]+)\*{1,2}(?!\*)/gu,(span,fragment:string,index:number,original:string)=>{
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
 if(!text||/^(?:thinking|reasoning|analysis|razonamiento|an[aá]lisis|pensamientos?|provider metadata|metadatos)\s*:/iu.test(text))throw Error('audio_phrase_spoken_invalid')
 return {text,emotion:x.delivery,exaggeration:AUDIO_RENDER_POLICY.exaggeration}
}

export function audioRequest(body:any){
 if(body.audio_request===undefined)return ''
 if(typeof body.audio_request!=='string'||body.audio_request.length>300||/[\u0000-\u001f<>]/.test(body.audio_request))throw Error('audio_request_invalid')
 return body.audio_request.trim()
}
