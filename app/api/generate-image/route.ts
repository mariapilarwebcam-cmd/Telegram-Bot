import {loadTurboVisualContext,assertVisualRequest,assertVisualFresh} from '@/lib/turbo-visual-context'
import {loadMultimediaConversation} from '@/lib/multimedia-context'
import { withPrivateRoute } from '@/lib/private-route'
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
  getCharacterImageUrl, VIP_LIMITS, MAX_GENERATIONS_PER_CONTEXT_PER_USER,
} from '@/lib/constants'
import { prepareNewImageGenerationAdmission, revalidateNewImageGenerationAdmission } from '@/lib/image-provider-admission'
import { buildImagePrompt, calculateDynamicHeatScore, extractMoodFromConversation, getLevelBucket, validateImageOutfit } from '@/lib/image-prompt'
import { resolveCharacterImageIdentity, resolveImageGenerationProfile, isCharacterImageDeliveryEnabled } from '@/lib/image-generation-profile'
import {readPhotoConversationStyle} from '@/lib/photo-conversation-style'
import type {ConversationStyle} from '@/lib/conversation-style'
import { composeTurboPrompt } from '@/lib/runware-turbo-compositor'
import { recentPhotoPresentations } from '@/lib/photo-pool-matching'
import { buildTurboPoolKey } from '@/lib/runware-turbo-pool'
import { createOperationBudget } from '@/lib/operation-budget'
import { getLevelFromMessages, getImageCost, getFaceVisibility } from '@/lib/levels'
import { r2Available, buildTagKey } from '@/lib/r2-upload'
import { storeGeneratedImage } from '@/lib/image-storage'
import { execute, queryOne, query, db } from '@/lib/turso'
import {
  buildRequestFingerprint, consumeForOperation, failOperation, markGenerated,
  markProviderFinished, markProviderStarted, markReview, markStored, startOperation,
} from '@/lib/inventory-operations'
import {
  lookupTokenImageOperation, releaseFailedTokenImageQuota, hasExtendedImageOperation,
  beginProviderAttempt, prepareTokenImageOperation, publishPreparedImageOperation, recordDelivered,
  recordGenerated, recordProviderFinished, recordStoredImage, resolveOperationFailure,
} from '@/lib/inventory-operations-http'

export const maxDuration = 60
// Legacy operation compatibility. Stage 3.2: inventory operations wiring (token photo flow only).

// ═══════════════════════════════════════════════════════════════
// CHARACTER DNA
// ═══════════════════════════════════════════════════════════════










// ✅ PROMPTS SEMI-NSFW (Máximo sugerente, cero explícito)






// ═══════════════════════════════════════════════════════════════
// 🧠 EL SISTEMA DE APRENDIZAJE DOBLE
// ═══════════════════════════════════════════════════════════════
const STOP_WORDS = new Set(['el', 'la', 'los', 'las', 'un', 'una', 'y', 'o', 'de', 'en', 'que', 'es', 'por', 'para', 'con', 'no', 'si', 'me', 'te', 'se', 'lo', 'mi', 'tu', 'su', 'al', 'del', 'como', 'mas', 'pero'])

function extractTagsFromText(text: string): string[] {
  if (!text) return []
  const words = text.toLowerCase().replace(/[^\w\sáéíóúñ]/g, '').split(/\s+/)
  return Array.from(new Set(words)).filter(w => w.length > 3 && !STOP_WORDS.has(w)).slice(0, 4)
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

async function bl12_POST(request: Request) {
  // Leave platform headroom (60s); include pre-generation work in this deadline.
  const deadlineAt = Date.now() + 50_000
  let recoverPhotoTokenFailure: (() => Promise<void>) | null = null
  let imageSideEffectsConfirmed = false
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

    // Existing extended operations are recognized before gates and catalog checks.
    const extendedImage = typeof hasExtendedImageOperation === 'function' &&
      await hasExtendedImageOperation({ telegramId: tid, characterId: character_id, requestId })
    if (extendedImage || (process.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED === 'true' &&
        process.env.IMAGE_LEGACY_OPERATIONS_ENABLED === 'true')) {
      const { dispatchProtectedImage } = await import('@/lib/image-operation-adapter')
      const protectedResult = await dispatchProtectedImage({
        owner: tid, characterId: character_id, requestId, fingerprint: intentFingerprint,
        body, recent: recent_messages, userHint, signal: request.signal, deadlineAt,
      })
      if (protectedResult) return NextResponse.json(protectedResult.body, { status: protectedResult.status })
    }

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

    const photoStyle:ConversationStyle=selectedBeforeActivation?(JSON.parse(String(selectedBeforeActivation.context_json)).photoStyle??'immersive'):await readPhotoConversationStyle(db,tid)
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
      } catch {return NextResponse.json({error:'photo_schema_unavailable'},{status:503})}
    }
    let routing: ReturnType<typeof resolveImageGenerationProfile>
    try { routing = resolveImageGenerationProfile(character) } catch (error) {
      if (error instanceof Error && error.message === 'character_image_profile_not_authorized') {
        return NextResponse.json({ error: 'turbo_delivery_disabled' }, { status: 403 })
      }
      throw error
    }
    const turboSelection = routing.mode === 'identity_lora' ? routing : undefined
    if(turboSelection&&process.env.RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL==='true'){
      (require('@/lib/runware-character-reference') as typeof import('@/lib/runware-character-reference')).prepareTurboReference(turboSelection.characterKey)
    }
    if (turboSelection && !isCharacterImageDeliveryEnabled(turboSelection)) {
      return NextResponse.json({ error: 'turbo_delivery_disabled' }, { status: 403 })
    }
    // A denied profile must not create a pool generation ticket.
    if(privatePhotos&&activation.commercialPhotoPoolEnabled()&&selectedBeforeActivation?.mode!=='pool'){
      try {poolTicket=await activation.beginPhotoPoolGeneration(db)}
      catch {return NextResponse.json({error:'photo_schema_unavailable'},{status:503})}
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
    // Ephemeral readiness proof. Durable replay above never needs it.
    if(selectedBeforeActivation&&JSON.parse(String(selectedBeforeActivation.context_json)).f_version===1)return NextResponse.json({error:'commercial_protected_operation_required'},{status:503})
    let admission: ReturnType<typeof prepareNewImageGenerationAdmission> | undefined
    const admitGeneration = () => admission ??= (async () => {
      const outfit = character.equipped_outfit ? await queryOne<{ prompt_tag: string }>(
        'SELECT prompt_tag FROM gacha_outfits WHERE id = ?', [character.equipped_outfit]) : null
      if(turboSelection&&!body?.commercial_opportunity_id)assertVisualRequest(userHint,level.level,!!character.equipped_outfit,photoStyle)
      validateImageOutfit(level.level, outfit?.prompt_tag ?? '', userHint)
      return prepareNewImageGenerationAdmission({ character })
    })()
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
            poolSelection:{userId:tid,photoStyle,characterKey:JSON.parse(String(selected.context_json)).characterKey,level:level.level,turbo:!!turboSelection,privateMode:privatePhotos,outfit:character.equipped_outfit??null,tagKey:JSON.parse(String(selected.context_json)).poolKey},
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
      await admitGeneration()
      const claimed=await opportunities.claimGenerationOpportunity(db,tid,character,level.level,id,requestId)
      imageSideEffectsConfirmed = true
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
        beforeConsume: async () => { await admitGeneration() },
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
          imageSideEffectsConfirmed = true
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
        // Delete only the admitted copy. The primary key limits this to one row;
        // RETURNING proves this request consumed it. No row means no consumption.
        // Freeze the candidate before admission; never consume a different copy.
        const candidate = await queryOne<{ id: number }>(
          "SELECT id FROM user_inventory WHERE user_id = ? AND item_type = 'photo_token' ORDER BY id LIMIT 1", [tid]
        )
        if (candidate) await admitGeneration()
        const photoToken = candidate ? await queryOne<{ id: number; item_key: string | null }>(
          `DELETE FROM user_inventory
           WHERE id = ? AND user_id = ? AND item_type = 'photo_token'
           RETURNING id, item_key`,
          [candidate.id, tid]
        ) : null
        if (candidate && !photoToken) {
          // Another request won this copy. Never change the economic source.
          return NextResponse.json({ error: 'inventory_selection_changed', retry_safe: false }, { status: 409 })
        }
        if (photoToken) {
          usedPhotoToken = true
          imageSideEffectsConfirmed = true
          consumedPhotoTokenKey = photoToken.item_key
          // Forzar nivel 3 o 4 si el nivel actual es menor
          if (level.level < 3) {
            const forcedLevel = Math.random() < 0.5 ? 3 : 4
            level = getLevelFromMessages(forcedLevel === 3 ? 15 : 40)
          }
          console.log(`[generate-image] 🎟️ Photo token consumed for user ${tid}, forced level ${level.level}`)
        }
      } catch (e) {
        if (usedPhotoToken || (e instanceof Error && e.message.startsWith('image_provider_'))) throw e
        console.warn('[generate-image] photo_token check failed:')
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
    const useR2Static = photoStyle==='immersive' && !body?.commercial_opportunity_id && !privatePhotos && !turboSelection && !usedPhotoToken && r2Index !== null && !!r2Base && !isFantasyPass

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
      
      await admitGeneration()
      const deleted = await execute(`DELETE FROM user_inventory WHERE id = ?`, [pass.id])
      if (deleted.rowsAffected === 0) {
        return NextResponse.json({ error: 'Error al consumir el pase' }, { status: 500 })
      }
      fantasyPassId = pass.id
      imageSideEffectsConfirmed = true
    }

    const imgCountRow = await queryOne<{ c: number }>(
      `SELECT COUNT(*) AS c FROM image_generations WHERE telegram_id = ? AND character_id = ?`,
      [tid, character_id]
    )
    const totalImagesSent = imgCountRow?.c || 0

    const conversation = turboSelection&&!body?.commercial_opportunity_id
      ?await loadTurboVisualContext(db,tid,character_id,level.level,userHint,character.gender,userMsgCount)
      :await loadMultimediaConversation(db,tid,character_id,level.level,userHint,character.gender)
    const visualMemory='memoryPresentation' in conversation?conversation as Awaited<ReturnType<typeof loadTurboVisualContext>>:undefined
    recent_messages = conversation.messages.map(m=>m.content)
    const conversationHint = conversation.messages.filter(m=>m.role==='user').at(-1)?.content??''
    const maximumLevel = conversation.policy.effectiveLevel
    const heatScore = await calculateDynamicHeatScore(recent_messages,false,query)
    
    if (!commercial && heatScore > 65 && recent_messages.length > 0) {
      // Historical unscoped trigger learning is not reused by new multimedia prompts.
    }
    
    // ✅ FIX #6: Si es el PRIMER mensaje de foto, siempre es gratis, sin importar el índice de R2.
    let isFree = totalImagesSent === 0
    
    if (usedPhotoToken) {
      isFree = true
    }
    
    let useVipQuota = false
    let gemsCharged = false

    const mood = extractMoodFromConversation(conversation.messages, heatScore)
    const levelBucket = getLevelBucket(level.level)
    const normalizedTagKey = buildTagKey(character.archetype, genderKey, mood || 'default', levelBucket)

    const userTopTags = turboSelection || commercial ? [] : await getUserTopTags(tid, 3)
    const userTopTagsPrompt = userTopTags.length > 0 ? `user favorite elements: ${userTopTags.join(', ')}` : ''

    let turboComposition: ReturnType<typeof composeTurboPrompt> | undefined
    let turboPoolKey: string | undefined
    let turboLookupKey: string | undefined
    let turboPreparationError: unknown
    if (turboSelection) {
      try {
        checkTurboRequest()
        const outfit = character.equipped_outfit ? await queryOne<{ prompt_tag: string }>(
          `SELECT prompt_tag FROM gacha_outfits WHERE id = ?`, [character.equipped_outfit]
        ) : null
        const preferences = commercial ? [] : await getTurboUserTopTags(tid, turboSelection.characterKey)
        const recentPresentation = rightsActive ? (await recentPhotoPresentations(db,tid,turboSelection.characterKey)).map(photo=>photo.fields) : []
        checkTurboRequest()
        if(!body?.commercial_opportunity_id)assertVisualRequest(userHint,maximumLevel,!!character.equipped_outfit,photoStyle)
        const compositionInput = {photoStyle,semanticFields:visualMemory?.semanticFields,semantic:visualMemory?.semantic,semanticScope:visualMemory?.semanticScope, characterKey: turboSelection.characterKey,
          profile: turboSelection.profile, gender: character.gender, level: level.level,
          outfitKey: character.equipped_outfit, outfitPrompt: outfit?.prompt_tag,
          preferences, hint: userHint, mood:body?.commercial_opportunity_id?undefined:mood, conversationHint:body?.commercial_opportunity_id?undefined:conversationHint, contextTurns:body?.commercial_opportunity_id?undefined:conversation.messages, memoryPresentation:visualMemory?.memoryPresentation, memoryExclusions:visualMemory?.memoryExclusions, privacyScope:visualMemory?.privacyScope, maximumLevel, isFantasyPass, isGiftPhoto, visualProgress:visualMemory?.visualProgress }
        const baseline = composeTurboPrompt(compositionInput)
        turboComposition = recentPresentation.length ? composeTurboPrompt({...compositionInput,recentPresentation}) : baseline
        turboLookupKey = buildTurboPoolKey({...baseline,characterKey:turboSelection.characterKey,profile:turboSelection.profile,level:level.level})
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
          ? await poolApi.findReusablePhoto(db,{photoStyle,tagKey:turboLookupKey??normalizedTagKey,userId:tid,
              characterKey:`${genderKey}_${character.archetype}`,level:level.level,turbo:!!turboSelection,privateMode:privatePhotos,outfit:character.equipped_outfit??null})
          : null
      if(candidate){
        try {
          const delivered=await poolApi.deliverExistingPhoto(db,{userId:tid,characterId:character_id,imageId:Number(candidate.id),
            characterName:character.character_name,direct:isDirectRequest,price:imageCost,level:level.level,isVip,
            source:useR2Static?'r2_static':'pool',tagKey:normalizedTagKey,imageIndex:useR2Static?r2Index:null,
            poolSelection:{userId:tid,photoStyle,characterKey:`${genderKey}_${character.archetype}`,level:level.level,turbo:!!turboSelection,privateMode:privatePhotos,outfit:character.equipped_outfit??null,tagKey:turboLookupKey??normalizedTagKey},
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
    // Select existing content before VIP/gem consumption. Bookkeeping stays below.
    let legacyPoolCandidate: Awaited<ReturnType<typeof getAvailablePoolImage>> | null = null
    const usePool = !!(turboSelection||photoStyle==='immersive') && !useR2Static && !body?.commercial_opportunity_id && !rightsActive && !userHint && !!mood && (privatePhotos || r2Available) && !isFantasyPass && !isGiftPhoto && !usedPhotoToken
    if (usePool && !turboPreparationError) {
      try {
        legacyPoolCandidate = turboSelection
          ? await getAvailableTurboPoolImage(turboPoolKey!, tid, characterKey, level.level)
          : await getAvailablePoolImage(normalizedTagKey, tid)
        if (turboSelection) checkTurboRequest()
      } catch (poolErr) {
        if (turboSelection) turboPreparationError = poolErr
      }
    }
    if (!useR2Static && !legacyPoolCandidate) await admitGeneration()

    if (isFantasyPass || isGiftPhoto) {
      isFree = true
      useVipQuota = false
    } else {
      if (isVip && !isFree && !isDirectRequest) {
        // ✅ FIX #4: Llamada atómica pasando solo el tid
        const hasToken = await consumeVipPhotoToken(tid,undefined,character_id,commercialIntent)
        if (hasToken) {
          useVipQuota = true
          imageSideEffectsConfirmed = true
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
        imageSideEffectsConfirmed = true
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
      if (usePool && !turboPreparationError) {
        try {
          const available = legacyPoolCandidate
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
              console.error('[generate-image] operation resolution failed:')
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
        imageSideEffectsConfirmed = true
        const budget = createOperationBudget(deadlineAt, request.signal)

        try {
          budget.check()
          if (turboPreparationError) throw turboPreparationError
          // Select only on the generation branch, inside the existing refund boundary.
          // Reserve up to 20s for storage/persistence; no retries or provider fallback.
          const selected = await revalidateNewImageGenerationAdmission(await admitGeneration(), {
            deadlineAt: deadlineAt - 20_000,
            signal: budget.signal,
          })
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
          if(visualMemory)await assertVisualFresh(db,tid,character_id,maximumLevel,character.gender,visualMemory)
          providerUsed = selected.providerId
          modelUsed = selected.modelId

          let outfitPrompt = ''
          if (!turboComposition) {
          if (character.equipped_outfit) {
            const outfitData = await queryOne<{ prompt_tag: string }>(
              `SELECT prompt_tag FROM gacha_outfits WHERE id = ?`,
              [character.equipped_outfit]
            )
            if (outfitData) {
              outfitPrompt = `${outfitData.prompt_tag}, `
            }
          }

          }
          const imagePrompt = buildImagePrompt({
            character, level: level.level, faceVisibility, photoStyle, userHint, isFantasyPass, isGiftPhoto,
            outfitPrompt, userTopTagsPrompt, mood, conversationHint, maximumLevel, turboComposition, identityLora: !!selected.identityProfile, identityEvidence: selected.identityProfile ? (selected.provider.referenceContract?'reference_lora':'lora') : 'reference',
          })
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
            ...(selected.provider.referenceContract?{referenceContract:selected.provider.referenceContract}:{}),
          })
          budget.check()
          if (operationId !== null) {
            await recordProviderFinished(operationId)
            await recordGenerated(operationId)
          }
          const stored = await storeGeneratedImage(rawUrl, budget.signal, {
            characterKey: `${genderKey}_${character.archetype}`,
            poolTicket,category: isFantasyPass || usedPhotoToken ? 'exclusive' : (userHint || turboComposition?.privateVisual) ? 'private' : turboComposition ? 'reusable' : 'unclassified',
            metadata: {provenance:'generated',photoStyle,model:modelUsed,provider:providerUsed,level:level.level,
              outfit:character.equipped_outfit ?? null,scene:turboComposition?.sceneKey ?? mood,
              profileVersion:turboSelection?.profile.version ?? null,
              poolKey:turboPoolKey ?? normalizedTagKey},
          }, {providerId:selected.providerId})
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
              console.error('[generate-image] operation resolution failed:')
            }
            try { await releaseFailedTokenImageQuota(operationId) }
            catch { console.error('[generate-image] generation cleanup failed') }
            console.error('[generate-image] generation pipeline failed:')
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
          
          console.error('[generate-image] generation pipeline failed:')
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
          await rightsApi.registerPublishedPhoto(tx,{imageId:imageId!,userId:tid,characterId:character_id,messageId:id,unlocked:!isLocked,source:'legacy_result',mode:gemsCharged?'gems':useVipQuota?'vip':usedPhotoToken||isFantasyPass?'inventory':'free',operationRef:economicRef,classification:usedPhotoToken||isFantasyPass?'exclusive':(userHint||turboComposition?.privateVisual)?'private':undefined})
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
    let recoveryFailed = false
    try {
      await recoverPhotoTokenFailure?.()
    } catch (resolutionError) {
      recoveryFailed = true
      console.error('[generate-image] operation resolution failed:')
    }
    // Only a proven pre-consumption rejection is a final outfit conflict.
    // Late faults retain the existing recovery/uncertainty response contract.
    if (!imageSideEffectsConfirmed && !recoveryFailed && error instanceof Error && /^image_outfit_(level|coverage)_incompatible$/.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 409 })
    }
    if (error instanceof Error && ['image_provider_new_generation_denied', 'image_provider_admission_configuration_invalid', 'image_provider_admission_changed'].includes(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 503 })
    }
    console.error('[generate-image] fatal error:')
    return NextResponse.json({ error: 'Error al generar la imagen' }, { status: 500 })
  }
}

export const POST=withPrivateRoute('image',bl12_POST)
