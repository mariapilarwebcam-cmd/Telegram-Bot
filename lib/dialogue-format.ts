const withoutFencedBlocks=(value:string)=>value.replace(/(?:```|~~~)[\s\S]*?(?:```|~~~|$)/g,'')

export function withoutProviderReasoning(raw:string):string {
  return raw
    .replace(/<\s*(think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)(?:\s[^<>]*)?>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi,'')
    .replace(/^[\s\S]*<\/\s*(?:think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)\s*>/i,'')
    .replace(/(?:<\s*\/?\s*(?:think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)\b[^\n]*|^\s*(?:thinking|reasoning|analysis|thoughts?|pensamientos?|razonamiento)\s*:)[\s\S]*$/gim,'')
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

const withoutStarDirections=(text:string)=>text
  .replace(/\*\*[^*]*\*\*/g,'')
  .replace(/\*[^*]*\*/g,'')
  .replace(/\*[^*\n]*(?:\*|$)/gm,'')

export function cleanDialogue(segment:string, written = false, phoneChat = false) {
  const unfenced=withoutFencedBlocks(segment)
  return (phoneChat?unfenced:withoutStarDirections(unfenced))
    .split('\n')
    .filter(line=>!/^\s*(?:narrator|narrador|narraci[oó]n|narration|action|acci[oó]n|system|sistema|metadata)\s*:/i.test(line)
      && !/(?:<\s*[!/?a-z]|\x60\x60\x60|\[\[|!\[|\/api\/|^\s*[{}]|^\s*"[^"]+"\s*:|^\s*_[^\n]*_\s*$)/i.test(line)
      && (written || !/^\s*\([^\n]*\)\s*$/.test(line)))
    .join('\n').trim()
}

// Only classify as a stage direction when its wording signals a physical
// beat or private thought. Ordinary inline asides remain part of the text.
export function isStageDirection(text:string) {
  const cue=text.trim().normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
  return /^(?:stage direction|narrat(?:or|ion)|action|thought|scene|narrador|narracion|accion|pensamiento|acotacion|gesto)\s*:/u.test(cue)
    || /^(?:con (?:una |la |un )?(?:sonrisa|risa|mirada|ceja|gesto|suspiro)|with (?:a |an |her |his )?(?:(?:warm|gentle|professional|soft|playful) )?(?:smile|grin|laugh|look|sigh|wink)|entre risas|in a whisper|en voz baja)(?:\s|[,.!?]|$)/u.test(cue)
    || /^(?:(?:i|she|he|they|ella|el|yo)\s+)?(?:(?:slowly|gently|softly|slightly|quietly|despacio|suavemente)\s+)?(?:lift(?:s|ing)? (?:an?|her|his|my) eyebrow|rais(?:e[sd]?|ing) (?:an?|her|his|my) eyebrow|(?:levant[oa]|alz[oa]|arque[oa]) (?:una?|la) ceja|smil(?:e[sd]?|ing)|grin(?:s|ning)?|nod(?:s|ding)?|sigh(?:s|ing)?|laugh(?:s|ing)?|chuckl(?:e[sd]?|ing)|lean(?:s|ing)? (?:in|back|closer)|sit(?:s|ting)? (?:beside|next to|down)|stand(?:s|ing)? (?:beside|next to|up)|sonri(?:o|e|endo)|asient[oe]|suspir[oa]|me rio|se rie|me acerco|se acerca|pienso para mi|thinks? to (?:myself|herself|himself))(?:\s|[,.!?]|$)/u.test(cue)
}

export const naturalAsides = /\((?:[^()]|\([^()]*\))*\)|\uFF08[^\uFF09]*\uFF09|\[[^\[\]\n]*\]/g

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

export function cleanUnnarratedDialogue(segment:string, asides=naturalAsides, isDirection=isStageDirection, phoneChat=false) {
  return cleanDialogue(segment
    .replace(/(?:^|(?<=[\s,.!?]))_{1,2}[^_\n]+_{1,2}(?=$|[\s,.!?])/g,'')
    .replace(asides,span=>
      /^[([\uFF08]/u.test(span)&&isDirection(span.slice(1,-1))?'':span)
    .replace(/[(\uFF08\[][^)\uFF09\]\n]*$/gm,aside=>isDirection(aside.slice(1))?'':aside)
    .replace(/[ \t]+(?=[,.!?])/g,'')
    .replace(/(?<=\S)[ \t]{2,}(?=\S)/g,' '), true,phoneChat)
}

export function dialogueParts(visible:string,clean=cleanUnnarratedDialogue,strip=withoutStarDirections) {
  const dialogue=strip(withoutFencedBlocks(visible)).trim()
  const unwrapped=unwrapDialogue(dialogue)
  return unwrapped.split(/\s*\[\[bubble\]\]\s*/gi).map(part=>{
    const cleaned=clean(part)
    const message=unwrapped===dialogue?unwrapDialogue(cleaned):cleaned
    return message===cleaned?cleaned:clean(message)
  }).filter(Boolean)
}

const emojiSequence=String.raw`(?:\p{RGI_Emoji}|\p{Emoji_Presentation}|[#*0-9]\u20e3)(?:\u200d(?:\p{RGI_Emoji}|\p{Emoji_Presentation}))*`
// Match empty action wrappers too, without touching balanced prose or dialogue.
let visibleEmoji:RegExp|undefined

// Keep a complete leading beat when the provider or the visible cap interrupts a reply.
function completeImmersivePrefix(text:string,maximum:number,interrupted:boolean){
 let units=0,complete=0
 let action='',quote=''
 const closing:Readonly<Record<string,string>>={'"':'"','\u00ab':'\u00bb','\u201c':'\u201d'}
 for(const match of text.matchAll(/\*+|[\s\S]/gu)){
  const token=match[0],start=match.index!,end=start+token.length
  units+=[...token].length
  if(units>maximum)return text.slice(0,complete).trimEnd()
  if(action){
   if(token===action){action='';complete=end}
   continue
  }
  if(quote){
   if(token===quote){quote='';complete=end}
   continue
  }
  if(token==='*'||token==='**'){action=token;continue}
  if(closing[token]){quote=closing[token];continue}
  if(/[.!?\u2026]/u.test(token)&&(!text[end]||/[\s"'\u00bb\u201d*]/u.test(text[end])))complete=end
  if(token==='\n'&&text[end]==='\n')complete=end
 }
 if(interrupted||action||quote)return text.slice(0,complete).trimEnd()
 return text
}

export function presentImmersiveReply(original:string,maximum=Infinity,interrupted=false){
 const edits:{start:number;end:number;replacement:string}[]=[]
 // Kept lazy because historical presentation also imports this module in older WebViews.
 visibleEmoji??=new RegExp('(?<!\\*)\\*[ \\t]*(?:'+emojiSequence+'[ \\t]*)+\\*(?!\\*)|'+emojiSequence,'gv')
 for(const match of original.matchAll(visibleEmoji)){
  let start=match.index!
  const end=start+match[0].length
  const prefix=original.slice(edits.at(-1)?.end??0,start)
  const following=original.slice(end)
  const joinsWords=/[\p{L}\p{N}]$/u.test(prefix)&&/^[\p{L}\p{N}]/u.test(following)
  if(/^(?:[ \t,.;!?]|$)/.test(following))start-=prefix.match(/[ \t]+$/)?.[0].length??0
  edits.push({start,end,replacement:joinsWords?' ':''})
 }
 let content='',cursor=0
 for(const edit of edits){content+=original.slice(cursor,edit.start)+edit.replacement;cursor=edit.end}
 content+=original.slice(cursor)
 const leading=content.length-content.trimStart().length
 const trimmed=content.trim()
 const nonEmpty=edits.length&&!/[\p{L}\p{N}\p{S}]/u.test(trimmed.replace(/\*/g,''))?'':trimmed
 const text=completeImmersivePrefix(nonEmpty,maximum,interrupted)
 return {text,mapSpan<T extends {start:number;end:number}>(span:T):T|undefined{
  const {start,end}=span
  if(start<0||end>original.length||end<=start||edits.some(edit=>start<edit.end&&end>edit.start))return
  const removedBefore=edits.filter(edit=>edit.end<=start).reduce((sum,edit)=>sum+edit.end-edit.start-edit.replacement.length,0)
  const first=start-removedBefore-leading,last=first+end-start
  if(first<0||last>text.length||text.slice(first,last)!==original.slice(start,end))return
  return {...span,start:first,end:last}
 }}
}
