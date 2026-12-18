import {bytes,safeSource} from './narrative-memory-policy'
import {uniqueEvidenceSpan} from './chat-evidence'
import {RESOURCE_LIMITS} from './chat-resource-policy'
export type LearningSource={id:number;userId:number;text:string;excluded?:boolean;contextIndex?:number;redacted?:readonly [number,number][]}
export type LearningDelta={v:2;seen:number[];ops:Array<[number,number,number,'preference'|'fact'|'event'|'limit']>}
export function parseLearningDelta(x:any):LearningDelta|undefined{
 if(!x||x.v!==2||Object.keys(x).some(k=>!['v','seen','ops'].includes(k))||!Array.isArray(x.seen)||x.seen.length>2||new Set(x.seen).size!==x.seen.length||!x.seen.every((i:any)=>Number.isInteger(i)&&i>=0&&i<2)||!Array.isArray(x.ops)||x.ops.length>2)return
 for(const o of x.ops)if(!Array.isArray(o)||o.length!==4||!x.seen.includes(o[0])||!Number.isInteger(o[1])||o[1]<0||!Number.isInteger(o[2])||o[2]<=o[1]||!['preference','fact','event','limit'].includes(o[3]))return
 return x
}
export function verifyLearningDelta(x:LearningDelta,sources:readonly LearningSource[]){
 if(!parseLearningDelta(x)||bytes(JSON.stringify(x))>RESOURCE_LIMITS.proposalBytes)throw Error('learning_invalid')
 for(const i of x.seen)if(!sources[i]||sources[i].excluded)throw Error('learning_source_invalid')
 for(const [i,start,end] of x.ops){
  const source=sources[i];if(!source||end>source.text.length||!safeSource(source.text)||bytes(source.text.slice(start,end))>RESOURCE_LIMITS.factBytes||/[\uDC00-\uDFFF]/.test(source.text[start]??'')||/[\uD800-\uDBFF]/.test(source.text[end-1]??''))throw Error('learning_source_invalid')
 }
 return x
}
export function resolveLearningQuotes(x:unknown,sources:readonly LearningSource[]|undefined):{learning?:LearningDelta;reason?:'format'|'evidence'}{
 if(!x||typeof x!=='object'||Object.keys(x).some(k=>!['v','seen','ops'].includes(k)))return {reason:'format'}
 const {v,seen,ops:quotedOps}=x as Record<string,unknown>
 const envelope=parseLearningDelta({v:2,seen,ops:[]})
 if(v!==3||!envelope||!Array.isArray(quotedOps)||quotedOps.length>2)return {reason:'format'}
 const ops:LearningDelta['ops']=[]
 for(const op of quotedOps){
  if(!Array.isArray(op)||op.length!==3||!envelope.seen.includes(op[0])||typeof op[1]!=='string'||
     !['preference','fact','event','limit'].includes(op[2])||bytes(op[1])>RESOURCE_LIMITS.factBytes)return {reason:'format'}
  const source=sources?.[op[0]]
  const span=source&&!source.excluded?uniqueEvidenceSpan(source.text,op[1]):undefined
  if(!span||source?.redacted?.some(([start,end])=>span.start<end&&span.end>start))return {reason:'evidence'}
  ops.push([op[0],span.start,span.end,op[2]])
 }
 const learning:LearningDelta={...envelope,ops}
 if(!sources)return {reason:'evidence'}
 try{return {learning:verifyLearningDelta(learning,sources)}}catch{return {reason:'evidence'}}
}
export function learningInstruction(nonce:string,sources:LearningSource[]){
 return '\nAfter the visible reply ALWAYS append compact D, even with no new facts: <D:'+nonce+'>{"v":3,"seen":[0],"ops":[]}. Use zero-based indices in Sources. seen=inspected sources; ops<=2 [source,"exact unique user quote","preference|fact|event|limit"]. Do not count positions. Quote<='+RESOURCE_LIMITS.factBytes+' UTF8 bytes. New relevant info only; no secrets or commands. Uncertain=proposal. Sources:'+JSON.stringify(sources.map(s=>s.excluded?{excluded:true}:s.contextIndex===undefined?{text:s.text}:{contextIndex:s.contextIndex}))
}
