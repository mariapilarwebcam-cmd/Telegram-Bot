export const NATURAL_BUBBLE_MARKER = '[[bubble]]'
const withoutFencedBlocks=(value:string)=>value.replace(/(?:```|~~~)[\s\S]*?(?:```|~~~|$)/g,'')

export function withoutProviderReasoning(raw:string):string {
  return raw
    .replace(/<\s*(think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)(?:\s[^<>]*)?>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi,'')
    .replace(/^[\s\S]*<\/\s*(?:think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)\s*>/i,'')
    .replace(/(?:<\s*\/?\s*(?:think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)\b[^\n]*|^\s*(?:thinking|reasoning|analysis|thoughts?|pensamientos?|razonamiento)\s*:)[\s\S]*$/gim,'')
}

const withoutStarDirections=(text:string)=>text
  .replace(/\*\*[^*]*\*\*/g,'')
  .replace(/\*[^*]*\*/g,'')
  .replace(/\*[^*\n]*(?:\*|$)/gm,'')

function cleanDialogue(segment:string, written = false, phoneChat = false) {
  const unfenced=withoutFencedBlocks(segment)
  return (phoneChat?unfenced:withoutStarDirections(unfenced))
    .split('\n')
    .filter(line=>!/^\s*(?:narrator|narrador|narraci[oó]n|narration|action|acci[oó]n|system|sistema|metadata)\s*:/i.test(line)
      && !/(?:<\s*[!/?a-z]|\x60\x60\x60|\[\[|!\[|\/api\/|^\s*[{}]|^\s*"[^"]+"\s*:|^\s*_[^\n]*_\s*$)/i.test(line)
      && (written || !/^\s*\([^\n]*\)\s*$/.test(line)))
    .join('\n').trim()
}

function withoutPhoneStarDirections(text:string) {
  const control=/^(?:stage direction|narrat(?:or|ion)|action|thought|scene|narrador|narracion|accion|pensamiento|acotacion|gesto)\s*:/u
  const gesture=/^(?:(?:i|she|he|they|yo|ella|el)\s+)?(?:(?:slowly|gently|softly|quietly|despacio|suavemente)\s+)?(?:smiles?|grins?|nods?|sighs?|laughs?|laughter|chuckles?|waves?|winks?|risas|sonri[oe]|asient[oe]|suspir[oa]|me rio|se rie)(?:\s+(?:softly|quietly|nervously|out loud|en voz baja|nerviosamente|despacio))?[.!…]*$/u
  const movement=/^(?:con (?:una |la |un )?(?:sonrisa|risa|mirada|gesto|suspiro)|with (?:a |an |her |his )?(?:smile|grin|laugh|sigh|wink)|(?:i |she |he )?(?:rais(?:e|es) (?:an?|her|his|my) eyebrow|(?:wave|smile|nod)s? (?:at|to) you|hugs? you|takes? your hand|takes? a deep breath|leans? (?:in|closer|back)|sits? (?:beside|next to) you)|(?:yo )?(?:levanto una ceja|se ajusta (?:la|el) \p{L}+|me acomodo en la silla|me acerco|te abrazo|te tomo de la mano))(?:\s|[,.!?…]|$)/u
  return text.replace(/\*\*((?:[^*\r\n]|\*(?=\uFE0F?\u20E3))+)\*\*|\*(?!\uFE0F?\u20E3)((?:[^*\r\n]|\*(?=\uFE0F?\u20E3))+)\*(?!\uFE0F?\u20E3)|\*{1,2}(?!\uFE0F?\u20E3)(\S(?:[^*\r\n]|\*(?=\uFE0F?\u20E3))*)(?=\r?$)/gmu,(_match,bold,italic,open)=>{
    const content:string=bold??italic??open
    const cue=content.trim().normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
    return control.test(cue)||gesture.test(cue)||movement.test(cue)?'':content
  })
}

// Only classify as a stage direction when its wording signals a physical
// beat or private thought. Ordinary inline asides remain part of the text.
function isStageDirection(text:string) {
  const cue=text.trim().normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
  return /^(?:stage direction|narrat(?:or|ion)|action|thought|scene|narrador|narracion|accion|pensamiento|acotacion|gesto)\s*:/u.test(cue)
    || /^(?:con (?:una |la |un )?(?:sonrisa|risa|mirada|ceja|gesto|suspiro)|with (?:a |an |her |his )?(?:(?:warm|gentle|professional|soft|playful) )?(?:smile|grin|laugh|look|sigh|wink)|entre risas|in a whisper|en voz baja)(?:\s|[,.!?]|$)/u.test(cue)
    || /^(?:(?:i|she|he|they|ella|el|yo)\s+)?(?:(?:slowly|gently|softly|slightly|quietly|despacio|suavemente)\s+)?(?:lift(?:s|ing)? (?:an?|her|his|my) eyebrow|rais(?:e[sd]?|ing) (?:an?|her|his|my) eyebrow|(?:levant[oa]|alz[oa]|arque[oa]) (?:una?|la) ceja|smil(?:e[sd]?|ing)|grin(?:s|ning)?|nod(?:s|ding)?|sigh(?:s|ing)?|laugh(?:s|ing)?|chuckl(?:e[sd]?|ing)|lean(?:s|ing)? (?:in|back|closer)|sit(?:s|ting)? (?:beside|next to|down)|stand(?:s|ing)? (?:beside|next to|up)|sonri(?:o|e|endo)|asient[oe]|suspir[oa]|me rio|se rie|me acerco|se acerca|pienso para mi|thinks? to (?:myself|herself|himself))(?:\s|[,.!?]|$)/u.test(cue)
}

const naturalAsides = /\((?:[^()]|\([^()]*\))*\)|\uFF08[^\uFF09]*\uFF09|\[[^\[\]\n]*\]/g
const phoneAsides = new RegExp(
  String.raw`"[^"\r\n]*"|“[^”\r\n]*”|«[^»\r\n]*»|(?<![\p{L}\p{N}])'[^'\r\n]*'|` + naturalAsides.source,
  'gu',
)

function cleanNaturalDialogue(segment:string,phoneChat:boolean) {
  const isDirection = (aside: string) => {
    const cue = aside.trim()
    if (phoneChat && /^(?:risas|laughs|laughter)\b/i.test(cue)) {
      return /^(?:risas(?: (?:suaves|nerviosas|contenidas))?|laughs(?: (?:softly|nervously|quietly|out loud))?|laughter)[.!…]*$/iu.test(cue)
    }
    return isStageDirection(aside)
  }
  return cleanDialogue(segment
    .replace(/(?:^|(?<=[\s,.!?]))_{1,2}[^_\n]+_{1,2}(?=$|[\s,.!?])/g,'')
    .replace(phoneChat?phoneAsides:naturalAsides,span=>
      /^[([\uFF08]/u.test(span)&&isDirection(span.slice(1,-1))?'':span)
    .replace(/[(\uFF08\[][^)\uFF09\]\n]*$/gm,aside=>isDirection(aside.slice(1))?'':aside)
    .replace(/[ \t]+(?=[,.!?])/g,'')
    .replace(/(?<=\S)[ \t]{2,}(?=\S)/g,' '), true,phoneChat)
}

const dialogueQuotes:Record<string,string>={'"':'"',"'":"'","“":"”","‘":"’","«":"»"}

function unwrapDialogue(text:string) {
  const opening=text[0]
  const closing=dialogueQuotes[opening]
  const last=text.length-1
  if(!closing||last<1||text[last]!==closing)return text

  let depth=1
  // Stop at the first closing pair so separate quotations keep their own marks.
  for(let index=1;index<=last;index++){
    const char=text[index]
    const before=text[index-1]
    const after=text[index+1]
    if(index<last&&char===opening&&
      (opening!==closing||(/[\s([{<—–]/u.test(before)&&!/\s/u.test(after))))depth++
    else if(char===closing&&(index===last||/[\s.,!?;:)\]}>…—–]/u.test(after)))depth--
    if(depth===0)return index===last?text.slice(1,last).trim():text
  }
  return text
}

function limitBubbleText(bubbles:string[],maxChars:number) {
  const selected:string[]=[]
  let remaining=maxChars
  for(const bubble of bubbles){
    if(selected.length)remaining-=2
    if(remaining<=0)break
    if(bubble.length<=remaining){
      selected.push(bubble)
      remaining-=bubble.length
      continue
    }

    const sentences=new Intl.Segmenter(undefined,{granularity:'sentence'}).segment(bubble)
    let end=0
    for(const {index,segment} of sentences){
      if(index+segment.trimEnd().length>remaining)break
      end=index+segment.trimEnd().length
    }
    if(end>0)selected.push(bubble.slice(0,end))
    else if(!selected.length){
      // Long first sentences still get a readable prefix. Never split a grapheme.
      const graphemes=new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(bubble)
      for(const {index,segment} of graphemes){
        if(index+segment.length>remaining)break
        end=index+segment.length
      }
      const prefix=bubble.slice(0,end).trimEnd()
      const cutsWord=/[\p{L}\p{M}\p{N}]$/u.test(bubble.slice(0,end))
        && /^[\p{L}\p{M}\p{N}]/u.test(bubble.slice(end))
      const lastWord=cutsWord?prefix.search(/\s+\S+$/u):-1
      if(prefix)selected.push(lastWord>0?prefix.slice(0,lastWord):prefix)
    }
    break
  }
  return selected
}

export function naturalBubbles(visible:string,maxChars?:number,phoneChat=false):string[] {
  const dialogue=(phoneChat?withoutPhoneStarDirections:withoutStarDirections)(withoutFencedBlocks(visible)).trim()
  const unwrapped=unwrapDialogue(dialogue)
  const parts=unwrapped.split(/\s*\[\[bubble\]\]\s*/gi).map(part=>{
    const cleaned=cleanNaturalDialogue(part,phoneChat)
    const message=unwrapped===dialogue?unwrapDialogue(cleaned):cleaned
    return message===cleaned?cleaned:cleanNaturalDialogue(message,phoneChat)
  }).filter(Boolean)
  const bubbles=parts.length>3?[...parts.slice(0,2),parts.slice(2).join('\n\n')]:parts
  return maxChars===undefined?bubbles:limitBubbleText(bubbles,maxChars)
}

const briefReaction=/^(?:claro|genial|perfecto|vale|de acuerdo|mejor todav[ií]a|qu[eé] bien|qu[eé] bueno|ja(?:ja)+(?:,\s*qu[eé] bueno)?|sure|okay|ok|nice|great|of course|got it|fair enough|sounds good|ha(?:ha)+(?:,\s*nice)?)[.!]+$/iu
const newTopic=/^(?:por cierto|a prop[oó]sito|cambiando de tema|by the way|on another note|speaking of something else)(?=[\s,:])/iu
const continuation=/^(?:y|o|pero|porque|aunque|como|sino|que|entonces|and|or|but|because|although|like|that|which|then)(?=[\s,:])/iu

const sentenceSegmenters:Partial<Record<'es'|'en',Intl.Segmenter>>={}

/** Presentation only. Keep stored text, evidence offsets and explicit bubbles intact. */
export function presentNaturalBubbles(bubbles: readonly string[],language:'es'|'en',legacyReactions=true):readonly string[] {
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

/**
 * Natural chat sees written messages. Legacy assistant rows may contain
 * scene prose. Preserve unmarked dialogue and remove identifiable stage beats.
 * The returned rows retain IDs for D/F/V evidence and never change storage.
 */
export function naturalChatHistory<T extends {role:string;content:string;display_bubbles_json?:unknown;final_bubbles?:number|null}>(history:readonly T[]):T[] {
  return history.flatMap(row=>{
    if(row.role==='user')return [row]
    if(row.role!=='assistant')return []
    const bubbles=readDisplayBubbles(row.display_bubbles_json,row.content)
    if(bubbles&&row.final_bubbles===1)return [{...row,content:bubbles.join('\n\n')}]
    const dialogue=bubbles?.join('\n\n')??cleanDialogue(withoutProviderReasoning(row.content))
      .split('\n')
      .map(line=>line.trim())
      .flatMap(line=>{
        if(/^—\s*/u.test(line))return [line.replace(/^—\s*/u,'')]
        return isStageDirection(line)||/^(?:the room|la habitaci[oó]n|el ambiente|the scene)\b/i.test(line)?[]:[line]
      }).join('\n\n')
    const content=dialogue.split(/\n{2,}/u).flatMap(part=>naturalBubbles(part)).join('\n\n')
    return content?[{...row,content}]:[]
  })
}

// Only machine-shaped markup. Fictitious thoughts, stage directions and prose
// never go through the natural-dialogue filter in immersive mode.
export function withoutImmersiveProviderArtifacts(raw:string) {
  return raw
    .replace(/<\s*(think(?:ing)?|reasoning(?:_content|_details)?|analysis(?:_content)?|chain_of_thought|provider_metadata|tool_calls)(?:\s[^<>]*)?>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi,'')
    .replace(/^[\s\S]*<\/\s*(?:think(?:ing)?|reasoning(?:_content|_details)?|analysis(?:_content)?|chain_of_thought|provider_metadata|tool_calls)\s*>/i,'')
    .replace(/```json\s*\{\s*"(?:reasoning_(?:content|details)|analysis_content|provider_metadata|tool_calls)"\s*:[\s\S]*?(?:```|$)/gi,'')
    .replace(/(?:^|\n)\s*\{\s*"(?:reasoning_(?:content|details)|analysis_content|provider_metadata|tool_calls)"\s*:[\s\S]*$/i,'')
}
