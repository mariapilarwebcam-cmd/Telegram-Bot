import {audioRequest} from '@/lib/audio-preparation-protocol'
import {loadMultimediaConversation} from '@/lib/multimedia-context'
import {audioCharacterPrompt} from '@/lib/multimedia-personality'
import { withPrivateRoute } from '@/lib/private-route'
import { isOfficialCharacter } from '@/lib/character-catalog'
// app/api/generate-audio/route.ts

import { NextResponse } from 'next/server'
import { audioContext, audioFingerprint, lookupAudio, prepareAudio, executeAudio, hasExtendedAudioOperation } from '@/lib/audio-operations'
import {
  ensureUser,
  getCharacter,
  countUserMessages,
  insertGemTransaction,
  getActiveSubscription,
  ensureAudioTokensRefilled,
} from '@/lib/db-queries'
import { queryOne, execute, db } from '@/lib/turso'
import { generateShortAudioLine, generateAudio } from '@/lib/ai'
import { getLevelFromMessages, getAudioCost } from '@/lib/levels'

export const maxDuration = 60

async function bl12_POST(request: Request) {
  try {
    const tid = request.headers.get('x-telegram-id-validated')
    if (!tid) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    }

    const body = await request.json().catch(() => ({}))
    const { character_id, recent_messages, text, request_id } = body
    try{audioRequest(body)}catch{return NextResponse.json({error:'audio_request_invalid'},{status:400})}
    if (body.action !== undefined) return NextResponse.json({error:'audio_action_not_supported'},{status:410})
    if (!Number.isSafeInteger(character_id) || character_id <= 0 ||
      (request_id !== undefined && (typeof request_id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request_id)))) {
      return NextResponse.json({error:'invalid_operation_input'},{status:400})
    }
    const operationInput={telegramId:tid,characterId:character_id,requestId:request_id,
      fingerprint:audioFingerprint(character_id,body)}
    const extended=typeof hasExtendedAudioOperation==='function'&&await hasExtendedAudioOperation(operationInput)
    if(extended||(process.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED==='true'&&process.env.AUDIO_LEGACY_OPERATIONS_ENABLED==='true')){
      const {dispatchProtectedAudio}=await import('@/lib/audio-operation-adapter')
      const result=await dispatchProtectedAudio({owner:tid,characterId:character_id,requestId:request_id,body,signal:request.signal,deadlineAt:Date.now()+50000})
      return NextResponse.json(result.body,{status:result.status,headers:{'Cache-Control':'no-store'}})
    }
    const replay=await lookupAudio(operationInput)
    if (replay) return NextResponse.json(replay.body,{status:replay.status,headers:{'Cache-Control':'no-store'}})

    // New voice-aware deliveries require the existing durable adapter. Historical replay above is unchanged.
    if(!(process.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED==='true'&&process.env.AUDIO_LEGACY_OPERATIONS_ENABLED==='true'))return NextResponse.json({error:'audio_operations_disabled'},{status:503})

    const character = await getCharacter(character_id, tid)
    if (!character) {
      return NextResponse.json({ error: 'Personaje no encontrado' }, { status: 404 })
    }

    if (!isOfficialCharacter(character.gender, character.archetype)) return NextResponse.json({error:'character_archived'},{status:410})

    const user = await ensureUser(tid)
    if (!user) {
      return NextResponse.json({ error: 'Error cargando tu cuenta' }, { status: 500 })
    }

    const userMsgCount = await countUserMessages(tid, character_id)
    const level = getLevelFromMessages(userMsgCount || 0)
    const audioCost = getAudioCost(level.level)
    const lang = (user.language === 'en' ? 'en' : 'es') as 'es' | 'en'

    const conversation = await loadMultimediaConversation(db,tid,character_id,level.level)
    const contextMessages = conversation.messages.length?conversation.messages.slice(-3):[{role:'user',content:'...'}]
    const effectiveLevel = conversation.policy.effectiveLevel
    const characterPrompt = audioCharacterPrompt({gender:character.gender,archetype:character.archetype,level:effectiveLevel,language:lang,name:character.character_name,userName:user.first_name,userGender:user.gender})+(conversation.relationshipPrompt?'\n'+conversation.relationshipPrompt:'')


    const tokenPreparation=await prepareAudio({...operationInput,snapshot:{
      messages:contextMessages,prompt:characterPrompt,level:level.level,presentationLevel:effectiveLevel,lang,
      gender:character.gender==='male'?'male':'female',
    }})
    if(tokenPreparation.kind==='respond') return NextResponse.json(tokenPreparation.result.body,
      {status:tokenPreparation.result.status,headers:{'Cache-Control':'no-store'}})
    if(tokenPreparation.kind==='prepared') {
      const result=await executeAudio(tokenPreparation.id)
      return NextResponse.json(result.body,{status:result.status,headers:{'Cache-Control':'no-store'}})
    }
    if(body.audio_token_only===true) return NextResponse.json({error:'audio_token_unavailable'},{status:402})
    const vipSub = await getActiveSubscription(tid)
    const isVip = !!vipSub

    // ═══════════════════════════════════════════════════════════
    // PASO 1 — COBRO (Prioridad: Audio Gratis > VIP > Gemas)
    // ═══════════════════════════════════════════════════════════
    let paymentMode: 'free_token' | 'vip_token' | 'gems' = 'gems'
    let freeTokenId: number | null = null
    let freeTokenKey: string | null = null
    let availableTokens = 0

    // 1. Revisar si tiene un Audio Gratis de la Ruleta
    const freeToken = tokenPreparation.kind === 'disabled' ? await queryOne<{ id: number }>(
      `SELECT id FROM user_inventory WHERE user_id = ? AND item_type = 'audio_token' LIMIT 1`,
      [tid]
    ) : null

    if (freeToken) {
      // ✅ FIX #1: DELETE atómico con RETURNING para garantizar que solo un request consume el token.
      // Si dos requests concurrentes llegan, solo uno de los DELETE devuelve fila.
      const deleted = await queryOne<{ id: number; item_key: string | null }>(
        `DELETE FROM user_inventory WHERE id = ? RETURNING id, item_key`,
        [freeToken.id]
      )
      if (deleted) {
        freeTokenId = deleted.id
        freeTokenKey = deleted.item_key
        paymentMode = 'free_token'
      } else {
        // El token ya fue consumido por otro request concurrente. Reintentar con gemas.
        console.warn('[generate-audio] free_token race lost, falling back to gems')
        paymentMode = 'gems'
      }
    }

    if (paymentMode === 'gems' && isVip) {
      // 2. Revisar Tokens VIP
      availableTokens = await ensureAudioTokensRefilled(tid)

      // ✅ FIX #2 (CRÍTICO): Decisión atómica del consumo de token VIP.
      // El UPDATE con `audio_tokens > 0` es la fuente de verdad.
      // Si rowsAffected === 0, NO había token disponible y caemos a gemas.
      const tokenDeducted = await queryOne<{ audio_tokens: number }>(
        `UPDATE users SET audio_tokens = audio_tokens - 1 WHERE telegram_id = ? AND audio_tokens > 0 RETURNING audio_tokens`,
        [tid]
      )
      if (tokenDeducted) {
        paymentMode = 'vip_token'
      } else {
        // El refill dijo que había tokens pero el UPDATE no encontró ninguno.
        // Posible race con otro request o refill inconsistente. Caemos a gemas.
        console.warn(
          `[generate-audio] VIP token race: refill said ${availableTokens}, UPDATE returned 0 rows. Falling back to gems.`
        )
        paymentMode = 'gems'
      }
    }

    // 3. Si no hay tokens ni VIP, cobrar gemas
    if (paymentMode === 'gems') {
      const gemDeducted = await queryOne<{ purchased_gems: number; gems: number }>(
        `UPDATE users
         SET purchased_gems = purchased_gems - ?,
             gems = gems - ?
         WHERE telegram_id = ? AND purchased_gems >= ?
         RETURNING purchased_gems, gems`,
        [audioCost, audioCost, tid, audioCost]
      )

      if (!gemDeducted) {
        return NextResponse.json(
          {
            error: 'insufficient_gems',
            message:
              lang === 'en'
                ? `You need ${audioCost} purchased gems`
                : `Necesitas ${audioCost} gemas compradas`,
            required: audioCost,
            available: user.purchased_gems || 0,
          },
          { status: 402 }
        )
      }
    }

    // ═══════════════════════════════════════════════════════════
    // Función interna para reembolsar si la IA falla
    // ═══════════════════════════════════════════════════════════
    const refund = async () => {
      try {
        if (paymentMode === 'free_token' && freeTokenId !== null) {
          // Devolver el audio gratis al inventario con su clave original (C2/E2).
          await execute(
            `INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, 'audio_token', ?)`,
            [tid, freeTokenKey]
          )
        } else if (paymentMode === 'vip_token') {
          await execute(
            `UPDATE users SET audio_tokens = audio_tokens + 1 WHERE telegram_id = ?`,
            [tid]
          )
        } else if (paymentMode === 'gems') {
          await execute(
            `UPDATE users SET purchased_gems = purchased_gems + ?, gems = gems + ? WHERE telegram_id = ?`,
            [audioCost, audioCost, tid]
          )
        }
      } catch (refundErr) {
        // Si el refund falla, loggeamos para auditoría manual. No podemos hacer más aquí.
        console.error('[generate-audio] ❌ REFUND FAILED', {
          tid,
          paymentMode,
          audioCost,
          freeTokenId,
          error: refundErr,
        })
      }
    }

    // ═══════════════════════════════════════════════════════════
    // PASO 2 — GENERAR CONTEXTO Y AUDIO
    // ═══════════════════════════════════════════════════════════
    let generatedLine: { text: string; emotion: string; exaggeration: number }
    try {
      generatedLine = await generateShortAudioLine(
        contextMessages.length > 0 ? contextMessages : [{ role: 'user', content: '...' }],
        characterPrompt,
        lang,
        effectiveLevel
      )
      if (!generatedLine?.text) throw new Error('Frase vacía')
    } catch (lineError: any) {
      console.error('[generate-audio] generateShortAudioLine error:')
      await refund()
      return NextResponse.json({ error: 'Error al preparar el audio' }, { status: 500 })
    }

    const gender = character.gender === 'male' ? 'male' : 'female'
    let audioData: string
    try {
      audioData = await generateAudio(
        generatedLine.text,
        gender,
        lang,
        generatedLine.exaggeration
      )
      if (!audioData) throw new Error('Audio vacío')
    } catch (audioError: any) {
      console.error('[generate-audio] Chatterbox error:')
      await refund()
      return NextResponse.json({ error: 'Error al generar audio' }, { status: 500 })
    }

    // ═══════════════════════════════════════════════════════════
    // PASO 3 — REGISTRAR TRANSACCIÓN
    // ═══════════════════════════════════════════════════════════
    let newGems = user.gems || 0
    let newPurchasedGems = user.purchased_gems || 0

    if (paymentMode === 'gems') {
      newGems = Math.max(0, (user.gems || 0) - audioCost)
      newPurchasedGems = Math.max(0, (user.purchased_gems || 0) - audioCost)

      // ✅ FIX #3: Registrar la transacción en try/catch. Si falla, hacemos refund
      // para que el usuario no pierda gemas sin registro.
      try {
        await insertGemTransaction({
          telegram_id: tid,
          amount: -audioCost,
          transaction_type: 'audio',
          description: `Audio TTS nivel ${level.level} (${generatedLine.emotion})`,
        })
      } catch (txErr) {
        console.error('[generate-audio] insertGemTransaction failed, refunding:')
        await refund()
        return NextResponse.json(
          { error: 'Error registrando la transacción' },
          { status: 500 }
        )
      }
    } else if (paymentMode === 'vip_token') {
      console.log(`[generate-audio] 🎫 VIP token consumed (was ${availableTokens})`)
    } else if (paymentMode === 'free_token') {
      console.log(`[generate-audio] 🎟️ Gacha free audio token consumed`)
    }

    return NextResponse.json({
      audio: audioData,
      audio_text: generatedLine.text,
      emotion: generatedLine.emotion,
      remaining_gems: newGems,
      remaining_purchased_gems: newPurchasedGems,
      level: level.level,
      cost: paymentMode === 'gems' ? audioCost : 0,
      vip_token_used: paymentMode === 'vip_token',
      free_token_used: paymentMode === 'free_token',
    })
  } catch (error: any) {
    console.error('[generate-audio] Error fatal:')
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export const POST=withPrivateRoute('audio',bl12_POST)
