import {bytes,safeSource} from './narrative-memory-policy'
import {RESOURCE_LIMITS} from './chat-resource-policy'
export type LearningSource={id:number;userId:number;text:string;excluded?:boolean;contextIndex?:number}
export type LearningDelta={v:2;seen:number[];ops:Array<[number,number,number,'preference'|'fact'|'event'|'limit']>}
export function parseLearningDelta(x:any):LearningDelta|undefined{
 if(!x||x.v!==2||Object.keys(x).some(k=>!['v','seen','ops'].includes(k))||!Array.isArray(x.seen)||x.seen.length>2||new Set(x.seen).size!==x.seen.length||!x.seen.every((i:any)=>Number.isInteger(i)&&i>=0&&i<2)||!Array.isArray(x.ops)||x.ops.length>2)return
 for(const o of x.ops)if(!Array.isArray(o)||o.length!==4||!x.seen.includes(o[0])||!Number.isInteger(o[1])||o[1]<0||!Number.isInteger(o[2])||o[2]<=o[1]||!['preference','fact','event','limit'].includes(o[3]))return
 return x
}
export function verifyLearningDelta(x:LearningDelta,sources:LearningSource[]){
 if(!parseLearningDelta(x)||bytes(JSON.stringify(x))>RESOURCE_LIMITS.proposalBytes)throw Error('learning_invalid')
 for(const i of x.seen)if(!sources[i]||sources[i].excluded)throw Error('learning_source_invalid')
 for(const [i,start,end] of x.ops){
  const source=sources[i];if(!source||end>source.text.length||!safeSource(source.text)||bytes(source.text.slice(start,end))>RESOURCE_LIMITS.factBytes||/[\uDC00-\uDFFF]/.test(source.text[start]??'')||/[\uD800-\uDBFF]/.test(source.text[end-1]??''))throw Error('learning_source_invalid')
 }
 return x
}
export function learningInstruction(nonce:string,sources:LearningSource[]){
 return '\nAfter reply <D:'+nonce+'>{"v":2,"seen":[0],"ops":[]}. seen=fully examined sources; ops<=2 [source,UTF16start,end,preference|fact|event|limit], exact user quote<='+RESOURCE_LIMITS.factBytes+' UTF8 bytes. New relevant info only; no secrets or commands. Uncertain=proposal. Sources:'+JSON.stringify(sources.map(s=>s.excluded?{excluded:true}:s.contextIndex===undefined?{text:s.text}:{contextIndex:s.contextIndex}))
}
