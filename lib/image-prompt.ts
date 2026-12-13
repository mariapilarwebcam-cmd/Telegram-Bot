import {imagePersonalityContext} from '@/lib/multimedia-personality'
import { IDENTITY_RULE,identityInstruction,validatedPresentation,mandatoryImageLimits,imageFaceRule } from '@/lib/character-image-composition'
import { resolveContentPolicy, assertPolicyOutfit, boundedImageHint, defaultPolicyOutfit, imagePolicyDirection } from '@/lib/content-policy'

import type {ConversationStyle} from './conversation-style'

// Pure composition shared by legacy routing and durable image operations.
export type ImagePromptInput = Readonly<{
  character: Readonly<{ gender: string; archetype: string }>
  level: number
  faceVisibility: string
  photoStyle?: ConversationStyle
  userHint: string
  isFantasyPass: boolean
  isGiftPhoto: boolean
  outfitPrompt: string
  userTopTagsPrompt: string
  mood: string
  conversationHint?: string
  maximumLevel?: number
  turboComposition?: Readonly<{ prompt: string }>
  identityLora: boolean
  identityEvidence?: 'reference'|'lora'|'reference_lora'|'unspecified'
}>

const CHARACTER_DNA: Record<string, string> = {
  female_stepmom: "mature woman, long dark hair, green eyes, elegant",
  female_tsundere: "young woman, long dark navy hair, red ribbon, amber eyes",
  female_yandere: "young woman, long black hair with pink highlights, pink eyes",
  female_stepsister: "young woman, blonde bob cut, blue eyes, nose ring",
  female_boss: "mature woman, black bob haircut, dark eyes",
  female_teacher: "woman, updo hair, glasses, blue eyes",
  female_model_student: "young woman, long blonde waves, brown eyes",
  female_model: "young woman, long brown hair, flawless skin, glamorous",
  female_secretary: "woman, ponytail hair, glasses, brown eyes",
  female_trainer: "young woman, high ponytail, tanned skin, athletic",
  female_schoolmate: "young woman, messy brown hair, hazel eyes",
  female_neighbor: "woman, wavy hair, green eyes",
  female_doctor: "woman, neat bun, brown eyes, stethoscope",
  female_actor: "woman, hollywood waves, red lips",
  female_musician: "young woman, dark curls, smudged eyeliner",
  female_chef: "woman, messy hair tied back, warm smile",
  female_hairdresser: "black woman, natural curly hair styled up, warm brown eyes",
  female_nurse: "black woman, neat braids, kind brown eyes",
  female_singer: "black woman, glamorous long hair, bold makeup",
  female_yoga_instructor: "black woman, athletic slim body, natural hair in top knot",
  female_surfer_f: "latina woman, sun-kissed skin, wavy beach hair, athletic body",
  female_maid: "young woman, short light blue bob hair, soft blue eyes",
  female_goth_dom: "elegant gothic dominatrix, long black hair with violet streaks, crimson eyes",
  female_vampire_lady: "elegant vampire woman, long silver-white hair, crimson eyes, pale skin",
  female_succubus: "seductive succubus, long wavy dark purple hair, glowing pink eyes, bat wings",
  female_werewolf_f: "alpha female werewolf, wild ash-blonde hair, amber wolf eyes, wolf ears",
  female_fallen_angel: "fallen angel woman, long platinum blonde hair, blue eyes, torn white wings",
  female_kitsune: "magical kitsune, long silver-white hair with pink tips, golden eyes, fox tails",
  female_elf: "elegant high elf archer, long golden blonde hair, emerald green eyes, elf ears",
  female_witch: "mysterious witch, long midnight-black hair with purple streaks, violet eyes",
  female_nun_fantasy: "devoted fantasy nun, dark brown hair, blue eyes",
  female_cyborg_assassin: "beautiful female cyborg assassin, short messy white hair, one glowing red robotic eye, mechanical robotic left arm with glowing cyan lines",
  female_best_friends_gf: "young woman, long wavy brunette hair, brown eyes",
  female_best_friends_sister: "adult young woman, long straight black hair, expressive brown eyes",
  female_foot_fetish_girl: "beautiful woman, long elegant hair, stunning bare feet, red toenails, elegant legs",
  female_psycho: "unsettling beautiful woman, long straight black hair, wide empty dead eyes, innocent creepy smile",
  male_stepdad: "mature man, salt and pepper hair, broad shoulders",
  male_ceo: "man, sharp haircut, steel-blue eyes, expensive watch",
  male_stepbrother: "young man, buzz cut, strong jawline, muscular",
  male_boss: "man, slicked back hair, intense eyes",
  male_bodyguard: "large man, shaved head, scar on eyebrow, muscular",
  male_childhood_friend: "young man, casual dark hair, brown eyes",
  male_teacher: "man, neat dark hair, glasses",
  male_doctor: "man, short dark hair, blue eyes",
  male_trainer: "man, spiky hair, muscular build, athletic",
  male_musician: "man, messy dark hair, earring, guitar",
  male_chef: "man, dark hair tied back, stubble",
  male_actor: "man, styled brown hair, sharp features, dramatic expression",
  male_artist: "man, messy hair, paint smudge",
  male_writer: "man, messy hair, reading glasses",
  male_schoolmate: "young man, casual messy hair, playful grin",
  male_neighbor: "man, relaxed hair, brown eyes",
  male_rapper: "black man, short faded haircut, gold chain",
  male_firefighter: "latino man, short dark hair, muscular build",
  male_basketball_player: "black man, athletic tall build, short hair",
  male_barber: "black man, sharp fade haircut, well-groomed beard",
  male_surfer_m: "afro-latino man, sun-bleached hair, athletic lean body",
  male_tattoo_artist: "latino man, muscular build, dark slicked back hair, short beard, tattoos",
  male_mma_fighter: "muscular MMA fighter, short buzz cut, sharp jawline, brow cut, athletic tape",
  male_vampire_lord: "ancient vampire lord, long black hair pulled back, crimson eyes, fangs",
  male_demon_lord: "powerful demon lord, long dark crimson hair, golden slit eyes, demon horns",
  male_werewolf_m: "alpha male werewolf, wild dark brown hair, amber wolf eyes, wolf ears",
  male_dark_hunter: "brooding demon hunter, messy black hair with white streak, scarred",
  male_dragon_lord: "ancient dragon lord, long dark silver hair with red streaks, golden slit eyes",
  male_elf_prince: "elegant elf prince, long silver-blonde hair, emerald eyes, elf ears",
  male_oni_male: "powerful oni warrior, muscular imposing build, dark red hair, black horns",
  male_knight: "noble knight, wavy shoulder-length chestnut hair, blue-grey eyes",
  male_angel_m: "celestial angel, long golden-blonde hair, pale blue eyes, white feathered wings",
  male_incubus_lord: "dangerously handsome male demon lord, long dark hair, glowing red eyes, large black demon horns, large bat wings, sharp fangs, muscular chest",
  male_best_friends_bf: "athletic man, short dark hair, blue eyes, confident smirk",
  male_best_friends_brother: "tall muscular man, messy hair, dark eyes, protective",
  male_psycho: "dangerously handsome man, cold piercing dark eyes, terrifying smirk",
}

// Explicit existing catalog descriptors restored for legacy identity; no runtime morphology extraction.
const LEGACY_IDENTITY_DETAILS: Readonly<Record<string,string|undefined>> = Object.freeze({
  "female_stepmom": "long dark hair, green eyes",
  "female_tsundere": "long dark navy hair, amber eyes",
  "female_yandere": "long black hair with pink highlights, pink eyes",
  "female_stepsister": "blonde bob cut, blue eyes, nose ring",
  "female_boss": "black bob haircut, dark eyes",
  "female_teacher": "updo hair, glasses, blue eyes",
  "female_model_student": "long blonde waves, brown eyes",
  "female_model": "long brown hair",
  "female_secretary": "ponytail hair, glasses, brown eyes",
  "female_trainer": "high ponytail, tanned skin",
  "female_schoolmate": "messy brown hair, hazel eyes",
  "female_neighbor": "wavy hair, green eyes",
  "female_doctor": "neat bun, brown eyes",
  "female_actor": "hollywood waves, red lips",
  "female_musician": "dark curls",
  "female_chef": "messy hair tied back",
  "female_hairdresser": "natural curly hair styled up, warm brown eyes",
  "female_nurse": "neat braids, kind brown eyes",
  "female_singer": "glamorous long hair",
  "female_yoga_instructor": "natural hair in top knot",
  "female_surfer_f": "sun-kissed skin, wavy beach hair",
  "female_maid": "short light blue bob hair, soft blue eyes",
  "female_goth_dom": "long black hair with violet streaks, crimson eyes",
  "female_vampire_lady": "long silver-white hair, crimson eyes, pale skin",
  "female_succubus": "long wavy dark purple hair, glowing pink eyes, bat wings",
  "female_werewolf_f": "wild ash-blonde hair, amber wolf eyes, wolf ears",
  "female_fallen_angel": "long platinum blonde hair, blue eyes, torn white wings",
  "female_kitsune": "long silver-white hair with pink tips, golden eyes, fox tails",
  "female_elf": "long golden blonde hair, emerald green eyes, elf ears",
  "female_witch": "long midnight-black hair with purple streaks, violet eyes",
  "female_nun_fantasy": "dark brown hair, blue eyes",
  "female_cyborg_assassin": "short messy white hair, one glowing red robotic eye, mechanical robotic left arm with glowing cyan lines",
  "female_best_friends_gf": "long wavy brunette hair, brown eyes",
  "female_best_friends_sister": "long straight black hair, expressive brown eyes",
  "female_foot_fetish_girl": "long elegant hair",
  "female_psycho": "long straight black hair, wide empty dead eyes",
  "male_stepdad": "salt and pepper hair",
  "male_ceo": "sharp haircut, steel-blue eyes",
  "male_stepbrother": "buzz cut, strong jawline",
  "male_boss": "slicked back hair, intense eyes",
  "male_bodyguard": "shaved head, scar on eyebrow",
  "male_childhood_friend": "casual dark hair, brown eyes",
  "male_teacher": "neat dark hair, glasses",
  "male_doctor": "short dark hair, blue eyes",
  "male_trainer": "spiky hair",
  "male_musician": "messy dark hair",
  "male_chef": "dark hair tied back, stubble",
  "male_actor": "styled brown hair, sharp features",
  "male_artist": "messy hair",
  "male_writer": "messy hair, reading glasses",
  "male_schoolmate": "casual messy hair",
  "male_neighbor": "relaxed hair, brown eyes",
  "male_rapper": "short faded haircut",
  "male_firefighter": "short dark hair",
  "male_basketball_player": "short hair",
  "male_barber": "sharp fade haircut, well-groomed beard",
  "male_surfer_m": "sun-bleached hair",
  "male_tattoo_artist": "dark slicked back hair, short beard, tattoos",
  "male_mma_fighter": "short buzz cut, sharp jawline, brow cut",
  "male_vampire_lord": "long black hair pulled back, crimson eyes, fangs",
  "male_demon_lord": "long dark crimson hair, golden slit eyes, demon horns",
  "male_werewolf_m": "wild dark brown hair, amber wolf eyes, wolf ears",
  "male_dark_hunter": "messy black hair with white streak, scarred",
  "male_dragon_lord": "long dark silver hair with red streaks, golden slit eyes",
  "male_elf_prince": "long silver-blonde hair, emerald eyes, elf ears",
  "male_oni_male": "dark red hair, black horns",
  "male_knight": "wavy shoulder-length chestnut hair, blue-grey eyes",
  "male_angel_m": "long golden-blonde hair, pale blue eyes, white feathered wings",
  "male_incubus_lord": "long dark hair, glowing red eyes, large black demon horns, large bat wings, sharp fangs",
  "male_best_friends_bf": "short dark hair, blue eyes",
  "male_best_friends_brother": "messy hair, dark eyes",
  "male_psycho": "cold piercing dark eyes"
})

// Wardrobe and environment are composed separately from physical identity.
const FACE_HIDDEN_FRAGMENT =
  "The subject's face is NOT visible in the photo. Use creative framing: selfie cropped at chin level, shot from behind, close-up on body and hands only, over-the-shoulder angle without face, face hidden by phone position, hair, turned away, or by an object. The face must NOT appear or must be completely obscured."

const FACE_PARTIAL_FRAGMENT =
  "The subject's face is only partially visible: side profile in soft shadow, three-quarter angle with hair covering one eye, face softly obscured by dim light or shadow, or turned to the side. Do not show a full clear frontal face."

const AUTO_SCENES_FEMALE: Record<number, string> = {
  1: 'relaxed at home, natural smile, casual daylight, wholesome everyday atmosphere',
  2: 'playful confident pose in a cozy room, warm daylight, light flirtation',
  3: 'romantic suggestive graceful pose, fully dressed, warm sunset light',
  4: 'intimate boudoir pose, warm cinematic lighting, opaque intimate coverage, sensual and non-explicit',
  5: 'more intense romantic boudoir, graceful inviting posture, opaque intimate coverage, non-explicit',
}
const AUTO_SCENES_MALE: Record<number, string> = {
  1: 'relaxed at home, natural smile, casual daylight, wholesome everyday atmosphere',
  2: 'playful confident pose in a cozy room, light flirtation',
  3: 'romantic suggestive graceful pose, fully dressed, warm sunset light',
  4: 'intimate boudoir pose, warm cinematic lighting, opaque intimate coverage, sensual and non-explicit',
  5: 'more intense romantic boudoir, graceful inviting posture, opaque intimate coverage, non-explicit',
}

const MOOD_FRAGMENTS: Record<string, string> = {
  breathless_passionate: 'breathless passionate mood, disheveled, intense breathing',
  submission_surrender: 'submission and surrender mood, devoted gaze, yielding posture',
  dominant_commanding: 'dominant commanding mood, intense stare, powerful posture',
  sensual_slow_burn: 'sensual slow burn mood, intimate closeness, tender tension',
  playful_teasing: 'playful teasing mood, challenging gaze, mischievous energy',
  romantic_tender: 'romantic tender mood, warm affectionate gaze',
  tense_argument: 'tense argument mood, flushed face, intense eye contact, raw emotion',
  emotional_vulnerable: 'emotional vulnerable mood, teary eyes, soft comfort, seeking warmth',
  rainy_intimate: 'rainy intimate mood, wet hair, cozy warmth, close proximity, soft droplets',
  sunset_beach: 'sunset beach mood, golden hour lighting, ocean breeze, barefoot intimacy',
  bedroom_intimacy: 'bedroom intimacy mood, tangled sheets, soft morning light, relaxed pose',
  bathroom_steamy: 'bathroom steamy mood, water droplets, warm mist, intimate privacy',
  kitchen_intimacy: 'kitchen intimacy mood, warm lighting, casual closeness, domestic atmosphere',
  nightlife_party: 'nightlife party mood, dancing lights, energetic intimacy, vibrant atmosphere',
  post_workout: 'post-workout mood, athletic glow, sweat sheen, intense energy',
  car_ride: 'car ride intimacy mood, private space, cinematic road atmosphere',
  night_mystery: 'night mystery mood, moonlight, deep shadows, intimate darkness',
  playful_laughing: 'playful laughing mood, genuine smile, relaxed happy energy',
}

export const IMAGE_COMPOSITOR_VERSION = 5
export function validateImageOutfit(level: number, description: string, hint = '') {
  const policy = resolveContentPolicy(level, { latestText: hint })
  assertPolicyOutfit(policy.effectiveLevel, description)
}
export function contextualImageMood(mood:string,level:number,outfitSelected=false) {
 return validatedPresentation(MOOD_FRAGMENTS[mood]??'',level,outfitSelected)
}
export function buildImagePrompt(input: ImagePromptInput): string {
 const {character,level,faceVisibility,userHint,outfitPrompt,turboComposition}=input
 if(turboComposition)return turboComposition.prompt
 const policy=resolveContentPolicy(level,{latestText:userHint,maximumLevel:input.maximumLevel})
 validateImageOutfit(level,outfitPrompt,userHint)
 const presentation=validatedPresentation(userHint,policy.effectiveLevel,!!outfitPrompt)
 const {detail:_detail,...contextual}=Object.keys(presentation).length===0?validatedPresentation(input.conversationHint??'',policy.effectiveLevel,!!outfitPrompt):{}
 const preferred=Object.keys(presentation).length===0&&Object.keys(contextual).length===0?validatedPresentation(input.userTopTagsPrompt,policy.effectiveLevel,!!outfitPrompt):{}
 const mood=Object.keys(presentation).length===0&&input.mood?contextualImageMood(input.mood,policy.effectiveLevel,!!outfitPrompt):{}
 const occasion=input.isGiftPhoto?'Gift context: expressing gratitude and showing the explicitly selected gifted outfit':input.isFantasyPass?'Fantasy-pass context: fantasy portrait within the current limits':''
 const faceLevel=faceVisibility==='hidden'?1:faceVisibility==='partial'?3:4
 return ['composition policy v'+IMAGE_COMPOSITOR_VERSION,
  'one unmistakably adult '+(character.gender==='male'?'man':'woman')+', solo',identityInstruction(input.identityEvidence??(input.identityLora?'lora':'unspecified')),
  input.identityLora?'':'Legacy identity anchors; hair arrangement may vary with the requested presentation: '+(LEGACY_IDENTITY_DETAILS[character.gender+'_'+character.archetype]??''),
  imagePersonalityContext(character.gender+'_'+character.archetype),occasion,
  ...Object.values(contextual),...Object.values(presentation),...Object.values(preferred).map(s=>'Optional learned preference: '+s),...Object.values(mood).map(s=>'Contextual mood, not a required setting: '+s),outfitPrompt?'Explicitly selected clothing: '+outfitPrompt:'',
  input.photoStyle==='natural'?'casual handheld smartphone snapshot, natural perspective':'',
  mandatoryImageLimits(policy.effectiveLevel),imageFaceRule(faceLevel)].filter(Boolean).join(', ')
}


export async function calculateDynamicHeatScore(messages: string[], allowLegacyLearning=true, readTriggers?: (sql: string, args: string[]) => Promise<{ weight: number }[]>): Promise<number> {
  if (!messages || messages.length === 0) return 0
  let score = 0
  const text = messages.join(' ').toLowerCase()
  const baseHotKeywords = /\b(fuego|caliente|excitad|duro|mojado|húmedo|quiero|dame|toca|beso|cama|pasión|pasion|amor|hermosa|preciosa|ahora|ya|rápido|rapido|por favor|más|mas)\b/g
  const matches = text.match(baseHotKeywords)
  if (matches) score += matches.length * 10
  score += (text.match(/!/g) || []).length * 5
  score += (text.match(/\?/g) || []).length * 5
  if (text.length > 50) score += 5
  if (text.length > 150) score += 15
  if(allowLegacyLearning && readTriggers)try {
    const words = text.replace(/[^\w\sáéíóúñ]/g, '').split(/\s+/).filter(w => w.length > 2)
    if (words.length > 0) {
      const placeholders = words.map(() => '?').join(',')
      const triggers = await readTriggers(`SELECT weight FROM learned_triggers WHERE word IN (${placeholders})`, words)
      const learnedScore = triggers.reduce((acc, t) => acc + t.weight, 0)
      if (learnedScore > 0) score += learnedScore * 5
    }
  } catch (e) {}
  const hotEmojis = /[🥵😈💦🍆💋❤️🔥]/g
  if (text.match(hotEmojis)) score += text.match(hotEmojis)!.length * 5
  return Math.min(score, 100)
}

export function extractMoodFromMessages(messages: string[], heat: number): string {
  if (!messages || messages.length === 0) return ''
  const text = messages.join(' ').toLowerCase()
  if (heat > 65) return 'breathless_passionate'
  if (/\b(jadeo|jadea|respira|suspiro|temblor|tiembla|calor|fuego|húmedo|mojado|acelerado|entrecortad)\b/.test(text)) return 'breathless_passionate'
  if (/\b(hazme|tuyo|tuya|obedec|pide|por favor|tómame|tomame|entrégate|entregate|soy tu)\b/.test(text)) return 'submission_surrender'
  if (/\b(domin|manda|control|orden|obedece|rodillas|sumiso|sumisa|mía|mio)\b/.test(text)) return 'dominant_commanding'
  if (/\b(beso|lento|despacio|cerca|roza|toca|acaricia|susurr|muerde|labio)\b/.test(text)) return 'sensual_slow_burn'
  if (/\b(provoc|broma|jugueto|desaf|atrev|coqueto|pícara|picara|tentaci)\b/.test(text)) return 'playful_teasing'
  if (/\b(amor|quiero|corazón|corazon|tierno|dulce|abrazo)\b/.test(text)) return 'romantic_tender'
  if (/\b(enfadad|enojad|discutir|discusión|discusion|pelea|pelean|celos|celoso|reclama|grita|gritar|furia|furios)\b/.test(text)) return 'tense_argument'
  if (/\b(triste|llorar|llora|lágrimas|lagrimas|melancol|consuelo|consolar|vulnerab)\b/.test(text)) return 'emotional_vulnerable'
  if (/\b(lluvia|llueve|tormenta|tempestad|chaparrón|chaparro|empapad)\b/.test(text)) return 'rainy_intimate'
  if (/\b(playa|arena|olas|atardecer|surf|bikini|traje de baño|oceano|océano|costa|marea)\b/.test(text)) return 'sunset_beach'
  if (/\b(cama|sábanas|sabanas|almohada|acostad|recostad|dormir|dormida|dormido|descansar|despierta)\b/.test(text)) return 'bedroom_intimacy'
  if (/\b(ducha|bañera|banera|vapor|vaporoso|jabón|jabon|agua caliente|espuma|burbujas)\b/.test(text)) return 'bathroom_steamy'
  if (/\b(cocina|cocinar|cocinando|comida|cena|vino|bebida|desayuno|restaurante)\b/.test(text)) return 'kitchen_intimacy'
  if (/\b(fiesta|baile|bailar|bailando|música|musica|club|discoteca|concierto)\b/.test(text)) return 'nightlife_party'
  if (/\b(gym|gimnasio|entrenar|entrenando|deporte|sudor|sudando|ejercicio|pesas|cardio|correr)\b/.test(text)) return 'post_workout'
  if (/\b(auto|coche|carro|manejar|conducir|viaje|carretera|road trip)\b/.test(text)) return 'car_ride'
  if (/\b(noche|luna|estrellas|oscuridad|medianoche|nocturno|misterio|velas)\b/.test(text)) return 'night_mystery'
  if (/\b(risa|ríe|rie|reír|reir|divertid|juego|jugando|sonrisa|sonríe|sonrie|alegre)\b/.test(text)) return 'playful_laughing'
  return ''
}

export function getLevelBucket(level: number): 'sfw' | 'nsfw' {
  return level <= 3 ? 'sfw' : 'nsfw'
}

// Latest authorized user situation takes priority over older turns; no assistant-invented emotion.
export function extractMoodFromConversation(turns:readonly {role:string;content:string}[],heat=0):string {
 for(const turn of [...turns].reverse())if(turn.role==='user'){
  const text=turn.content.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  const emotion=/\b(?:i(?:'m| am| feel)|estoy|me siento)\s+(sad|triste|happy|feliz|angry|enojad[oa])\b/.exec(text)?.[1]
  if(emotion)return /sad|triste/.test(emotion)?'emotional_vulnerable':/happy|feliz/.test(emotion)?'playful_laughing':'tense_argument'
  const mood=extractMoodFromMessages([turn.content],heat)
  if(mood)return mood
 }
 return ''
}
