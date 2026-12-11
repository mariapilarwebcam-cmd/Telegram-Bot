export const NATURAL_BUBBLE_MARKER = '[[bubble]]'
const withoutFencedBlocks=(value:string)=>value.replace(/(?:```|~~~)[\s\S]*?(?:```|~~~|$)/g,'')

export function withoutProviderReasoning(raw:string):string {
  return raw
    .replace(/<\s*(think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)(?:\s[^<>]*)?>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi,'')
    .replace(/^[\s\S]*<\/\s*(?:think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)\s*>/i,'')
    .replace(/(?:<\s*\/?\s*(?:think(?:ing)?|reasoning|analysis|thoughts?|pensamientos?)\b[^\n]*|^\s*(?:thinking|reasoning|analysis|thoughts?|pensamientos?|razonamiento)\s*:)[\s\S]*$/gim,'')
}

function cleanDialogue(segment:string) {
  return withoutFencedBlocks(segment)
    .replace(/\*\*[^*]*\*\*/g,'')
    .replace(/\*[^*]*\*/g,'')
    .replace(/\*[^*\n]*(?:\*|$)/gm,'')
    .split('\n')
    .filter(line=>!/^\s*(?:narrator|narrador|narraci[oó]n|narration|action|acci[oó]n|system|sistema|metadata)\s*:/i.test(line)
      && !/(?:<\s*[!/?a-z]|\x60\x60\x60|\[\[|!\[|\/api\/|^\s*[{}]|^\s*"[^"]+"\s*:|^\s*(?:_|\()[^\n]*(?:_|\))\s*$)/i.test(line))
    .join('\n').trim()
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
    const cleaned=cleanDialogue(part.replace(/\[\[bubble\]\]/gi,' '))
    const message=unwrapped===dialogue?unwrapDialogue(cleaned):cleaned
    return message===cleaned?cleaned:cleanDialogue(message)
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
