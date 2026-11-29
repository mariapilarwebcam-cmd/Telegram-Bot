import {contentPolicyInstruction} from './content-policy'
import {EMOTIONS} from './relationship-context-protocol'
import {AUDIO_RENDER_POLICY} from './audio-render-policy'
export function audioPreparationInstruction(language:'es'|'en',level:number,durationLevel=level){
 const long=durationLevel>=4
 return '\n'+contentPolicyInstruction(level,language)+'\nPrepare a NEW spoken message for this character, never just read the last chat reply. Current valid request first, then individual personality, authorized context, memories and character emotion. No real suffering, user diagnosis, purchase/absence pressure or default sensuality. Level is a ceiling. Language='+language+'; target '+(long?'38-45 words (~15s)':'25-30 words (~10s)')+'; <= '+(long?320:240)+' UTF16 characters. Complete sentences; natural punctuation; no forced laughs, sighs, stage directions, Markdown or internal tags. Return ONLY compact JSON {"v":2,"text":"spoken message","delivery":"neutral"}. delivery='+EMOTIONS.join('|')+'. Describe your own delivery, never the user. Dialogue quality first; no extra fields.'
}
export function parseAudioPreparation(raw:string,level:number,finishReason?:string){
 if(finishReason==='length'||new TextEncoder().encode(raw).length>2048)throw Error('audio_phrase_response_invalid')
 let x:any;try{x=JSON.parse(raw)}catch{throw Error('audio_phrase_response_invalid')}
 if(!x||x.v!==2||Object.keys(x).some(k=>!['v','text','delivery'].includes(k))||typeof x.text!=='string'||!EMOTIONS.includes(x.delivery)||/[<>{}\[\]*\u0000-\u001f\u007f]/.test(x.text)||/https?:\/\/|www\./i.test(x.text))throw Error('audio_phrase_response_invalid')
 let text=x.text.trim().replace(/\s+/g,' ')
 const cap=level>=4?AUDIO_RENDER_POLICY.maxCharsHigh:AUDIO_RENDER_POLICY.maxCharsLow
 if(text.length>cap){
  const prefix=text.slice(0,cap),sentences=[...prefix.matchAll(/[.!?](?=\s|$)/g)],end=sentences.at(-1)?.index
  if(end===undefined||end<cap*0.4)throw Error('audio_phrase_response_invalid')
  text=prefix.slice(0,end+1).trim()
 }
 if(!text||/\b(?:v|text|delivery|voice_id|cfg|temperature)\s*[:=]/i.test(text))throw Error('audio_phrase_response_invalid')
 return {text,emotion:x.delivery as string,exaggeration:AUDIO_RENDER_POLICY.exaggeration}
}

export function audioRequest(body:any){
 if(body.audio_request===undefined)return ''
 if(typeof body.audio_request!=='string'||body.audio_request.length>300||/[\u0000-\u001f<>]/.test(body.audio_request))throw Error('audio_request_invalid')
 return body.audio_request.trim()
}
