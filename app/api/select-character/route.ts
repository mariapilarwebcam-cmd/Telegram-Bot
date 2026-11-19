import { assertOnboardingReady,OnboardingError } from '@/lib/onboarding'
import { withPrivateRoute } from '@/lib/private-route'
import { NextResponse } from 'next/server'
import { db } from '@/lib/turso'
import { PERSONALITIES, isVipArchetype, GACHA_ARCHETYPES } from '@/lib/constants'
import { isOfficialCharacter } from '@/lib/character-catalog'

async function bl12_POST(request: Request) {
  const tid = request.headers.get('x-telegram-id-validated')
  if (!tid) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const body = await request.json().catch(() => null)
  const { archetype, gender, character_name } = body ?? {}
  // Reject before access queries, transaction acquisition, activation or writes.
  if (!isOfficialCharacter(gender, archetype) ||
      (character_name !== undefined && character_name !== null && typeof character_name !== 'string')) {
    return NextResponse.json({ error: 'invalid_character' }, { status: 400 })
  }
  let tx: Awaited<ReturnType<typeof db.transaction>> | undefined
  try {
    tx = await db.transaction('write')
    const existing = (await tx.execute({sql:'SELECT id,is_active FROM user_characters WHERE telegram_id=? AND archetype=? AND gender=? LIMIT 1',args:[tid,archetype,gender]})).rows[0]
    // Same already-active identity is a replay/read, not a new selection or grant.
    if(existing&&Number(existing.is_active)===1){await tx.commit();return NextResponse.json({character_id:Number(existing.id),created:false,already_active:true})}
    await assertOnboardingReady(tx,tid)
    if (isVipArchetype(archetype)) {
      const sub = await tx.execute({ sql: "SELECT id FROM subscriptions WHERE telegram_id=? AND status='active' AND expires_at>datetime('now') ORDER BY expires_at DESC LIMIT 1", args: [tid] })
      if (!sub.rows.length) {
        await tx.rollback()
        return NextResponse.json({ error: 'vip_required', message: 'Este personaje es exclusivo para usuarios VIP' }, { status: 403 })
      }
    }
    if (GACHA_ARCHETYPES.includes(archetype)) {
      const owned = await tx.execute({ sql: "SELECT id FROM user_inventory WHERE user_id=? AND item_type='gacha_character' AND item_key=? LIMIT 1", args: [tid, archetype] })
      if (!owned.rows.length && !existing) {
        await tx.rollback()
        return NextResponse.json({ error: 'gacha_required', message: 'Este personaje solo se consigue en la ruleta' }, { status: 403 })
      }
    }
    await tx.execute({ sql: 'UPDATE user_characters SET is_active=0 WHERE telegram_id=?', args: [tid] })
    let id: number
    if (existing) {
      id = Number(existing.id)
      const result = await tx.execute({ sql: 'UPDATE user_characters SET is_active=1 WHERE id=? AND telegram_id=?', args: [id, tid] })
      if (result.rowsAffected !== 1) throw Error('character_activation_failed')
    } else {
      const result = await tx.execute({ sql: 'INSERT INTO user_characters (telegram_id,character_name,gender,archetype,personality,is_active) VALUES(?,?,?,?,?,1)',
        args: [tid, character_name || 'Character', gender, archetype, PERSONALITIES[archetype] || ''] })
      id = Number(result.lastInsertRowid)
      if (!Number.isSafeInteger(id) || id <= 0) throw Error('character_creation_failed')
    }
    await tx.commit()
    return NextResponse.json({ character_id: id, created: !existing })
  } catch (error) {
    await tx?.rollback().catch(() => {})
    if(error instanceof OnboardingError)return NextResponse.json({error:error.code,onboarding:error.onboarding},{status:error.status})
    console.error('[select-character] transaction_failed')
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  } finally { tx?.close() }
}

export const POST=withPrivateRoute('write',bl12_POST)
