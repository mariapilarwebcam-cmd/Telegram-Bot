export const NATURAL_BUBBLE_MARKER = '[[bubble]]'
const withoutFencedBlocks=(value:string)=>value.replace(/(?:```|~~~)[\s\S]*?(?:```|~~~|$)/g,'')

export function withoutProviderReasoning(raw:string):string {
  return raw
    .replace(/<\s*(think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)(?:\s[^<>]*)?>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi,'')
    .replace(/^[\s\S]*<\/\s*(?:think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)\s*>/i,'')
    .replace(/(?:<\s*\/?\s*(?:think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)\b[^\n]*|^\s*(?:thinking|reasoning|analysis|thoughts?|pensamientos?|razonamiento)\s*:)[\s\S]*$/gim,'')
}

function cleanDialogue(segment:string, written = false) {
  return withoutFencedBlocks(segment)
    .replace(/\*\*[^*]*\*\*/g,'')
    .replace(/\*[^*]*\*/g,'')
    .replace(/\*[^*\n]*(?:\*|$)/gm,'')
    .split('\n')
    .filter(line=>!/^\s*(?:narrator|narrador|narraci[oó]n|narration|action|acci[oó]n|system|sistema|metadata)\s*:/i.test(line)
      && !/(?:<\s*[!/?a-z]|\x60\x60\x60|\[\[|!\[|\/api\/|^\s*[{}]|^\s*"[^"]+"\s*:|^\s*_[^\n]*_\s*$)/i.test(line)
      && (written || !/^\s*\([^\n]*\)\s*$/.test(line)))
    .join('\n').trim()
}

// Only classify as a stage direction when its wording signals a physical
// beat or private thought. Ordinary inline asides remain part of the text.
function isStageDirection(text:string) {
  const cue=text.trim().normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
  return /^(?:stage direction|narrat(?:or|ion)|action|thought|scene|narrador|narracion|accion|pensamiento|acotacion|gesto)\s*:/u.test(cue)
    || /^(?:con (?:una |la |un )?(?:sonrisa|risa|mirada|ceja|gesto|suspiro)|with (?:a |an |her |his )?(?:(?:warm|gentle|professional|soft|playful) )?(?:smile|grin|laugh|look|sigh|wink)|entre risas|in a whisper|en voz baja)(?:\s|[,.!?]|$)/u.test(cue)
    || /^(?:(?:i|she|he|they|ella|el|yo)\s+)?(?:(?:slowly|gently|softly|slightly|quietly|despacio|suavemente)\s+)?(?:lift(?:s|ing)? (?:an?|her|his|my) eyebrow|rais(?:e[sd]?|ing) (?:an?|her|his|my) eyebrow|(?:levant[oa]|alz[oa]|arque[oa]) (?:una?|la) ceja|smil(?:e[sd]?|ing)|grin(?:s|ning)?|nod(?:s|ding)?|sigh(?:s|ing)?|laugh(?:s|ing)?|chuckl(?:e[sd]?|ing)|lean(?:s|ing)? (?:in|back|closer)|sit(?:s|ting)? (?:beside|next to|down)|stand(?:s|ing)? (?:beside|next to|up)|sonri(?:o|e|endo)|asient[oe]|suspir[oa]|me rio|se rie|me acerco|se acerca|pienso para mi|thinks? to (?:myself|herself|himself))(?:\s|[,.!?]|$)/u.test(cue)
}

function cleanNaturalDialogue(segment:string) {
  return cleanDialogue(segment
    .replace(/(?:^|(?<=[\s,.!?]))_{1,2}[^_\n]+_{1,2}(?=$|[\s,.!?])/g,'')
    .replace(/\((?:[^()]|\([^()]*\))*\)|\uFF08[^\uFF09]*\uFF09|\[[^\[\]\n]*\]/g,aside=>
      isStageDirection(aside.slice(1,-1))?'':aside)
    .replace(/[(\uFF08\[][^)\uFF09\]\n]*$/gm,aside=>isStageDirection(aside.slice(1))?'':aside)
    .replace(/[ \t]+(?=[,.!?])/g,'')
    .replace(/(?<=\S)[ \t]{2,}(?=\S)/g,' '), true)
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

export function naturalBubbles(visible:string):string[] {
  const dialogue=withoutFencedBlocks(visible).trim()
  const unwrapped=unwrapDialogue(dialogue)
  const parts=unwrapped.split(/^\s*\[\[bubble\]\]\s*$/gim).map(part=>{
    const cleaned=cleanNaturalDialogue(part.replace(/\[\[bubble\]\]/gi,' '))
    const message=unwrapped===dialogue?unwrapDialogue(cleaned):cleaned
    return message===cleaned?cleaned:cleanNaturalDialogue(message)
  }).filter(Boolean)
  return parts.length>3?[parts.join('\n\n')]:parts
}

export function validatedBubbles(value:unknown):string[]|undefined {
  if(!Array.isArray(value)||!value.length||value.length>3||
    value.some(part=>typeof part!=='string'||!part.trim()||part!==cleanDialogue(part)))return undefined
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
export function naturalChatHistory<T extends {role:string;content:string;display_bubbles_json?:unknown}>(history:readonly T[]):T[] {
  return history.flatMap(row=>{
    if(row.role==='user')return [row]
    if(row.role!=='assistant')return []
    const bubbles=readDisplayBubbles(row.display_bubbles_json,row.content)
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

export function naturalOpening(template:string,language:'es'|'en') {
  const dialogue=template.replace(/^\s*\*[^*\n]*\*\s*(?:\r?\n|$)/gm,'').trim()
  return naturalBubbles(dialogue).join('\n\n')||(language==='es'?'Hola, qué gusto verte.':'Hey, good to see you.')
}
