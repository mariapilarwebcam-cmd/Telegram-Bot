import {parseLearningDelta,resolveLearningQuotes,type LearningDelta,type LearningSource} from './narrative-learning-protocol'
import {bytes,sensitive,safeSource} from './narrative-memory-policy'
export type Source={id:number;userId:number;text:string;excluded?:boolean;redacted?:Array<[number,number]>}
export type Delta={through:number;ops:Array<{source:number;start:number;end:number;kind:'preference'|'fact'|'event'|'limit'}>}
export function extractionInstruction(nonce:string,sources:Source[],contextIds:number[]){

 return '\nAfter the normal reply, optionally append <D:'+nonce+'> followed by compact JSON {"through":last_fully_examined_source_id,"ops":[{"source":id,"start":UTF16_start,"end":UTF16_end,"kind":"fact"}]}. At most two ops. No secrets or sensitive data. Uncertain interpretations are proposals. Cover only a consecutive prefix of the following sources; stop before an unexamined source. No invented sources. contextIndex is zero-based in conversation messages excluding the system message. Sources already in context are referenced by message ID. '+JSON.stringify(sources.map(s=>({id:s.id,message:s.userId,...(contextIds.includes(s.userId)?{contextIndex:contextIds.indexOf(s.userId)}:{}),...(s.excluded?{excluded:true}:!contextIds.includes(s.userId)?{text:s.text}:{})})))+'\n'
}
export function splitNarrative(raw:string,nonce?:string,sources?:readonly LearningSource[]):{reply:string;delta?:Delta;learning?:LearningDelta;learningReason?:'format'|'evidence'}{
 // Strip even malformed/truncated/foreign D delimiters; never render an internal suffix.
 const marker=raw.search(/<D|<\s*$|\n\s*\{\s*"(?:through|ops)"\s*:/i)
 const reply=(marker<0?raw:raw.slice(0,marker)).trim()
 if(marker<0||!nonce)return {reply}
 const prefix='<D:'+nonce+'>'
 if(!raw.slice(marker).startsWith(prefix))return {reply}
 const suffix=raw.slice(marker+prefix.length).trim()
 if(bytes(suffix)>640)return {reply}
 try{
  const x=JSON.parse(suffix)
  if(JSON.stringify(x)!==suffix)return {reply}
  if(x?.v===3){const {learning,reason}=resolveLearningQuotes(x,sources);return {reply,learning,learningReason:reason}}
  if(x?.v===2)return {reply,learning:parseLearningDelta(x)}
  if(Object.keys(x).some(k=>!['through','ops'].includes(k))||!Number.isSafeInteger(x.through)||!Array.isArray(x.ops)||x.ops.length>2)return {reply}
  for(const o of x.ops)if(!o||Object.keys(o).some(k=>!['source','start','end','kind'].includes(k))||!Number.isSafeInteger(o.source)||!Number.isInteger(o.start)||o.start<0||!Number.isInteger(o.end)||o.end<=o.start||!['preference','fact','event','limit'].includes(o.kind))return {reply}
  return {reply,delta:x}
 }catch{return {reply}}
}
export function verifyDelta(delta:Delta,sources:Source[]){
 const end=sources.findIndex(s=>s.id===delta.through)
 if(end<0)throw Error('memory_coverage_invalid')
 for(const o of delta.ops){
  const s=sources.slice(0,end+1).find(s=>s.id===o.source)
  if(!s||o.end>s.text.length||bytes(s.text.slice(o.start,o.end))>160||s.excluded||s.redacted?.some(([start,end])=>o.start<end&&o.end>start)||!safeSource(s.text))throw Error('memory_source_invalid')
 }
 return sources.slice(0,end+1)
}
