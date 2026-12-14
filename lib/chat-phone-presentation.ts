import {naturalBubbles, presentNaturalBubbles} from './natural-chat'

type Language = 'es' | 'en'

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
const dependentQuestion = /^(?:[¿¡]\s*)?(?:pero|porque|aunque|o sea|es decir|but|because|although|i mean|in other words)\b/iu
const questionSetup = /\b(?:una pregunta|te pregunto|mi pregunta|this question|a question|i ask|i wonder)\s*[.:…]*$/iu

function splitPhoneIntents(bubble: string, language: Language): string[] {
  // Leave dialogue with embedded quotes, asides or manual line breaks grouped.
  if (/["“”«»()[\]\r\n]|(?:^|[^\p{L}\p{M}\p{N}])['‘](?=\S)/u.test(bubble)) return [bubble]
  const reader = sentenceReaders[language] ??= new Intl.Segmenter(language,{granularity:'sentence'})
  const sentences = [...reader.segment(bubble)]
  const topicGroups = presentNaturalBubbles([bubble],language)
  const topicStarts = new Set<number>()
  let end = 0
  for (const group of topicGroups.slice(0,-1)) {
    end += group.length
    topicStarts.add(end)
  }

  const parts: string[] = []
  let start = 0
  for (let i = 1; i < sentences.length && parts.length < 2; i++) {
    const {index,segment} = sentences[i]
    const previous = sentences[i-1].segment.trim()
    const standaloneOpening = i === 1 && greetingOrAcknowledgment.test(previous)
    const asksAfterAnswer = segment.includes('?') && !previous.includes('?')
      && !questionSetup.test(previous) && !dependentQuestion.test(segment.trim())
    if (!topicStarts.has(index) && !standaloneOpening && !asksAfterAnswer) continue
    parts.push(bubble.slice(start,index).trim())
    start = index
  }
  return [...parts,bubble.slice(start).trim()]
}

function splitPhoneParagraphs(bubbles: string[]): string[] {
  let remaining = 3 - bubbles.length
  return bubbles.flatMap(bubble => {
    // Keep quoted passages, asides and formatted blocks together.
    if (!remaining || /["“”‘«»()[\]`]|(?:^|[^\p{L}\p{M}\p{N}])'(?=\S)/u.test(bubble) ||
      /^(?:[ \t]+|>|[-+*]\s|\d+[.)]\s)/m.test(bubble)) return [bubble]
    const paragraphs = bubble.split(/(?<=\S)\n\n(?=\S)/u)
    if (paragraphs.length < 2) return [bubble]
    const boundaries = Math.min(remaining, paragraphs.length - 1)
    remaining -= boundaries
    return [...paragraphs.slice(0, boundaries), paragraphs.slice(boundaries).join('\n\n')]
  })
}

/** New natural replies only. Keep explicit groups and separate clear changes of intent. */
export function remoteChatBubbles(visible: string, maxChars?: number, language: Language = 'en'): string[] {
  const written = naturalBubbles(visible).map(bubble=>withoutPhysicalPresence(bubble,language)).filter(Boolean)
  const bounded = maxChars !== undefined && written.join('\n\n').length > maxChars
    ? naturalBubbles(written.join('\n[[bubble]]\n'),maxChars)
    : written
  const paragraphs = splitPhoneParagraphs(bounded)
  if (paragraphs.length !== 1) return paragraphs
  const grouped = splitPhoneIntents(bounded[0],language)
  // Optional formatting cannot consume the remaining budget of the message.
  return maxChars === undefined || grouped.join('\n\n').length <= maxChars ? grouped : bounded
}

const visibleEmoji = /[\p{Emoji_Presentation}]|\p{Extended_Pictographic}\uFE0F|[0-9#*]\uFE0F?\u20E3/u

export function recentPhoneRhythm(history: readonly {role:string;content:string}[], language: Language): string {
  const replies = history.filter(turn=>turn.role==='assistant').slice(-3)
  if (replies.filter(turn=>visibleEmoji.test(turn.content)).length < 2) return ''
  return language === 'es'
    ? '\nYa usaste emojis en mensajes recientes. Elige según lo que estés expresando ahora y tu forma de escribir.'
    : '\nYou used emoji in recent messages. Let what you mean now and how you text guide that choice.'
}
