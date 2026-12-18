import {presentImmersiveReply} from './dialogue-format'
import {relationshipChange,type EmotionalChange} from './relationship-context-protocol'
import {validateVisualDelta,type VisualDelta} from './visual-context-protocol'
import {splitNarrative} from './narrative-memory-protocol'
import type {LearningSource} from './narrative-learning-protocol'
import {declinesPhotoDelivery,validateCommercialSignal,type CommercialSignal} from './commercial-signals'
export type AuxiliaryEvidence={learningSources?:readonly LearningSource[];originalTurns?:readonly {role:string;content:string}[]}

export function splitChatAuxiliary(raw:string,turns:readonly {role:string;content:string}[],dNonce?:string,fNonce?:string,vNonce?:string,cleanReply?:(visible:string)=>string,natural=false,evidence?:AuxiliaryEvidence){
 const marker=/```(?:json)?\s*(?=<\s*[DFV]|\{\s*"(?:v|through|ops|fit|scene|e|o)"\s*:)|<\s*[DFV]|<\s*$|\n\s*\{\s*"(?:v|through|ops|fit|scene|e|o)"\s*:/gi
 const protectedRaw=vNonce?raw.replace(/(<\s*$|\x60\x60\x60(?:json)?\s*$)/i,'<V'):raw
 const matches=[...protectedRaw.matchAll(marker)]
 if(!matches.length){const bare=/\{\s*"(?:v|through|ops|fit|scene|e|o|seen)"\s*:/i.exec(protectedRaw);if(bare)matches.push(bare)}
 const cut=matches[0]?.index??protectedRaw.length
 const visible=protectedRaw.slice(0,cut).trim()
 const reply=cleanReply?cleanReply(visible):visible
 let visual:VisualDelta|undefined;let relationship:EmotionalChange|undefined;let learning:ReturnType<typeof splitNarrative>['learning'];let d:ReturnType<typeof splitNarrative>['delta'],f:CommercialSignal|undefined
 let fSeen=false,dSeen=false,dReason:'format'|'evidence'|undefined
 for(let i=0;i<matches.length;i++){
  const segment=protectedRaw.slice(matches[i].index!,matches[i+1]?.index??raw.length)
  if(vNonce&&segment.startsWith('<V:'+vNonce+'>')){const json=segment.slice(('<V:'+vNonce+'>').length).trim();if(new TextEncoder().encode(json).length<=2048)try{const x=JSON.parse(json);if(x?.v===3&&Object.keys(x).every(k=>['v','o','e'].includes(k))){visual=validateVisualDelta({v:2,o:x.o},turns,reply);if(visual&&x.e!==undefined)relationship=relationshipChange(x.e,turns,reply)}else visual=validateVisualDelta(x,turns,reply)}catch{}}
  if(dNonce&&(/^<\s*D/i.test(segment)||/^\s*\{[^}]*"seen"\s*:/iu.test(segment)))dSeen=true
  if(dNonce&&segment.startsWith('<D:'+dNonce+'>')){const parsed=splitNarrative(segment,dNonce,evidence?.learningSources);d=parsed.delta;learning=parsed.learning;dReason=parsed.learningReason}
  if(fNonce&&(/^<\s*F/i.test(segment)||/^\s*\{[^}]*"fit"\s*:/iu.test(segment)))fSeen=true
  if(fNonce&&segment.startsWith('<F:'+fNonce+'>')){
   const json=segment.slice(('<F:'+fNonce+'>').length).trim()
   if(new TextEncoder().encode(json).length>384)continue
   try{const x=JSON.parse(json);if(JSON.stringify(x)===json)f=validateCommercialSignal(x,turns,natural,evidence?.originalTurns)}catch{/* Optional hints fail closed. */}
  }
 }
 return {reply,bodyEnded:matches.length>0,delta:d,learning,commercial:f,visual,relationship,...(dNonce&&!learning?{dDiagnostic:dReason??(dSeen?'format' as const:'missing' as const)}:{}),...(fNonce&&!f?{fDiagnostic:fSeen?'f_invalid' as const:'f_missing' as const}:{})}
}

// Keep D/F evidence in the input window and translate only offsets into the visible reply.
export function presentImmersiveAuxiliary(parsed:ReturnType<typeof splitChatAuxiliary>,turns:readonly {role:string;content:string}[],maxVisibleChars?:number,interrupted=false){
 const presented=presentImmersiveReply(parsed.reply,maxVisibleChars,interrupted&&!parsed.bodyEnded)
 if(presented.text===parsed.reply)return {...parsed,photoDeclinedInFullReply:false}
 const visual=parsed.visual&&validateVisualDelta({...parsed.visual,ops:parsed.visual.ops.flatMap(change=>{
  if(change.source.turn!==turns.length)return [change]
  const source=presented.mapSpan(change.source)
  return source?[{...change,source}]:[]
 })},turns,presented.text)
 const relationship=parsed.relationship&&presented.mapSpan(parsed.relationship)
 return {...parsed,reply:presented.text,visual,relationship,photoDeclinedInFullReply:declinesPhotoDelivery(parsed.reply)}
}
