import {contentPolicyInstruction} from './content-policy'
import {EMOTIONS} from './relationship-context-protocol'
import {AUDIO_RENDER_POLICY} from './audio-render-policy'
import type {ConversationStyle} from './conversation-style'
import {naturalChatHistory} from './natural-chat'
import {dialogueParts,withoutImmersiveProviderArtifacts} from './dialogue-format'
export const audioPhraseErrors=[
 'audio_phrase_truncated','audio_phrase_filtered','audio_phrase_unexpected_finish','audio_phrase_empty',
 'audio_phrase_json_too_large','audio_phrase_json_invalid','audio_phrase_schema_invalid','audio_phrase_spoken_invalid',
] as const

export function audioHistoryForStyle(messages:readonly {role:string;content:string;display_bubbles_json?:unknown}[],style:ConversationStyle){
 const history=style==='natural'?naturalChatHistory(messages):messages.map(message=>message.role==='assistant'
  ?{...message,content:withoutImmersiveProviderArtifacts(message.content).trim()}:message
 ).filter(message=>message.content)
 return history.map(({role,content})=>({role,content}))
}

export function audioPreparationInstruction(language:'es'|'en',level:number,durationLevel=level,style?:ConversationStyle){
 const long=durationLevel>=4
 const perspective=style==='natural'?' Record a remote voice note. You know only what was shared with you.':
  style==='immersive'?' Keep the scene as context; say only the character’s direct speech.':''
 return '\n'+contentPolicyInstruction(level,language)+'\nPrepare a NEW spoken message for this character, never just read the last chat reply.'+perspective+' Current valid request first, then individual personality, authorized context, memories and character emotion. No real suffering, user diagnosis, purchase/absence pressure or default sensuality. Level is a ceiling. Language='+language+'; target '+(long?'38-45 words (~15s)':'25-30 words (~10s)')+'; <= '+(long?320:240)+' UTF16 characters. Complete sentences; natural punctuation; no forced laughs, sighs, stage directions, Markdown or internal tags. Return ONLY compact JSON {"v":2,"text":"spoken message","delivery":"neutral"}. delivery='+EMOTIONS.join('|')+'. Describe your own delivery, never the user. Dialogue quality first; no extra fields.'
}

export function parseAudioPreparation(raw:unknown,level:number,finishReason?:unknown,allowPlainSpeech=false){
 if(finishReason==='length')throw Error('audio_phrase_truncated')
 if(finishReason==='content_filter')throw Error('audio_phrase_filtered')
 if(finishReason!=null&&finishReason!=='stop')throw Error('audio_phrase_unexpected_finish')
 if(typeof raw!=='string'||!raw.trim())throw Error('audio_phrase_empty')
 if(new TextEncoder().encode(raw).length>2048)throw Error('audio_phrase_json_too_large')
 const json=raw.trim()
 const cap=level>=4?AUDIO_RENDER_POLICY.maxCharsHigh:AUDIO_RENDER_POLICY.maxCharsLow
 const fenced=/^```json[ \t]*\r?\n([\s\S]+?)\r?\n```$/i.exec(json)
 let parsed:unknown
 try{parsed=JSON.parse(fenced?.[1]??json)}catch{
  // A completed voice note can arrive directly as speech. Never repair a partial envelope.
  if(!allowPlainSpeech||finishReason!=='stop'||json.length>cap||
   !/^[\p{L}¿¡].*[.!?…]$/u.test(json)||/[:=<>\[\]{}*`\u0000-\u001f\u007f]/u.test(json)){
   throw Error('audio_phrase_json_invalid')
  }
  parsed={v:2,text:json,delivery:'neutral'}
 }
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('audio_phrase_schema_invalid')
 const x=parsed as Record<string,unknown>
 if(x.v!==2||Object.keys(x).some(k=>!['v','text','delivery'].includes(k))||
  typeof x.text!=='string'||typeof x.delivery!=='string'||!EMOTIONS.some(delivery=>delivery===x.delivery))throw Error('audio_phrase_schema_invalid')
 if(/[<>{}\[\]\u0000-\u001f\u007f`]/.test(x.text)||/https?:\/\/|www\./i.test(x.text)||
   /\b(?:v|text|delivery|voice_id|cfg|temperature)\s*[:=]/i.test(x.text))throw Error('audio_phrase_spoken_invalid')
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
