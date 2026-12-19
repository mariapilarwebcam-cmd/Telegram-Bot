import {createHash} from 'node:crypto'
import {admissibleMemoryText,explicitFact,normalize,safeSource} from './narrative-memory-policy'

const reported=/\b(?:dijo|dijeron|decian|cont[o\u00f3]|seg[u\u00fa]n|said|told me|according to)\b/i
const uncertain=/\b(?:quizas|quiza|tal vez|ojala|si fuera|si pudieramos|no se si|maybe|perhaps|might|if we|i think|i wonder)\b/
const quotation=/"[^"\r\n]*"|\u00ab[^\u00bb\r\n]*\u00bb|\u201c[^\u201d\r\n]*\u201d|\u2018[^\u2019\r\n]*\u2019|(?<![\p{L}\p{N}])'[^'\r\n]+'(?![\p{L}\p{N}])/gu
type Declaration={text:string;key:string;kind:'fact'|'preference'|'event'|'limit';start:number;end:number;correction?:boolean;important?:boolean}
type Span={text:string;start:number;end:number}

const mask=(span:string)=>' '.repeat(span.length)
export function safeNarrativeSpans(text:string,visible=text):Span[]{
 const unquoted=visible.replace(quotation,quote=>'\uE000'.repeat(quote.length))
 return [...unquoted.matchAll(/[^.!?\n]+[.!?]?/g)].flatMap(match=>{
  const start=match.index!+match[0].length-match[0].trimStart().length
  const end=match.index!+match[0].trimEnd().length
  const original=text.slice(start,end),plain=normalize(original)
  return start<end&&admissibleMemoryText(original)&&!original.includes('*')&&!reported.test(original)&&!uncertain.test(plain)&&!original.endsWith('?')
    ?[{text:original,start,end}]:[]
 })
}
const keyFor=(prefix:string,text:string)=>prefix+createHash('sha256').update(normalize(text)).digest('hex')
const favorite=/^(?:(?:ahora|en realidad|actually|now) )?(?:mi (serie|pelicula|libro|cancion|comida|bebida|color) favorit[oa] es|my favou?rite (series|show|movie|film|book|song|food|drink|colou?r) is) (.+?)[.!]?$/
const favoriteKeys:Readonly<Record<string,string>>={
 serie:'show',series:'show',pelicula:'film',movie:'film',libro:'book',cancion:'song',comida:'food',bebida:'drink',color:'color',colour:'color',
}
const observed=/^(?:(?:ayer|la ultima vez|yesterday|last time)[, ]+)?(?:fuimos (?:a|al)|visitamos|vimos|cenamos|cocinamos|leimos|paseamos|jugamos|escuchamos|we (?:went to|visited|watched|had dinner|cooked|read|walked|played|listened to))\b\s+[^.!?]+/
const agreement=/^(?:acordamos|quedamos en|we agreed|we decided)\s+(?:que |en |to |that )?[^.!?]+/
const proposal=/^(?:[\u00bf\u00a1]?\s*)?(?:te propongo|propongo que|podemos|hagamos|vayamos|vamos a|[yY] si (?:vamos|hacemos)|shall we|how about|let.s|i suggest)\s+[^.!?]+/
const acceptance=/^[\u00a1\u00bf]?\s*(?:si[, ]+)?(?:de acuerdo|hagamoslo|acepto (?:el plan|tu propuesta)|me parece bien|vale[, ]+hagamoslo|vamos|(?:yes[, ]+)?(?:let.s do it|i agree|sounds good|deal|let.s go))[.!\u00a1!]*$/i

export function activeDeclarations(text:string):Declaration[]{
 if(!safeSource(text))return []
 return safeNarrativeSpans(text).flatMap(span=>{
  const parsed=explicitFact(span.text)
  if(parsed&&parsed.text===span.text)return [{...span,...parsed,kind:parsed.kind??'fact'}]
  const plain=normalize(span.text),fav=favorite.exec(plain)
  if(fav){const topic=fav[1]??fav[2];return [{...span,key:'favorite:'+(favoriteKeys[topic]??topic),kind:'preference',correction:true}]}
  if(observed.test(plain))return [{...span,key:keyFor('recalled-event:',span.text),kind:'fact'}]
  if(agreement.test(plain))return [{...span,key:keyFor('recalled-agreement:',span.text),kind:'fact'}]
  return []
 })
}
export function acceptsNarrativeProposal(text:string){
 return safeSource(text)&&acceptance.test(normalize(text))
}
function characterDialogue(text:string){
 return text.replace(/\*\*[^*\n]*\*\*|\*[^*\n]*(?:\*|$)/gm,mask)
  .replace(/^([ \t]*)(?:"([^"\n]+)"|\u00ab([^\u00bb\n]+)\u00bb|\u201c([^\u201d\n]+)\u201d)(?=[ \t]*$)/gm,
   (_line,leading:string,straight?:string,angle?:string,curly?:string)=>leading+' '+(straight??angle??curly)+' ')
}
export function characterProposal(text:string):Declaration|undefined{
 if(!safeSource(text))return
 // Exactly one proposal, in the final clause, so a bare acceptance has a single referent.
 // Questions are allowed for proposals only; the extracted span still matches the original.
 const dialogue=characterDialogue(text).trimEnd()
 const withoutQuestion=dialogue.endsWith('?')?dialogue.slice(0,-1).trimEnd():dialogue
 const choices=safeNarrativeSpans(text,withoutQuestion).filter(s=>proposal.test(normalize(s.text)))
 if(choices.length!==1||choices[0].end!==withoutQuestion.length)return
 const span={...choices[0],end:dialogue.length,text:text.slice(choices[0].start,dialogue.length)}
 if(!admissibleMemoryText(span.text)||/\b(?:not|never|no|nunca|no longer|or|o)\b/.test(normalize(span.text)))return
 return {...span,key:keyFor('character-proposal:',span.text),kind:'fact'}
}
export function characterEvent(text:string):Declaration|undefined{
 if(!safeSource(text))return
 const dialogue=characterDialogue(text).trimEnd()
 const matches=safeNarrativeSpans(text,dialogue).filter(span=>observed.test(normalize(span.text)))
 if(matches.length!==1||matches[0].end!==dialogue.length)return
 const span=matches[0]
 return {...span,key:keyFor('character-event:',span.text),kind:'fact'}
}
export function acknowledgesNarrativeEvent(text:string){
 return safeSource(text)&&/^(?:si[, ]+(?:paso|ocurrio|asi fue)|asi fue|eso paso|yes[, ]+(?:that happened|we did)|that happened|we did)[.!]*$/.test(normalize(text))
}
export const characterMemory=(key:string|undefined)=>!!key&&(key.startsWith('character-proposal:')||key.startsWith('character-event:'))
