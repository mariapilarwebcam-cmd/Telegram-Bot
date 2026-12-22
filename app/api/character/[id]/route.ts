import { withPrivateRoute } from '@/lib/private-route'
import {readCommercialPresentationText} from '@/lib/chat-turn-presentation'
import {readDisplayBubbles} from '@/lib/chat-history-presentation'
import {effectiveConversationStyle} from '@/lib/conversation-style'
import {getModeChatHistory,hasChatOpeningStyle,readChatMessageStyles} from '@/lib/chat-mode-context'
import {resolveConversationLanguage} from '@/lib/conversation-language'
import {immersiveOpening} from '@/lib/immersive-opening'
// app/api/character/[id]/route.ts
import { NextResponse } from 'next/server'
import {
  getCharacter,
  getAllMessages,
  countUserMessages,
  getLastPurchase,
  getSeenImageCount,
  getActivePass,
  getActiveSubscription,      // ✅ NUEVO
  countVipMessagesToday,      // ✅ NUEVO
} from '@/lib/db-queries'
import { db,queryOne } from '@/lib/turso'

export const dynamic = 'force-dynamic'
const HISTORY_LIMIT=50
const noStore={headers:{'Cache-Control':'no-store'}}

type HistoryMessage={id?:number;role?:string;content?:string;display_bubbles_json?:string|null;[key:string]:unknown}

async function messagePresentation(messages:readonly HistoryMessage[],owner:string,characterId:number){
  const finalBubbleIds=new Set<number>()
  const ids=messages.map(message=>Number(message.id))
  const [styles,commercialText]=await Promise.all([
    readChatMessageStyles(db,owner,characterId,ids,finalBubbleIds),
    readCommercialPresentationText(db,owner,characterId,ids,async({offer})=>{
      const {activeCommercialState}=await import('@/lib/commercial-opportunities')
      const active=await activeCommercialState(db,owner,characterId,undefined,offer.id)
      return active.commercial_offer?.id===offer.id
    }).catch(()=>new Map<number,string>()),
  ])
  return messages.map(({display_bubbles_json,...message})=>{
    const display_bubbles=message.role==='assistant'?readDisplayBubbles(display_bubbles_json,message.content):undefined
    return {...message,conversation_style:styles.get(Number(message.id))??null,
      commercial_presentation_text:commercialText.get(Number(message.id)),
      ...(display_bubbles?{display_bubbles,...(finalBubbleIds.has(Number(message.id))?{display_bubbles_final:true}:{})}:{})}
  })
}

async function bl12_GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const tid = request.headers.get('x-telegram-id-validated')
    if (!tid) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    }

    const { id } = await params
    const characterId = parseInt(id, 10)
    if (isNaN(characterId)) {
      return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
    }

    const paramsUrl=new URL(request.url).searchParams
    const archiveBefore=paramsUrl.get('history_before')
    const character=await getCharacter(characterId,tid)
    if(!character)return NextResponse.json({error:'Personaje no encontrado'},{status:404})

    if(archiveBefore!==null){
      const before=archiveBefore==='latest'?null:Number(archiveBefore)
      if(before!==null&&(!/^[1-9][0-9]*$/.test(archiveBefore)||!Number.isSafeInteger(before))){
        return NextResponse.json({error:'ID invalido'},{status:400})
      }
      const {rows}=await db.execute({
        sql:"SELECT * FROM conversation_history WHERE telegram_id=? AND character_id=?"+
          (before===null?'':' AND id<?')+" ORDER BY id DESC LIMIT ?",
        args:[tid,characterId,...(before===null?[]:[before]),HISTORY_LIMIT+1],
      })
      const page=rows.slice(0,HISTORY_LIMIT)
      return NextResponse.json({
        messages:await messagePresentation(page,tid,characterId),
        history_before:rows.length>HISTORY_LIMIT?Number(page.at(-1)?.id):null,
      },noStore)
    }

    // ✅ Añadimos getActiveSubscription y countVipMessagesToday al Promise.all
    const [
      messages,
      count,
      purchase,
      seenCount,
      activePass,
      vipSub,
      vipMessagesToday,
      profile,
    ] = await Promise.all([
      getAllMessages(tid, characterId, HISTORY_LIMIT),
      countUserMessages(tid, characterId),
      getLastPurchase(tid),
      getSeenImageCount(tid, characterId),
      getActivePass(tid),
      getActiveSubscription(tid),
      countVipMessagesToday(tid),
      queryOne<{conversation_style:string|null;language:string|null;gender:string|null}>(
        'SELECT conversation_style,language,gender FROM users WHERE telegram_id=?',[tid]),
    ])

    const style=effectiveConversationStyle(profile?.conversation_style)
    const modeMessages=await getModeChatHistory(db,tid,characterId,style,HISTORY_LIMIT)
    // Merge mode dialogue with the newest messages, including standalone media.
    const completeMessages=[...new Map([...modeMessages,...messages]
      .map(message=>[Number(message.id),message])).values()]

    const presentationId=Number(paramsUrl.get('presentation_message_id'))
    if(Number.isSafeInteger(presentationId)&&presentationId>0&&!completeMessages.some(message=>Number(message.id)===presentationId)){
      const published=await queryOne<Record<string,any>>(
        "SELECT * FROM conversation_history WHERE id=? AND telegram_id=? AND character_id=? AND role='assistant'",
        [presentationId,tid,characterId],
      )
      if(published)completeMessages.push(published)
    }
    completeMessages.sort((a,b)=>String(a.created_at??'').localeCompare(String(b.created_at??''))||Number(a.id)-Number(b.id))

    const conversationLanguage=await resolveConversationLanguage(db,tid,character.gender==='male'?'male':'female',profile?.language)
      .then(result=>result.language).catch(()=>profile?.language==='en'?'en':'es')
    const storedOpening=messages.find(message=>message.role==='assistant'&&message.chat_opening_style==='immersive')??
      (await hasChatOpeningStyle(db)?await queryOne<{content:string}>(
        "SELECT content FROM conversation_history WHERE telegram_id=? AND character_id=? AND role='assistant' AND chat_opening_style='immersive' ORDER BY id ASC LIMIT 1",
        [tid,characterId],
      ):null)
    const styleIntro=storedOpening?.content??immersiveOpening({
      owner:tid,characterId,gender:character.gender,archetype:character.archetype,
      name:character.character_name,language:conversationLanguage,userGender:profile?.gender,
    })

    // Verificamos si el usuario tiene un Pase de Fantasía
    const fantasyPass = await queryOne<{ item_key: string }>(
      `SELECT item_key FROM user_inventory WHERE user_id = ? AND item_type = 'fantasy_pass' LIMIT 1`,
      [tid]
    )

    const photoStock = await queryOne<{n:number}>(`SELECT COUNT(*) AS n FROM user_inventory WHERE user_id=? AND item_type='photo_token' AND length(trim(item_key))>0`,[tid])

    const isVip = !!vipSub

    let commercialEventsEnabled=false
    try{const activation=await import('@/lib/commercial-events');commercialEventsEnabled=activation.commercialPhotosEnabled()&&!!await activation.commercialEpoch(db)}catch{/* History remains readable during partial rollout. */}
    let commercialState={}
    try{commercialState=await (await import('@/lib/commercial-opportunities')).activeCommercialState(db,tid,characterId,character)}catch{/* Commercial calls fail closed, history remains available. */}
    return NextResponse.json({
      ...commercialState,
      commercial_events_enabled:commercialEventsEnabled,
      character,
      messages:await messagePresentation(completeMessages,tid,characterId),
      conversation_style:style,
      style_intro:styleIntro,
      user_message_count: count,
      is_premium: !!purchase || isVip, // ✅ Si es VIP, también es premium
      seen_image_count: seenCount,
      active_pass: activePass || null,
      has_fantasy_pass: !!fantasyPass,
      has_photo_token: Number(photoStock?.n||0)>0,
      is_vip: isVip,                        // ✅ NUEVO: Para pintar el badge VIP
      vip_messages_today: vipMessagesToday, // ✅ NUEVO: Para la barra de progreso
    },noStore)
  } catch (e: any) {
    console.error('[character/[id]] error:')
    return NextResponse.json(
      { error: 'Error interno' },
      { status: 500 }
    )
  }
}

export const GET=withPrivateRoute('read',bl12_GET)
