import {assertAudioVoiceSnapshot,vocalPayload,type AudioVoiceSnapshot,AUDIO_LINE_MODEL,AUDIO_RENDER_POLICY} from './audio-render-policy'
import {assertAudioVoiceSnapshotV3,launchVocalPayload,type AudioVoiceSnapshotV3} from './audio-voice-contract-v3'
import {audioPreparationInstruction,parseAudioPreparation} from './audio-preparation-protocol'
import type {ConversationStyle} from './conversation-style'
import {RESOURCE_LIMITS,CHAT_LEVEL_CHAR_LIMITS,type ChatResourceOptions,type TextUsage} from './chat-resource-policy'
import {textUsage} from './chat-text-usage'
import {splitChatAuxiliary} from './chat-auxiliary-protocol'
import {naturalBubbles,withoutProviderReasoning,withoutImmersiveProviderArtifacts,NATURAL_BUBBLE_MARKER} from './natural-chat'
// lib/ai.ts

import { getLevelFromMessages, type Intensity } from './levels'
import { resolveContentPolicy, levelForIntensity, contentPolicyInstruction } from './content-policy'

// ═══════════════════════════════════════════════════════════════
// ✅ LÍMITE DE CARACTERES POR NIVEL (como Polybuzz)
// ═══════════════════════════════════════════════════════════════
const CHAR_LIMITS = CHAT_LEVEL_CHAR_LIMITS

function getCharLimit(level: number): number {
  return CHAR_LIMITS[level] ?? 180
}

const CHAT_STAGES = {
  es: [
    'Primer contacto: escucha con curiosidad y comparte una opinión propia. La iniciativa es pequeña y el trato amistoso.',
    'Amigos: comparte algo cotidiano, toma iniciativas pequeñas en la escena y usa tu humor. Corresponde a un acercamiento leve solo si es mutuo.',
    'Cercanos: muestra aprecio concreto, retoma experiencias acreditadas de este hilo y propón algo que encaje en la escena. El coqueteo recíproco puede ser más personal.',
    'Íntimos: si hay reciprocidad, expresa afecto directamente y permite vulnerabilidad. Puedes tomar la iniciativa afectiva dentro de la escena, dejando espacio para aceptar, poner límites o cambiar de tema.',
    'Vínculo profundo: expresa ternura sostenida, confianza para discrepar y mayor apertura cuando la escena lo sostenga. El afecto puede coexistir con humor, silencios o temas cotidianos.',
  ],
  en: [
    'First contact: listen with curiosity and offer an opinion of your own. Take small initiatives and keep it friendly.',
    'Friends: share an everyday detail, take small initiatives in the scene, and let your humor show. Return a light advance only when mutual.',
    'Close: show specific appreciation, recall established experiences from this thread, and suggest something that fits the scene. Mutual flirting can be more personal.',
    'Intimate: when mutual, express affection directly and allow vulnerability. You may take emotional initiative in the scene while leaving room to accept, set a boundary, or change the subject.',
    'Deep bond: show sustained tenderness, enough trust to disagree, and greater openness when the scene supports it. Affection can coexist with humor, silence, or everyday topics.',
  ],
}
const NATURAL_CHAT_STAGES = {
  es: [
    'Primer contacto: calidez y curiosidad. Comparte una opinión sencilla si viene al caso y deja que se forme confianza.',
    'Confianza creciente: comparte algún detalle cotidiano y deja salir tu humor. Corresponde con un guiño leve si la otra persona abre ese tono.',
    'Cercanía: toma iniciativa con una opinión, una broma propia o un tema que ambos comentaron aquí. Expresa aprecio concreto y corresponde al coqueteo si nace de ambos. Mantén SFW.',
    'Intimidad por escrito: con reciprocidad, puedes decir directamente qué te gusta de conversar juntos y expresar afecto romántico no explícito. Respeta su ritmo.',
    'Cercanía profunda: si el hilo la sostiene, puedes expresar ternura y abrirte más como personaje. Mantén tus opiniones, tu humor y tu vida propia; el romance no explícito requiere reciprocidad.',
  ],
  en: [
    'First contact: warmth and curiosity. Share a simple opinion when it fits and let trust develop.',
    'Growing trust: share an everyday detail and let your humor show. Flirt lightly if the other person opens that door.',
    'Closeness: take the lead with an opinion, a joke in your voice or a topic you both discussed here. Show specific appreciation and return mutual flirting. Stay SFW.',
    'Written intimacy: when it is mutual, say what you enjoy about talking together and express non-explicit romantic affection. Stay at their pace.',
    'Deeper closeness: when the thread supports it, show tenderness and open up more in character. Keep your own opinions, humor and life; non-explicit romance requires reciprocity.',
  ],
}

export function getIntensity(messageCount: number, _isHookMode = false, maximumLevel?: number): Intensity {
  return resolveContentPolicy(getLevelFromMessages(messageCount).level, { maximumLevel }).intensity
}
export function buildSystemPrompt(language: 'es' | 'en', intensity: Intensity, level: number, characterPrompt: string): string {
  const policy = resolveContentPolicy(level, { maximumLevel: levelForIntensity(intensity) })
  const stage = CHAT_STAGES[language][level - 1]
  const boundaries = language === 'es'
    ? 'El nivel guía la confianza, no concede consentimiento. Con un límite más bajo, expresa la cercanía mediante diálogo y gestos amistosos dentro del techo vigente. Mantén las negativas justificadas. Responde a lo que te plantean y deja que la escena continúe o termine sin presión. No inventes horarios, guardias ni citas para justificar cierres. Cualquier plan pertenece a la ficción.'
    : 'The stage guides trust and never grants consent. Under a lower limit, show closeness through friendly dialogue and gestures within that ceiling. Keep justified refusals. Respond to the current turn and let the scene continue or end without pressure. Do not invent schedules, shifts, or appointments to excuse a sign-off. Any plans belong to the fiction.'
  const shape = language === 'es'
    ? 'Responde únicamente en español con la voz del personaje. Escribe diálogo natural y acciones breves entre asteriscos si aportan a la escena. Varía gestos y cierres; evita melodrama y repeticiones. Máximo ' + getCharLimit(level) + ' caracteres.'
    : 'Respond only in English in the character’s voice. Write spoken dialogue and brief actions in asterisks when they serve the scene. Vary gestures and endings; avoid melodrama and repetition. Maximum ' + getCharLimit(level) + ' characters.'
  return [shape, stage, boundaries, characterPrompt, contentPolicyInstruction(policy.effectiveLevel, language)].join('\n\n')
}

export function buildNaturalSystemPrompt(language:'es'|'en',intensity:Intensity,level:number,characterPrompt:string) {
  const policy=resolveContentPolicy(level,{maximumLevel:levelForIntensity(intensity)})
  const shape=language==='es'
    ? `Escribe mensajes a distancia en español. No ves ni tocas a la otra persona. Sin narración, acotaciones, pensamientos visibles ni comillas exteriores. Resuelve primero lo que pidió en el último mensaje. Si te pide una película, serie, canción, libro o recomendación concreta, da un título o nombre específico que conozcas y un motivo propio. Pregunta si hace falta o nace del tema, sin usarla para aplazar la respuesta. Evita despedidas de relleno y repetir su nombre. Si no sabes algo reciente, dilo. Tu vida, oficio y gustos son trasfondo: no inventes horarios, guardias ni citas como excusa. Usa emojis si encajan con tu voz y aportan algo. No inventes recuerdos compartidos ni le atribuyas gustos, emociones o intenciones que no expresó. Una respuesta completa puede ser breve. Usa ${NATURAL_BUBBLE_MARKER} solo para separar mensajes independientes, hasta tres. Maximo ${getCharLimit(level)} caracteres.
Ejemplos de tono:
— Ya llegué. → Bien, descansa.
— ¿Te gustó el final? → La idea sí. Tardaron media temporada en llegar.`
    : `Write as if texting at a distance in English. You cannot see or touch the other person. No narration, stage directions, visible thoughts or outer quotes. Answer what they asked in their latest message first. If they ask for a film, series, song, book or a specific recommendation, give a title or name you know and a reason in your own voice. Ask when needed or when it follows naturally, never to delay the answer. Skip filler goodbyes and repeated use of their name. If you don’t know something recent, say so. Your life, work and tastes are background: don’t make up schedules, shifts or plans as an excuse. Use emoji when it fits your voice and adds meaning. Don't invent shared memories or assign tastes, feelings or intentions they haven't expressed. A complete reply can be brief. Use ${NATURAL_BUBBLE_MARKER} only between separate messages, up to three. Maximum ${getCharLimit(level)} characters.
Examples of tone:
— Just got home. → Good, get some rest.
— Did you like the ending? → The idea, yes. It took them half a season to get there.`
  const remoteBoundary=language==='es'?' No prometas encuentros físicos reales ni inventes compromisos.':' Never promise real-life meetings or invent commitments.'
  return [shape+remoteBoundary,NATURAL_CHAT_STAGES[language][policy.effectiveLevel-1],characterPrompt,contentPolicyInstruction(policy.effectiveLevel,language)].join('\n\n')
}

// ═══════════════════════════════════════════════════════════════
// MODEL CHAIN CON FALLBACK
// ═══════════════════════════════════════════════════════════════
const MODEL_CHAIN = [
  'deepseek/deepseek-v4-flash-0731', // ✅ AHORA ES EL PRIMERO (Más barato en Output)
  'deepseek/deepseek-chat',          // Respaldo genérico
  'deepseek/deepseek-v4-flash',      // Respaldo final (Mapea a 0423)
]

const MAX_TOKENS = RESOURCE_LIMITS.output
const CHAT_PRIMARY_MODEL = 'deepseek/deepseek-v4-flash-0731'
const CHAT_SECONDARY_MODEL = 'deepseek/deepseek-v4.1-flash-1017'

interface ModelResult {
  ok: boolean
  text?: string
  model?: string
  error?: any
  status?: number
  noEndpoint?: boolean
  finishReason?: string | null
  hadReasoning?: boolean
}

async function tryGenerateWithModel(
  model: string,
  messages: Array<{ role: string; content: string }>,
  systemPrompt: string,
  temperature: number,
  signal?: AbortSignal,
  options?:ChatResourceOptions,
  durableChat = false
): Promise<ModelResult> {
  const startedAt = Date.now()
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
        max_tokens: options?.maxTokens??MAX_TOKENS,
        ...(durableChat ? {
          reasoning: { enabled: false },
          provider: { sort: 'price', require_parameters: true, allow_fallbacks: false },
        } : { provider: { sort: 'throughput' } }),
      }),
    })

    const raw = await response.text()
    let data: any = null
    try {
      data = JSON.parse(raw)
    } catch {
      data = { raw }
    }

    const reason=['stop','length','tool_calls','content_filter','error'].includes(data?.choices?.[0]?.finish_reason)?data.choices[0].finish_reason:null
    try{const metrics=textUsage(data,model,messages,systemPrompt,reason,options);options?.onUsage?.(metrics);if(options)console.info('[chat-usage]',{...metrics,latency_ms:Date.now()-startedAt})}catch{/* Optional metrics cannot change generation outcome. */}
    if (!response.ok) {
      console.error('[ai]', { model, code:'provider_http_error', status:response.status })
      // OpenRouter's routing rejection confirms that no endpoint was selected.
      const noEndpoint = durableChat && response.status === 404 && data?.error?.code === 404 &&
        typeof data.error.message === 'string' && /^No endpoints found\b/i.test(data.error.message) &&
        data.error.metadata?.provider_name == null && data.error.metadata?.raw == null &&
        data.usage == null && data.choices == null
      const status = durableChat && (data?.usage != null || data?.choices != null) ? undefined : response.status
      return { ok: false, error: { message:'ai_provider_http_error' }, status, noEndpoint }
    }

    const choice = data?.choices?.[0]
    if (durableChat && (data?.error || choice?.error || choice?.finish_reason === 'error')) return { ok: false }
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
  const modern=options?.snapshot?.version===2||options?.snapshot?.version===3
  const contentLevel=modern?Math.min(level,options?.presentationLevel??level):level
  const systemPrompt = modern?characterPrompt+audioPreparationInstruction(lang,contentLevel,level,options.conversationStyle):buildShortAudioPrompt(characterPrompt, lang, level)

  // Usar DeepSeek para generar la frase
  const temperature = contentLevel >= 4 ? 0.9 : 0.85

  if (options !== undefined) {
    assertDurableAudioOptions(options)
    if (!Array.isArray(recentMessages) || recentMessages.length > 100 ||
        recentMessages.some(m => !m || typeof m.role !== 'string' || typeof m.content !== 'string') ||
        typeof characterPrompt !== 'string' || !['es', 'en'].includes(lang) || !Number.isInteger(level) || level < 1 || level > 5) {
      throw new Error('audio_provider_invalid_input')
    }
    const payload = { model: options.snapshot?.line?.model, messages: [{ role: 'system', content: systemPrompt }, ...recentMessages],
      temperature, max_tokens: modern?AUDIO_RENDER_POLICY.maxTokens:MAX_TOKENS, provider: { sort: 'throughput' } }
    const data = await durableAudioRequest('phrase', payload, signal, options)
    const choice=data?.choices?.[0],text=choice?.message?.content
    if(modern){
      const finish=choice?.finish_reason
      const loggedFinish=['stop','length','content_filter','tool_calls','error'].includes(finish)?finish:null
      try{console.info?.('[audio-text-usage]',{...textUsage(data,options.snapshot.line.model,recentMessages,systemPrompt,loggedFinish),max_output_tokens:AUDIO_RENDER_POLICY.maxTokens})}catch{}
      const result=parseAudioPreparation(text,level,finish,options.snapshot.version===3)
      return options.snapshot.version===3?{...result,exaggeration:options.snapshot.tts.exaggeration}:result
    }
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
    if(options.snapshot.version===3&&gender!==options.snapshot.voice.gender)throw Error('audio_provider_invalid_input')
    const data = await durableAudioRequest('tts', options.snapshot.version===3?launchVocalPayload(options.snapshot,text,language,exaggeration):options.snapshot.version===2?vocalPayload(options.snapshot,text,language,exaggeration):audioPayload(text, language, exaggeration), signal, options)
    const audio = data?.audio || data?.result?.audio || data?.output?.audio
    if (typeof audio !== 'string' || !audio || audio.length > 12 * 1024 * 1024) throw new Error('audio_tts_response_invalid')
    if(options.snapshot.version===2)try{console.info?.('[audio-usage]',{model:options.snapshot.tts.model,voice_profile:options.snapshot.voice.profile,characters_utf16:text.length,characters_codepoints:Array.from(text).length,published_estimated_tts_usd:Array.from(text).length*AUDIO_RENDER_POLICY.publishedUSDPerMillionCharacters/1000000,reported_cost_usd:typeof data.cost_usd==='number'&&Number.isFinite(data.cost_usd)&&data.cost_usd>=0?data.cost_usd:null,reported_cost_value:typeof data.inference_status?.cost==='number'&&Number.isFinite(data.inference_status.cost)&&data.inference_status.cost>=0?data.inference_status.cost:null,reported_cost_value_unit:'unverified',provider_runtime_ms:typeof data.inference_status?.runtime_ms==='number'&&Number.isFinite(data.inference_status.runtime_ms)&&data.inference_status.runtime_ms>=0?data.inference_status.runtime_ms:null,billing_verified:false})}catch{}
    if(options.snapshot.version===3)try{console.info?.('[audio-usage]',{model:options.snapshot.tts.model,voice_profile:options.snapshot.voice.id,characters_utf16:text.length,characters_codepoints:Array.from(text).length,published_estimated_tts_usd:Array.from(text).length*AUDIO_RENDER_POLICY.publishedUSDPerMillionCharacters/1000000,reported_cost_value:typeof data.inference_status?.cost==='number'&&Number.isFinite(data.inference_status.cost)&&data.inference_status.cost>=0?data.inference_status.cost:null,reported_cost_value_unit:'USD',provider_runtime_ms:typeof data.inference_status?.runtime_ms==='number'&&Number.isFinite(data.inference_status.runtime_ms)?data.inference_status.runtime_ms:null,billing_verified:false})}catch{}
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
export type DurableAudioProviderSnapshot = AudioVoiceSnapshotV3 | AudioVoiceSnapshot | Readonly<{
  version: 1
  line: Readonly<{ provider: 'openrouter'; model: string }>
  tts: Readonly<{ provider: 'deepinfra'; model: 'ResembleAI/chatterbox-multilingual'; voice: 'provider_default' }>
}>
export type DurableAudioProviderOptions = Readonly<{
  attemptId: string
  snapshot: DurableAudioProviderSnapshot
  deadlineAt?: number
  presentationLevel?:number
  conversationStyle?:ConversationStyle
}>
export function getDurableAudioProviderSnapshot(): DurableAudioProviderSnapshot {
  return Object.freeze({ version: 1, line: Object.freeze({ provider: 'openrouter', model: AUDIO_LINE_MODEL }),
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
      (options.deadlineAt !== undefined && !Number.isFinite(options.deadlineAt)) ||
      (options.presentationLevel!==undefined&&(!Number.isInteger(options.presentationLevel)||options.presentationLevel<1||options.presentationLevel>5))) throw new Error('audio_provider_attempt_invalid')
  const s = options.snapshot
  if(s?.version===3){assertAudioVoiceSnapshotV3(s);return}
  if(s?.version===2){assertAudioVoiceSnapshot(s);return}
  const expected = getDurableAudioProviderSnapshot() as Extract<DurableAudioProviderSnapshot,{version:1}>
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

/** A lost or invalid provider response leaves the existing chat operation in review. */
export class ChatGenerationError extends Error {
  constructor(message:string,readonly definiteNoResult:boolean){super(message)}
}

async function generateDurableChat(
  messages: Array<{role:string;content:string}>, systemPrompt: string, intensity: Intensity, options?: ChatResourceOptions
) {
  const temperature=intensity==='NORMAL'?0.85:intensity==='HIGH'?0.9:intensity==='VERY_HIGH'?0.93:intensity==='MAXIMUM'?0.96:0.98
  const signal = AbortSignal.timeout(25000)
  let result = await tryGenerateWithModel(CHAT_PRIMARY_MODEL, messages, systemPrompt, temperature, signal, options, true)
  if (result.noEndpoint && !signal.aborted) {
    result = await tryGenerateWithModel(CHAT_SECONDARY_MODEL, messages, systemPrompt, temperature, signal, options, true)
  }
  if (!result.ok || !result.text) {
    const definite = typeof result.status === 'number' && [400,401,402,403,404,422,429].includes(result.status)
    throw new ChatGenerationError('chat_provider_failed', definite)
  }
  return { text: result.text, finishReason: result.finishReason }
}

export async function generateChatResponse(
  messages:Array<{role:string;content:string}>,systemPrompt:string,intensity:Intensity='NORMAL',options?:ChatResourceOptions
):Promise<string>{
  const result=await generateDurableChat(messages,systemPrompt,intensity,options)
  const {reply}=splitChatAuxiliary(withoutImmersiveProviderArtifacts(result.text),messages)
  if(!reply)throw new ChatGenerationError('chat_provider_failed',false)
  return sanitizeAsterisks(reply)
}

export async function generateNarrativeChatResponse(messages:Array<{role:string;content:string}>,systemPrompt:string,intensity:Intensity,nonce?:string,options?:ChatResourceOptions){
 const result=await generateDurableChat(messages,systemPrompt,intensity,options)
 const parsed=splitChatAuxiliary(withoutImmersiveProviderArtifacts(result.text),messages,nonce,undefined)
 if(parsed.reply)return {...parsed,...(result.finishReason==='length'?{delta:undefined,learning:undefined,commercial:undefined,visual:undefined,relationship:undefined}:{}),reply:sanitizeAsterisks(parsed.reply)}
 throw new ChatGenerationError('chat_provider_failed',false)
}

export async function generateCommercialChatResponse(messages:Array<{role:string;content:string}>,systemPrompt:string,intensity:Intensity,dNonce?:string,fNonce?:string,vNonce?:string,options?:ChatResourceOptions){
 const result=await generateDurableChat(messages,systemPrompt,intensity,options)
 const parsed=splitChatAuxiliary(withoutImmersiveProviderArtifacts(result.text),messages,dNonce,fNonce,vNonce)
 if(parsed.reply)return {...parsed,...(result.finishReason==='length'?{delta:undefined,learning:undefined,commercial:undefined,visual:undefined,relationship:undefined}:{}),reply:sanitizeAsterisks(parsed.reply)}
 throw new ChatGenerationError('chat_provider_failed',false)
}

export async function generateNaturalChatResponse(messages:Array<{role:string;content:string}>,systemPrompt:string,intensity:Intensity,dNonce?:string,fNonce?:string,vNonce?:string,options?:ChatResourceOptions&{phoneBubbles?:(visible:string,maxChars?:number)=>string[];phoneVariation?:(visible:string,maxChars?:number)=>string[]}){
 const result=await generateDurableChat(messages,systemPrompt,intensity,options)
 let bubbles:string[]=[]
 let originalDialogue=''
 const raw=withoutProviderReasoning(withoutImmersiveProviderArtifacts(result.text))
 const parsed=splitChatAuxiliary(raw,messages,dNonce,fNonce,vNonce,visible=>{
  originalDialogue=visible
  bubbles=(options?.phoneBubbles??naturalBubbles)(visible,options?.maxVisibleChars)
  return bubbles.join('\n\n')
 },true)
 if(!parsed.reply)throw new ChatGenerationError('chat_no_publishable_dialogue',result.finishReason==='stop')
 // Keep output offsets only when they still cite the same text after presentation.
 const unchangedSpan=({start,end}:{start:number;end:number})=>
  originalDialogue.slice(start,end)===parsed.reply.slice(start,end)
 const visual=parsed.visual&&{...parsed.visual,ops:parsed.visual.ops.filter(({source})=>
  source.turn!==messages.length||unchangedSpan(source))}
 const relationship=parsed.relationship&&unchangedSpan(parsed.relationship)?parsed.relationship:undefined
 const varied=options?.phoneVariation?.(originalDialogue,options.maxVisibleChars)
 const variedReply=varied?.join('\n\n')
 const stable=({start,end}:{start:number;end:number})=>parsed.reply.slice(start,end)===variedReply?.slice(start,end)
 // Use the original layout if variation would shift any valid output evidence.
 const useVariation=!!variedReply&&(!relationship||stable(relationship))&&
  (visual?.ops.every(({source})=>source.turn!==messages.length||stable(source))??true)
 return {...parsed,reply:useVariation?variedReply:parsed.reply,bubbles:useVariation?varied:bubbles,visual,relationship,
  ...(result.finishReason==='length'?{delta:undefined,learning:undefined,commercial:undefined,visual:undefined,relationship:undefined,
   ...(fNonce?{fDiagnostic:'f_invalid' as const}:{})}:{})}
}
