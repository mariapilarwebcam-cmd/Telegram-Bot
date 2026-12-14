import {createHash} from 'node:crypto'
import {naturalBubbles, presentNaturalBubbles, readDisplayBubbles} from './natural-chat'

type Language = 'es' | 'en'
type RhythmPreference = {emoji: 0|1|2; bubbles: 1|2|3}

export function phoneRhythmPreference(operationId: string): RhythmPreference {
  const draw = (purpose: string) => createHash('sha256').update('phone-rhythm-v1:'+purpose+':'+operationId)
    .digest().readUInt32BE(0)/0x100000000
  const emoji=draw('emoji'), bubbles=draw('bubbles')
  return {emoji:emoji<0.75?0:emoji<0.98?1:2,bubbles:bubbles<0.45?1:bubbles<0.85?2:3}
}

export function phoneRhythmInstruction(preference: RhythmPreference, language: Language) {
  const {emoji,bubbles}=preference
  return language==='es'
    ? '\n'+(emoji===0?'Prefiere texto solo, salvo si el emoji aporta sentido.':'Si encaja, hasta '+emoji+' emoji(s) de adorno.')+
      (bubbles===1?' Agrupa una misma idea.':' Considera '+bubbles+' mensajes solo si hay ideas separadas.')
    : '\n'+(emoji===0?'Prefer plain text unless an emoji adds meaning.':'If it fits, up to '+emoji+' decorative emoji.')+
      (bubbles===1?' Keep one thought together.':' Consider '+bubbles+' messages only for separate thoughts.')
}

const sentenceReaders: Partial<Record<Language,Intl.Segmenter>> = {}

// Replace the characters of inner quotations with spaces, preserving UTF-16 indices.
const innerQuotes = /«[^»\r\n]*»|“[^”\r\n]*”|"[^"\r\n]*"|(?<![\p{L}\p{N}])(?:‘[^\r\n]*?’|'[^\r\n]*?')(?=$|[\s.,!?;:)\]])/gu
const distantOrFigurative = /\b(?:in (?:a|the|your|that|this) (?:photo|picture|video|dream)|on (?:my|the|your) screen|in spirit|in my dreams?|from afar|virtually|figuratively|on this|through this|tomorrow|en (?:(?:la|tu|esa|esta) )?(?:foto|imagen|pantalla|videollamada)|en espiritu|a la distancia|desde lejos|virtualmente|figuradamente|manana|en (?:mis suenos|mi imaginacion|esto|esta lucha)|como si|as if)\b/u

const physicalPresence = [
  /^i (?:can )?see you (?:smiling|standing|sitting) (?:right )?(?:beside|next to|in front of) me\b/u,
  /^(?:yo )?(?:te veo|puedo verte) (?:sonreir|reir|mirarme|caminar)(?: (?:justo )?(?:a mi lado|junto a mi|frente a mi))?\b/u,
  /^(?:yo )?estoy (?:sentad[oa]|parad[oa]|de pie) (?:justo )?(?:a tu lado|junto a ti|frente a ti)\b/u,
  /^(?:i(?: am|'m) (?:right )?(?:here (?:beside|next to|in front of) you|beside you|next to you|in front of you|by your side)|you(?: are|'re) (?:right )?(?:here (?:beside|next to|in front of) me|beside me|next to me|in front of me)|we(?: are|'re) (?:both )?in the same room)\b/u,
  /^(?:i (?:sit|stand|lean|move|step) (?:down |right |closer )?(?:beside you|next to you|in front of you|toward you)|i(?: am|'m) (?:sitting|standing|leaning) (?:right )?(?:beside you|next to you|in front of you))\b/u,
  /^(?:i (?:hold|take|squeeze|touch|stroke) your (?:hand|arm|face|hair|shoulder)|i(?: am|'m) (?:holding|taking|squeezing|touching|stroking) your (?:hand|arm|face|hair|shoulder)|i (?:hug|kiss) you|i(?: am|'m) (?:hugging|kissing) you|i (?:look|am looking) into your eyes)\b/u,
  /^(?:i (?:can )?see you (?:right )?(?:here|beside me|next to me|in front of me|smiling at me|looking at me)|i (?:can )?feel (?:your touch|your hand (?:in|on) mine))\b/u,
  /^(?:(?:yo )?(?:estoy|estamos|seguimos) en la misma habitacion|(?:yo )?(?:estoy|sigo) (?:a tu lado|junto a ti|frente a ti)|(?:tu )?estas (?:a mi lado|junto a mi|frente a mi))\b/u,
  /^(?:(?:yo )?me (?:siento|pongo|acerco|inclino) (?:justo )?(?:a tu lado|junto a ti|frente a ti|hacia ti)|(?:yo )?te (?:abrazo|beso|toco|acaricio|miro a los ojos)|(?:yo )?te (?:tomo|agarro|aprieto) (?:de )?la mano|(?:yo )?(?:tomo|sostengo|aprieto|acaricio|toco) tu (?:mano|brazo|rostro|pelo|hombro))\b/u,
  /^(?:te veo (?:justo )?(?:aqui|frente a mi|a mi lado|junto a mi|sonriendome|mirandome)|siento tu (?:contacto|mano (?:en|sobre) la mia))\b/u,
] as const

function withoutPhysicalPresence(bubble: string, language: Language): string {
  const reader = sentenceReaders[language] ??= new Intl.Segmenter(language,{granularity:'sentence'})
  const unquoted = bubble.replace(innerQuotes,quote=>' '.repeat(quote.length))
  return [...reader.segment(bubble)].filter(({index,segment})=>{
    const cue = unquoted.slice(index,index+segment.length)
      .normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replaceAll('’',"'")
      .trim().replace(/^[¿¡([—-]\s*/u,'')
    if (distantOrFigurative.test(cue)) return true
    return !physicalPresence.some(claim=>claim.test(cue))
  }).map(({segment})=>segment).join('').trim()
}

const greetingOrAcknowledgment = /^(?:[¡!])?(?:(?:uf+|oh|ah|wow|vaya)[,!]\s*)?(?:hola|buenas|hi|hello|hey|buena pregunta|good question)[.!¡]+$/iu

function hasProtectedSpan(text: string, allowInlineTitles: boolean): boolean {
  // A short inline title does not obscure sentence boundaries outside it.
  const outsideTitles = allowInlineTitles
    ? text.replace(/"[^".?!:\r\n]+"|“[^”.?!:\r\n]+”|«[^».?!:\r\n]+»/gu,'')
    : text
  return /["“”‘«»()[\]`]|(?:^|[^\p{L}\p{M}\p{N}])'(?=\S)/u.test(outsideTitles)
}

function splitPhoneIntents(bubble: string, language: Language, allowInlineTitles: boolean, legacyReactions: boolean, limit=3): string[] {
  // Leave dialogue with embedded quotes, asides or manual line breaks grouped.
  if (hasProtectedSpan(bubble,allowInlineTitles) || /[\r\n]/.test(bubble)) return [bubble]
  const reader = sentenceReaders[language] ??= new Intl.Segmenter(language,{granularity:'sentence'})
  const sentences = [...reader.segment(bubble)]
  const topicGroups = presentNaturalBubbles([bubble],language,legacyReactions)
  const topicStarts = new Set<number>()
  let end = 0
  for (const group of topicGroups.slice(0,-1)) {
    end += group.length
    topicStarts.add(end)
  }

  const parts: string[] = []
  let start = 0
  for (let i = 1; i < sentences.length && parts.length < limit-1; i++) {
    const {index} = sentences[i]
    const standaloneOpening = legacyReactions && i === 1 && greetingOrAcknowledgment.test(sentences[0].segment.trim())
    if (!topicStarts.has(index) && !standaloneOpening) continue
    parts.push(bubble.slice(start,index).trim())
    start = index
  }
  return [...parts,bubble.slice(start).trim()]
}

function splitPhoneParagraphs(bubbles: string[], allowInlineTitles: boolean, limit=3): string[] {
  let remaining = Math.max(0,limit-bubbles.length)
  return bubbles.flatMap(bubble => {
    // Keep quoted passages, asides and formatted blocks together.
    if (!remaining || hasProtectedSpan(bubble,allowInlineTitles) ||
      /^(?:[ \t]+|>|[-+*]\s|\d+[.)]\s)/m.test(bubble)) return [bubble]
    const paragraphs = bubble.split(/(?<=\S)\n\n(?=\S)/u)
    if (paragraphs.length < 2) return [bubble]
    const boundaries = Math.min(remaining, paragraphs.length - 1)
    remaining -= boundaries
    return [...paragraphs.slice(0, boundaries), paragraphs.slice(boundaries).join('\n\n')]
  })
}

// Limit agreement repair to an explicit second-person predicate with an
// unambiguous adjective. Quoted speech and nominal phrases keep their wording.
const directSpanishAddress = new RegExp(innerQuotes.source+String.raw`|\b(?:(el|la)(\s+)(complicad|cansad|preocupad|equivocad|nervios|confundid|molest)([oa])(?=\s+eres\s+t[úu](?![\p{L}\p{N}_]))|((?:eres|estás)\s+(?:muy\s+)?)(complicad|cansad|preocupad|equivocad|nervios|confundid|molest)([oa])(?![\p{L}\p{N}_]))`,'giu')

function agreeWithSpanishAddressee(text: string, userGender?: string | null): string {
  if (userGender !== 'male' && userGender !== 'female') return text
  const ending = userGender === 'male' ? 'o' : 'a'
  const article = userGender === 'male' ? 'el' : 'la'
  return text.replace(directSpanishAddress,(match,determiner,space,fronted,frontedEnding,predicate,adjective,predicateEnding)=>{
    const matchCase = (value: string, original: string) =>
      original === original.toUpperCase() ? value.toUpperCase()
        : original[0] === original[0].toUpperCase() ? value[0].toUpperCase()+value.slice(1) : value
    if (determiner) return matchCase(article,determiner)+space+fronted+matchCase(ending,frontedEnding)
    if (predicate) return predicate+adjective+matchCase(ending,predicateEnding)
    return match
  })
}

/** New natural replies only. Keep explicit groups and separate clear changes of intent. */
export function remoteChatBubbles(visible: string, maxChars?: number, language: Language = 'en', userGender?: string | null, legacyReactions = false, preference?: RhythmPreference): string[] {
  const written = naturalBubbles(visible,undefined,true).map(bubble=>withoutPhysicalPresence(bubble,language)).filter(Boolean)
  const dialogue = language === 'es' && userGender ? written.map(bubble=>agreeWithSpanishAddressee(bubble,userGender)) : written
  const bounded = maxChars !== undefined && dialogue.join('\n\n').length > maxChars
    ? naturalBubbles(dialogue.join('\n[[bubble]]\n'),maxChars,true)
    : dialogue
  const preferred = preference ? trimDecorativeEmoji(bounded,preference.emoji) : bounded
  // New replies have a visible budget. Keep the quoted groups of history unchanged.
  const allowInlineTitles = maxChars !== undefined
  const limit=Math.max(preferred.length,preference?.bubbles??3)
  const paragraphs = splitPhoneParagraphs(preferred,allowInlineTitles,limit)
  if (paragraphs.length !== 1) return paragraphs.map(bubble=>bubble.trim()).filter(Boolean)
  const grouped = splitPhoneIntents(preferred[0],language,allowInlineTitles,legacyReactions,limit)
  // Optional formatting cannot consume the remaining budget of the message.
  const selected = maxChars === undefined || grouped.join('\n\n').length <= maxChars ? grouped : preferred
  return selected.map(bubble=>bubble.trim()).filter(Boolean)
}

const visibleEmoji = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|[0-9#*]\uFE0F?\u20E3|[❤☺☹]/u
const emojiGraphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const graphemes = (text: string) => [...emojiGraphemes.segment(text)]
const writtenLaughter=/(?:^|[\s,])(?:ja){2,}[.!]?$|(?:^|[\s,])(?:(?:ha){2,}|lol|lmao)[.!]?$/iu
const writtenJoy=/^[¡!]*(?:me alegra|que alegria|so glad|i'm glad|i am glad)[.!¡!]*$/iu
function trimDecorativeEmoji(bubbles: string[], target: number): string[] {
  let excess=bubbles.flatMap(graphemes).filter(({segment})=>visibleEmoji.test(segment)).length-target
  return bubbles.map(bubble=>{
    if(excess<=0||hasProtectedSpan(bubble,false))return bubble
    const parts=graphemes(bubble)
    let end=bubble.length
    for(let i=parts.length-1;i>=0&&excess>0;i--){
      const {segment,index}=parts[i]
      if(!visibleEmoji.test(segment))break
      const before=bubble.slice(0,index).trimEnd()
      if(!/[\p{L}\p{N}]/u.test(before))break
      // Only faces that duplicate a literal laugh or an explicit expression of joy.
      const words=before.replace(/(?:\s*[😂🤣😊😄]\s*)+$/u,'').trimEnd()
      const literalLaugh=/^[😂🤣]$/u.test(segment)&&writtenLaughter.test(words)
      const literalJoy=/^[😊😄]$/u.test(segment)&&writtenJoy.test(words.normalize('NFD').replace(/\p{M}/gu,''))
      if(!literalLaugh&&!literalJoy)break
      end=before.length
      excess--
      while(i>0&&!parts[i-1].segment.trim())i--
    }
    return bubble.slice(0,end)
  })
}

const workTopic=/\b(?:trabaj\w*|guardias?|turnos?|uniformes?|hospital\w*|pacientes?|oficin\w*|despach\w*|consultori\w*|profesi\w*|work\w*|shifts?|uniforms?|hospitals?|patients?|office\w*|jobs?|careers?|professions?)\b/iu

function recurringDetails(replies: readonly {content:string}[], input: string): boolean {
  const words = (text: string) => text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().match(/\p{L}{4,}/gu) ?? []
  const current = new Set(words(input))
  const previous = new Set<string>()
  for (const reply of replies) {
    const content = words(reply.content)
    const phrases = new Set<string>()
    for (let i=1; i<content.length; i++) {
      const first = content[i-1], second = content[i]
      if (first === second || current.has(first) || current.has(second)) continue
      const pair = first+' '+second
      if (previous.has(pair)) return true
      phrases.add(pair)
    }
    for (const pair of phrases) previous.add(pair)
  }
  return false
}

export function recentPhoneRhythm(
  history: readonly {role:string;content:string}[],
  language: Language,
  input = '',
  authorizedHistory: readonly {role:string;content:string;display_bubbles_json?:unknown}[] = history,
): string {
  const replies = history.filter(turn=>turn.role==='assistant').slice(-3)
  const recentEmoji = authorizedHistory.filter(turn=>turn.role==='assistant').slice(-3).map(turn=>{
    const dialogue = readDisplayBubbles(turn.display_bubbles_json,turn.content)?.join('\n\n') ?? turn.content
    return [...emojiGraphemes.segment(dialogue)].map(({segment})=>segment).filter(segment=>visibleEmoji.test(segment))
  })
  const reminders: string[] = []
  const used = recentEmoji.flat()
  if (recentEmoji.filter(emoji=>emoji.length).length >= 2 || new Set(used).size < used.length) {
    reminders.push(language === 'es'
      ? 'Ya usaste emojis varias veces. Evita repetirlos por costumbre; úsalos si aportan al mensaje.'
      : 'You used emoji repeatedly. Avoid repeating them out of habit; use them when they add meaning.')
  } else if (recentEmoji.at(-1)?.length) {
    reminders.push(language === 'es'
      ? 'Tu último mensaje usó emoji. No lo repitas por inercia.'
      : 'Your last message used emoji. Don’t repeat it out of habit.')
  }
  if (recurringDetails(replies,input)) reminders.push(language === 'es'
    ? 'Ya repetiste detalles. Sigue el tema actual sin volver a ellos por costumbre.'
    : 'Some details have come up repeatedly. Follow the current topic without bringing them back by habit.')
  if (!workTopic.test(input.normalize('NFD').replace(/\p{M}/gu,''))&&authorizedHistory.filter(turn=>turn.role==='assistant').slice(-3)
    .filter(turn=>workTopic.test(turn.content.normalize('NFD').replace(/\p{M}/gu,''))).length>=2) {
    reminders.push(language==='es'?'El trabajo ya salió varias veces. Sigue el tema actual.':'Work came up several times. Stay on the current topic.')
  }
  return reminders.length ? '\n'+reminders.join(' ') : ''
}
