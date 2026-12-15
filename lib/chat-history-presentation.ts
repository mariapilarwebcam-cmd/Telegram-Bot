import {cleanDialogue} from './dialogue-format'

const briefReaction=/^(?:claro|genial|perfecto|vale|de acuerdo|mejor todav[ií]a|qu[eé] bien|qu[eé] bueno|ja(?:ja)+(?:,\s*qu[eé] bueno)?|sure|okay|ok|nice|great|of course|got it|fair enough|sounds good|ha(?:ha)+(?:,\s*nice)?)[.!]+$/iu
const newTopic=/^(?:por cierto|a prop[oó]sito|cambiando de tema|by the way|on another note|speaking of something else)(?=[\s,:])/iu
const continuation=/^(?:y|o|pero|porque|aunque|como|sino|que|entonces|and|or|but|because|although|like|that|which|then)(?=[\s,:])/iu

const sentenceSegmenters:Partial<Record<'es'|'en',Intl.Segmenter>>={}

/** Presentation only. Keep stored text, evidence offsets and explicit bubbles intact. */
export function presentHistoricalBubbles(bubbles: readonly string[],language:'es'|'en',legacyReactions=true):readonly string[] {
  if(bubbles.length!==1||typeof Intl.Segmenter!=='function')return bubbles
  const content=bubbles[0]
  // Quoted or parenthetical spans can extend across sentence boundaries.
  if(/["“”‘«»()\[\]\r\n]|(?:^|[^\p{L}\p{M}\p{N}])'(?=\S)/u.test(content))return bubbles

  const segmenter=sentenceSegmenters[language]??=new Intl.Segmenter(language,{granularity:'sentence'})
  const sentences=[...segmenter.segment(content)]
  const parts:string[]=[]
  let start=0
  for(let i=1;i<sentences.length&&parts.length<2;i++){
    const {index,segment}=sentences[i]
    const next=segment.trim()
    const isOpeningReaction=legacyReactions&&i===1&&briefReaction.test(sentences[0].segment.trim())&&!continuation.test(next)
    if(!isOpeningReaction&&!newTopic.test(next))continue
    // Slice at a sentence boundary and keep even the original whitespace.
    parts.push(content.slice(start,index))
    start=index
  }
  return parts.length?[...parts,content.slice(start)]:bubbles
}

export function validatedBubbles(value:unknown):string[]|undefined {
  if(!Array.isArray(value)||!value.length||value.length>3||
    value.some(part=>typeof part!=='string'||!part.trim()||part!==cleanDialogue(part,true)))return undefined
  return value
}

export function readDisplayBubbles(json:unknown,content:unknown) {
  if(typeof json!=='string')return undefined
  try{
    return displayDialogue(JSON.parse(json),content)?.bubbles
  }catch{return undefined}
}

export function displayDialogue(value:unknown,content:unknown) {
  const bubbles=validatedBubbles(value)
  if(!bubbles||typeof content!=='string')return undefined
  const dialogue=bubbles.join('\n\n')
  if(content===dialogue)return {bubbles,tail:''}
  const prefix=dialogue+'\n\n'
  if(content.startsWith(prefix))return {bubbles,tail:content.slice(prefix.length)}
}
