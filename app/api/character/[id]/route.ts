import { withPrivateRoute } from '@/lib/private-route'
import {readDisplayBubbles} from '@/lib/natural-chat'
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

    // ✅ Añadimos getActiveSubscription y countVipMessagesToday al Promise.all
    const [
      character,
      messages,
      count,
      purchase,
      seenCount,
      activePass,
      vipSub,
      vipMessagesToday,
    ] = await Promise.all([
      getCharacter(characterId, tid),
      getAllMessages(tid, characterId, 50),
      countUserMessages(tid, characterId),
      getLastPurchase(tid),
      getSeenImageCount(tid, characterId),
      getActivePass(tid),
      getActiveSubscription(tid),
      countVipMessagesToday(tid),
    ])

    if (!character) {
      return NextResponse.json({ error: 'Personaje no encontrado' }, { status: 404 })
    }

    const presentationId=Number(new URL(request.url).searchParams.get('presentation_message_id'))
    if(Number.isSafeInteger(presentationId)&&presentationId>0&&!messages?.some(message=>Number(message.id)===presentationId)){
      const published=await queryOne<Record<string,any>>(
        "SELECT * FROM conversation_history WHERE id=? AND telegram_id=? AND character_id=? AND role='assistant'",
        [presentationId,tid,characterId],
      )
      if(published)messages.push(published)
    }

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
      messages: (messages||[]).map(({display_bubbles_json,...message})=>{
        const display_bubbles=message.role==='assistant'?readDisplayBubbles(display_bubbles_json,message.content):undefined
        return display_bubbles?{...message,display_bubbles}:message
      }),
      user_message_count: count,
      is_premium: !!purchase || isVip, // ✅ Si es VIP, también es premium
      seen_image_count: seenCount,
      active_pass: activePass || null,
      has_fantasy_pass: !!fantasyPass,
      has_photo_token: Number(photoStock?.n||0)>0,
      is_vip: isVip,                        // ✅ NUEVO: Para pintar el badge VIP
      vip_messages_today: vipMessagesToday, // ✅ NUEVO: Para la barra de progreso
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e: any) {
    console.error('[character/[id]] error:')
    return NextResponse.json(
      { error: 'Error interno' },
      { status: 500 }
    )
  }
}

export const GET=withPrivateRoute('read',bl12_GET)
