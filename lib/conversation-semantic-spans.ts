import {createHash} from 'node:crypto'
import {normalize,safeSource,preferenceScope} from './narrative-memory-policy'
import {activeDeclarations,safeNarrativeSpans} from './narrative-recall'

type Declaration=ReturnType<typeof activeDeclarations>[number]
export type SemanticSpan=Declaration & {priority:number}

/** Only undecided, direct user statements are sent to the auxiliary extractor. */
export function semanticSpans(text:string):SemanticSpan[]{
 if(!safeSource(text))return []
 const handled=activeDeclarations(text)
 return safeNarrativeSpans(text).flatMap<SemanticSpan>(span=>{
  if(handled.some(known=>known.start===span.start&&known.end===span.end))return []
  const plain=normalize(span.text)
  if(/["“”«»]|\b(?:joke|just kidding|broma|pretend|imagina|imagine|supongamos|if|si tuviera)\b/.test(plain))return []
  const correction=/^(?:actually|now|en realidad|ahora)\s+/.test(plain)
  const content=plain.replace(/^(?:(?:actually|now|en realidad|ahora)\s+)?/,'').replace(/[.!]+$/,'')
  const preference=/^(?:mi eleccion habitual es|siempre elijo|siempre pido|lo que mas disfruto es|my go-to is|what i enjoy most is|i always (?:choose|order))\s+(.+)$/.exec(content)
  const limit=/^(?:no me siento comod[oa] con|i am not comfortable with|i'm not comfortable with)\s+(.+)$/.exec(content)
  const experience=/^(?:el otro dia|hace poco|ayer|recently|yesterday)[, ]+(?:yo |i )?(?:visite|fui a|aprendi|termine|visited|went to|learned|finished)\s+(.+)$/.exec(content)
  if(limit)return [{...span,kind:'limit',key:'limit:'+limit[1],priority:3,correction,important:true}]
  if(preference)return [{...span,kind:'preference',key:preferenceScope('likes:'+preference[1]),priority:correction?3:2,correction}]
  if(experience)return [{...span,kind:'event',key:'personal-event:'+createHash('sha256').update(content).digest('hex'),priority:1}]
  return []
 })
}
