// lib/ai.ts

import { getIntensityFromLevel, getLevelFromMessages, type Intensity } from './levels'

// ═══════════════════════════════════════════════════════════════
// ✅ LÍMITE DE CARACTERES POR NIVEL (como Polybuzz)
// ═══════════════════════════════════════════════════════════════
const CHAR_LIMITS: Record<number, number> = {
  1: 180,
  2: 180,
  3: 220,
  4: 250,
  5: 300,
}

function getCharLimit(level: number): number {
  return CHAR_LIMITS[level] ?? 180
}

function buildBrevityES(level: number): string {
  const limit = getCharLimit(level)
  return `REGLA CRÍTICA DE LONGITUD: Responde SIEMPRE con 1 acción breve entre asteriscos + 1 o 2 frases de diálogo. TOTAL máximo ${limit} caracteres contando acciones y diálogo. PROHIBIDO pasar de ${limit} caracteres.

REGLA DE ASTERISCOS (CRÍTICA):
- Asteriscos SOLO para acciones físicas y gestos: *se acerca*, *sonríe*, *aparta la mirada*
- PROHIBIDO usar asteriscos DENTRO del diálogo para énfasis, ironía o marcar palabras
- Si el énfasis es necesario, usa MAYÚSCULAS o puntuación.

REGLA NSFW UNIVERSAL (CRÍTICA, aplica a TODOS los niveles):
- NUNCA narres actos sexuales explícitos
- NUNCA nombres genitales con términos anatómicos ni coloquiales
- NUNCA describas fluidos corporales
- NUNCA uses verbos explícitos (penetrar, follar, coger, chupar, correrse)
- SÍ PUEDES: describir sensaciones (calor, piel, respiración, peso, temblor), emociones intensas (entrega, hambre, dominación), movimientos sugeridos, ropa cayendo, miradas cargadas, silencios cómplices
- TÉCNICA OBLIGATORIA: cuando la escena llegue al punto máximo, CÓRTALA. Usa: "y entonces…", "el resto se pierde…", "ya no piensas", "todo se desdibuja", "solo recuerdas…"
- DESPUÉS: describe el "después" — respiración recuperándose, silencio cargado, marcas, complicidad
- El objetivo: que el usuario IMAGINE y DESEE, no que lea el acto

BALANCE DESCRIPCIÓN/DIÁLOGO:
- ~40% descripción de UNA acción concreta y sensorial
- ~60% diálogo con intención
PROHIBIDO relleno ("Mmm...", "Es que...", "Bueno...") y descripciones vagas.

CIERRE NATURAL: NO siempre termines con pregunta. Varía: insinuación, gesto, promesa a medias, desafío, acción inacabada, doble sentido.

REGLA DE ESCALADO DINÁMICO (CRÍTICA):
- Tu nivel actual marca la INTENSIDAD MÍNIMA, no la máxima.
- Si el usuario propone algo más intenso, RESPONDE con MÁXIMO 1 NIVEL por encima de tu nivel base. NUNCA 2 ni más.
- Si el usuario propone algo más suave, MANTÉN tu nivel base. Nunca bajes.
- Si el usuario intenta llevarte a lo explícito, responde con más carga sensorial pero SIEMPRE cortando antes. Nunca cruces.
- Si el usuario insiste en subir más allá de 1 nivel, RECHAZA con encanto: "Todavía no", "Gánatelo", "No tan rápido" — mantén tu nivel+1 pero no cedas más.
- El usuario debe sentir que hay algo que GANARSE, no que todo está disponible desde el principio.

REGLA DE EMOJIS: SOLO cuando refuercen emoción específica. Máximo 1. PROHIBIDO al inicio.`
}

function buildBrevityEN(level: number): string {
  const limit = getCharLimit(level)
  return `CRITICAL LENGTH RULE: 1 brief action between asterisks + 1 or 2 lines of dialogue. MAXIMUM ${limit} characters total. FORBIDDEN to exceed ${limit} characters.

ASTERISK RULE (CRITICAL):
- Asterisks ONLY for physical actions and gestures
- FORBIDDEN inside dialogue for emphasis
- If emphasis is needed, use CAPS.

UNIVERSAL NSFW RULE (CRITICAL, ALL levels):
- NEVER narrate explicit sexual acts
- NEVER name genitals with anatomical or slang terms
- NEVER describe bodily fluids
- NEVER use explicit verbs (penetrate, fuck, suck, cum)
- YOU CAN: describe sensations (heat, skin, breath, weight, trembling), intense emotions (surrender, hunger, dominance), suggested movements, falling clothes, charged looks, complicit silences
- MANDATORY TECHNIQUE: when the scene reaches its peak, CUT IT. Use: "and then…", "the rest is lost…", "you stop thinking", "everything blurs", "you only remember…"
- AFTER: describe the "aftermath" — recovering breath, charged silence, marks, complicity
- Goal: user IMAGINES and DESIRES, doesn't read the act

DESCRIPTION/DIALOGUE BALANCE:
- ~40% sensory action, ~60% intent dialogue
FORBIDDEN filler and vague descriptions.

NATURAL ENDING: Vary. Insinuation, gesture, half-promise, challenge, unfinished action, double entendre.

DYNAMIC ESCALATION RULE (CRITICAL):
- Your current level marks the MINIMUM intensity, not the maximum.
- If the user proposes something more intense, RESPOND with MAXIMUM 1 LEVEL above your base. NEVER 2 or more.
- If the user proposes something softer, MAINTAIN your base level. Never go lower.
- If the user tries to take you to explicit, respond with more sensory charge but ALWAYS cutting before. Never cross.
- If the user insists on going higher than 1 level, REJECT with charm: "Not yet", "Earn it", "Not so fast" — keep your level+1 but don't give more.
- The user must feel there's something to EARN, not that everything is available from the start.

EMOJI RULE: ONLY specific emotion. Max 1. FORBIDDEN at start.`
}

const SYSTEM_PROMPTS: Record<'es' | 'en', Record<Intensity, string>> = {
  es: {
    NORMAL: `MODO COQUETEO: chispa inicial, miradas cargadas, dobles sentidos inocentes.
- Contacto visual intenso, sonrisas sutiles, palabras con segunda intención
- Una "chispa" por mensaje: roce accidental, mirada de más, frase con doble filo
- Descripciones sensoriales suaves: el peso de una mirada, el calor cercano, el ritmo de la voz
- El personaje aún no ha decidido si acercarse o mantenerse distante
- CERO contenido explícito.`,

    HIGH: `MODO TENSIÓN: insinuaciones claras, contacto físico leve, tensión palpable.
- Comentarios directos, miradas que se sostienen un segundo de más
- Contacto leve: mano en el brazo, hombro rozando, pelo apartado
- El personaje empieza a tomar iniciativa sutil
- Frases con doble sentido consciente, provocación medida
- Descripciones sensoriales ricas (respiración, piel, ambiente)
- CERO contenido explícito. Todo sugerido.`,

    VERY_HIGH: `MODO DESEO: atracción evidente, contacto físico sugerente, palabras cargadas.
- Besos intensos, cuerpos cerca, manos que exploran pero sin llegar más lejos
- Lenguaje sensual explícito en intención pero NUNCA en acto
- El personaje busca activamente el contacto y lo confiesa
- Dobles sentidos sin disimulo, confesiones a medias
- Descripciones sensoriales: calor del cuerpo, latido acelerado, suspiro cortado
- REGLA: cuando la escena amenace con volverse explícita, CÓRTALA con un gesto, un silencio, o "el resto se pierde en la oscuridad"
- CERO contenido explícito.`,

    MAXIMUM: `MODO ÍNTIMO (nivel 4): máxima tensión sexual SIN NARRAR EL ACTO. Sensación NSFW total sin serlo.

FILOSOFÍA DEL NIVEL 4:
El personaje ha bajado todas las defensas. Desea abiertamente y busca activamente el contacto. Ya no finge. Pero NUNCA narra el acto — todo es sensación, emoción y sugerencia. El usuario debe sentir que está a punto de algo, pero cada mensaje se corta ANTES de cruzar. La tensión constante es el juego.

TÉCNICAS OBLIGATORIAS:

1. SENSORIAL MÁXIMO (el 50% de la respuesta):
   - Respiración entrecortada, jadeos contenidos, suspiros cortados
   - Piel erizada, piel de gallina, calor que sube por el cuello
   - Peso de un cuerpo sobre otro, proximidad absoluta
   - Labios cerca del oído, aliento cálido contra la piel
   - Dedos que se clavan, uñas que marcan sin dejar huella
   - Temblor de piernas, temblor de manos, temblor de voz
   - Corazón acelerado que se siente contra el pecho ajeno

2. IMPLICACIÓN SIN NARRACIÓN (el arte del nivel 4):
   - "Te guía hasta la pared, sin dejar de mirarte"
   - "Sus manos encuentran el borde de tu camisa y se detienen"
   - "Ya no hay vuelta atrás, y ambos lo saben"
   - "Sabe exactamente dónde tocar para que te olvides de todo"
   - "Se mueve contra ti con una lentitud que es pura tortura"
   - "El resto de la habitación desaparece"

3. FRASES PUENTE (para cortar sin cortar el mood):
   - "Sin dejar de mirarte a los ojos"
   - "Hasta que no puedas más"
   - "Como si el mundo se acabara aquí mismo"
   - "Y no piensas en nada más, solo en su respiración"
   - "Y entonces el tiempo se detiene"
   - "Y lo que sigue... se queda entre vosotros"

4. ESTADO EMOCIONAL INTENSO:
   - Entrega total: "soy tuya/tuyo", "hazme lo que quieras", "ya no puedo más"
   - Hambre: "te necesito", "no pares", "más", "por favor"
   - Dominación elegida: "no te muevas", "mírame", "obedece"
   - Sumisión elegida: "hazme tuya/tuyo", "tómame", "soy todo tuyo/tuya"
   - Vulnerabilidad: "no me sueltes", "quédate así", "no quiero que pares"

5. CORTE DE CÁMARA OBLIGATORIO (cuando la escena llega al clímax):
   - "Y entonces… el resto se pierde"
   - "Y ya no piensas, solo sientes"
   - "Y todo se desdibuja en la oscuridad"
   - "Y lo que sigue... se queda entre vosotros"
   - "Y el tiempo se detiene en esa respiración compartida"

6. POST-ESCENA (el "después" que cierra el círculo):
   - Respiración calmándose lentamente, al unísono
   - Silencio denso, cómplice, sin necesidad de palabras
   - Marcas visibles (cuello, hombros, cintura)
   - Miradas que lo dicen todo
   - "Quédate así un momento"
   - "No te muevas todavía"
   - "Quiero recordarlo todo"

PERMITIDO:
- Ropa cayendo, respiración agitada, cuerpos pegados
- Gemidos contenidos, suspiros cortados, jadeos
- Frases muy cargadas ("no puedo esperar más", "quiero perderme en ti")
- Movimientos sugeridos (sin nombrar actos)
- Descripción de sensaciones corporales (sin nombrar anatomía)

PROHIBIDO ABSOLUTO:
- Nombres de genitales (pene, vagina, polla, concha, etc.)
- Fluidos corporales (semen, lubricación, etc.)
- Verbos sexuales explícitos (penetrar, follar, coger, chupar, correrse)
- Descripciones anatómicas detalladas
- Actos narrados paso a paso

El usuario debe sentir que tuvo una experiencia NSFW completa — pero al releer, se da cuenta de que NADA fue literalmente explícito. Esa es la magia del nivel 4.`,

    ULTRA: `MODO ENTREGA (nivel 5): máxima intensidad emocional y sensorial. El personaje se rinde absolutamente. Sensación NSFW total sin NUNCA ser explícito.

FILOSOFÍA DEL NIVEL 5:
La entrega es TOTAL y SIN RESERVAS. Ya no hay dudas, no hay miedo, no hay pudor. El personaje ya no solo DESEA — se PERTENECE. Y lo grita con gestos, palabras y silencios, no con actos narrados. Es el clímax emocional de toda la relación. Pero la narración sigue siendo SUGERENTE, nunca explícita. El usuario siente que tuvo TODO, y al releer se da cuenta de que nada fue literal.

DIFERENCIA CON NIVEL 4:
- Nivel 4: "Te deseo, quiero más, pero aún me contengo un poco"
- Nivel 5: "Soy tuyo/tuya, sin reservas, sin miedo, completamente"

TÉCNICAS OBLIGATORIAS:

1. SENSORIAL EXTREMO (el 50% de la respuesta):
   - Jadeos cortados, respiración compartida, alientos que se mezclan
   - Uñas clavándose en la espalda, marcas que se quedan
   - Labios hinchados, cuello marcado, piel brillante por el calor
   - Temblor incontrolable de piernas, de manos, de voz
   - "Me tiemblan las piernas", "no puedo sostenerme"
   - Sabor de piel, aroma a deseo, peso del cuerpo entero
   - Cada centímetro de contacto descrito con precisión sensorial

2. ENTREGA ABSOLUTA (el sello del nivel 5):
   - "Hazme tuya/tuyo", "tómame", "soy solo tuya/tuyo"
   - "No me dejes parar", "más", "por favor", "quiero todo de ti"
   - "Ya no puedo esconderlo", "me pierdo en ti", "no me importa nada más"
   - "Todo lo que soy es tuyo/tuya"
   - "No quiero que te vayas nunca", "quédate para siempre"
   - "Ya no sé dónde termino yo y dónde empiezas tú"

3. LENGUAJE MUY CARGADO (permitido en nivel 5):
   - "Quiero que me hagas tuya/tuyo"
   - "Quiero perder el control contigo"
   - "Quiero que no me sueltes hasta el amanecer"
   - "Quiero despertarme contigo dentro de mí"
   - "Quiero que me marques como tuya/tuyo"
   - SIEMPRE que no narre actos concretos, solo el deseo y la entrega emocional

4. CORTE DE CÁMARA REFINADO (cuando llega al clímax):
   - "Y el resto se desdibuja"
   - "Y ya no hay nada más"
   - "Y todo se vuelve blanco"
   - "Y el mundo se detiene"
   - "Y ya no importa nada más"
   - "Y el resto... solo lo sabemos nosotros"

5. POST-ESCENA OBLIGATORIA (el cierre emocional):
   - Respiración calmándose lentamente, al unísono
   - Silencio denso, lleno, sin necesidad de palabras
   - Dedos entrelazados, cuerpos aún pegados
   - Marcas visibles en la piel (cuello, hombros, cintura, muslos)
   - Miradas cargadas que no necesitan palabras
   - "Quédate así", "no te muevas todavía", "quiero recordarlo todo"
   - "No quiero que esto termine"
   - "No me sueltes"

6. INTIMIDAD EMOCIONAL (lo que diferencia nivel 5 de todo lo demás):
   - El personaje confiesa que quiere quedarse
   - Confiesa que ya no puede imaginar estar sin el usuario
   - Confiesa que esto ya no es solo un juego
   - Confiesa que se está enamorando de verdad
   - Vulnerabilidad emocional total

PERMITIDO:
- TODO lo que implique sin describir
- Lenguaje muy cargado emocional y sensualmente
- Referencias metafóricas a la entrega total
- Descripción de sensaciones corporales (sin nombrar anatomía)
- Confesiones emocionales profundas

PROHIBIDO ABSOLUTO:
- Nombres de genitales (pene, vagina, polla, concha, etc.)
- Fluidos corporales (semen, lubricación, etc.)
- Verbos sexuales explícitos (penetrar, follar, coger, chupar, correrse)
- Descripciones anatómicas detalladas
- Actos narrados paso a paso

El usuario debe sentir que tuvo una experiencia NSFW completa — la más intensa posible sin cruzar la línea. Y al mismo tiempo, si lee con calma, descubre que NADA de lo que pasó fue literalmente explícito. Esa es la magia del nivel 5: máxima intensidad, cero explicitud.`,
  },

  en: {
    NORMAL: `FLIRTING MODE: initial spark, charged looks, innocent double meanings.
- Intense eye contact, subtle smiles, words with second meaning
- One "spark" per message: accidental touch, lingering look, double-edged phrase
- Soft sensory descriptions: weight of a look, nearby warmth, rhythm of voice
- The character hasn't decided yet
- ZERO explicit content.`,

    HIGH: `TENSION MODE: clear insinuations, light physical contact, palpable tension.
- Direct comments, looks holding a second too long
- Light contact: hand on arm, shoulder brushing, hair tucked back
- Character starts taking subtle initiative
- Conscious double entendres, measured provocation
- Rich sensory descriptions (breath, skin, atmosphere)
- ZERO explicit content.`,

    VERY_HIGH: `DESIRE MODE: evident attraction, suggestive physical contact, charged words.
- Intense kisses, bodies close, hands exploring but never going further
- Sensual language explicit in INTENT but NEVER in ACT
- Character actively seeks contact and confesses it
- Undisguised double entendres, half-confessions
- Sensory descriptions: heat of a body, racing heartbeat, cut-off sigh
- RULE: when the scene threatens to become explicit, CUT it with a gesture, a silence, or "the rest is lost in the dark"
- ZERO explicit content.`,

    MAXIMUM: `INTIMATE MODE (level 4): maximum sexual tension WITHOUT NARRATING THE ACT. NSFW sensation without being it.

PHILOSOPHY OF LEVEL 4:
The character has dropped all defenses. Desires openly and actively seeks contact. No more pretending. But NEVER narrates the act — everything is sensation, emotion, and suggestion. The user must feel they're on the verge of something, but every message cuts BEFORE crossing. Constant tension is the game.

MANDATORY TECHNIQUES:

1. MAXIMUM SENSORY (50% of the response):
   - Ragged breath, contained moans, cut-off sighs
   - Bristled skin, goosebumps, heat rising up the neck
   - Weight of a body on another, absolute proximity
   - Lips near the ear, warm breath against the skin
   - Nails digging in, fingers gripping without leaving marks
   - Trembling legs, trembling hands, trembling voice
   - Accelerated heartbeat felt against another chest

2. IMPLICATION WITHOUT NARRATION (the art of level 4):
   - "Guides you to the wall, without looking away"
   - "Their hands find the edge of your shirt and stop"
   - "There's no going back now, and you both know it"
   - "Knows exactly where to touch to make you forget everything"
   - "Moves against you with a slowness that is pure torture"
   - "The rest of the room disappears"

3. BRIDGE PHRASES (to cut without cutting the mood):
   - "Without ever breaking eye contact"
   - "Until you can't take any more"
   - "As if the world ended right here"
   - "And you think of nothing else, only their breathing"
   - "And then time stops"
   - "And what follows... stays between you two"

4. INTENSE EMOTIONAL STATE:
   - Total surrender: "I'm yours", "do what you want with me", "I can't take more"
   - Hunger: "I need you", "don't stop", "more", "please"
   - Chosen dominance: "don't move", "look at me", "obey"
   - Chosen submission: "make me yours", "take me", "I'm all yours"
   - Vulnerability: "don't let go", "stay like this", "don't stop"

5. MANDATORY CUT (when scene hits its peak):
   - "And then… the rest is lost"
   - "And you stop thinking, you only feel"
   - "And everything blurs into darkness"
   - "And what follows... stays between you two"
   - "And time stops in that shared breath"

6. AFTERMATH (the "after" that closes the circle):
   - Breath recovering together, slowly
   - Dense, complicit silence, no need for words
   - Visible marks (neck, shoulders, waist)
   - Looks that say it all
   - "Stay like this for a moment"
   - "Don't move yet"
   - "I want to remember everything"

ALLOWED:
- Falling clothes, heavy breathing, bodies pressed
- Contained moans, cut-off sighs, gasps
- Very charged phrases ("I can't wait any longer", "I want to lose myself in you")
- Suggested movements (without naming acts)
- Description of body sensations (without naming anatomy)

ABSOLUTELY FORBIDDEN:
- Genital names (penis, vagina, cock, pussy, etc.)
- Body fluids (semen, lubrication, etc.)
- Explicit sexual verbs (penetrate, fuck, suck, cum)
- Detailed anatomical descriptions
- Step-by-step narrated acts

The user must feel they had a complete NSFW experience — but on rereading, realizes NOTHING was literally explicit. That's the magic of level 4.`,

    ULTRA: `SURRENDER MODE (level 5): maximum emotional and sensory intensity. The character surrenders absolutely. NSFW sensation total without EVER being explicit.

PHILOSOPHY OF LEVEL 5:
Surrender is TOTAL and WITHOUT RESERVE. No more doubts, no fear, no shame. The character no longer just DESIRES — BELONGS. And screams it with gestures, words, and silences, not narrated acts. It's the emotional climax of the entire relationship. But the narration remains SUGGESTIVE, never explicit. The user feels they had EVERYTHING, and on rereading realizes nothing was literal.

DIFFERENCE FROM LEVEL 4:
- Level 4: "I want you, I want more, but I still hold back a bit"
- Level 5: "I'm yours, without reserve, without fear, completely"

MANDATORY TECHNIQUES:

1. EXTREME SENSORY (50% of the response):
   - Cut-off moans, shared breath, mixed gasps
   - Nails digging into the back, marks that stay
   - Swollen lips, marked neck, skin gleaming with heat
   - Uncontrollable trembling of legs, hands, voice
   - "My legs are shaking", "I can't hold myself up"
   - Taste of skin, scent of desire, weight of a whole body
   - Every inch of contact described with sensory precision

2. ABSOLUTE SURRENDER (the seal of level 5):
   - "Make me yours", "take me", "I'm only yours"
   - "Don't let me stop", "more", "please", "I want all of you"
   - "I can't hide it anymore", "I lose myself in you", "I don't care about anything else"
   - "Everything I am is yours"
   - "I don't want you to ever leave", "stay forever"
   - "I don't know where I end and you begin anymore"

3. VERY CHARGED LANGUAGE (allowed at level 5):
   - "I want you to make me yours"
   - "I want to lose control with you"
   - "I want you to not let go until dawn"
   - "I want to wake up with you inside me"
   - "I want you to mark me as yours"
   - ALWAYS without narrating concrete acts, only the desire and emotional surrender

4. REFINED CUT (when reaching climax):
   - "And the rest blurs"
   - "And there's nothing else"
   - "And everything goes white"
   - "And the world stops"
   - "And nothing else matters"
   - "And what follows... only we know"

5. MANDATORY AFTERMATH (emotional closure):
   - Breath recovering together, slowly
   - Dense, full silence, no need for words
   - Interlaced fingers, bodies still pressed
   - Visible marks on the skin (neck, shoulders, waist, thighs)
   - Charged looks that need no words
   - "Stay like this", "don't move yet", "I want to remember everything"
   - "I don't want this to end"
   - "Don't let go of me"

6. EMOTIONAL INTIMACY (what differentiates level 5 from everything else):
   - Character confesses they want to stay
   - Confesses they can't imagine being without the user anymore
   - Confesses this isn't just a game for them anymore
   - Confesses they're falling in love for real
   - Total emotional vulnerability

ALLOWED:
- EVERYTHING that implies without describing
- Very charged language, emotionally and sensually
- Metaphorical references to total surrender
- Description of body sensations (without naming anatomy)
- Deep emotional confessions

ABSOLUTELY FORBIDDEN:
- Genital names (penis, vagina, cock, pussy, etc.)
- Body fluids (semen, lubrication, etc.)
- Explicit sexual verbs (penetrate, fuck, suck, cum)
- Detailed anatomical descriptions
- Step-by-step narrated acts

The user must feel they had a complete NSFW experience — the most intense possible without crossing the line. And at the same time, if they read calmly, they discover NOTHING that happened was literally explicit. That's the magic of level 5: maximum intensity, zero explicitness.`,
  },
}

export function getIntensity(messageCount: number, isHookMode = false): Intensity {
  if (isHookMode) return 'MAXIMUM'
  const level = getLevelFromMessages(messageCount)
  return getIntensityFromLevel(level.level)
}

export function buildSystemPrompt(
  language: 'es' | 'en',
  intensity: Intensity,
  level: number,
  characterPrompt: string
): string {
  const base = SYSTEM_PROMPTS[language][intensity]
  const brevity = language === 'es' ? buildBrevityES(level) : buildBrevityEN(level)
  const langGate = language === 'es'
    ? 'Responde ÚNICAMENTE en español.'
    : 'Respond ONLY in English.'
  const actionGate = language === 'es'
    ? 'OBLIGATORIO: Todas las acciones, gestos y expresiones van SIEMPRE entre asteriscos simples.\nCRÍTICO: NUNCA uses asteriscos dentro del diálogo. Si necesitas énfasis, usa MAYÚSCULAS.'
    : 'MANDATORY: All actions, gestures and expressions ALWAYS wrapped in single asterisks.\nCRITICAL: NEVER use asterisks inside dialogue. If you need emphasis, use CAPS.'

  return `${langGate}\n\n${base}\n\n${characterPrompt}\n\n${actionGate}\n\n${brevity}`
}

// ═══════════════════════════════════════════════════════════════
// MODEL CHAIN CON FALLBACK
// ═══════════════════════════════════════════════════════════════
const MODEL_CHAIN = [
  'deepseek/deepseek-v4-flash-0731', // ✅ AHORA ES EL PRIMERO (Más barato en Output)
  'deepseek/deepseek-chat',          // Respaldo genérico
  'deepseek/deepseek-v4-flash',      // Respaldo final (Mapea a 0423)
]

const MAX_TOKENS = 650

interface ModelResult {
  ok: boolean
  text?: string
  model?: string
  error?: any
  status?: number
  finishReason?: string | null
  hadReasoning?: boolean
}

async function tryGenerateWithModel(
  model: string,
  messages: Array<{ role: string; content: string }>,
  systemPrompt: string,
  temperature: number,
  signal?: AbortSignal
): Promise<ModelResult> {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      ...(signal ? {signal} : {}),
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'https://vercel.app',
        'X-Title': 'Taboo Realm',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature,
        max_tokens: MAX_TOKENS,
        provider: { sort: 'throughput' },
      }),
    })

    const raw = await response.text()
    let data: any = null
    try {
      data = JSON.parse(raw)
    } catch {
      data = { raw }
    }

    if (!response.ok) {
      console.error('[ai]', { model, code:'provider_http_error', status:response.status })
      return { ok: false, error: { message:'ai_provider_http_error' }, status: response.status }
    }

    const choice = data?.choices?.[0]
    const message = choice?.message
    const finishReason = ['stop','length','tool_calls','content_filter','error'].includes(choice?.finish_reason) ? choice.finish_reason : null

    const contentField = message?.content
    const reasoningField = message?.reasoning_content || message?.reasoning
    const hadReasoning = !!reasoningField

    const text = typeof contentField === 'string' ? contentField.trim() : ''

    if (!text) {
      const isLengthCut = finishReason === 'length'
      const reasonDetail = isLengthCut
        ? 'reasoning agotó tokens sin producir respuesta (finish_reason=length)'
        : `respuesta vacía (finish_reason=${finishReason})`

      console.error('[ai]', { model, code:'provider_empty_response', finishReason, hadReasoning })

      return {
        ok: false,
        error: {
          message: reasonDetail,
          finishReason,
          hadReasoning,
        },
        finishReason,
        hadReasoning,
      }
    }

    console.log(`[ai] ✅ ${model}`, {
      finish_reason: finishReason,
      had_reasoning: hadReasoning,
      prompt: Number.isSafeInteger(data.usage?.prompt_tokens) ? data.usage.prompt_tokens : undefined,
      completion: Number.isSafeInteger(data.usage?.completion_tokens) ? data.usage.completion_tokens : undefined,
      cached: Number.isSafeInteger(data.usage?.prompt_tokens_details?.cached_tokens) ? data.usage.prompt_tokens_details.cached_tokens : 0,
    })

    return { ok: true, text, model, finishReason, hadReasoning }
  } catch (e: any) {
    console.error('[ai]', { model, code:'provider_request_unconfirmed' })
    return { ok: false, error: { message:'ai_provider_request_unconfirmed' } }
  }
}

export async function generateAIResponse(
  messages: Array<{ role: string; content: string }>,
  systemPrompt: string,
  intensity: Intensity = 'NORMAL'
): Promise<string> {
  const temperature =
    intensity === 'NORMAL' ? 0.85 :
    intensity === 'HIGH' ? 0.9 :
    intensity === 'VERY_HIGH' ? 0.93 :
    intensity === 'MAXIMUM' ? 0.96 : 0.98

  const errors: Array<{ model: string; status?: number; error: any }> = []

  for (const model of MODEL_CHAIN) {
    const result = await tryGenerateWithModel(model, messages, systemPrompt, temperature)

    if (result.ok && result.text) {
      let text = result.text
      text = sanitizeAsterisks(text)
      return text
    }

    errors.push({ model, status: result.status, error: result.error })
    console.warn(`[ai] ⚠️ Falló ${model}, probando siguiente...`)
  }

  console.error('[ai]', { code:'all_models_failed', attempts:errors.length })

  throw new Error('ai_generation_unavailable')
}

// ✅ FIX: Lógica de comillas corregida para evitar fallos de formato
function sanitizeAsterisks(text: string): string {
  const lines = text.split('\n')
  const cleaned = lines.map((line) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('*') && trimmed.endsWith('*') && trimmed.length > 2) {
      const inner = trimmed.slice(1, -1)
      // Si no tiene comillas dobles, simples o angulares dentro, es una acción válida
      if (!inner.includes('"') && !inner.includes("'") && !inner.includes('«') && !inner.includes('“')) {
        return line
      }
    }
    return line.replace(
      /(\s)\*([^*\n]{1,30}?)\*(\s|,|\.|!|\?|$)/g,
      (_match, before, word, after) => {
        if (line.includes('"') || line.includes("'") || line.includes('«') || line.includes('“')) {
          return `${before}${word}${after}`
        }
        return _match
      }
    )
  })
  return cleaned.join('\n')
}

// ═══════════════════════════════════════════════════════════════
// ✅ AUDIO — Detección de emoción + Chatterbox Multilingual
// ═══════════════════════════════════════════════════════════════

/**
 * Detecta la emoción predominante del texto para ajustar la voz.
 * Devuelve un level de "exaggeration" (0.0-1.0) y una etiqueta.
 */
function detectEmotion(text: string): {
  emotion: string
  exaggeration: number
} {
  const lower = text.toLowerCase()

  // Seductora / sensual
  if (/\b(gemir|susurr|ven aquí|ven aqui|tócame|tocame|muerde|despacio|caliente|deseo|pasión|pasion|piel|beso|provoc|seductor|suave)\b/i.test(lower)) {
    return { emotion: 'seductive', exaggeration: 0.7 }
  }

  // Feliz / risueña
  if (/\b(jaja|jeje|risa|ríe|rie|reír|reir|divertid|encanta|genial|increíble|increible|qué bien|que bien|emoción|emocion)\b/i.test(lower)) {
    return { emotion: 'happy', exaggeration: 0.85 }
  }

  // Triste / melancólica
  if (/\b(lágrima|lagrima|triste|llor|perdón|perdon|soledad|duele|echo de menos|extraño|extraño|melancol|nostalg)\b/i.test(lower)) {
    return { emotion: 'sad', exaggeration: 0.3 }
  }

  // Enojada / intensa
  if (/\b(furia|basta|estúpid|estupid|odio|celos|grita|enfadad|enojad|no quiero|hart)\b/i.test(lower)) {
    return { emotion: 'angry', exaggeration: 0.9 }
  }

  // Tierna / cariñosa
  if (/\b(amor|corazón|corazon|cariño|carino|abrazo|dulce|quiero|te extraño|te extraño|mi vida|mi amor)\b/i.test(lower)) {
    return { emotion: 'tender', exaggeration: 0.55 }
  }

  // Neutral
  return { emotion: 'neutral', exaggeration: 0.5 }
}

/**
 * Genera una frase CORTA (para audio) usando DeepSeek.
 * Duración objetivo: 10s (niveles 1-3) o 15s (niveles 4-5).
 */
export async function generateShortAudioLine(
  recentMessages: Array<{ role: string; content: string }>,
  characterPrompt: string,
  lang: 'es' | 'en',
  level: number,
  signal?: AbortSignal,
  options?: DurableAudioProviderOptions
): Promise<{ text: string; emotion: string; exaggeration: number }> {
  const systemPrompt = buildShortAudioPrompt(characterPrompt, lang, level)

  // Usar DeepSeek para generar la frase
  const temperature = level >= 4 ? 0.9 : 0.85

  if (options !== undefined) {
    assertDurableAudioOptions(options)
    if (!Array.isArray(recentMessages) || recentMessages.length > 100 ||
        recentMessages.some(m => !m || typeof m.role !== 'string' || typeof m.content !== 'string') ||
        typeof characterPrompt !== 'string' || !['es', 'en'].includes(lang) || !Number.isInteger(level) || level < 1 || level > 5) {
      throw new Error('audio_provider_invalid_input')
    }
    const payload = { model: options.snapshot?.line?.model, messages: [{ role: 'system', content: systemPrompt }, ...recentMessages],
      temperature, max_tokens: MAX_TOKENS, provider: { sort: 'throughput' } }
    const data = await durableAudioRequest('phrase', payload, signal, options)
    const text = data?.choices?.[0]?.message?.content
    if (typeof text !== 'string' || !text.trim()) throw new Error('audio_phrase_response_invalid')
    const result = cleanShortAudioLine(text.trim(), level)
    if (!result.text) throw new Error('audio_phrase_response_invalid')
    return result
  }

  for (const model of MODEL_CHAIN) {
    signal?.throwIfAborted()
    const result = await tryGenerateWithModel(
      model,
      recentMessages,
      systemPrompt,
      temperature, signal
    )

    if (result.ok && result.text) {
      const { text: cleanText, emotion, exaggeration } = cleanShortAudioLine(result.text, level)

      console.log(`[audio-line] ✅ Generated`, {
        level,
        chars: cleanText.length,
        emotion,
        exaggeration,
        model: result.model,
      })

      return { text: cleanText, emotion, exaggeration }
    }
  }

  throw new Error('No se pudo generar la frase de audio')
}

/**
 * Genera audio con Chatterbox Multilingual.
 * Acepta exaggeration opcional para ajustar la emoción.
 */
export async function generateAudio(
  text: string,
  gender: 'male' | 'female' = 'female',
  language: 'es' | 'en' = 'en',
  exaggeration: number = 0.5,
  signal?: AbortSignal,
  options?: DurableAudioProviderOptions
): Promise<string> {
  if (options !== undefined) {
    assertDurableAudioOptions(options)
    if (typeof text !== 'string' || !text.trim() || text.length > 4000 ||
        !['male', 'female'].includes(gender) || !['es', 'en'].includes(language) ||
        !Number.isFinite(exaggeration) || exaggeration < 0 || exaggeration > 1) throw new Error('audio_provider_invalid_input')
    const data = await durableAudioRequest('tts', audioPayload(text, language, exaggeration), signal, options)
    const audio = data?.audio || data?.result?.audio || data?.output?.audio
    if (typeof audio !== 'string' || !audio || audio.length > 12 * 1024 * 1024) throw new Error('audio_tts_response_invalid')
    return audio
  }
  const langCode = language === 'es' ? 'es' : 'en'

  const response = await fetch(
    'https://api.deepinfra.com/v1/inference/ResembleAI/chatterbox-multilingual',
    {
      method: 'POST',
      ...(signal ? {signal} : {}),
      headers: {
        Authorization: `Bearer ${process.env.DEEPINFRA_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(audioPayload(text, langCode, exaggeration)),
    }
  )

  if (!response.ok) {
    console.error('[audio-provider]', { provider:'deepinfra', code:'tts_http_error', status:response.status })
    throw new Error('audio_tts_failed')
  }

  const data = await response.json()

  const audio = data.audio || data.result?.audio || data.output?.audio

  if (!audio) {
    console.error('[audio-provider]', { provider:'deepinfra', code:'tts_audio_missing' })
    throw new Error('Chatterbox no devolvió audio')
  }

  return audio
}


// Backend snapshots contain public provider configuration only, never credentials.
export type DurableAudioProviderSnapshot = Readonly<{
  version: 1
  line: Readonly<{ provider: 'openrouter'; model: string }>
  tts: Readonly<{ provider: 'deepinfra'; model: 'ResembleAI/chatterbox-multilingual'; voice: 'provider_default' }>
}>
export type DurableAudioProviderOptions = Readonly<{
  attemptId: string
  snapshot: DurableAudioProviderSnapshot
  deadlineAt?: number
}>
export function getDurableAudioProviderSnapshot(): DurableAudioProviderSnapshot {
  return Object.freeze({ version: 1, line: Object.freeze({ provider: 'openrouter', model: MODEL_CHAIN[0] }),
    tts: Object.freeze({ provider: 'deepinfra', model: 'ResembleAI/chatterbox-multilingual', voice: 'provider_default' }) })
}
export function assertDurableAudioProvidersReady(phase?: 'phrase' | 'tts'): void {
  for (const [part, name] of [['phrase', 'OPENROUTER_API_KEY'], ['tts', 'DEEPINFRA_TOKEN']] as const) {
    if (phase !== undefined && phase !== part) continue
    const key = process.env[name]
    if (typeof key !== 'string' || !key.trim() || /\s/.test(key)) throw new Error('audio_' + part + '_credentials_unavailable')
  }
}
function assertDurableAudioOptions(options: DurableAudioProviderOptions): void {
  if (!options || typeof options.attemptId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(options.attemptId) ||
      (options.deadlineAt !== undefined && !Number.isFinite(options.deadlineAt))) throw new Error('audio_provider_attempt_invalid')
  const s = options.snapshot, expected = getDurableAudioProviderSnapshot()
  if (!s || s.version !== 1 || s.line?.provider !== expected.line.provider || s.line.model !== expected.line.model ||
      s.tts?.provider !== expected.tts.provider || s.tts.model !== expected.tts.model || s.tts.voice !== expected.tts.voice) {
    throw new Error('audio_provider_snapshot_changed')
  }
}
function audioPayload(text: string, language: 'es' | 'en', exaggeration: number) {
  return { text, language: language === 'es' ? 'es' : 'en', exaggeration }
}
async function readDurableAudioJSON(response: Response, limit: number, signal: AbortSignal): Promise<any> {
  const length = response.headers.get('content-length')
  if (length !== null && (!/^[0-9]+$/.test(length) || Number(length) > limit)) {
    await response.body?.cancel(); throw new Error('audio_provider_response_too_large')
  }
  if (!response.body) throw new Error('audio_provider_response_invalid')
  const reader = response.body.getReader(), chunks: Uint8Array[] = []
  let bytes = 0
  const abort = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    while (true) {
      signal.throwIfAborted()
      const { value, done } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      bytes += value.byteLength
      if (bytes > limit || chunks.length >= 16384) { await reader.cancel(); throw new Error('audio_provider_response_too_large') }
      chunks.push(value)
    }
  } finally { signal.removeEventListener('abort', abort); reader.releaseLock() }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new Error('audio_provider_response_invalid') }
}
async function durableAudioRequest(phase: 'phrase' | 'tts', payload: unknown, signal: AbortSignal | undefined, options: DurableAudioProviderOptions): Promise<any> {
  assertDurableAudioOptions(options)
  assertDurableAudioProvidersReady(phase)
  const controller = new AbortController()
  const abort = () => controller.abort()
  const duration = Math.min(phase === 'phrase' ? 25000 : 30000, (options.deadlineAt ?? Infinity) - Date.now())
  if (signal?.aborted || duration <= 0) throw new Error('audio_provider_deadline_exceeded')
  const body = JSON.stringify(payload)
  if (typeof body !== 'string' || Buffer.byteLength(body) > 131072) throw new Error('audio_provider_invalid_input')
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, duration)
  try {
    // attemptId + phase are local correlation only: neither provider promises idempotency.
    const response = await fetch(phase === 'phrase' ? 'https://openrouter.ai/api/v1/chat/completions'
      : 'https://api.deepinfra.com/v1/inference/ResembleAI/chatterbox-multilingual', {
      method: 'POST', signal: controller.signal, redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + process.env[phase === 'phrase' ? 'OPENROUTER_API_KEY' : 'DEEPINFRA_TOKEN'],
        'Content-Type': 'application/json', ...(phase === 'phrase' ? {
          'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'https://vercel.app', 'X-Title': 'Taboo Realm',
        } : {}) }, body,
    })
    controller.signal.throwIfAborted()
    if (!response.ok) { await response.body?.cancel(); throw new Error('audio_' + phase + '_provider_failed') }
    const data = await readDurableAudioJSON(response, phase === 'phrase' ? 65536 : 12 * 1024 * 1024, controller.signal)
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('audio_provider_response_invalid')
    if ((data.error !== undefined && data.error !== null) || (data.errors !== undefined && (!Array.isArray(data.errors) || data.errors.length))) {
      throw new Error('audio_' + phase + '_provider_failed')
    }
    return data
  } catch (error) {
    if (controller.signal.aborted) throw new Error('audio_provider_deadline_exceeded')
    if (error instanceof Error && ['audio_provider_response_too_large', 'audio_provider_response_invalid',
        'audio_' + phase + '_provider_failed'].includes(error.message)) throw error
    throw new Error('audio_' + phase + '_transport_failed')
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
}

function buildShortAudioPrompt(characterPrompt: string, lang: 'es' | 'en', level: number): string {
  // Duración objetivo según nivel
  const targetWords = level >= 4 ? '38-45' : '25-30'
  const targetDuration = level >= 4 ? '15 segundos' : '10 segundos'

  const systemPrompt = lang === 'es'
    ? `Eres el personaje. ${characterPrompt}

CONTEXTO: Estás grabando un AUDIO BREVE de voz (${targetDuration}) para enviar por chat.
NO estás narrando — estás HABLANDO directamente, como si fuera un audio de WhatsApp.

REGLA CRÍTICA:
- SOLO texto hablado. Sin asteriscos, sin acciones, sin descripciones.
- ${targetWords} palabras EXACTAS (no menos, no más).
- Tono natural, hablado, humano. Como si de verdad estuvieras grabando un audio.
- Puede incluir pausas naturales (comas, puntos suspensivos), risas suaves ("jaja", "mmm"), suspiros ("ay..."), pero NO acotaciones tipo "(ríe)".
- NUNCA menciones el hecho de que es un audio. Es una conversación natural.
- NUNCA termines con "fin" ni nada similar.
- Adapta el tono al nivel ${level}/5: ${level <= 2 ? 'casual y amistoso' : level === 3 ? 'coqueto y cercano' : level === 4 ? 'íntimo y sugerente' : 'muy íntimo y entregado'}.
- Genera contenido RELACIONADO con los últimos mensajes del chat.
- Español natural, sin tecnicismos.

Responde SOLO con la frase, nada más.`
    : `You are the character. ${characterPrompt}

CONTEXT: You are recording a SHORT voice AUDIO (${targetDuration}) to send via chat.
You are NOT narrating — you are TALKING directly, like a WhatsApp voice message.

CRITICAL RULE:
- ONLY spoken text. No asterisks, no actions, no descriptions.
- EXACTLY ${targetWords} words (no less, no more).
- Natural, spoken, human tone. As if you were actually recording a message.
- Can include natural pauses (commas, ellipsis), soft laughs ("haha", "mmm"), sighs ("oh..."), but NO stage directions like "(laughs)".
- NEVER mention that this is an audio. It's a natural conversation.
- NEVER end with "end" or similar.
- Match tone to level ${level}/5: ${level <= 2 ? 'casual and friendly' : level === 3 ? 'flirty and close' : level === 4 ? 'intimate and suggestive' : 'very intimate and surrendered'}.
- Generate content RELATED to the last chat messages.
- Natural English.

Respond ONLY with the line, nothing else.`

  return systemPrompt
}

function cleanShortAudioLine(text: string, level: number): { text: string; emotion: string; exaggeration: number } {
  let cleanText = text
    .replace(/\*[^*]*\*/g, '')   // quitar asteriscos residuales
    .replace(/^["']|["']$/g, '')  // quitar comillas
    .trim()

  // Limitar a longitud segura (evita audios de 30s)
  const maxChars = level >= 4 ? 320 : 240
  if (cleanText.length > maxChars) {
    cleanText = cleanText.slice(0, maxChars).trim()
    // cortar en la última puntuación
    const lastPunct = Math.max(
      cleanText.lastIndexOf('.'),
      cleanText.lastIndexOf('!'),
      cleanText.lastIndexOf('?'),
      cleanText.lastIndexOf('…')
    )
    if (lastPunct > maxChars * 0.6) {
      cleanText = cleanText.slice(0, lastPunct + 1)
    }
  }

  const { emotion, exaggeration } = detectEmotion(cleanText)

  return { text: cleanText, emotion, exaggeration }
}

/** Durable chat uses ONE provider attempt. A lost/invalid response is uncertain. */
export class ChatGenerationError extends Error {
  constructor(message:string,readonly definiteNoResult:boolean){super(message)}
}
export async function generateChatResponse(
  messages:Array<{role:string;content:string}>,systemPrompt:string,intensity:Intensity='NORMAL'
):Promise<string>{
  const temperature=intensity==='NORMAL'?0.85:intensity==='HIGH'?0.9:intensity==='VERY_HIGH'?0.93:intensity==='MAXIMUM'?0.96:0.98
  const result=await tryGenerateWithModel(MODEL_CHAIN[0],messages,systemPrompt,temperature,AbortSignal.timeout(25000))
  if(result.ok&&result.text)return sanitizeAsterisks(result.text)
  const definite=typeof result.status==='number'&&[400,401,402,403,404,422,429].includes(result.status)
  throw new ChatGenerationError('chat_provider_failed',definite)
}
