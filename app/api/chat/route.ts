import {spontaneousPhotoEnabled,spontaneousPhotoScene} from '@/lib/spontaneous-photo'
import {conversationLearningMode} from '@/lib/conversation-learning-jobs'
import {applyMediaDeclaration} from '@/lib/commercial-media-learning'
import {mediaPreflight} from '@/lib/commercial-media'
import {audioCommercialReady,synchronizeAudioCommerce} from '@/lib/commercial-audio'
import {resolveConversationLanguage} from '@/lib/conversation-language'
import {recordProactiveActivity} from '@/lib/proactive-activity'
import {prepareCommercialFollowup,matureCommercialExposures} from '@/lib/commercial-followups'
import {readRelationship,applyRelationship,type RelationshipSnapshot} from '@/lib/relationship-context'
import {relationshipInstruction,type EmotionalChange} from '@/lib/relationship-context-protocol'
import {RESOURCE_VERSION,economicProfile,policyFor,selectRecentContext,selectNarrativeLength,completionBudget,visibleCharacterBudget,withResponseBudget,type ChatResourceOptions,type TextUsage} from '@/lib/chat-resource-policy'
import {readConversationProjection,corroboratedFamiliarity,planInstruction,projectedRelationshipView,type ProjectionVisualChange} from '@/lib/conversation-projection'
import {conversationProjectionInstalled} from '@/lib/conversation-projection-schema'
import {commercialTurnContext} from '@/lib/chat-turn-presentation'
import {captureChatMoment,getModeChatHistory,immersiveTurnText,modeMemoryText,modeRelationshipContext,modeVisualContext,originalChatSpan,projectImmersiveContext,readChatMoments} from '@/lib/chat-mode-context'
import {advanceNarrativeScene,emptyNarrativeScene,narrativeSceneInstruction,sceneCues} from '@/lib/immersive-scene-state'
import {makeSceneReceipt,readNarrativeScene,scenePersistenceAllowed} from '@/lib/immersive-scene-storage'
import {prepareLearning,learningReceipt,consolidateLearning,type LearningFrame} from '@/lib/narrative-learning'
import {learningInstruction,type LearningDelta} from '@/lib/narrative-learning-protocol'
import {consolidateFeedback} from '@/lib/narrative-feedback'
import {readVisualState,applyVisualDelta,preserveVisualAfterAdditiveLearning,type VisualSnapshot} from '@/lib/visual-context-state'
import {visualInstruction,validateVisualDelta,visualSceneFromText,visualProtocol,type VisualDelta} from '@/lib/visual-context-protocol'
import {randomUUID} from 'node:crypto'
import {COMMERCIAL_INTELLIGENCE_ENABLED,updateCommercialContext} from '@/lib/commercial-context'
import {declinesPhotoDelivery,sensitiveCommercialContext,fInstruction,commercialPhotoScene,explicitPhotoSignal,immersivePhotoIntent,resolveImmersivePhotoScene,validateCommercialSignal,type CommercialSignal,type CommercialDiagnostic,type CommercialBlockReason} from '@/lib/commercial-signals'
import {NARRATIVE_MEMORY_ENABLED,generationOf,injectMemory,needsModel} from '@/lib/narrative-memory-policy'
import {readMemory,readMemoryPrivacy,persistPace,filterRecentMemory,admitMemoryProvider,prepareBatch,applyBatch,afterPublishedMemory,type ScenePrivacy,type State,type Batch} from '@/lib/narrative-memory'
import {extractionInstruction,type Delta} from '@/lib/narrative-memory-protocol'
import { withPrivateRoute } from '@/lib/private-route'
import { recoverReferralBenefits } from '@/lib/registration-referrals'
import { validChatRequestId,chatIntent,chatSchemaReady,getChatOperation,reserveChat,chatVipUsage,
 beginChatProvider,storeChatResponse,markChatReview,refundChat,publishChat,chatPresentation,recoverChatPresentation,chatOperationStatus,chatOperationBody,chatOperationResponse,type ChatOperation } from '@/lib/chat-operations'
import { isOfficialCharacter } from '@/lib/character-catalog'
// app/api/chat/route.ts

import { NextResponse } from 'next/server'
import {
  ensureUser,
  getCharacter,
  setHookRemaining,
  setHookUsed,
  insertGemTransaction,
  countUserMessages,
  insertMessages,
  getActiveSubscription,
  getActivePass,
  consumePass,
  updateSpendState,
  getSpendState,
  grantPass,
  countVipMessagesToday,
} from '@/lib/db-queries'
import { db, queryOne, query, execute } from '@/lib/turso'
import { buildGenderRules } from '@/lib/gender'
import {
  GEM_COSTS,
  HOOK_MODE_MESSAGES,
  LOW_GEMS_THRESHOLD,
  VIP_DAILY_MESSAGE_LIMIT,
  isVipArchetype,
} from '@/lib/constants'
import {
  getLevelFromMessages,
  getImageCost,
  isPhotoMilestone,
  getNextLevelThreshold,
} from '@/lib/levels'
import { generateChatResponse, generateCommercialChatResponse, generateNarrativeChatResponse, getIntensity, buildSystemPrompt } from '@/lib/ai'
import { effectiveConversationStyle } from '@/lib/conversation-style'
import {composeCharacterPersonality,CHARACTER_PERSONALITIES} from '@/lib/character-personalities'
import {immersivePersonalInterests} from '@/lib/immersive-personal-interests'
import {immersiveDirectionInstruction,planImmersiveDirection} from '@/lib/immersive-director'
import {immersiveFamiliarity} from '@/lib/immersive-progression'
import {asksForChatMemory} from '@/lib/narrative-memory-selection'
import { preference,resolveContentPolicy } from '@/lib/content-policy'

export const maxDuration = 60

const PHOTO_INVITES_ES: Array<(name: string) => string> = [
  (name) => `📸 *${name} se muerde el labio y te mira fijamente...*\n_"Espera... quiero mandarte algo. Solo para ti."_`,
  (name) => `📸 *${name} sonríe de lado y saca el teléfono...*\n_"No te muevas... esto te va a encantar."_`,
  (name) => `📸 *${name} baja la voz y se acerca...*\n_"Ven... quiero mostrarte algo que nadie más ha visto."_`,
  (name) => `📸 *${name} te mira con ojos brillantes...*\n_"Confía en mí. Tengo algo preparado para ti."_`,
  (name) => `📸 *${name} se recoge el pelo y te dedica una mirada...*\n_"¿Quieres ver lo que estaba pensando? Solo tienes que pedirlo."_`,
]

const PHOTO_INVITES_EN: Array<(name: string) => string> = [
  (name) => `📸 *${name} bites their lip and stares at you...*\n_"Wait... I want to send you something. Just for you."_`,
  (name) => `📸 *${name} smirks and pulls out their phone...*\n_"Don't move... you're going to love this."_`,
  (name) => `📸 *${name} lowers their voice and leans in...*\n_"Come here... I want to show you something no one else has seen."_`,
  (name) => `📸 *${name} looks at you with gleaming eyes...*\n_"Trust me. I have something prepared for you."_`,
  (name) => `📸 *${name} tucks their hair back and gives you a look...*\n_"Want to see what I was thinking about? Just ask."_`,
]

// Las reglas de concordancia de género viven en lib/gender.ts (buildGenderRules)
// para poder probarlas sin cargar el handler completo.

async function getLearnedTriggers(): Promise<{ heat: string[], purchase: string[] }> {
  try {
    if(await (await import('@/lib/commercial-events')).commercialEpoch(db))return {heat:[],purchase:[]}

    const heatRows = await query<{ word: string }>(
      `SELECT word FROM learned_triggers WHERE type = 'heat' ORDER BY weight DESC LIMIT 10`
    )
    const purchaseRows = await query<{ word: string }>(
      `SELECT word FROM learned_triggers WHERE type = 'purchase' ORDER BY weight DESC LIMIT 10`
    )
    return {
      heat: heatRows.map(r => r.word),
      purchase: purchaseRows.map(r => r.word),
    }
  } catch (e) {
    console.warn('[chat] Error leyendo learned_triggers:')
    return { heat: [], purchase: [] }
  }
}

async function bl12_POST(request: Request) {
  // Presentation replay must apply the same availability checks as the opening
  // state. Test doubles without these optional readers keep the structural
  // checks; production modules always expose them.
  const offerAvailability=async({owner,character:offerCharacter,offer,audio}:{owner:string;character:number;offer:{id:string};audio:boolean})=>{
    try{
      if(audio){
        const audioModule=await import('@/lib/commercial-audio') as any
        if(typeof audioModule.activeCommercialAudio!=='function')return false
        const active=await audioModule.activeCommercialAudio(db,owner,offerCharacter,offer.id)
        return String(active?.id??'')===String(offer.id)
      }
      const opportunityModule=await import('@/lib/commercial-opportunities') as any
      if(typeof opportunityModule.activeCommercialState!=='function')return false
      const active=await opportunityModule.activeCommercialState(db,owner,offerCharacter,undefined,offer.id)
      return String(active?.commercial_offer?.id??'')===String(offer.id)
    }catch{return false}
  }
  let operation:ChatOperation|undefined
  let ownerForRecovery='',requestForRecovery=''
  try {
    const tid = request.headers.get('x-telegram-id-validated')
    if (!tid) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    }

    // ✅ FIX #4: ensureUser antes de registrar actividad. Si el user no existe,
    // se crea primero y el UPDATE siempre afecta a una fila.
    const { character_id, message, accept_penalty,request_id } = await request.json()
    ownerForRecovery=tid
    if(validChatRequestId(request_id))requestForRecovery=request_id

    // ✅ Validación de character_id
    if (!character_id || typeof character_id !== 'number') {
      return NextResponse.json({ error: 'character_id inválido' }, { status: 400 })
    }

    // ✅ Validar que el mensaje no esté vacío (solo espacios)
    if (!message || typeof message !== 'string' || !message.trim()) {
      return NextResponse.json({ error: 'Mensaje inválido' }, { status: 400 })
    }

    const messageLength = message.length
    let penaltyGems = 0

    if (messageLength > 750) {
      return NextResponse.json(
        { error: 'message_too_long', message: 'El límite máximo es de 750 caracteres.' },
        { status: 400 }
      )
    }

    if (messageLength > 600) {
      if (!accept_penalty) {
        return NextResponse.json(
          {
            requires_penalty: true,
            penalty_gems: 1,
            message:
              'Has superado los 600 caracteres. Enviar este mensaje costará 1 mensaje extra. ¿Aceptas?',
          },
          { status: 200 }
        )
      }
      penaltyGems = 1
    }

    const character = await getCharacter(character_id, tid)
    if (!character) {
      return NextResponse.json({ error: 'Personaje no encontrado' }, { status: 404 })
    }

    if(validChatRequestId(request_id)){
      await chatSchemaReady(db)
      let prior=await getChatOperation(db,tid,request_id)
      if(prior){
        if(prior.intent_hash!==chatIntent(character_id,message,penaltyGems))return NextResponse.json({error:'chat_intent_conflict'},{status:409})
        if(prior.status==='response_ready')prior=await publishChat(db,prior,HOOK_MODE_MESSAGES)
        if(prior.status==='published')await recoverReferralBenefits(db,tid)
        prior=await recoverChatPresentation(db,prior)
        return NextResponse.json(await chatOperationResponse(db,prior,offerAvailability),{status:chatOperationStatus(prior)})
      }
    }
    if (!isOfficialCharacter(character.gender, character.archetype)) return NextResponse.json({error:'character_archived'},{status:410})

    if(!validChatRequestId(request_id))return NextResponse.json({error:'request_id_required'},{status:400})
    const user = await ensureUser(tid)
    if (!user) {
      return NextResponse.json(
        { error: 'Error cargando tu cuenta. Intenta de nuevo.' },
        { status: 500 }
      )
    }

    await recordProactiveActivity(db,tid).catch(() =>
      console.warn('[chat] updateLastActive failed:')
    )

    const languageContext=await resolveConversationLanguage(db,tid,character.gender==='male'?'male':'female',user.language)
    const lang = languageContext.language
    const vipSub = await getActiveSubscription(tid)
    const isVip = !!vipSub

    if (isVipArchetype(character.archetype) && !isVip) {
      const style = await queryOne<{conversation_style: string|null}>('SELECT conversation_style FROM users WHERE telegram_id=?',[tid])
      const natural = effectiveConversationStyle(style?.conversation_style)==='natural'
      const notice = lang==='es' ? 'Renueva tu acceso VIP para seguir chateando.' : 'Renew your VIP access to keep chatting.'
      return NextResponse.json(
        {
          blocked: true,
          vip_expired: true,
          response: natural ? notice :
            lang === 'es'
              ? `*${character.character_name} te mira con tristeza y aparta la mirada*\n\n"Lo siento... mi tiempo contigo se ha agotado. Si quieres seguir viéndome, tendrás que renovar tu acceso VIP."`
              : `*${character.character_name} looks at you sadly and looks away*\n\n"I'm sorry... our time together has run out. If you want to see me again, you'll need to renew your VIP access."`,
        },
        { status: 403 }
      )
    }


    const unifiedProjection=NARRATIVE_MEMORY_ENABLED&&await conversationProjectionInstalled(db)
    const semanticMode=unifiedProjection?await conversationLearningMode(db):undefined
    let memoryUnavailable=false
    let memory:State|null=null
    let memoryPrivacy:Awaited<ReturnType<typeof readMemoryPrivacy>>=null
    let sourceEpoch:string|null=null
    let batch:Batch|null=null
    let learningFrame:LearningFrame|null=null,learningDelta:LearningDelta|undefined,learningFailure:'missing'|'format'|'evidence'|undefined,usage:TextUsage|undefined
    let delta:Delta|undefined
    let reservation
    try{
      reservation=await reserveChat(db,{owner:tid,requestId:request_id,characterId:character_id,message,

        penalty:penaltyGems,isVip,vipLimit:VIP_DAILY_MESSAGE_LIMIT,hookGrant:HOOK_MODE_MESSAGES,
        validateNew:NARRATIVE_MEMORY_ENABLED||request_id.startsWith('m1_')?async (tx,advancedMemory)=>{
          if(NARRATIVE_MEMORY_ENABLED&&(advancedMemory||unifiedProjection)){
            try{memory=await readMemory(tx,tid,character_id);sourceEpoch=memory?.enabled?memory.epoch:null}
            catch{memoryUnavailable=true;if(request_id.startsWith('m1_'))throw Error('memory_admission_unavailable')}
          }else if(NARRATIVE_MEMORY_ENABLED&&!request_id.startsWith('m1_')){
            try{memoryPrivacy=await readMemoryPrivacy(tx,tid,character_id)}catch{memoryUnavailable=true}
          }
          if(request_id.startsWith('m1_')&&(!NARRATIVE_MEMORY_ENABLED||!memory?.enabled||generationOf(request_id)!==memory.epoch))
            throw Object.assign(Error('memory_generation_stale'),{generation:NARRATIVE_MEMORY_ENABLED&&memory?.enabled?memory.epoch:null})
          if(unifiedProjection&&memory?.enabled&&!memory.memory.paused)return {projectionEpoch:memory.epoch}
        }:undefined})
    }catch(error:any){
      if(error?.message==='memory_generation_stale')return NextResponse.json({error:'memory_generation_stale',protocol:'chat_generation_v1',pre_reservation_rejected:true,retry_safe:true,request_id,generation:error.generation},{status:409})
      if(isVip&&error?.message==='chat_resource_unavailable'){
        const used=await chatVipUsage(db,tid)
        return NextResponse.json({blocked:true,vip_limit_reached:true,no_bonus_gems:true,is_vip:true,
          vip_messages_today:used,vip_daily_limit:VIP_DAILY_MESSAGE_LIMIT,
          response:lang==='es'?'Has agotado tus mensajes VIP de hoy y no te quedan mensajes comprados.':'You have used your VIP messages today and have no purchased messages left.'})
      }
      throw error
    }
    memory=memory as State|null
    sourceEpoch=sourceEpoch as string|null
    operation=reservation.operation
    if(reservation.replay){
      let saved=operation
      if(saved.status==='response_ready')saved=await publishChat(db,saved,HOOK_MODE_MESSAGES)
      if(saved.status==='published')await recoverReferralBenefits(db,tid)
      saved=await recoverChatPresentation(db,saved)
      return NextResponse.json(await chatOperationResponse(db,saved,offerAvailability),{status:chatOperationStatus(saved)})
    }
    const natural=operation.conversation_style==='natural'
    const separatePhoto=unifiedProjection&&!natural
    const advancedMemory=NARRATIVE_MEMORY_ENABLED&&reservation.advancedMemory===true
    const balances=await queryOne<{gems:number;bonus_gems:number;hook_messages_remaining:number}>(
      'SELECT gems,bonus_gems,hook_messages_remaining FROM users WHERE telegram_id=?',[tid])
    let newGems=balances?.gems||0
    let newBonusGems=balances?.bonus_gems||0
    let newHookRemaining=operation.mode==='hook_initial'?HOOK_MODE_MESSAGES:balances?.hook_messages_remaining||0
    const usedPass=operation.mode==='pass'
    const vipUsed=isVip?await chatVipUsage(db,tid):0

    const isHookModeAfter = operation.mode === 'hook_initial' || operation.mode === 'hook'
    const resource=await economicProfile(db,tid,isVip),profile=resource.profile
    const historyProfile=advancedMemory||profile==='recurring_free'?profile:'new_free'
    const mode='immersive' as const
    const historyLimit=unifiedProjection&&historyProfile==='recurring_free'?8:policyFor(historyProfile).historyRows
    const rawHistory = memoryUnavailable?[]:await getModeChatHistory(db,tid,character_id,mode,historyLimit,true)
    const userMsgCount = await countUserMessages(tid, character_id)

    const currentUserMsgCount = userMsgCount || 0
    const nextUserMsgCount = currentUserMsgCount + 1

    const prevLevel = getLevelFromMessages(currentUserMsgCount)
    const newLevel = getLevelFromMessages(nextUserMsgCount)
    const levelUp = newLevel.level > prevLevel.level

    let verifiedRecommendationSpend:number|null=0
    try{verifiedRecommendationSpend=await (await import('@/lib/commercial-events')).commercialVipRecommendationSpend(db,tid)}catch{/* Optional recommendation fails closed without interrupting a paid chat or reading legacy image tests. */}
    const spend7dRow=verifiedRecommendationSpend===null?await queryOne<{total:number}>(
      `SELECT SUM(ABS(amount)) as total FROM gem_transactions WHERE telegram_id=? AND amount<0 AND created_at>=datetime('now','-7 days')`,[tid]):null
    const spend7d=verifiedRecommendationSpend??spend7dRow?.total??0
    const shouldUpsellVip = !isVip && spend7d >= 150 && !usedPass

    const privacy=memory??memoryPrivacy
    let sortedHistory = [...(privacy?filterRecentMemory(privacy,rawHistory):rawHistory)].sort((a: any, b: any) => {
      const cmp = String(a.created_at || '').localeCompare(String(b.created_at || ''))
      if (cmp !== 0) return cmp
      return (a.id || 0) - (b.id || 0)
    })

    const authorizedModeHistory=sortedHistory
    const immersiveAssistant = authorizedModeHistory.slice().reverse().find(row=>row.role==='assistant')
    const lastAssistantMsg = immersiveAssistant ? await queryOne<{ id: number; reaction: string }>(
      `SELECT id, reaction FROM conversation_history
       WHERE telegram_id = ? AND character_id = ? AND role = 'assistant'
       AND id = ?
       ORDER BY id DESC LIMIT 1`,
      [tid,character_id,immersiveAssistant.id]
    ) : null

    const hotEmojis = ['❤️', '🔥', '😈', '💦', '🍆', '🍑', '🥵', '💋']
    const hadRecentHotReaction =
      lastAssistantMsg?.reaction && hotEmojis.includes(lastAssistantMsg.reaction)

    const isPeakDesire = hadRecentHotReaction || levelUp

    sortedHistory=selectRecentContext(sortedHistory,historyProfile,unifiedProjection)
    const messages = sortedHistory.map((m: any) => ({
      role: m.role,
      content: immersiveTurnText(m),
    }))
    messages.push({ role: 'user', content: message })

    const narrativePolicy = resolveContentPolicy(newLevel.level, { latestText: message, history: memory?.enabled?sortedHistory.filter((m:any)=>m.id>memory!.memory.pace_source):sortedHistory, maximumLevel:advancedMemory&&memoryUnavailable?1:undefined, rememberedPreference:memory?.enabled?memory.memory.pace:undefined })
    const personality=composeCharacterPersonality({
      gender:character.gender,archetype:character.archetype,name:character.character_name,
      language:lang,level:newLevel.level,channel:'immersive',evidenceDirected:unifiedProjection,
      personalInterests:immersivePersonalInterests(character.gender+'_'+character.archetype,lang),
    })
    const genderRules = buildGenderRules(user.gender, character.gender, lang)

    const learned = await getLearnedTriggers()

    const salesPrompt=lang==='es'
      ? '\nNo afirmes tener, haber generado o enviado fotografias. No hagas ofertas ni recordatorios por tu cuenta: el sistema los publica tras verificar contenido y preferencias. Respeta cualquier negativa a fotos; continua la conversacion sin insistir.'
      : '\nDo not claim to have, generate or send photos. Do not invent photo offers or reminders: the system publishes them after verifying content and preferences. Respect refusal of photos and continue without pressure.'
    const photoIntent=immersivePhotoIntent(message)
    const photoAcknowledgment=photoIntent!=='positive'?'':lang==='es'
      ? '\nReconoce la petición sin prometer entrega. El lugar de la foto es su tema. Continúa en la escena vigente salvo que el usuario establezca un traslado. Mantén cualquier límite justificado.'
      : '\nAcknowledge the request without promising delivery. The photo location is its subject. Stay in the current scene unless the user establishes a move. Keep any justified boundary.'

    let vipUpsellPrompt = ''
    if (shouldUpsellVip) {
      vipUpsellPrompt =
        lang === 'es'
          ? `\n\n⚠️ NOTA DE SISTEMA: El usuario ha gastado ${Math.floor(spend7d)} gemas esta semana. Menciónale de forma natural y sugerente que puede consultar si los beneficios VIP encajan con su uso, sin prometer ahorro ni fotos ilimitadas. (No lo obligues, solo siéntalo como una buena oferta).`
          : `\n\n⚠️ SYSTEM NOTE: The user has spent ${Math.floor(spend7d)} gems this week. Naturally and suggestively mention that with a VIP subscription they can review whether VIP benefits fit their usage, without promising savings or unlimited photos. (Don't force it, just make it feel like a good deal).`
    }

    const characterPrompt =
      lang === 'es'
        ? `${personality}\nNombre del usuario: ${JSON.stringify(user.first_name)}\n\n${genderRules}${salesPrompt}`
        : `${personality}\nUser name: ${JSON.stringify(user.first_name)}\n\n${genderRules}${salesPrompt}`

    let intensity = getIntensity(nextUserMsgCount, isHookModeAfter, narrativePolicy.effectiveLevel)
    let ceilingSource=narrativePolicy.ceilingSource
    let sceneOrigin:string='unconfirmed'
    let memoryPrompt=!unifiedProjection&&memory?.enabled&&!memory.memory.paused&&sourceEpoch===memory.epoch?await modeMemoryText(db,tid,character_id,mode,memory.memory,message,profile):''
    let commercialSignal:CommercialSignal|undefined
    const audioExplicit=/\b(?:quiero|want|send|mandame|enviame)\b[^.!?]{0,40}\b(?:audio|voice|voz)\b/i.test(message)
    let commercialDiagnostic:CommercialDiagnostic='preflight_blocked'
    let commercialBlock:CommercialBlockReason|undefined
    let fFrame:Awaited<ReturnType<typeof mediaPreflight>>=null
    const photoExplicit=photoIntent==='positive'
    try{
     fFrame=await mediaPreflight(db,tid,character_id,profile,nextUserMsgCount,photoExplicit||audioExplicit)
     if(!fFrame?.eligible)commercialBlock=fFrame?.reason??'schema'
    }catch{commercialBlock='schema' /* Optional 035 never prevents ordinary dialogue. */}
    const priorCommercial=await commercialTurnContext(db,tid,character_id,message,offerAvailability).catch(()=> '')
    const turnCommercialPrompt=photoAcknowledgment+(fFrame?'':vipUpsellPrompt)+priorCommercial
    let fHints=''
    let photosReady=false,audioReady=false
    let photoBlock:CommercialBlockReason|undefined
    if(fFrame?.eligible)try{
     photoBlock=photoIntent==='negative'||fFrame.state.blocked.includes('photo')?'preference':
       !natural&&photoIntent==='ambiguous'?'request_ambiguous':
       !natural&&audioExplicit&&!photoExplicit&&fFrame.spontaneousEligible!==true?fFrame.spontaneousReason??'cooldown':undefined
     if(!photoBlock&&!await (await import('@/lib/commercial-events')).commercialPhotoStorageReady())photoBlock='storage'
     photosReady=!photoBlock
     audioReady=(!photoExplicit||audioExplicit)&&!fFrame.state.blocked.includes('audio')&&await audioCommercialReady(character,languageContext)
     const sensitive=sensitiveCommercialContext(messages)
     if(!photosReady&&!audioReady||sensitive){
      commercialBlock=sensitive?'policy':photoBlock??'storage'
      fFrame={...fFrame,eligible:false}
     }else{
      if(photoIntent!=='none'&&photoBlock)commercialBlock=photoBlock
      fHints='\nEligible media: '+[photosReady&&(!separatePhoto||photoExplicit)?'photo':'',audioReady?'audio':''].filter(Boolean).join(',')+'. Explicit preferences: '+fFrame.state.preferences.filter(p=>p.choice==='prefer').map(p=>p.tag).join(',')+'.'
     }
     if(nextUserMsgCount%12===0){await matureCommercialExposures(db,tid,character_id);await synchronizeAudioCommerce(db,tid,character_id)}
    }catch{fFrame=null;commercialBlock='schema'}
    let fNonce=COMMERCIAL_INTELLIGENCE_ENABLED&&fFrame?.eligible&&(!separatePhoto||photoExplicit||audioReady)?randomUUID():undefined
    let spontaneousUntil:number|undefined
    let photoContext:string|undefined
    let spontaneousScene=false
    let relationship:RelationshipSnapshot|null=null,relationshipDelta:EmotionalChange|undefined
    let visualSnapshot:VisualSnapshot|null=null,visualDelta:VisualDelta|undefined
    const vNonce=randomUUID()
    let responseText:string
    let photoDeclinedByCharacter=false
    let started=false
    let contextRows=sortedHistory
    let providerHistory=sortedHistory
    const providerMessages=messages
    let rhythmHistory=authorizedModeHistory
    let scenePrivacy:ScenePrivacy|null=memory??memoryPrivacy
    let resumedScene:Awaited<ReturnType<typeof readNarrativeScene>>|undefined
    let priorProjection:Awaited<ReturnType<typeof readConversationProjection>>|undefined
    const loadScene=async(tx:Parameters<typeof readNarrativeScene>[0],privacy:ScenePrivacy|null,full?:State|null)=>{
      scenePrivacy=privacy
      if(unifiedProjection){
        const projection=await readConversationProjection(tx,full??null)
        resumedScene={scene:projection.scene,through:projection.boundary,hasRecords:true,proposal:projection.proposal}
        priorProjection=projection
        return
      }
      if(!natural&&!memoryUnavailable&&rawHistory.length)try{
        resumedScene=await readNarrativeScene(tx,tid,character_id,privacy)
      }catch{/* History and the current turn remain available if optional continuity cannot be read. */}
    }
    try{

      if(advancedMemory||unifiedProjection){
        const admitted=await admitMemoryProvider(db,memory,async (tx,current)=>{
          if(!unifiedProjection)try{relationship=await readRelationship(tx,tid,character_id,currentUserMsgCount,current)}catch{relationship=null}
          if(current||!memory)await loadScene(tx,current,current?.epoch===sourceEpoch?current:null)
          return beginChatProvider(tx,operation!)
        },{user_id:tid,character_id})
        started=admitted.started
        if(!admitted.useMemory&&(memory?(memory.enabled===1||!admitted.current||admitted.current.revision!==memory.revision):!!admitted.current)){
          batch=null;memory=admitted.current
          if(memory){
            rhythmHistory=filterRecentMemory(memory,rawHistory).sort((a:any,b:any)=>(a.id||0)-(b.id||0))
            const fresh=selectRecentContext(rhythmHistory,historyProfile,unifiedProjection)
            sortedHistory=fresh
            messages.splice(0,messages.length,...fresh.map((m:any)=>({role:m.role,content:immersiveTurnText(m)})),{role:'user',content:message})
            const policy=resolveContentPolicy(newLevel.level,{latestText:message,history:fresh.filter((m:any)=>m.id>memory!.memory.pace_source),rememberedPreference:memory.enabled?memory.memory.pace:undefined})
            intensity=getIntensity(nextUserMsgCount,isHookModeAfter,policy.effectiveLevel)
            ceilingSource=policy.ceilingSource
            memoryPrompt=!unifiedProjection&&memory.enabled&&!memory.memory.paused?await modeMemoryText(db,tid,character_id,mode,memory.memory,message,profile):''
          }else{
            sortedHistory=[]
            rhythmHistory=[]
            messages.splice(0,messages.length,{role:'user',content:message})
            intensity=getIntensity(nextUserMsgCount,isHookModeAfter,1)
            ceilingSource='safety_fallback'
            memoryPrompt=''
          }
        }
      }else if(NARRATIVE_MEMORY_ENABLED&&rawHistory.length){
        const tx=await db.transaction('write')
        try{
          const currentPrivacy=await readMemoryPrivacy(tx,tid,character_id)
          if(JSON.stringify(currentPrivacy)!==JSON.stringify(memoryPrivacy))throw Error('memory_privacy_changed')
          await loadScene(tx,currentPrivacy)
          started=await beginChatProvider(tx,operation)
          await tx.commit()
        }catch(error){await tx.rollback().catch(()=>{});throw error}
        finally{tx.close?.()}
      }else started=await beginChatProvider(db,operation)
      if(!started){
        const saved=await getChatOperation(db,tid,request_id)
        return NextResponse.json(saved?chatOperationBody(saved):{status:'pending'},{status:202})
      }

      // Project only after the memory admission check, using the same authorized rows.
      contextRows=providerHistory=sortedHistory
      if(unifiedProjection&&memory?.enabled&&!memory.memory.paused&&memory.epoch===sourceEpoch){
        const settled=priorProjection?.settledPlanSources??(priorProjection?.plan&&(priorProjection.plan.status==='fulfilled'||priorProjection.plan.status==='cancelled')?[priorProjection.plan.source]:[])
        memoryPrompt=await modeMemoryText(db,tid,character_id,mode,memory.memory,message,profile,{
          advanced:advancedMemory,settledPlanSources:settled,
        })
      }
      let turnContext=turnCommercialPrompt+(memoryPrompt?'\n'+memoryPrompt:'')+(languageContext.instruction?'\n'+languageContext.instruction:'')
      if(!natural&&/\b(?:regalos?|obsequios?|gifts?|outfits?|atuendos?)\b/i.test(message))try{
        const {confirmedOutfitGiftContext}=await import('@/lib/gift-events')
        turnContext+=await confirmedOutfitGiftContext(db,{userId:tid,characterId:character_id},message,lang)
      }catch{/* An unavailable gift record never becomes a delivery claim. */}
       if(advancedMemory&&semanticMode!=='active')try{learningFrame=await prepareLearning(db,memory,message,providerHistory,currentUserMsgCount,profile,mode,unifiedProjection);}catch{/* Optional extraction never causes another provider attempt. */}
       if(advancedMemory)try{
        visualSnapshot=await readVisualState(db,tid,character_id,memory)
       }catch{/* Optional context never prevents ordinary chat. */}
      // Consent/source filtering may have changed during admission; validate F only against the actual authorized turns.
      if(sensitiveCommercialContext(messages)){fNonce=undefined;commercialBlock='policy';if(fFrame)fFrame={...fFrame,eligible:false}}
      const localPhotoSignal=!natural&&!audioExplicit&&COMMERCIAL_INTELLIGENCE_ENABLED&&fFrame?.eligible&&photosReady
        ?explicitPhotoSignal(messages):undefined
      if(localPhotoSignal)fNonce=undefined
      let previousScene=resumedScene?.scene??emptyNarrativeScene()
      if(!unifiedProjection&&!natural&&!memoryUnavailable&&scenePersistenceAllowed(scenePrivacy)&&!resumedScene?.hasRecords){
        // Published turns before deployment have no receipt. Reuse only the already authorized history.
        const original=new Map(rawHistory.map(row=>[row.id,row.content]))
        for(const row of rhythmHistory)if(row.role==='user'&&row.id>(scenePrivacy?.memory.feedbackFloor??0)&&original.get(row.id)===row.content)
          previousScene=advanceNarrativeScene(previousScene,sceneCues(row.content,'user')).scene
      }
      const liveScene=advanceNarrativeScene(previousScene,sceneCues(message,'user'),resumedScene?.proposal?.text)
      if(!natural)turnContext+=narrativeSceneInstruction(liveScene.scene)+planInstruction(priorProjection?.plan)
      const projection=projectImmersiveContext(messages,natural?undefined:liveScene.scene)
      sceneOrigin=projection.sceneOrigin
      providerMessages.splice(0,providerMessages.length,...projection.messages)
      const boundaryId=contextRows[projection.boundary]?.id
      const changedThisTurn=liveScene.boundary||projection.boundary===messages.length-1
      const photoSetting=liveScene.scene.location?commercialPhotoScene(liveScene.scene.location):
        liveScene.scene.departed||changedThisTurn||liveScene.scene.route?.agreed?null:undefined
      spontaneousScene=!natural&&photoIntent==='none'&&!!photoSetting
      const moments=memory?.enabled&&!memory.memory.paused
        ?readChatMoments(rhythmHistory.filter(row=>!changedThisTurn&&(boundaryId===undefined||row.id>boundaryId)&&row.id>(resumedScene?.through??0)),memory.epoch):undefined
      const visualContext=visualSnapshot?await modeVisualContext(db,tid,character_id,mode,visualSnapshot):{}
      const visualScene=projection.scene&&projection.sceneOrigin!=='accepted_proposal'&&
        (!liveScene.scene.route||!!liveScene.scene.location)&&!liveScene.scene.departed&&
        (!liveScene.scene.location||visualSceneFromText(liveScene.scene.location)===projection.scene)?projection.scene:undefined
      const compatible=visualScene&&visualContext.scene?.base===visualScene&&!changedThisTurn&&
        (visualSnapshot?.through??0)>Math.max(boundaryId??0,resumedScene?.through??0)
      const localScene=visualScene
        ?{...(compatible?visualContext:{}),scene:{base:visualScene}}
        :{}
      let directorRelation:{emotion:string;familiarity:number}|null=null
      if(unifiedProjection&&memory?.enabled&&memory.epoch===sourceEpoch&&!memory.memory.paused){
       const bond=await corroboratedFamiliarity(db,memory).catch(()=>({familiarity:0,shared:0,agreements:0}))
       const mood=changedThisTurn?undefined:priorProjection?.mood
       const view=projectedRelationshipView(mood,bond.familiarity)
        directorRelation=view
        turnContext+=relationshipInstruction(view,!!visualSnapshot)
        if(bond.shared||bond.agreements)turnContext+='\nCorroborated shared experiences: '+bond.shared+'. Reciprocated agreements: '+bond.agreements+'. Use these as conversation history. A refusal or limit always governs this turn.'
      }
      if(relationship)try{
        const view=await modeRelationshipContext(db,tid,character_id,mode,relationship,true)
        const mood=moments?.emotion
        const currentView=view&&changedThisTurn?{...view,emotion:'neutral' as const,intensity:0,confidence:0}:view
        const directedView=mood&&currentView?{...mood,familiarity:currentView.familiarity}:currentView
        directorRelation=directedView
        turnContext+=relationshipInstruction(directedView,!!visualSnapshot)
      }catch{/* Unverified relationship provenance is omitted. */}
      const directionContext={
        seed:operation.id,language:lang,message,history:providerMessages.slice(0,-1),
        personality:CHARACTER_PERSONALITIES[character.gender+'_'+character.archetype][lang].identity,
        stageProgress:unifiedProjection?Math.min(100,(directorRelation?.familiarity??0)*30):immersiveFamiliarity(newLevel.level,nextUserMsgCount),
        familiarity:directorRelation?.familiarity??0,mood:directorRelation?.emotion,
        establishedScene:!!(liveScene.scene.location||liveScene.scene.activity||liveScene.scene.events.length),
        changedScene:changedThisTurn,recall:asksForChatMemory(message),
      }
      const direction=natural?undefined:planImmersiveDirection(directionContext)
      if(direction)turnContext+=immersiveDirectionInstruction(directionContext,direction)
      const length=selectNarrativeLength({...directionContext,initiative:direction?.initiative})
      const resources:ChatResourceOptions={profile,maxVisibleChars:visibleCharacterBudget(profile,length),
        maxTokens:completionBudget(profile,{D:!!learningFrame,F:!!fNonce,V:!!visualSnapshot,R:!!relationship||unifiedProjection&&!!visualSnapshot&&!!memory?.enabled},length),onUsage:value=>{usage=value}}
      const basePrompt=buildSystemPrompt(lang,intensity,newLevel.level,characterPrompt,nextUserMsgCount,visualSnapshot?visualProtocol:'',unifiedProjection)
      const systemPrompt=withResponseBudget(basePrompt,profile,lang,length)+turnContext+
        (learningFrame?learningInstruction(learningFrame.nonce,learningFrame.sources):'')
       const mediaInstruction=fNonce?fInstruction(fNonce,true,fHints)+
         (photosReady&&!natural&&(!separatePhoto||photoExplicit)?'\nPhoto: cite the current request or the character’s recent activity in the current scene'+(photoSetting?' ('+photoSetting+')':'')+', or the user’s actual arrival there. Discussing photos is not a request.':'') : ''
      const evidence={learningSources:learningFrame?.sources,originalTurns:fNonce?[...contextRows,{role:'user',content:message}]:undefined}
      if(COMMERCIAL_INTELLIGENCE_ENABLED||visualSnapshot){
        const generated=await generateCommercialChatResponse(messages,systemPrompt+mediaInstruction+(visualSnapshot?visualInstruction(vNonce,localScene,false):''),intensity,learningFrame?.nonce,fNonce,visualSnapshot?vNonce:undefined,resources,evidence)
       responseText=generated.reply;delta=generated.delta;learningDelta=generated.learning;commercialSignal=generated.commercial;visualDelta=generated.visual;relationshipDelta=generated.relationship
        photoDeclinedByCharacter=!natural&&generated.photoDeclinedInFullReply===true
        learningFailure=generated.dDiagnostic
        if(fNonce)commercialDiagnostic=generated.fDiagnostic??(commercialSignal?.fit==='yes'?'offer_unavailable':'f_no_fit')
      }else if(advancedMemory){
       const generated=await generateNarrativeChatResponse(messages,systemPrompt,intensity,learningFrame?.nonce,resources,evidence)
       responseText=generated.reply;delta=generated.delta;learningDelta=generated.learning;learningFailure=generated.dDiagnostic
       }else responseText=await generateChatResponse(messages,systemPrompt,intensity,resources)
      if(localPhotoSignal){commercialSignal=localPhotoSignal;commercialDiagnostic='offer_unavailable'}
      if(visualDelta){
        const checked=validateVisualDelta(visualDelta,providerMessages,responseText)
        visualDelta=checked&&{...checked,ops:checked.ops.filter(change=>change.slot!=='scene'||change.value===null||change.negated||change.value.base===visualScene)}
      }
      if(commercialSignal){
        const {turn}=commercialSignal.source
        const original=contextRows[turn]?.content
        const projected=providerMessages[turn]?.content
        if(original!==undefined&&projected!==undefined&&original!==projected){
          // Projection must not turn a negation or a hypothetical into evidence.
          const source=originalChatSpan(commercialSignal.source,projected,original)
          commercialSignal=source?validateCommercialSignal({...commercialSignal,source},contextRows,natural):undefined
          if(!commercialSignal)commercialDiagnostic='f_invalid'
        }
      }
      if(!natural&&commercialSignal?.fit==='yes'&&commercialSignal.media!=='audio'){
       const {turn}=commercialSignal.source
       const latest=providerMessages.length-1
       const userEvidence=providerMessages[turn]?.role==='user'
       const requested=userEvidence&&photoExplicit
       const arrival=userEvidence&&!photoExplicit&&commercialSignal.v===2&&photoIntent==='none'
       if(requested||arrival?turn!==latest:photoExplicit||userEvidence){
        commercialSignal=undefined
        commercialDiagnostic='f_invalid'
        commercialBlock='stale_evidence'
       }else if(photosReady){
        const resolved=resolveImmersivePhotoScene({signal:commercialSignal,requested,arrival,setting:photoSetting,
         boundary:liveScene.boundary?latest:projection.boundary??-1,latest})
        if(!resolved){
         commercialSignal=undefined
         commercialDiagnostic='offer_unavailable'
         commercialBlock='scene'
        }else{
         const cited=providerMessages[turn].content.slice(commercialSignal.source.start,commercialSignal.source.end)
         photoContext=(requested?commercialSignal.scene??commercialPhotoScene(cited):null)??resolved.scene??''
        }
       }
      }
      if(commercialSignal?.fit==='yes'&&(commercialSignal.media==='audio'?!audioReady:!photosReady)){
        commercialBlock=commercialSignal.media==='audio'?'media_unavailable':photoBlock??commercialBlock??'policy'
        commercialSignal=undefined
        commercialDiagnostic='offer_unavailable'
      }
      photoDeclinedByCharacter=photoDeclinedByCharacter||!natural&&declinesPhotoDelivery(responseText)
      if(separatePhoto&&!photoExplicit&&commercialSignal?.media!=='audio'){
        commercialSignal=undefined
        const scene=COMMERCIAL_INTELLIGENCE_ENABLED&&spontaneousPhotoEnabled()&&fFrame?.eligible&&photosReady&&!photoDeclinedByCharacter&&!audioExplicit&&
          direction?.initiative!=='respect'?spontaneousPhotoScene(message,responseText):null
        if(scene&&scene===photoSetting){
          spontaneousUntil=Math.floor(Date.now()/1000)+30
          photoContext=scene
          commercialSignal={v:2,media:'photo',fit:'yes',scene,source:{turn:providerMessages.length-1,start:0,end:message.length}}
        }
      }
      if(photoDeclinedByCharacter&&commercialSignal?.fit==='yes'&&commercialSignal.media!=='audio'){
        commercialSignal=undefined
        commercialDiagnostic='offer_unavailable'
        commercialBlock='policy'
      }
    }catch(error:any){
      if(!started)throw error
      if(error?.definiteNoResult===true){
        const saved=await refundChat(db,operation,'chat_provider_rejected',true)
        return NextResponse.json({...chatOperationBody(saved),error:'Error al generar respuesta'},{status:502})
      }
      await markChatReview(db,operation,'chat_provider_uncertain')
      const saved=await getChatOperation(db,tid,request_id)
      return NextResponse.json(saved?chatOperationBody(saved):{status:'pending',review_required:true},{status:202})
    }
    const projectionVisual:ProjectionVisualChange[]=unifiedProjection&&advancedMemory&&visualDelta&&validateVisualDelta(visualDelta,providerMessages,responseText)
      ?visualDelta.ops.flatMap(change=>{
        const index=change.source.turn
        if(!['character','both'].includes(change.subject)||change.time!=='current'||index<providerMessages.length-1)return []
        const role=index===providerMessages.length?'assistant':'user'
        const original=role==='assistant'?responseText:message
        const projected=role==='assistant'?responseText:providerMessages[index]?.content
        const span=projected===undefined?undefined:originalChatSpan(change.source,projected,original)
        return span?[{slot:change.slot,value:change.negated?null:change.value,role,start:span.start,end:span.end}]:[]
      }):[]
    const modeMoment=!unifiedProjection&&memory?.enabled&&!memory.memory.paused?captureChatMoment(responseText,providerMessages.length,mode,relationshipDelta,visualDelta):undefined
    const traceCommercial=natural
      ? !!fNonce||photoIntent!=='none'||commercialBlock!==undefined
      : !!fNonce||photoIntent!=='none'||audioExplicit||spontaneousScene&&commercialBlock!==undefined||commercialBlock!=='cooldown'&&commercialBlock!==undefined
    await storeChatResponse(db,operation,responseText,{
      ...(traceCommercial?{commercial_diagnostic:{code:commercialDiagnostic==='offer_unavailable'&&commercialSignal?'pending':commercialDiagnostic,reason:commercialBlock}}:{}),
      mode_moment:modeMoment,
      conversation_projection:unifiedProjection&&sourceEpoch?{advanced:advancedMemory,visual:projectionVisual,mood:relationshipDelta}:undefined,
      narrative_scene:!natural&&NARRATIVE_MEMORY_ENABLED&&!memoryUnavailable&&(!unifiedProjection||!!sourceEpoch)?makeSceneReceipt(message,responseText,scenePrivacy,resumedScene?.proposal):undefined,
      is_vip:isVip,vip_daily_limit:isVip?VIP_DAILY_MESSAGE_LIMIT:undefined,
      is_hook_mode:isHookModeAfter,intensity,level:newLevel.level,level_up:levelUp,
      learning:learningReceipt(learningFrame,learningDelta,undefined,learningFailure),text_usage:usage,resource_policy:{version:RESOURCE_VERSION,profile,evidence:resource.evidence,ceiling_source:ceilingSource,scene_origin:sceneOrigin},
      new_level:levelUp?newLevel.level:null,new_level_badge:levelUp?newLevel.badgeKey:null,
      next_level_at:getNextLevelThreshold(newLevel.level),photo_offer_available:false,...(NARRATIVE_MEMORY_ENABLED?{narrative_epoch:sourceEpoch}:{})})
    const published=await publishChat(db,operation,HOOK_MODE_MESSAGES)



    await afterPublishedMemory(async()=>{
      if(unifiedProjection||!visualSnapshot||!visualDelta||!validateVisualDelta(visualDelta,providerMessages,responseText))return
      const evidence=contextRows.map(({id,role,content})=>({id:Number(id),role,content}))
      evidence.push({id:Number(published.user_message_id),role:'user',content:message})
      evidence.push({id:Number(published.assistant_message_id),role:'assistant',content:responseText})
      const ops=visualDelta.ops.flatMap(change=>{
        const turn=change.source.turn
        const projected=providerMessages[turn]?.content??responseText
        const original=evidence[turn]?.content
        const source=original!==undefined?originalChatSpan(change.source,projected,original):undefined
        return source?[{...change,source}]:[]
      })
      await applyVisualDelta(db,tid,character_id,operation!.id,visualSnapshot,{...visualDelta,ops},evidence)
    })
    if(relationship)await afterPublishedMemory(()=>applyRelationship(db,relationship!,operation!.id,relationshipDelta,providerMessages,responseText))
    let learnedState:State|undefined
    if(advancedMemory&&!unifiedProjection)await afterPublishedMemory(async()=>{const r=await consolidateLearning(db,tid,character_id,published.id,profile,nextUserMsgCount,message,responseText);if(r.changed&&'state' in r)learnedState=r.state})
    if(advancedMemory&&!unifiedProjection)await afterPublishedMemory(async()=>{const r=await consolidateFeedback(db,tid,character_id,profile,nextUserMsgCount);if(r?.changed)learnedState=r.state})
    if(!unifiedProjection&&memory&&learnedState&&visualSnapshot)await afterPublishedMemory(()=>preserveVisualAfterAdditiveLearning(db,memory!,learnedState!))
    if(!unifiedProjection)await afterPublishedMemory(async()=>{
      const pace=preference(message)
      if(sourceEpoch&&pace)await persistPace(db,tid,character_id,sourceEpoch,published.user_message_id!,pace==='reset'?'usual':pace)
    })
    let fReady=!COMMERCIAL_INTELLIGENCE_ENABLED
    if(COMMERCIAL_INTELLIGENCE_ENABLED)await afterPublishedMemory(async()=>{
      const tx=await db.transaction('write');try{await updateCommercialContext(tx,tid,character_id,published.user_message_id!,message,!natural);await tx.commit();fReady=true}catch(error){await tx.rollback().catch(()=>{});throw error}finally{tx.close?.()}
    })
    const baseResult=JSON.parse(published.result_json||'{}')
    const userMessageId=published.user_message_id||undefined
    const assistantMessageId=published.assistant_message_id||undefined
    newGems=baseResult.remaining_gems
    newBonusGems=baseResult.remaining_bonus_gems
    newHookRemaining=baseResult.hook_messages_remaining

    await recoverReferralBenefits(db,tid)

    let finalText = responseText
    const isLowGemsWarning =
      !isVip &&
      !usedPass &&
      nextUserMsgCount >= 10 &&
      newBonusGems > 0 &&
      newBonusGems <= LOW_GEMS_THRESHOLD &&
      !isHookModeAfter &&
      newHookRemaining === 0
    const userRequestedPhoto = photoIntent==='positive'
    const imageCost = getImageCost(newLevel.level)
    const hasEnoughPurchased = (user.purchased_gems || 0) >= imageCost
    const isMilestone = isPhotoMilestone(nextUserMsgCount, hasEnoughPurchased)

    const isSpontaneousOffer =
      newLevel.level >= 3 && nextUserMsgCount % 6 === 0 && !usedPass

    const spendState = await getSpendState(tid)
    let shouldShowPhotoBanner =
      (isMilestone || userRequestedPhoto || isSpontaneousOffer || isPeakDesire) &&
      spendState?.level !== 'rest'

    let commercialOpportunityMessageId:number|undefined
    let commercialOffer:{id:string;mode:string;invitation:string;message_id:number;price?:number}|undefined
    let commercialReminder:{offer_id:number;message_id:number;text:string}|undefined
    if(fFrame)try{await applyMediaDeclaration(db,tid,character_id,published.user_message_id!,message)}catch{/* Optional commercial declarations never affect published dialogue. */}
    const wasEligible=shouldShowPhotoBanner
    shouldShowPhotoBanner=false
    if(!fReady&&commercialSignal?.fit==='yes')commercialBlock='schema'
    if(assistantMessageId&&fReady&&fFrame?.eligible&&(!separatePhoto||photoExplicit||commercialSignal?.media==='audio'||spontaneousUntil!==undefined&&spendState?.level!=='rest')&&
       (!COMMERCIAL_INTELLIGENCE_ENABLED||commercialSignal?.fit==='yes')&&
       (natural||commercialSignal?.media==='audio'||photosReady&&!photoDeclinedByCharacter)){try{
      const opportunities=await import('@/lib/commercial-opportunities')
      const ready=await (await import('@/lib/commercial-events')).commercialPhotoStorageReady()
      const prepared=await opportunities.prepareCommercialOpportunity(db,{userId:tid,character,level:newLevel.level,...(COMMERCIAL_INTELLIGENCE_ENABLED?{f:true,presentationLevel:Math.min(newLevel.level,(await import('@/lib/content-policy')).levelForIntensity(intensity)),faceLevel:newLevel.level,signal:commercialSignal}:{}),messageId:assistantMessageId,
        profile,explicit:commercialSignal?.media==='audio'?(natural?audioExplicit:fFrame?.explicit):
          photoExplicit&&(!COMMERCIAL_INTELLIGENCE_ENABLED||(commercialSignal?.source.turn===providerMessages.length-1&&providerMessages[commercialSignal.source.turn]?.role==='user')),
        sequence:nextUserMsgCount,text:message,contextText:photoContext??opportunities.conversationalPhotoContext(message,providerHistory),eligible:wasEligible,spontaneousUntil,lang,privateReady:ready,conversationStyle:mode,
        ...(traceCommercial?{onBlocked:(reason:CommercialBlockReason)=>{commercialBlock=reason}}:{})})
      if(prepared.enabled){
        if('opportunity' in prepared&&prepared.opportunity){const o=prepared.opportunity
          commercialOffer={id:String(o.id),mode:String(o.mode),invitation:String(o.invitation),message_id:Number(o.message_id),...('price' in o?{price:Number(o.price)}:{})}
          commercialOpportunityMessageId=Number(o.message_id);shouldShowPhotoBanner=true
          commercialDiagnostic='offer_created';commercialBlock=undefined
          finalText+='\n\n'+String(o.invitation)
        }
        if('reminder' in prepared&&prepared.reminder){commercialReminder=prepared.reminder;finalText+='\n\n'+prepared.reminder.text}
      }
    }catch{commercialBlock??='error' /* Optional errors never invent a selection. */ }}

    // ✅ FIX #6: passMessage era código muerto (siempre ''). Eliminado.

    if(assistantMessageId&&!commercialOffer&&!commercialReminder&&fFrame?.eligible&&commercialSignal?.fit==='yes')try{
     const followup=await prepareCommercialFollowup(db,{user:tid,character:character_id,message:assistantMessageId,sequence:nextUserMsgCount,profile,latest:message,language:lang,name:character.character_name})
     if(followup)finalText+='\n\n'+followup
    }catch{/* Optional follow-up never retries or refunds the published chat. */}
    const nextLevelAt = getNextLevelThreshold(newLevel.level)

    // ✅ FIX #7: Reusar vipUsed en lugar de llamar countVipMessagesToday otra vez.
    // vip_messages_today refleja el estado POST-incremento del cupo VIP.
    // Si el mensaje consumió slot VIP → vipUsed + totalVipCost.
    // Si el mensaje cayó a bonus_gems → vipUsed (sin sumar, el cupo ya estaba agotado).
    const presented=await chatPresentation(db,operation,{...baseResult,response:finalText,
      ...(traceCommercial?{commercial_diagnostic:{code:commercialDiagnostic,
        reason:commercialBlock??(commercialDiagnostic==='offer_unavailable'?'policy':undefined)}}:{}),
      photo_offer_available:shouldShowPhotoBanner,commercial_opportunity_message_id:commercialOpportunityMessageId,
      commercial_offer:commercialOffer,commercial_reminder:commercialReminder,
      low_gems_warning:isLowGemsWarning,low_gems_count:isLowGemsWarning?newBonusGems:0})
    return NextResponse.json(await chatOperationResponse(db,presented,offerAvailability))
  } catch (error:any) {
    if(ownerForRecovery&&requestForRecovery){
      try{
        let saved=await getChatOperation(db,ownerForRecovery,requestForRecovery)
        if(saved){
          if(operation && saved.status==='reserved')saved=await refundChat(db,saved,'chat_pre_provider_failure')
          if(saved.status==='response_ready')saved=await publishChat(db,saved,HOOK_MODE_MESSAGES)
          if(saved.status==='published')await recoverReferralBenefits(db,saved.user_id)
          if(saved.status==='published'&&!saved.presentation_json)saved=await recoverChatPresentation(db,saved,true)
          return NextResponse.json(await chatOperationResponse(db,saved,offerAvailability),{status:chatOperationStatus(saved,500)})
        }
      }catch{/* Preserve persisted state; never guess whether commit/provider happened. */}
    }
    if(error?.message==='onboarding_required')return NextResponse.json({error:'onboarding_required',onboarding:error.onboarding,request_id:requestForRecovery,retry_safe:true},{status:409})
    if(error?.message==='chat_vip_eligibility_changed')return NextResponse.json({error:'chat_vip_eligibility_changed',request_id:requestForRecovery},{status:409})
    if(error?.message==='chat_resource_unavailable'||error?.message==='chat_pass_unavailable'||error?.message==='chat_hook_unavailable'){
      return NextResponse.json({blocked:true,response:'No hay mensajes disponibles para esta solicitud.'},{status:200})
    }
    if(error?.message==='chat_intent_conflict')return NextResponse.json({error:'chat_intent_conflict'},{status:409})
    console.error('Error en chat:')
    return NextResponse.json({error:'chat_operation_unavailable',request_id:requestForRecovery||undefined},{status:503})
  }
}

export const POST=withPrivateRoute('chat',bl12_POST)
