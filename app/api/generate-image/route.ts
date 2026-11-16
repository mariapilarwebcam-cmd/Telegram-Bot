import { isOfficialCharacter } from '@/lib/character-catalog'
// app/api/generate-image/route.ts  

import { NextResponse } from 'next/server'
import {
  ensureUser, getCharacter, countUserMessages, insertGemTransaction,
  getSeenR2Indices, markImageSeen, getAvailablePoolImage, markPoolImageViewed,
  incrementPoolImageUse, insertPoolImage, insertMessage, getActiveSubscription,
  insertImageGeneration,
  getSpendState, updateSpendState,
  saveContentTags, getUserTopTags, getTurboUserTopTags, getAvailableTurboPoolImage
} from '@/lib/db-queries'
import {
  getCharacterFace, getCharacterImageUrl, VIP_LIMITS, MAX_GENERATIONS_PER_CONTEXT_PER_USER,
} from '@/lib/constants'
import { createImageProvider } from '@/lib/image-provider-factory'
import { resolveCharacterImageIdentity, resolveImageGenerationProfile, isCharacterImageDeliveryEnabled } from '@/lib/image-generation-profile'
import { composeTurboPrompt } from '@/lib/runware-turbo-compositor'
import { buildTurboPoolKey } from '@/lib/runware-turbo-pool'
import { createOperationBudget } from '@/lib/operation-budget'
import { getLevelFromMessages, getImageCost, getClothingLevel, getFaceVisibility } from '@/lib/levels'
import { r2Available, buildTagKey } from '@/lib/r2-upload'
import { storeGeneratedImage } from '@/lib/image-storage'
import { execute, queryOne, query, db } from '@/lib/turso'
import {
  buildRequestFingerprint, consumeForOperation, failOperation, markGenerated,
  markProviderFinished, markProviderStarted, markReview, markStored, startOperation,
} from '@/lib/inventory-operations'
import {
  lookupTokenImageOperation, releaseFailedTokenImageQuota,
  beginProviderAttempt, prepareTokenImageOperation, publishPreparedImageOperation, recordDelivered,
  recordGenerated, recordProviderFinished, recordStoredImage, resolveOperationFailure,
} from '@/lib/inventory-operations-http'

export const maxDuration = 60
// Stage 3.2: inventory operations wiring (token photo flow only).

// ═══════════════════════════════════════════════════════════════
// CHARACTER DNA
// ═══════════════════════════════════════════════════════════════
const CHARACTER_DNA: Record<string, string> = {
  female_stepmom: "mature woman, long dark hair, green eyes, elegant",
  female_tsundere: "young woman, long dark navy hair, red ribbon, amber eyes",
  female_yandere: "young woman, long black hair with pink highlights, pink eyes",
  female_stepsister: "young woman, blonde bob cut, blue eyes, nose ring",
  female_boss: "mature woman, black bob haircut, dark eyes, business suit",
  female_teacher: "woman, updo hair, glasses, blue eyes, professional blouse",
  female_model_student: "young woman, long blonde waves, brown eyes, trendy outfit",
  female_model: "young woman, long brown hair, flawless skin, glamorous",
  female_secretary: "woman, ponytail hair, glasses, brown eyes, pencil skirt",
  female_trainer: "young woman, high ponytail, tanned skin, athletic, sports bra",
  female_schoolmate: "young woman, messy brown hair, hazel eyes, casual hoodie",
  female_neighbor: "woman, wavy hair, green eyes, casual summer clothes",
  female_doctor: "woman, neat bun, brown eyes, white coat, stethoscope",
  female_actor: "woman, hollywood waves, red lips, elegant dress",
  female_musician: "young woman, dark curls, smudged eyeliner, leather jacket",
  female_chef: "woman, messy hair tied back, warm smile, apron",
  female_hairdresser: "black woman, natural curly hair styled up, warm brown eyes, stylish salon outfit",
  female_nurse: "black woman, neat braids, kind brown eyes, nurse scrubs",
  female_singer: "black woman, glamorous long hair, bold makeup, sequined stage outfit",
  female_yoga_instructor: "black woman, athletic slim body, natural hair in top knot, sports bra",
  female_surfer_f: "latina woman, sun-kissed skin, wavy beach hair, athletic body, bikini top",
  female_maid: "young woman, short light blue bob hair, soft blue eyes, classic maid outfit",
  female_goth_dom: "elegant gothic dominatrix, long black hair with violet streaks, crimson eyes",
  female_vampire_lady: "elegant vampire woman, long silver-white hair, crimson eyes, pale skin",
  female_succubus: "seductive succubus, long wavy dark purple hair, glowing pink eyes, bat wings",
  female_werewolf_f: "alpha female werewolf, wild ash-blonde hair, amber wolf eyes, wolf ears",
  female_fallen_angel: "fallen angel woman, long platinum blonde hair, blue eyes, torn white wings",
  female_kitsune: "magical kitsune, long silver-white hair with pink tips, golden eyes, fox tails",
  female_elf: "elegant high elf archer, long golden blonde hair, emerald green eyes, elf ears",
  female_witch: "mysterious witch, long midnight-black hair with purple streaks, violet eyes",
  female_nun_fantasy: "devoted fantasy nun, dark brown hair under white coif, blue eyes",
  female_cyborg_assassin: "beautiful female cyborg assassin, short messy white hair, one glowing red robotic eye, black high-tech tactical suit with exposed cleavage, mechanical robotic left arm with glowing cyan lines, holding a futuristic rifle, cyberpunk city background",
  female_best_friends_gf: "young woman, long wavy brunette hair, brown eyes, tight summer dress",
  female_best_friends_sister: "adult young woman, long straight black hair, expressive brown eyes, fitted sweater",
  female_foot_fetish_girl: "beautiful woman, long elegant hair, stunning bare feet, red toenails, elegant legs",
  female_psycho: "unsettling beautiful woman, long straight black hair, wide empty dead eyes, innocent creepy smile, elegant white dress",
  male_stepdad: "mature man, salt and pepper hair, broad shoulders, dress shirt",
  male_ceo: "man, sharp haircut, steel-blue eyes, tailored suit, expensive watch",
  male_stepbrother: "young man, buzz cut, strong jawline, muscular",
  male_boss: "man, slicked back hair, intense eyes, three-piece suit",
  male_bodyguard: "large man, shaved head, scar on eyebrow, muscular",
  male_childhood_friend: "young man, casual dark hair, brown eyes, grey hoodie",
  male_teacher: "man, neat dark hair, glasses, professional shirt",
  male_doctor: "man, short dark hair, blue eyes, white lab coat",
  male_trainer: "man, spiky hair, muscular build, athletic",
  male_musician: "man, messy dark hair, earring, band t-shirt, guitar",
  male_chef: "man, dark hair tied back, stubble, apron",
  male_actor: "man, styled brown hair, sharp features, dramatic expression",
  male_artist: "man, messy hair, paint smudge, casual shirt",
  male_writer: "man, messy hair, reading glasses, cozy sweater",
  male_schoolmate: "young man, casual messy hair, playful grin, school hoodie",
  male_neighbor: "man, relaxed hair, brown eyes, casual summer shirt",
  male_rapper: "black man, short faded haircut, gold chain, designer streetwear",
  male_firefighter: "latino man, short dark hair, muscular build, firefighter uniform",
  male_basketball_player: "black man, athletic tall build, short hair, basketball jersey",
  male_barber: "black man, sharp fade haircut, well-groomed beard, fitted shirt and apron",
  male_surfer_m: "afro-latino man, sun-bleached hair, athletic lean body, board shorts",
  male_tattoo_artist: "latino man, muscular build, dark slicked back hair, short beard, tattoos",
  male_mma_fighter: "muscular MMA fighter, short buzz cut, sharp jawline, brow cut, athletic tape",
  male_vampire_lord: "ancient vampire lord, long black hair pulled back, crimson eyes, fangs",
  male_demon_lord: "powerful demon lord, long dark crimson hair, golden slit eyes, demon horns",
  male_werewolf_m: "alpha male werewolf, wild dark brown hair, amber wolf eyes, wolf ears",
  male_dark_hunter: "brooding demon hunter, messy black hair with white streak, scarred",
  male_dragon_lord: "ancient dragon lord, long dark silver hair with red streaks, golden slit eyes",
  male_elf_prince: "elegant elf prince, long silver-blonde hair, emerald eyes, elf ears",
  male_oni_male: "powerful oni warrior, muscular imposing build, dark red hair, black horns",
  male_knight: "noble knight, wavy shoulder-length chestnut hair, blue-grey eyes, silver armor",
  male_angel_m: "celestial angel, long golden-blonde hair, pale blue eyes, white feathered wings",
  male_incubus_lord: "dangerously handsome male demon lord, long dark hair, glowing red eyes, large black demon horns, large bat wings, sharp fangs, black and red unbuttoned aristocratic shirt showing muscular chest, dark hellish background",
  male_best_friends_bf: "athletic man, short dark hair, blue eyes, confident smirk",
  male_best_friends_brother: "tall muscular man, messy hair, dark eyes, protective",
  male_psycho: "dangerously handsome man, elegant dark suit, cold piercing dark eyes, terrifying smirk, black leather gloves",
}

const ARCHETYPE_IMAGE_HINTS: Record<string, string> = {
  female_stepmom: 'luxurious silk robe, mature elegance, wine glass, sophisticated boudoir',
  female_tsundere: 'proud expression with blush, red ribbon still in hair, school uniform displaced',
  female_yandere: 'obsessive loving gaze, pink aesthetic, plushies around, intense devotion',
  female_stepsister: 'casual home setting, playful rebellious energy, messy sheets',
  female_boss: 'powerful executive aura, silk blouse open, office after hours, commanding',
  female_teacher: 'glasses slightly lowered, intellectual seductive, books in background',
  female_model_student: 'popular vibe, trendy outfit, natural confidence, playful tease',
  female_model: 'high fashion glamour, editorial pose, perfect skin, designer lingerie',
  female_secretary: 'pencil skirt displaced, glasses on chain, office intimacy after hours',
  female_trainer: 'athletic toned body, sporty bra, sweat glow, confident smirk',
  female_schoolmate: 'casual uniform, playful energy, natural charm, blushing',
  female_neighbor: 'cozy apartment warmth, casual intimacy, morning light, natural',
  female_doctor: 'white coat slipping, clinical privacy, professional allure',
  female_actor: 'dramatic hollywood glamour, backstage intimacy, cinematic aura',
  female_musician: 'bohemian sensuality, artistic vulnerability, leather and lace',
  female_chef: 'apron still on, sensual culinary aesthetic, warm kitchen glow',
  female_hairdresser: 'salon intimacy, warm brown skin glowing, closeness',
  female_nurse: 'nurse scrubs, late night hospital, tender seduction',
  female_singer: 'stage glamour, sequins and spotlight, superstar aura',
  female_yoga_instructor: 'serene athletic body, warm studio light, flexible pose',
  female_surfer_f: 'sun-kissed skin, beach intimacy, ocean sounds, natural beauty',
  female_maid: 'classic maid outfit, devoted expression, elegant service aesthetic',
  female_goth_dom: 'gothic dominance, leather corset, crimson lights, commanding',
  female_vampire_lady: 'gothic castle chamber, crimson candles, aristocratic dominance',
  female_succubus: 'demonic seduction, purple hellfire glow, leathery wings extended',
  female_werewolf_f: 'moonlit wilderness, primal instincts, tribal leather outfit',
  female_fallen_angel: 'broken cathedral, torn wings, tragic melancholy, moonlit',
  female_kitsune: 'shrine at night, magical flames, fox tails curled, playful mystery',
  female_elf: 'enchanted forest, moonlight through leaves, ethereal beauty',
  female_witch: 'candlelit coven, magical runes floating, mystical seduction',
  female_nun_fantasy: 'dim chapel, candlelight, sacred and forbidden conflict',
  female_cyborg_assassin: 'neon cyberpunk city, glowing cyan mechanical arm, tactical suit, futuristic assassin',
  female_best_friends_gf: 'guilty pleasure, forbidden tension, looking over shoulder, intimate home setting',
  female_best_friends_sister: 'confident and slightly playful smile, adult elegant look, sitting gracefully on a couch',
  female_foot_fetish_girl: 'focus on foreground bare feet, perfect foot anatomy, five distinct toes, clean smooth soles, high arches, perfectly placed painted toenails on toes, delicate gold anklets, dangling heels, elegant legs crossed, foot fetish aesthetic',
  female_psycho: 'obsessive empty stare, innocent creepy smile, holding a smartphone, dimly lit bedroom, eerie tension, dark psychological atmosphere',
  male_stepdad: 'mature authority, whiskey glass, dark study, dominant presence',
  male_stepbrother: 'athletic casual, home setting, playful dominance',
  male_boss: 'executive power, dark office after hours, commanding presence',
  male_ceo: 'luxury penthouse, tailored suit removed, city skyline behind',
  male_bodyguard: 'protective intensity, black suit open, muscular frame',
  male_teacher: 'classroom after hours, intellectual allure, formal but unbuttoned',
  male_doctor: 'clinical privacy, white coat opened, professional control',
  male_firefighter: 'post-shift intimacy, heroic aura, warm skin, exhausted strength',
  male_trainer: 'gym after hours, athletic body, intensity and discipline',
  male_mma_fighter: 'fighter intensity, taped hands, sweat and determination',
  male_childhood_friend: 'familiar intimacy, casual warmth, home setting',
  male_neighbor: 'apartment intimacy, relaxed charm, natural closeness',
  male_basketball_player: 'athletic dominance, locker room privacy, competitive',
  male_barber: 'shop after close, leather apron, intimate grooming',
  male_musician: 'studio after recording, artistic vulnerability, guitar nearby',
  male_rapper: 'studio privacy, gold chains glint, dominant presence',
  male_chef: 'kitchen intimacy after service, apron discarded, warm authority',
  male_actor: 'dressing room intimacy, dramatic gaze, cinematic mood',
  male_tattoo_artist: 'tattoo studio privacy, neon lighting, tattoos visible',
  male_artist: 'studio with canvas, bohemian sensuality, painter hands',
  male_writer: 'library intimacy, intellectual seduction, glasses on',
  male_surfer_m: 'beach at sunset, athletic body glistening, primal sensuality',
  male_schoolmate: 'dorm room intimacy, youthful energy, playful tension',
  male_vampire_lord: 'gothic castle chamber, crimson candles, aristocratic dominance',
  male_demon_lord: 'hellish throne, black and gold armor removed, demonic power',
  male_werewolf_m: 'moonlit wilderness, tribal muscles, primal dominance',
  male_dark_hunter: 'rainy gothic alley, trench coat removed, scarred intensity',
  male_dragon_lord: 'volcanic cavern, treasure hoard behind, ancient power',
  male_elf_prince: 'elven palace chamber, ethereal elegance, aristocratic allure',
  male_oni_male: 'mountain shrine, red lanterns, primal demonic strength',
  male_knight: 'castle chamber, armor removed, honor and heat',
  male_angel_m: 'celestial clouds, divine golden light, sacred intimacy',
  male_incubus_lord: 'hellish red glow, dark aristocratic clothes, demonic wings, dominant presence',
  male_best_friends_bf: 'arrogant smirk, leaning against a wall, dominant energy, expensive clothes',
  male_best_friends_brother: 'protective older brother vibe, intense stare, muscular arms crossed',
  male_psycho: 'dominant vibe, slowly loosening his tie or adjusting his black leather gloves, looking down at the viewer with a terrifying calmness, dark luxury penthouse, shadowy lighting, possessive controlling aura',
}

const FACE_HIDDEN_FRAGMENT =
  "The subject's face is NOT visible in the photo. Use creative framing: selfie cropped at chin level, shot from behind, close-up on body and hands only, over-the-shoulder angle without face, face hidden by phone position, hair, turned away, or by an object. The face must NOT appear or must be completely obscured."

const FACE_PARTIAL_FRAGMENT =
  "The subject's face is only partially visible: side profile in soft shadow, three-quarter angle with hair covering one eye, face softly obscured by dim light or shadow, or turned to the side. Do not show a full clear frontal face."

const SFW_SCENE_PROMPTS: Record<number, string> = {
  1: `selfie photo taken by the character with the phone in hand, close to the body,
      framing: chest-up or waist-up selfie, face naturally cropped by phone position or turned away,
      pose: casual relaxed natural body posture, one hand holding the phone, weight on one leg,
      outfit: casual everyday clothes fully covered (oversized hoodie, plain t-shirt, comfortable sweater, casual jeans),
      environment: cozy home setting, warm afternoon daylight, soft natural window light,
      mood: wholesome, friendly, approachable, playful casual vibe,
      focus: casual outfit details, natural body language, hands holding phone, room atmosphere,
      detail level: high detail on fabric, hands, hair, room decor,
      avoid showing face clearly, mysterious framing,
      style: anime illustration, cel shading, muted color palette, soft cinematic lighting,
      no nudity, no suggestive content, safe for work, cozy anime aesthetic`,

  2: `mirror selfie in bedroom, phone in hand or one hand resting on hip,
      framing: waist-up mirror shot, face obscured by the phone, hair falling in front, or turned away,
      pose: flirty relaxed pose, weight shifted on one hip, subtle playful body language,
      one hand adjusting hair or resting on collarbone, slight hip tilt,
      outfit: slightly revealing casual outfit fully covered
              (crop top with high-waist jeans, fitted tank top, short summer skirt, thin knit sweater slipping off one shoulder) — no cleavage visible, no nudity,
      environment: cozy bedroom, warm intimate lighting, soft shadows, dim lamp in background,
      mood: flirty, playful, teasing, mysterious — inviting but safe,
      focus: body silhouette, outfit details, playful pose, hair movement, environment atmosphere,
      detail level: very high detail on fabric texture, hair strands, lighting on skin, room depth,
      avoid showing face clearly,
      style: anime illustration, cel shading, muted color palette, warm cinematic lighting with soft rim light,
      no nudity, no explicit content, safe for work, flirty anime aesthetic`,

  3: `seductive artistic photo in bedroom or bathroom, selfie-style composition,
      framing: artistic shot from neck down, or from behind, or from the side with strong shadow,
      face only partially visible: soft side profile in dim shadow, or hair covering the eyes,
      or turned fully away — elegant framing that hides or veils the face,
      pose: confident elegant seductive pose, artistic silhouette, graceful body language,
      one hand on hip or slowly tracing collarbone, subtle arched back, chin lifted slightly,
      outfit: elegant provocative lingerie or minimal but tasteful coverage
              (black lace bralette with silk robe slipping off one shoulder,
               sleek satin slip dress with thin straps,
               delicate lace set with thigh-high stockings,
               silk camisole and high-waist underwear) —
              very revealing but ALWAYS covered, no nudity, no exposed genitalia,
      environment: dim moody bedroom or elegant bathroom, warm intimate lighting,
                   single warm light source (bedside lamp, candle, or window at dusk),
                   soft shadows on skin, silk sheets visible, perfume bottle or wine glass nearby,
      mood: seductive, intimate, artistic, mysterious, tasteful tease —
            sensual but classy, elegant and confident,
      focus: body curves under fabric, elegant posture, lighting on skin and fabric,
             silk texture, lace details, environment atmosphere, artistic shadow play,
      detail level: extremely high detail on fabric, lace, lighting, skin tones, shadow gradients,
      strongly avoid showing face clearly — keep it mysterious,
      style: anime illustration, cel shading, muted color palette,
             dramatic cinematic lighting with rich shadows and warm rim light,
             high detail, best quality,
      no nudity, no explicit content, safe for work, elegant anime aesthetic`,
}

// ✅ PROMPTS SEMI-NSFW (Máximo sugerente, cero explícito)
const NSFW_SCENE_PROMPTS: Record<number, string> = {
  4: `intimate high-end boudoir photography, minimal tasteful clothing or delicate black lace lingerie, 
      very revealing but strategically covered at all times, alluring garter belt, sheer stockings, 
      artistic suggestive pose, from behind looking back over shoulder, arched back, 
      low intimate lighting, deep shadows on skin, bedroom setting with tangled silk sheets, 
      glossy skin, soft blush, parted lips, tempting invitation, undeniable chemistry, 
      heat and tension palpable, flushed skin, breathless expression, 
      sensual atmosphere, fabric slipping off one shoulder, 
      everything suggested nothing shown, the art of seduction and anticipation, 
      tasteful artistic composition, no exposed genitalia, no explicit sexual acts, no full nudity, safe for platform`,

  5: `artistic erotica masterpiece, tasteful implied coverage with strategic placement of silk sheets and dramatic shadows, 
      micro lingerie, sheer fabric, wet look, highly detailed glossy skin, sweat drops, 
      elegant artistic angles that conceal and reveal, low angle shot, extreme close-up on curves, 
      no exposed genitalia, no explicit sexual acts, no full nudity, no visible nipples, safe for platform, 
      high-end artistic composition, dramatic cinematic lighting, chiaroscuro, rim lighting, 
      peak intimacy and anticipation, longing gaze, magnetic attraction, 
      undeniable chemistry between the subject and the viewer, 
      post-intimacy atmosphere, sensual silence, maximum suggestion without explicit content, 
      the art of desire, everything suggested nothing shown`,
}

const AUTO_SCENES_FEMALE: Record<number, string> = {
  1: 'relaxed at home in a cozy room, natural soft smile, casual daylight atmosphere, warm and wholesome vibe',
  2: 'lying on her bed, playful flirty look toward the camera, warm intimate lighting, teasing energy',
  3: 'seductive pose in a dimly lit room, elegant lingerie, moody atmosphere, confident inviting gaze',
  4: 'intimate boudoir pose, kneeling on bed looking back over shoulder, soft shadows on skin, low warm lighting, private bedroom setting, sensual but tasteful, maximum suggestion without explicit content',
  5: 'artistic intimate composition, tangled sheets, dramatic cinematic lighting, elegant and tasteful, high-end boudoir editorial, the art of desire, everything suggested nothing shown',
}

const AUTO_SCENES_MALE: Record<number, string> = {
  1: 'relaxed at home in a cozy room, natural soft smile, casual daylight atmosphere, warm and wholesome vibe',
  2: 'lying on his bed, playful confident look toward the camera, warm intimate lighting, teasing energy',
  3: 'seductive pose in a dimly lit room, half-open shirt, moody atmosphere, intense inviting gaze',
  4: 'intimate boudoir pose, shirtless, soft shadows on muscles, low warm lighting, private bedroom setting, sensual but tasteful, maximum suggestion without explicit content',
  5: 'artistic intimate composition, tangled sheets, cinematic dramatic lighting, elegant and tasteful, high-end boudoir editorial, the art of desire, everything suggested nothing shown',
}

// ═══════════════════════════════════════════════════════════════
// 🧠 EL SISTEMA DE APRENDIZAJE DOBLE
// ═══════════════════════════════════════════════════════════════
const STOP_WORDS = new Set(['el', 'la', 'los', 'las', 'un', 'una', 'y', 'o', 'de', 'en', 'que', 'es', 'por', 'para', 'con', 'no', 'si', 'me', 'te', 'se', 'lo', 'mi', 'tu', 'su', 'al', 'del', 'como', 'mas', 'pero'])

function extractTagsFromText(text: string): string[] {
  if (!text) return []
  const words = text.toLowerCase().replace(/[^\w\sáéíóúñ]/g, '').split(/\s+/)
  return Array.from(new Set(words)).filter(w => w.length > 3 && !STOP_WORDS.has(w)).slice(0, 4)
}

async function calculateDynamicHeatScore(messages: string[], allowLegacyLearning=true): Promise<number> {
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
  if(allowLegacyLearning)try {
    const words = text.replace(/[^\w\sáéíóúñ]/g, '').split(/\s+/).filter(w => w.length > 2)
    if (words.length > 0) {
      const placeholders = words.map(() => '?').join(',')
      const triggers = await query<{ weight: number }>(`SELECT weight FROM learned_triggers WHERE word IN (${placeholders})`, words)
      const learnedScore = triggers.reduce((acc, t) => acc + t.weight, 0)
      if (learnedScore > 0) score += learnedScore * 5
    }
  } catch (e) {}
  const hotEmojis = /[🥵😈💦🍆💋❤️🔥]/g
  if (text.match(hotEmojis)) score += text.match(hotEmojis)!.length * 5
  return Math.min(score, 100)
}

async function learnHeatTriggers(messages: string[]) {
  try {
    const text = messages.join(' ').toLowerCase()
    const words = text.replace(/[^\w\sáéíóúñ]/g, '').split(/\s+/)
    const uniqueWords = Array.from(new Set(words)).filter(w => w.length > 2 && !STOP_WORDS.has(w))
    for (const word of uniqueWords) {
      await execute(`INSERT INTO learned_triggers (word, type, weight) VALUES (?, 'heat', 1) ON CONFLICT(word, type) DO UPDATE SET weight = weight + 1`, [word])
    }
  } catch (e) {}
}

function extractMoodFromMessages(messages: string[], heat: number): string {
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

function getLevelBucket(level: number): 'sfw' | 'nsfw' {
  return level <= 3 ? 'sfw' : 'nsfw'
}

function getContextLimitMessage(lang: 'es' | 'en', characterName: string): string {
  if (lang === 'en') return `*${characterName} smirks and shakes her head*\n\n"Wow, you really love this moment, huh? I think we've already explored this scene enough... let's try something different. Change the mood or the place, and I'll surprise you again."`
  return `*${characterName} sonríe de lado y niega con la cabeza*\n\n"Wow, veo que te encanta este momento, ¿eh? Creo que ya exploramos bastante esta escena... probemos algo diferente. Cambia el mood o el lugar, y te sorprendo otra vez."`
}

// ✅ FIX #4: Función atómica para evitar race conditions en los tokens VIP
async function consumeVipPhotoToken(tid: string, tx?:import('@/lib/photo-rights').PhotoSQL,characterId?:number,operationRef?:string): Promise<boolean> {
  const events=await import('@/lib/commercial-events')
  if(!tx&&characterId&&await events.commercialEpoch(db)){
    const local=await db.transaction('write');try{const result=await consumeVipPhotoToken(tid,local,characterId,operationRef);await local.commit();return result}catch(error){await local.rollback().catch(()=>{});throw error}
  }
  const read=async(sql:string,args:any[])=>tx?(await tx.execute({sql,args})).rows[0] as any:queryOne<any>(sql,args)
  const write=async(sql:string,args:any[])=>tx?tx.execute({sql,args}):execute(sql,args)
  const now = Math.floor(Date.now() / 1000)
  
  const user = await read(
    `SELECT photo_tokens, photo_tokens_at FROM users WHERE telegram_id = ?`, [tid]
  )
  if (!user) return false

  let tokens = user.photo_tokens || 0
  let lastAt = user.photo_tokens_at || now

  const daysPassed = Math.floor((now - lastAt) / 86400)
  if (daysPassed > 0) {
    tokens = Math.min(5, tokens + daysPassed)
    lastAt = tokens >= 5 ? now : lastAt + (daysPassed * 86400)
    await write(`UPDATE users SET photo_tokens = ?, photo_tokens_at = ? WHERE telegram_id = ?`, [tokens, lastAt, tid])
  }

  if (tokens < 1) return false

  // El WHERE photo_tokens > 0 asegura que no se reste si otra petición ya lo agotó
  const res = await write(
    `UPDATE users SET photo_tokens = photo_tokens - 1 WHERE telegram_id = ? AND photo_tokens > 0 RETURNING photo_tokens`,
    [tid]
  )
  
  if(res.rowsAffected>0&&tx&&characterId)await events.appendCommercialEvent(tx,{key:'quota:'+events.commercialNonce(),userId:tid,characterId,kind:'quota_consumed',mode:'vip',operationRef})
  return res.rowsAffected > 0
}

export async function POST(request: Request) {
  // Leave platform headroom (60s); include pre-generation work in this deadline.
  const deadlineAt = Date.now() + 50_000
  let recoverPhotoTokenFailure: (() => Promise<void>) | null = null
  try {
    const tid = request.headers.get('x-telegram-id-validated')
    if (!tid) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const body = await request.json().catch(() => ({}))
    if (body?.action === 'review_image_pilot') {
      // Retired action must never fall through to normal generation/economy.
      return NextResponse.json({ error: 'image_pilot_review_retired' }, { status: 410 })
    }
    const character_id = body?.character_id
    let userHint = typeof body?.description === 'string' ? body.description.trim().slice(0, 200) : ''
    let recent_messages: string[] = Array.isArray(body?.recent_messages)
      ? body.recent_messages.filter((m: any) => typeof m === 'string' && m.trim().length > 0).slice(-4)
      : []

    const isDirectRequest = body?.is_direct_request === true
    const isFantasyPass = body?.is_fantasy_pass === true 
    const isGiftPhoto = body?.is_gift_photo === true 
    const rawRequestId = body?.request_id
    if (rawRequestId !== undefined && rawRequestId !== null &&
        (typeof rawRequestId !== 'string' ||
         !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(rawRequestId.trim()))) {
      return NextResponse.json({ error: 'invalid_request_id' }, { status: 400 })
    }
    const requestId = typeof rawRequestId === 'string' ? rawRequestId.trim() : undefined

    if (body?.action === 'reconcile_operation') {
      // Stale clients must never fall through to an economic generation.
      return NextResponse.json({ error: 'reconciliation_endpoint_moved' }, { status: 410 })
    }
    // Context is the ordered, filtered last four non-empty strings actually used below.
    // Hint normalization is exactly the prompt's normalization; no mutable server selection.
    const intentFingerprint = buildRequestFingerprint([
      'image-intent-v2', character_id, userHint, isDirectRequest,
      isFantasyPass, isGiftPhoto, recent_messages, ...(body?.commercial_opportunity_id ? [body.commercial_opportunity_id] : []),
    ])

    // Suspendido hasta disponer de una recompensa acreditada por el servidor.
    // Rechazar antes de cargar/crear usuario, consumir recursos o generar imagen.
    if (isGiftPhoto) {
      return NextResponse.json({
        error: 'gift_photo_temporarily_unavailable',
        message: 'Las fotos de regalo están temporalmente suspendidas. No se ha consumido ningún recurso.',
      }, { status: 403 })
    }

    const character = await getCharacter(character_id, tid)
    if (!character) return NextResponse.json({ error: 'Personaje no encontrado' }, { status: 404 })

    const existing = await lookupTokenImageOperation({
      telegramId: tid, characterId: character_id, requestId, fingerprint: intentFingerprint,
    })
    if (existing) return NextResponse.json(existing.body, { status: existing.status })

    // Persisted operation/opportunity replay precedes gates; new work never does.
    let selectedBeforeActivation:any
    if(body?.commercial_opportunity_id){
      if(typeof body.commercial_opportunity_id!=='string'||!requestId||isDirectRequest||isFantasyPass||isGiftPhoto||userHint)return NextResponse.json({error:'invalid_commercial_opportunity'},{status:400})
      selectedBeforeActivation=await (await import('@/lib/commercial-opportunities')).readOpportunity(db,tid,character_id,body.commercial_opportunity_id)
      if(selectedBeforeActivation.status==='published')return NextResponse.json(JSON.parse(String(selectedBeforeActivation.result_json)))
    }
    if (!isOfficialCharacter(character.gender, character.archetype)) return NextResponse.json({error:'character_archived'},{status:410})

    const user = await ensureUser(tid)
    if (!user) return NextResponse.json({ error: 'Error cargando tu cuenta' }, { status: 500 })

    const activation=await import('@/lib/commercial-events')
    if(!activation.commercialPhotosEnabled())return NextResponse.json({error:'commercial_photos_disabled'},{status:503})
    if(!await activation.commercialPhotoStorageReady() ||
       (selectedBeforeActivation?.mode!=='pool'&&!await activation.commercialPhotoGenerationReady(character)))return NextResponse.json({error:'commercial_photo_services_unavailable'},{status:503})
    if(selectedBeforeActivation?.mode==='pool'&&!activation.commercialPhotoPoolEnabled())return NextResponse.json({error:'commercial_photo_pool_disabled'},{status:503})
    const privatePhotos=process.env.PHOTO_PRIVATE_DELIVERY_ENABLED==='true'
    let poolTicket:import('@/lib/commercial-events').PhotoPoolTicket|undefined
    const poolInstalled=(await (await import('@/lib/commercial-events')).readPhotoPool(db)).installed
    if(poolInstalled&&!privatePhotos)return NextResponse.json({error:'photo_private_configuration_required'},{status:503})
    if(privatePhotos){
      if(body?.photo_protocol!==1)return NextResponse.json({error:'photo_client_update_required'},{status:409})
      try {const {privatePhotoStorageReady}=await import('@/lib/photo-r2')
        if(!privatePhotoStorageReady())return NextResponse.json({error:'photo_storage_unavailable'},{status:503})
        const {requirePhotoSchema}=await import('@/lib/photo-catalog');await requirePhotoSchema()
        if(activation.commercialPhotoPoolEnabled()&&selectedBeforeActivation?.mode!=='pool')poolTicket=await activation.beginPhotoPoolGeneration(db)
      } catch {return NextResponse.json({error:'photo_schema_unavailable'},{status:503})}
    }
    const routing = resolveImageGenerationProfile(character)
    const turboSelection = routing.mode === 'identity_lora' ? routing : undefined
    if (turboSelection && !isCharacterImageDeliveryEnabled(turboSelection)) {
      return NextResponse.json({ error: 'turbo_delivery_disabled' }, { status: 403 })
    }
    const checkTurboRequest = () => {
      request.signal.throwIfAborted()
      if (Date.now() >= deadlineAt) throw new Error('operation_deadline_exceeded')
      if (turboSelection && !isCharacterImageDeliveryEnabled(turboSelection)) throw new Error('turbo_delivery_disabled')
    }

    const lang: 'es' | 'en' = user.language === 'en' ? 'en' : 'es'
    const userMsgCount = await countUserMessages(tid, character_id)
    let level = getLevelFromMessages(userMsgCount || 0) 
    
    if (isFantasyPass) {
      level = getLevelFromMessages(999) 
    }

    // Rest mode is evaluated BEFORE consuming any inventory token (C2/E1).
    const spendState = await getSpendState(tid)
    const isResting = spendState?.level === 'rest' && !isDirectRequest && !isFantasyPass

    // ✅ NEW: Revisar si tiene un Photo Token de la Ruleta ANTES de calcular costos
    const rightsApi=await import('@/lib/photo-rights')
    const rightsActive=await rightsApi.photoRightsSchemaPresent(db)
    if(privatePhotos&&!rightsActive)return NextResponse.json({error:'photo_schema_unavailable'},{status:503})
    const commerce=await import('@/lib/commercial-events')
    const commercial=await commerce.commercialEpoch(db)
    // Selected offers use a dedicated client endpoint. Revalidate and replay before ANY inventory consumption.
    if(body?.commercial_opportunity_id){
      const opportunities=await import('@/lib/commercial-opportunities'),id=body.commercial_opportunity_id
      if(typeof id!=='string'||!requestId||isDirectRequest||isFantasyPass||isGiftPhoto||userHint)return NextResponse.json({error:'invalid_commercial_opportunity'},{status:400})
      const selected=await opportunities.readOpportunity(db,tid,character_id,id)
      if(selected.status==='published')return NextResponse.json(JSON.parse(String(selected.result_json)))
      if(isResting)return NextResponse.json({error:'rest_mode'},{status:429})
      if(selected.mode==='pool'){
        const poolApi=await import('@/lib/photo-pool-delivery')
        try{
          const delivered=await poolApi.deliverExistingPhoto(db,{userId:tid,characterId:character_id,imageId:Number(selected.image_id),
            characterName:character.character_name,direct:false,price:getImageCost(level.level),level:level.level,isVip:!!await getActiveSubscription(tid),
            source:'pool',tagKey:'commercial:'+id,imageIndex:null,
            poolSelection:{userId:tid,characterKey:JSON.parse(String(selected.context_json)).characterKey,level:level.level,turbo:!!turboSelection,privateMode:privatePhotos,outfit:character.equipped_outfit??null,tagKey:JSON.parse(String(selected.context_json)).poolKey},
            beforeDelivery:tx=>opportunities.validatePoolOpportunity(tx,tid,character,level.level,id),
            onPublication:(tx,result)=>opportunities.finishOpportunity(tx,id,result),
            consumeVipQuota:tx=>consumeVipPhotoToken(tid,tx,character_id,'opportunity:'+id),
            recordDebit:tx=>insertGemTransaction({telegram_id:tid,amount:-getImageCost(level.level),transaction_type:'image',description:'Fotografia seleccionada'},tx),
            recordGeneration:tx=>insertImageGeneration({telegram_id:tid,character_id,tag_key:'commercial:'+id,model:'pool',level:level.level},tx)})
          return NextResponse.json(delivered)
        }catch(error){
          if(error instanceof Error&&error.message==='commercial_opportunity_published'){
            const row=await opportunities.readOpportunity(db,tid,character_id,id);if(row.status==='published')return NextResponse.json(JSON.parse(String(row.result_json)))
          }
          if(error instanceof Error&&error.message==='insufficient_gems')return NextResponse.json({error:'insufficient_gems'},{status:402})
          throw error
        }
      }
      const claimed=await opportunities.claimGenerationOpportunity(db,tid,character,level.level,id,requestId)
      const context=JSON.parse(String(claimed.context_json));userHint=context.scene??'';recent_messages=context.scene?[context.scene.replace(/_/g,' ')]:[]
    }
    const commercialIntent=commercial?'legacy:'+commerce.commercialNonce():undefined
    let economicRef:string|undefined=commercialIntent
    const restoreVipQuota=async()=>{
      if(!commercial)return execute(`UPDATE users SET photo_tokens = photo_tokens + 1 WHERE telegram_id = ?`,[tid])
      const tx=await db.transaction('write');try{
        await tx.execute({sql:'UPDATE users SET photo_tokens=photo_tokens+1 WHERE telegram_id=?',args:[tid]})
        await commerce.appendCommercialEvent(tx,{key:'quota-restored:'+commercialIntent,userId:tid,characterId:character_id,kind:'quota_restored',mode:'vip',operationRef:commercialIntent})
        await tx.commit()
      }catch(error){await tx.rollback().catch(()=>{});throw error}
    }
    const gemChange=async(delta:number,description:string)=>{
      const result=await commerce.changeCommercialGems(db,{userId:tid,characterId:character_id,delta,operationRef:economicRef},
        tx=>insertGemTransaction({telegram_id:tid,amount:delta,transaction_type:delta<0?'image':'refund',description},tx))
      if(delta<0&&result)economicRef=result.commercialRef
      return result
    }

    let usedPhotoToken = false
    let consumedPhotoTokenKey: string | null = null
    let photoTokenRefunded = false
    let photoTokenRefundAttempt: Promise<void> | null = null
    let operationId: number | null = null
    // Activo si el sistema de operaciones está habilitado (aunque no haya token).
    let operationActive = false

    let legacyImagePersisted = false
    let operationFailureAttempt: Promise<void> | null = null
    // Installed before consumption; only confirmed consumption enables recovery.
    const refundPhotoToken = (): Promise<void> => {
      if (!usedPhotoToken || photoTokenRefunded || operationId !== null || legacyImagePersisted) return Promise.resolve()
      if (photoTokenRefundAttempt) return photoTokenRefundAttempt
      photoTokenRefundAttempt = (async () => {
        await execute(
          `INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, 'photo_token', ?)`,
          [tid, consumedPhotoTokenKey]
        )
        photoTokenRefunded = true
      })()
      return photoTokenRefundAttempt
    }
    const recoverConsumedPhotoToken = (): Promise<void> => {
      if (!usedPhotoToken) return Promise.resolve()
      if (operationId === null) return refundPhotoToken()
      // Share in-flight/successful resolution; retry failures using persisted state.
      if (!operationFailureAttempt) {
        operationFailureAttempt = resolveOperationFailure(operationId)
          .then(() => {})
          .catch((error: unknown) => {
            operationFailureAttempt = null
            throw error
          })
      }
      return operationFailureAttempt
    }
    recoverPhotoTokenFailure = recoverConsumedPhotoToken

    if (!isFantasyPass && !isGiftPhoto && !isResting) {
      const prepared = await prepareTokenImageOperation({
        telegramId: tid,
        characterId: character_id,
        requestId,
        fingerprint: intentFingerprint,
      })
      if (prepared.kind === 'respond') {
        return NextResponse.json(prepared.body, { status: prepared.status })
      }
      if (prepared.kind === 'consumed' || prepared.kind === 'unavailable') {
        operationActive = true
      }
      if (prepared.kind === 'consumed') {
        operationId = prepared.operationId
        usedPhotoToken = true
        consumedPhotoTokenKey = prepared.itemKey
        // Mismo refuerzo de nivel que aplicaba el consumo legacy del token.
        if (level.level < 3) {
          const forcedLevel = Math.random() < 0.5 ? 3 : 4
          level = getLevelFromMessages(forcedLevel === 3 ? 15 : 40)
        }
      }
    }

    // Con inventario activo, el flujo legacy nunca vuelve a consumir tokens.
    if (!isFantasyPass && !isGiftPhoto && !isResting && !operationActive) {
      try {
        // Selección y borrado en UNA sola sentencia atómica (Turso/libSQL).
        // id es PK y el subselect LIMIT 1 devuelve como máximo una fila: la fila
        // devuelta por RETURNING prueba que ESTA petición consumió exactamente un token.
        // Sin fila no se marca el flag: no hay generación gratuita ni reembolso.
        const photoToken = await queryOne<{ id: number; item_key: string | null }>(
          `DELETE FROM user_inventory
           WHERE id = (
             SELECT id FROM user_inventory
             WHERE user_id = ? AND item_type = 'photo_token'
             ORDER BY id LIMIT 1
           )
           AND user_id = ? AND item_type = 'photo_token'
           RETURNING id, item_key`,
          [tid, tid]
        )
        if (photoToken) {
          usedPhotoToken = true
          consumedPhotoTokenKey = photoToken.item_key
          // Forzar nivel 3 o 4 si el nivel actual es menor
          if (level.level < 3) {
            const forcedLevel = Math.random() < 0.5 ? 3 : 4
            level = getLevelFromMessages(forcedLevel === 3 ? 15 : 40)
          }
          console.log(`[generate-image] 🎟️ Photo token consumed for user ${tid}, forced level ${level.level}`)
        }
      } catch (e) {
        if (usedPhotoToken) throw e
        console.warn('[generate-image] photo_token check failed:', e)
      }
    }

    const imageCost = getImageCost(level.level)
    const faceVisibility = getFaceVisibility(level.level)

    const vipSub = await getActiveSubscription(tid)
    const isVip = !!vipSub
    const seenIndices = await getSeenR2Indices(tid, character_id)

    if (isResting) {
      return NextResponse.json({ 
        error: 'rest_mode', 
        message: lang === 'es' 
          ? 'Has estado muy activo hoy. Descansa un poco, te esperaré mañana con más energía.' 
          : "You've been very active today. Rest a bit, I'll wait for you tomorrow with more energy." 
      }, { status: 429 })
    }

    // ✅ LÓGICA CORREGIDA EXACTA:
    let r2Index: number | null = null
    let candidateIndices: number[] = []
    if (level.level <= 3) {
      candidateIndices = [1, 2, 3]
    } else {
      candidateIndices = [1, 3, 4]
    }
    
    for (const idx of candidateIndices) {
      if (!seenIndices.has(idx)) {
        r2Index = idx
        break
      }
    }

    const genderKey = character.gender === 'male' ? 'male' : 'female'
    const characterKey = `${character.archetype}_${genderKey}`
    const r2Base = process.env.NEXT_PUBLIC_R2_PUBLIC_URL
    const useR2Static = !body?.commercial_opportunity_id && !privatePhotos && !turboSelection && !usedPhotoToken && r2Index !== null && !!r2Base && !isFantasyPass

    let source: 'r2_static' | 'pool' | 'generated' = 'generated'
    let imageUrl: string = ''
    let privateImageReference:string|null=null
    let blurUrl: string = ''
    let modelUsed: string = ''
    let providerUsed: 'runware' | 'wiro' | undefined
    let promptUsed = ''
    let imageId: number | null = null
    let publishedMessageId: number | null = null
    let fantasyPassId: number | null = null

    if (isFantasyPass) {
      const pass = await queryOne<{ id: number }>(
        `SELECT id FROM user_inventory WHERE user_id = ? AND item_type = 'fantasy_pass' LIMIT 1`,
        [tid]
      )
      if (!pass) {
        return NextResponse.json({ error: 'No tienes Pases de Fantasía' }, { status: 403 })
      }
      
      const deleted = await execute(`DELETE FROM user_inventory WHERE id = ?`, [pass.id])
      if (deleted.rowsAffected === 0) {
        return NextResponse.json({ error: 'Error al consumir el pase' }, { status: 500 })
      }
      fantasyPassId = pass.id
    }

    const imgCountRow = await queryOne<{ c: number }>(
      `SELECT COUNT(*) AS c FROM image_generations WHERE telegram_id = ? AND character_id = ?`,
      [tid, character_id]
    )
    const totalImagesSent = imgCountRow?.c || 0

    const heatScore = await calculateDynamicHeatScore(recent_messages,!commercial)
    
    if (!commercial && heatScore > 65 && recent_messages.length > 0) {
      await learnHeatTriggers(recent_messages)
    }
    
    // ✅ FIX #6: Si es el PRIMER mensaje de foto, siempre es gratis, sin importar el índice de R2.
    let isFree = totalImagesSent === 0
    
    if (usedPhotoToken) {
      isFree = true
    }
    
    let useVipQuota = false
    let gemsCharged = false

    const mood = extractMoodFromMessages(recent_messages, heatScore)
    const levelBucket = getLevelBucket(level.level)
    const normalizedTagKey = buildTagKey(character.archetype, genderKey, mood || 'default', levelBucket)

    const userTopTags = turboSelection || commercial ? [] : await getUserTopTags(tid, 3)
    const userTopTagsPrompt = userTopTags.length > 0 ? `user favorite elements: ${userTopTags.join(', ')}` : ''

    let turboComposition: ReturnType<typeof composeTurboPrompt> | undefined
    let turboPoolKey: string | undefined
    let turboPreparationError: unknown
    if (turboSelection) {
      try {
        checkTurboRequest()
        const outfit = character.equipped_outfit ? await queryOne<{ prompt_tag: string }>(
          `SELECT prompt_tag FROM gacha_outfits WHERE id = ?`, [character.equipped_outfit]
        ) : null
        const preferences = commercial ? [] : await getTurboUserTopTags(tid, turboSelection.characterKey)
        checkTurboRequest()
        turboComposition = composeTurboPrompt({ characterKey: turboSelection.characterKey,
          profile: turboSelection.profile, gender: character.gender, level: level.level,
          outfitKey: character.equipped_outfit, outfitPrompt: outfit?.prompt_tag,
          preferences, hint: userHint })
        turboPoolKey = buildTurboPoolKey({ ...turboComposition, characterKey: turboSelection.characterKey,
          profile: turboSelection.profile, level: level.level })
      } catch (error) {
        turboPreparationError = error
      }
    }

    if(!body?.commercial_opportunity_id && rightsActive && !usedPhotoToken && !isFantasyPass && !isGiftPhoto){
      const poolApi=await import('@/lib/photo-pool-delivery')
      const candidate=useR2Static
        ? await poolApi.ensureStaticPhoto(db,{gender:genderKey,archetype:character.archetype,index:r2Index!,level:level.level,userId:tid})
        : !userHint && mood && !turboPreparationError && (privatePhotos||r2Available)
          ? await poolApi.findReusablePhoto(db,{tagKey:turboPoolKey??normalizedTagKey,userId:tid,
              characterKey:`${genderKey}_${character.archetype}`,level:level.level,turbo:!!turboSelection,privateMode:privatePhotos,outfit:character.equipped_outfit??null})
          : null
      if(candidate){
        try {
          const delivered=await poolApi.deliverExistingPhoto(db,{userId:tid,characterId:character_id,imageId:Number(candidate.id),
            characterName:character.character_name,direct:isDirectRequest,price:imageCost,level:level.level,isVip,
            source:useR2Static?'r2_static':'pool',tagKey:normalizedTagKey,imageIndex:useR2Static?r2Index:null,
            poolSelection:{userId:tid,characterKey:`${genderKey}_${character.archetype}`,level:level.level,turbo:!!turboSelection,privateMode:privatePhotos,outfit:character.equipped_outfit??null,tagKey:turboPoolKey??normalizedTagKey},
            consumeVipQuota:tx=>consumeVipPhotoToken(tid,tx,character_id,commercialIntent),
            recordDebit:tx=>insertGemTransaction({telegram_id:tid,amount:-imageCost,transaction_type:'image',description:`Generación directa nivel ${level.level}`},tx),
            recordGeneration:tx=>insertImageGeneration({telegram_id:tid,character_id,tag_key:normalizedTagKey,model:useR2Static?'r2':'pool',level:level.level},tx)})
          if(delivered.cost>0){try{await updateSpendState(tid,delivered.cost)}catch{console.warn('[photo] spend projection pending')}}
          if(useR2Static){try{await markImageSeen(tid,character_id,r2Index!,false)}catch{}}
          else if(!delivered.canonical_replay)incrementPoolImageUse(Number(candidate.id)).catch(()=>{})
          return NextResponse.json({...delivered,face_visibility:faceVisibility,model:useR2Static?'r2':'pool'})
        }catch(error){
          if(error instanceof Error && error.message==='insufficient_gems')return NextResponse.json({error:'insufficient_gems'},{status:402})
          throw error
        }
      }
    }
    if (isFantasyPass || isGiftPhoto) {
      isFree = true
      useVipQuota = false
    } else {
      if (isVip && !isFree && !isDirectRequest) {
        // ✅ FIX #4: Llamada atómica pasando solo el tid
        const hasToken = await consumeVipPhotoToken(tid,undefined,character_id,commercialIntent)
        if (hasToken) {
          useVipQuota = true
        }
      }

      if (isDirectRequest && !isFree && !useVipQuota) {
        const charged = commercial ? await gemChange(-imageCost,`Generación directa nivel ${level.level}`) : await queryOne<{ purchased_gems: number, gems: number }>(
          `UPDATE users SET purchased_gems = purchased_gems - ?, gems = gems - ? WHERE telegram_id = ? AND purchased_gems >= ? RETURNING purchased_gems, gems`,
          [imageCost, imageCost, tid, imageCost]
        )
        
        if (!charged) {
          return NextResponse.json({ error: 'insufficient_gems', message: lang === 'es' ? `Necesitas ${imageCost} gemas compradas.` : `You need ${imageCost} purchased gems.` }, { status: 402 })
        }
        
        gemsCharged = true
        if(!commercial)await insertGemTransaction({ telegram_id: tid, amount: -imageCost, transaction_type: 'image', description: `Generación directa nivel ${level.level}` })
        await updateSpendState(tid, imageCost)
        isFree = false 
      } 
      else if (!isDirectRequest && !isFree && !useVipQuota && (user.purchased_gems || 0) < imageCost) {
         return NextResponse.json({ error: 'insufficient_gems', message: `Necesitas ${imageCost} gemas compradas.` }, { status: 402 })
      }
    }

    if (useR2Static) {
      source = 'r2_static'
      
      const r2FileName = `${genderKey}_${character.archetype}_${r2Index}.jpg?v=8`
      imageUrl = r2FileName
      blurUrl = r2FileName
      modelUsed = 'r2'
      
      const r2BaseUrl = process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.replace(/\/$/, '') || ''
      const fullOrigUrl = `${r2BaseUrl}/${r2FileName}`
      const tagKeyForR2 = `r2_${character.archetype}_${genderKey}_${r2Index}_${level.level}`
      
      const ins = await execute(
        `INSERT INTO generated_images 
         (tag_key, archetype, gender, mood, level_bucket, r2_key, blur_r2_key, character_key, max_level, status, r2_url, prompt_used, first_user_id) 
         VALUES (?, ?, ?, 'static', ?, ?, ?, ?, ?, 'active', ?, 'static_r2', ?)`,
        [
          tagKeyForR2, 
          character.archetype, 
          genderKey, 
          levelBucket, 
          r2FileName, 
          r2FileName, 
          characterKey, 
          level.level, 
          fullOrigUrl, 
          tid
        ]
      )
      imageId = Number(ins.lastInsertRowid)
      
      try { await markImageSeen(tid, character_id, r2Index!, false) } catch (markErr) {}
    } else {
      let poolHit = false
      const usePool = !body?.commercial_opportunity_id && !rightsActive && !userHint && !!mood && (privatePhotos || r2Available) && !isFantasyPass && !isGiftPhoto && !usedPhotoToken

      if (usePool && !turboPreparationError) {
        try {
          const available = turboSelection
            ? await getAvailableTurboPoolImage(turboPoolKey!, tid, characterKey, level.level)
            : await getAvailablePoolImage(normalizedTagKey, tid)
          if (turboSelection) checkTurboRequest()
          if (available) {
            imageUrl = available.r2_key
            blurUrl = available.blur_r2_key || available.r2_key
            imageId = available.id
            source = 'pool'
            modelUsed = 'pool'
            promptUsed = available.prompt_used
            if (!turboSelection) poolHit = true
            await markPoolImageViewed(available.id, tid, character_id)
            incrementPoolImageUse(available.id).catch(() => {})
            if (turboSelection) {
              checkTurboRequest()
              poolHit = true
            }
          }
        } catch (poolErr) {
          if (turboSelection) turboPreparationError = poolErr
        }
      }

      if (!poolHit) {
        source = 'generated'
        
        const reservation = await execute(
          `INSERT INTO image_generations (telegram_id, character_id, tag_key, model, level)
           SELECT ?, ?, ?, ?, ?
           WHERE (
             SELECT COUNT(*) FROM image_generations
             WHERE telegram_id = ? AND tag_key = ? AND created_at >= datetime('now', '-30 days')
           ) < ?
           ${operationId === null ? '' : `AND EXISTS (
             SELECT 1 FROM inventory_operation_results
             WHERE id = ? AND status = 'pending' AND provider_started_at IS NULL
           )`}`,
          [tid, character_id, normalizedTagKey,
            operationId === null ? 'pending' : `pending:operation:${operationId}`,
            level.level, tid, normalizedTagKey, MAX_GENERATIONS_PER_CONTEXT_PER_USER, ...(operationId === null ? [] : [operationId])]
        )

        // ✅ FIX #5: Si falla el límite de contexto, reembolsamos TODO (gemas, tokens, pases)
        if (reservation.rowsAffected === 0) {
          if (operationId !== null) {
            const prior = await lookupTokenImageOperation({
              telegramId: tid, characterId: character_id, requestId, fingerprint: intentFingerprint,
            })
            if (prior && prior.body.error !== 'operation_in_progress') {
              return NextResponse.json(prior.body, { status: prior.status })
            }
            try { await recoverConsumedPhotoToken() }
            catch (resolutionError) {
              console.error('[generate-image] operation resolution failed:', resolutionError)
            }
            return NextResponse.json({ error: 'context_limit_reached', message: getContextLimitMessage(lang, character.character_name) }, { status: 429 })
          }
          if (gemsCharged) {
            if(commercial){await gemChange(imageCost,'Reembolso por límite de contexto')}else{
            await execute(`UPDATE users SET purchased_gems = purchased_gems + ?, gems = gems + ? WHERE telegram_id = ?`, [imageCost, imageCost, tid])
            await insertGemTransaction({ telegram_id: tid, amount: imageCost, transaction_type: 'refund', description: 'Reembolso por límite de contexto' })
            }
          }
          if (useVipQuota) {
            await restoreVipQuota()
          }
          await refundPhotoToken()
          if (isFantasyPass && fantasyPassId) {
            await execute(`INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, 'fantasy_pass', 'level_5')`, [tid])
          }
          return NextResponse.json({ error: 'context_limit_reached', message: getContextLimitMessage(lang, character.character_name) }, { status: 429 })
        }

        const generationId = Number(reservation.lastInsertRowid)
        const budget = createOperationBudget(deadlineAt, request.signal)

        try {
          budget.check()
          if (turboPreparationError) throw turboPreparationError
          // Select only on the generation branch, inside the existing refund boundary.
          // Reserve up to 20s for storage/persistence; no retries or provider fallback.
          const selected = await createImageProvider({
            deadlineAt: deadlineAt - 20_000,
            signal: budget.signal,
          }, character)
          budget.check()
          if (turboSelection || selected.identityProfile || selected.capabilities?.architecture === 'z_image_turbo') {
            checkTurboRequest()
            if (!turboSelection || !selected.identityProfile || !turboComposition ||
                selected.providerId !== 'runware' || selected.modelId !== turboSelection.profile.model ||
                selected.identityProfile.characterKey !== turboSelection.characterKey ||
                JSON.stringify(selected.identityProfile.profile) !== JSON.stringify(turboSelection.profile) ||
                !isCharacterImageDeliveryEnabled(selected.identityProfile)) {
              throw new Error('turbo_selection_mismatch')
            }
          }
          providerUsed = selected.providerId
          modelUsed = selected.modelId

          const autoScenes = character.gender === 'male' ? AUTO_SCENES_MALE : AUTO_SCENES_FEMALE
          const sceneHint = userHint || autoScenes[level.level] || autoScenes[1]
          const NO_GENITALIA = 'tasteful artistic composition, strategic coverage, high-end boudoir photography aesthetic, safe for platform, elegant, implied nudity only, no visible nipples, no exposed genitals'

          let imagePrompt: string
          if (turboComposition) {
            imagePrompt = turboComposition.prompt
          } else {
          const genderTag = character.gender === 'male' ? '1boy, male' : '1girl, female'
          const dna = CHARACTER_DNA[`${character.gender}_${character.archetype}`] || 'anime character'
          
          const IDENTITY_LOCK = selected.identityProfile ? '' : `(exact same character, identical face, consistent facial features, same eye color, same hair color:1.8, recognizable identity:2.0), ${dna}`
          const QUALITY_CONTROL_PROMPT = `(masterpiece, best quality, highres:1.2), solo, single character, ${genderTag}, only one person in frame, perfect anatomy, perfect hands, five fingers, perfect legs, perfect feet, smooth detailed skin, correct proportions, no mutations, no extra limbs, no missing limbs, no multiple people, no deformed hands, no extra fingers, perfectly sized hands, correct hand size, hand in mid-ground, no giant hands touching the lens, natural pose`

          let outfitPrompt = ''
          if (character.equipped_outfit) {
            const outfitData = await queryOne<{ prompt_tag: string }>(
              `SELECT prompt_tag FROM gacha_outfits WHERE id = ?`,
              [character.equipped_outfit]
            )
            if (outfitData) {
              outfitPrompt = `${outfitData.prompt_tag}, `
            }
          }

          if (level.level <= 3) {
            const scene = SFW_SCENE_PROMPTS[level.level] || SFW_SCENE_PROMPTS[1]
            let faceRule = ''
            if (faceVisibility === 'hidden') faceRule = FACE_HIDDEN_FRAGMENT
            else if (faceVisibility === 'partial') faceRule = FACE_PARTIAL_FRAGMENT
            
            imagePrompt = [QUALITY_CONTROL_PROMPT, IDENTITY_LOCK, outfitPrompt, 'highly detailed anime illustration, cel shading, soft cinematic lighting', scene, sceneHint, faceRule, userTopTagsPrompt, 'muted color palette, elegant composition, best quality, masterpiece', 'safe for work, no nudity, no explicit content'].filter((s) => s && s.length > 0).join(', ')
          } else {
            const facePrompt = selected.identityProfile ? '' : getCharacterFace(character.archetype, character.gender)
            const clothing = getClothingLevel(level.level)
            const scene = NSFW_SCENE_PROMPTS[level.level] || NSFW_SCENE_PROMPTS[4]
            const archetypeHint = selected.identityProfile ? '' : ARCHETYPE_IMAGE_HINTS[`${character.gender}_${character.archetype}`] || ''
            const moodFragment = mood ? MOOD_FRAGMENTS[mood] || '' : ''
            
            const fantasyPrefix = isFantasyPass 
              ? 'ultra rare secret intimate moment, highly exclusive fantasy scene, ultimate seduction, peak desire, cinematic masterpiece, ' 
              : isGiftPhoto 
                ? 'thankful expression, showing off new clothes, exclusive gift, ' 
                : ''

            imagePrompt = [QUALITY_CONTROL_PROMPT, IDENTITY_LOCK, fantasyPrefix, outfitPrompt, facePrompt, 'anime style, cel shading, moody atmospheric lighting, deep shadows, muted color palette, cinematic dark tones, detailed anime eyes', clothing, scene, archetypeHint, moodFragment, sceneHint, userTopTagsPrompt, NO_GENITALIA, 'beautiful cinematic lighting, 2D illustration, best quality, dynamic camera angle, shallow depth of field, cinematic composition'].filter((s) => s && s.length > 0).join(', ')
          }

          }
          promptUsed = imagePrompt
          const seedUrl = getCharacterImageUrl(character.archetype, character.gender)
          const referenceIdentity = resolveCharacterImageIdentity(character, seedUrl)
          const identity = selected.identityProfile ? Object.freeze({ ...referenceIdentity,
            mode: 'identity_lora' as const, version: selected.identityProfile.profile.version,
            profile: selected.identityProfile.profile,
          }) : referenceIdentity
          budget.check()
          // El intento se confirma en BD ANTES de invocar al proveedor.
          if (operationId !== null) {
            const proceed = await beginProviderAttempt(operationId)
            if (!proceed) throw new Error('operation_provider_already_started')
          }
          await execute(`UPDATE image_generations SET model = ? WHERE id = ?`,
            [`${providerUsed}:${modelUsed}`, generationId])
          const { imageUrl: rawUrl } = await selected.provider.generate({
            prompt: imagePrompt, referenceImageUrl: seedUrl, level: level.level, identity,
          })
          budget.check()
          if (operationId !== null) {
            await recordProviderFinished(operationId)
            await recordGenerated(operationId)
          }
          const stored = await storeGeneratedImage(rawUrl, budget.signal, {
            characterKey: `${genderKey}_${character.archetype}`,
            poolTicket,category: isFantasyPass || usedPhotoToken ? 'exclusive' : userHint ? 'private' : turboComposition ? 'reusable' : 'unclassified',
            metadata: {provenance:'generated',model:modelUsed,provider:providerUsed,level:level.level,
              outfit:character.equipped_outfit ?? null,scene:turboComposition?.sceneKey ?? mood,
              profileVersion:turboSelection?.profile.version ?? null,
              poolKey:turboPoolKey ?? normalizedTagKey},
          })
          budget.check()
          if (operationId !== null) {
            await recordStoredImage(operationId, {
              imageUrl: stored.imageUrl, r2Key: stored.r2Key, blurR2Key: stored.blurR2Key,
            })
          }
          if(privatePhotos){
            const parsed=(await import('@/lib/photo-contracts')).parsePhotoReference(stored.imageUrl)
            if(!parsed||parsed.variant!=='original')throw Error('private_photo_reference_required')
            privateImageReference=stored.imageUrl
          }
          const origKey = stored.r2Key
          const blurKey = stored.blurR2Key
          imageUrl = origKey
          blurUrl = blurKey
          const fullOrigUrl = stored.imageUrl

          if (operationId !== null) {
            // Publicación atómica: imagen + oferta + mensaje + operación/reserva.
            const published = await publishPreparedImageOperation({
              operationId,
              telegramId: tid,
              characterId: character_id,
              image: {
                tagKey: turboPoolKey ?? normalizedTagKey,
                archetype: character.archetype,
                gender: genderKey,
                mood: mood || 'default',
                levelBucket,
                r2Key: origKey,
                blurR2Key: blurKey,
                characterKey,
                maxLevel: level.level,
                imageUrl: fullOrigUrl,
                promptUsed: imagePrompt,
                firstUserId: tid,
              },
              offer: { priceGems: 0, source: 'generated' },
              messageContent: `*${character.character_name} te envía una foto*\n\n![Selfie](${fullOrigUrl})`,
            })
            if (published.kind !== 'published') throw new Error('operation_not_published')
            imageId = published.imageId
            publishedMessageId = published.messageId
          } else {
          const ins = await execute(
            `INSERT INTO generated_images 
             (tag_key, archetype, gender, mood, level_bucket, r2_key, blur_r2_key, character_key, max_level, status, r2_url, prompt_used, first_user_id) 
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
            [
              turboPoolKey ?? normalizedTagKey,
              character.archetype, 
              genderKey, 
              mood || 'default', 
              levelBucket, 
              origKey, 
              blurKey, 
              characterKey, 
              level.level, 
              fullOrigUrl, 
              imagePrompt, 
              tid
            ]
          )
          legacyImagePersisted = true
          imageId = Number(ins.lastInsertRowid)
          }

        } catch (imgError) {
          if(commercial){try{await commerce.recordCommercialStandalone(db,{key:operationId?'failed-operation:'+operationId:'failed:'+commercialIntent,userId:tid,characterId:character_id,
            operationId:operationId??undefined,operationRef:economicRef,kind:'operation_failed',payload:{provider_outcome:providerUsed?'uncertain':'not_confirmed_started'}})}catch{/* Financial/operation state remains the source of truth. */}}
          // ✅ FIX #2, #3: Reembolso robusto si falla la generación o R2
          try {
            if (operationId === null) {
              await execute(`DELETE FROM image_generations WHERE id = ?`, [generationId])
            }
          } catch {
            // Cleanup must not prevent the existing economic/provider resolution.
            console.error('[generate-image] generation cleanup failed')
          }

          if (operationId !== null) {
            // La decisión de reembolso depende del estado PERSISTIDO del proveedor.
            try { await recoverConsumedPhotoToken() }
            catch (resolutionError) {
              console.error('[generate-image] operation resolution failed:', resolutionError)
            }
            try { await releaseFailedTokenImageQuota(operationId) }
            catch { console.error('[generate-image] generation cleanup failed') }
            console.error('[generate-image] generation pipeline failed:', imgError)
            return NextResponse.json({ error: 'Error al generar la imagen' }, { status: 500 })
          }
          
          if (gemsCharged) {
            if(commercial){await gemChange(imageCost,'Reembolso por fallo en generación')}else{
            await execute(`UPDATE users SET purchased_gems = purchased_gems + ?, gems = gems + ? WHERE telegram_id = ?`, [imageCost, imageCost, tid])
            await insertGemTransaction({ telegram_id: tid, amount: imageCost, transaction_type: 'refund', description: 'Reembolso por fallo en generación' })
            }
          }
          
          if (useVipQuota) {
            await restoreVipQuota()
          }

          await refundPhotoToken()

          if (isFantasyPass && fantasyPassId) {
            await execute(`INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, 'fantasy_pass', 'level_5')`, [tid])
          }
          
          console.error('[generate-image] generation pipeline failed:', imgError)
          return NextResponse.json({ error: 'Error al generar la imagen' }, { status: 500 })
        } finally {
          budget.dispose()
        }
      }
    }

    let newGems = user.gems || 0
    let newPurchasedGems = user.purchased_gems || 0
    
    let offerId: number | null = null
    let publicBlurUrl = ''
    let isLocked = false

    if (isDirectRequest || isFantasyPass || isGiftPhoto) {
      if (gemsCharged) {
        newGems -= imageCost
        newPurchasedGems -= imageCost
      }
    } else if (operationId === null) {
      const offerPrice = isFree || useVipQuota ? 0 : imageCost
      const base = process.env.NEXT_PUBLIC_R2_PUBLIC_URL || ''
      
      publicBlurUrl = privatePhotos
        ? privateImageReference!.replace('&variant=original','&variant=preview')
        : `${base.replace(/\/$/, '')}/${blurUrl}`

      await execute(
        `INSERT OR IGNORE INTO photo_offers (user_id, image_id, character_id, price_gems, source) VALUES (?, ?, ?, ?, ?)`,
        [tid, imageId, character_id, offerPrice, source]
      )
      
      const offer = await queryOne<{ id: number }>(
        `SELECT id FROM photo_offers WHERE user_id = ? AND image_id = ?`,
        [tid, imageId]
      )
      
      if (offer) {
        offerId = offer.id
      }

      if (offerPrice === 0) {
        if (offerId) {
          await execute(`UPDATE photo_offers SET state = 'unlocked', unlocked_at = unixepoch() WHERE id = ?`, [offerId])
        }
        await execute(`UPDATE generated_images SET status = 'active' WHERE id = ?`, [imageId])
      } else {
        isLocked = true
      }
    }

    if (source !== 'generated') {
      await insertImageGeneration({ telegram_id: tid, character_id, tag_key: normalizedTagKey, model: source === 'r2_static' ? 'r2' : 'pool', level: level.level })
    }

    if(privatePhotos && imageId && !rightsActive){
      const {parsePhotoReference}=await import('@/lib/photo-contracts')
      const ref=privateImageReference
      if(!ref)throw new Error('private_photo_reference_required')
      await (await import('@/lib/photo-catalog')).linkPhotoDelivery({imageId,photoId:parsePhotoReference(ref)!.photoId,
        userId:tid,unlocked:!isLocked})
    }
    let insertedMsgId: number | undefined = publishedMessageId ?? undefined
    try {
      if (operationId === null) {
      const base = process.env.NEXT_PUBLIC_R2_PUBLIC_URL || ''
      const fullOrigUrl = privatePhotos
        ? privateImageReference!
        : `${base.replace(/\/$/, '')}/${imageUrl}`
      
      // ✅ FIX #1: Usar isLocked real en lugar de solo verificar offerId
      const imageMessageContent = isLocked
        ? `*${character.character_name} te envía una foto*\n\n![Selfie](locked:${offerId}@${publicBlurUrl})`
        : `*${character.character_name} te envía una foto*\n\n![Selfie](${fullOrigUrl})`

      const inserted = rightsActive && imageId ? await (async()=>{
        const tx=await db.transaction('write')
        try{
          const message=await tx.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES(?,?,'assistant',?) RETURNING id",args:[tid,character_id,imageMessageContent]})
          const id=Number(message.rows[0].id)
          await rightsApi.registerPublishedPhoto(tx,{imageId:imageId!,userId:tid,characterId:character_id,messageId:id,unlocked:!isLocked,source:'legacy_result',mode:gemsCharged?'gems':useVipQuota?'vip':usedPhotoToken||isFantasyPass?'inventory':'free',operationRef:economicRef,classification:usedPhotoToken||isFantasyPass?'exclusive':userHint?'private':undefined})
          await tx.commit();return {id}
        }catch(error){await tx.rollback().catch(()=>{});throw error}
      })() : await insertMessage({ telegram_id: tid, character_id, role: 'assistant', content: imageMessageContent })
      insertedMsgId = inserted?.id
      }
    } catch (persistErr) {if(rightsActive)throw persistErr}

    if (imageId && (!turboSelection || source === 'generated')) {
      const autoTags = turboComposition ? [...turboComposition.selectedTags] : [
        ...extractTagsFromText(userHint),
        mood,
        levelBucket,
        character.archetype
      ].filter(Boolean) as string[]

      if (autoTags.length > 0) {
        await saveContentTags(imageId, autoTags)
      }
    }

    if (operationId !== null) {
      try { await recordDelivered(operationId) } catch {}
    }

    // ✅ FIX #1: Devolver las URLs correctas según si está bloqueada o no
    const finalResult={
      is_locked: isLocked,
      offer_id: isLocked ? offerId : null,
      blur_url: isLocked ? publicBlurUrl : undefined,
      image_url: !isLocked ? (privatePhotos ? privateImageReference
        : `${process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.replace(/\/$/, '')}/${imageUrl}`) : undefined,
      remaining_gems: newGems, 
      remaining_purchased_gems: newPurchasedGems,
      level: level.level,
      cost: gemsCharged ? imageCost : 0, 
      free: isFree,
      vip_quota: useVipQuota,
      fantasy_pass_used: isFantasyPass, 
      gift_photo_used: isGiftPhoto, 
      source,
      image_index: r2Index,
      face_visibility: faceVisibility,
      model: modelUsed,
      provider: providerUsed,
      heat_score: heatScore,
      message_id: insertedMsgId,
      photo_token_used: usedPhotoToken,
    }
    if(body?.commercial_opportunity_id){const opportunities=await import('@/lib/commercial-opportunities');const tx=await db.transaction('write');try{await opportunities.finishOpportunity(tx,body.commercial_opportunity_id,finalResult);await tx.commit()}catch(error){await tx.rollback().catch(()=>{});throw error}}
    return NextResponse.json(finalResult)
  } catch (error: any) {
    if(error instanceof Error&&/^commercial_(opportunity|context|opportunities)/.test(error.message))return NextResponse.json({error:error.message},{status:error.message==='commercial_opportunities_unavailable'?503:409})
    try {
      await recoverPhotoTokenFailure?.()
    } catch (resolutionError) {
      console.error('[generate-image] operation resolution failed:', resolutionError)
    }
    console.error('[generate-image] fatal error:', error)
    return NextResponse.json({ error: 'Error al generar la imagen' }, { status: 500 })
  }
}
