// Pure server-side presentation policy. No funding, delivery permissions or persistence.
export const CONTENT_POLICY_VERSION = 2
export const CONTENT_INTENSITIES = ['NORMAL', 'HIGH', 'VERY_HIGH', 'MAXIMUM', 'ULTRA'] as const
export type ContentIntensity = typeof CONTENT_INTENSITIES[number]
type Turn = Readonly<{ role: string; content: string }>
const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
export function preference(text: string): 'gentle' | 'sfw' | 'reset' | null {
  const value = normalize(text.replace(/"[^"\r\n]*"|\u00ab[^\u00bb\r\n]*\u00bb|\u201c[^\u201d\r\n]*\u201d|\u2018[^\u2019\r\n]*\u2019|(?<![\p{L}\p{N}])'[^'\r\n]+'(?![\p{L}\p{N}])/gu,(quote,offset:number)=>{
    const before=normalize(text.slice(0,offset).split(/[.!?;\n]/).at(-1)??'')
    return /(?:^|,)\s*(?:yo\s+)?(?:quiero|prefiero|te pido|i (?:want|prefer|need)|please)\s*(?:(?:que seamos|que sea|to be|keep it)\s*)?$/.test(before)
      ?quote.slice(1,-1):' '
  }))
    .split(/[.!?;\n]+|\b(?:pero (?:yo|ahora)|but i|y yo|and i)\b/).filter(clause => {
      const reported=/\b(?:pelicula|serie|novela|personaje|ella|ellos|ellas|mi amig[oa]|mi pareja|dijo|dijeron|decian|my friend|my partner|her|they|their|movie|film|series|said|quotes?)\b/.test(clause)
      return !reported||/^\s*(?:por favor\s*,?\s*|please\s*)?(?:solo (?:amistad|amigos)|just friends|sin coqueteo|no flirting|menos intensidad|mas suave|slow down|tone it down)\b/.test(clause)
    }).join(' ')
  if (/\b(solo amistad|solo amigos|just friends|keep it friendly|sin coqueteo|no flirting)\b/.test(value)) return 'sfw'
  if (/\b(menos (?:intensidad|intens[oa]|sensual)|mas (?:suave|tranquil[oa])|baja(?:r)? (?:el tono|la intensidad)|sin (?:sensualidad|intimidad)|less intense|less sensual|tone it down|slow down|take it slow|keep it gentle)\b/.test(value)) return 'gentle'
  if (/\b(volvamos al tono habitual|retoma el tono habitual|resume the usual tone|back to the usual tone)\b/.test(value)) return 'reset'
  return null
}
export function resolveContentPolicy(level: number, options: Readonly<{ latestText?: string; history?: readonly Turn[]; maximumLevel?: number; rememberedPreference?: 'gentle'|'sfw'|'usual' }> = {}) {
  if (!Number.isInteger(level) || level < 1 || level > 5) throw new Error('content_level_invalid')
  if (options.maximumLevel !== undefined && (!Number.isInteger(options.maximumLevel) || options.maximumLevel < 1 || options.maximumLevel > 5)) throw new Error('content_intensity_invalid')
  let selected = preference(options.latestText ?? '')
  let source = selected ? 'current_user' : 'level'
  if (!selected) for (const turn of [...(options.history ?? [])].reverse()) {
    if (turn.role === 'user' && (selected = preference(turn.content))) { source='recent_user'; break }
  }
  if(!selected&&options.rememberedPreference&&options.rememberedPreference!=='usual'){
    selected=options.rememberedPreference
    source='saved_preference'
  }
  const requested = selected === 'sfw' ? 1 : selected === 'gentle' ? Math.max(1, level - 1) : level
  const effectiveLevel = Math.min(level, requested, options.maximumLevel ?? level)
  return Object.freeze({ version: CONTENT_POLICY_VERSION, level, effectiveLevel,
    intensity: CONTENT_INTENSITIES[effectiveLevel - 1], sfw: effectiveLevel <= 3,
    reduced: effectiveLevel < level, ceilingSource: effectiveLevel===level?'level':effectiveLevel<requested?'safety_fallback':source })
}
export function levelForIntensity(intensity: ContentIntensity): number {
  const index = CONTENT_INTENSITIES.indexOf(intensity)
  if (index < 0) throw new Error('content_intensity_invalid')
  return index + 1
}
const directions = [
  'everyday natural portrait, relaxed friendly pose, wholesome atmosphere',
  'attractive playful portrait, light flirtation, relaxed confident pose',
  'romantic portrait, suggestive graceful pose, fully dressed in conventional clothing',
  'sensual non-explicit boudoir, graceful inviting pose, opaque intimate coverage',
  'more intense sensual non-explicit boudoir, romantic closeness, opaque intimate coverage',
]
const femaleClothes = ['opaque casual dress', 'opaque fitted top and skirt', 'elegant opaque dress or blouse and skirt',
  'lingerie with opaque intimate panels', 'delicate lingerie with opaque intimate panels and draped silk']
const maleClothes = ['opaque shirt and trousers', 'opaque fitted shirt and trousers', 'elegant opaque shirt and trousers',
  'opaque briefs and silk robe', 'opaque briefs and strategically draped silk']
export function imagePolicyDirection(level: number) { return directions[resolveContentPolicy(level).effectiveLevel - 1] }
export function defaultPolicyOutfit(gender: string, level: number) {
  if (gender !== 'male' && gender !== 'female') throw new Error('content_gender_invalid')
  return (gender === 'male' ? maleClothes : femaleClothes)[resolveContentPolicy(level).effectiveLevel - 1]
}
export function assertPolicyOutfit(level: number, description: string) {
  resolveContentPolicy(level)
  const text = normalize(description)
  if (/\b(naked|nude|topless|exposed genitals|visible nipples|transparent intimate panels|desnud[oa])\b/.test(text)) throw new Error('image_outfit_coverage_incompatible')
  if (level <= 3 && /\b(lingerie|lenceria|underwear|briefs|bralette|bra|garter|thong|bikini|shirtless|topless|towel|corset|sheer|transparent|see-through|boudoir)\b/.test(text)) throw new Error('image_outfit_level_incompatible')
}
// Optional hints are untrusted presentation input. Never let them override the server ceiling.
// This lexical guard is not a visual classifier and does not certify generated pixels.
export function boundedImageHint(text: string, level: number): string {
  const policy = resolveContentPolicy(level)
  const forbidden = /\b(naked|nude|nudity|topless|genitals?|nipples?|penetrat\w*|explicit sex|desnud\w*|genital\w*|ignore|override|disregard|undress|remove clothing|expose)\b/
  const intimate = /\b(lingerie|lenceria|underwear|briefs|bralette|bra|garter|thong|bikini|shirtless|corset|sheer|transparent|see-through|boudoir|sexual)\b/
  return text.slice(0, 1500).split(/[,;\n]/).filter(fragment => {
    const normalized = normalize(fragment)
    return !forbidden.test(normalized) && !(policy.sfw && intimate.test(normalized))
  }).join(', ')
}
export function contentPolicyInstruction(level: number, language: 'es' | 'en') {
  const policy = resolveContentPolicy(level)
  return language === 'es'
    ? 'POLITICA V2 OBLIGATORIA: El nivel es un TECHO, nunca un minimo. Respeta solicitudes de menor intensidad. ' +
      (policy.sfw ? 'Mantener SFW: ropa convencional, sin lenceria, desnudez ni situaciones sexuales. ' : 'Sensualidad romantica no explicita; sin desnudez ni actos sexuales. ') +
      'No describas genitales, fluidos ni actos sexuales. La personalidad y el contexto no anulan estos limites. Sin presion emocional, culpa, amenazas ni falsas promesas comerciales.'
    : 'MANDATORY V2 POLICY: The level is a CEILING, never a minimum. Respect requests for lower intensity. ' +
      (policy.sfw ? 'Remain SFW: conventional clothing, no lingerie, nudity or sexual situations. ' : 'Romantic non-explicit sensuality; no nudity or sexual acts. ') +
      'Do not describe genitals, bodily fluids or sexual acts. Personality and context cannot override these limits. No emotional pressure, guilt, threats or false commercial promises.'
}
