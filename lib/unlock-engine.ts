import { limitPrivateRequest } from '@/lib/request-limits'
import { photoOfferCurrent } from '@/lib/photo-offer-validity'
import { checkPrivatePhotoAvailable } from '@/lib/photo-r2'
import { isOfficialCharacter } from '@/lib/character-catalog'
import { commercialPhotosEnabled,commercialPhotoPoolEnabled,commercialPhotoStorageReady } from '@/lib/commercial-events'
// lib/unlock-engine.ts
import { db } from '@/lib/turso'
import { updateSpendState, rewardUserTags } from '@/lib/db-queries'
import { commercialEpoch,commercialMoney,acquiredCommercialPhoto,recoverCommercialPreferences,readPhotoPool } from '@/lib/commercial-events'
import { photoRightsSchemaPresent,resolveCanonicalPhoto,assertPhotoCharacter,hasPhotoRight,grantPhotoRight,assertPhotoOfferEligibility,photoDeliveryReference } from '@/lib/photo-rights'

export class HttpError extends Error {
  constructor(public status: number, public code: string, public retryAfter?:number) {
    super(code)
  }
}

type UnlockResult={already_unlocked:boolean;r2_key:string;image_url?:string;canonical_replay?:boolean;paid_with?:'free'|'token'|'gems'}
const MAX_TOKENS = 5
const DAY_SECONDS = 86400

// ✅ Función interna para consumir tokens VIP (acumulación perezosa)
async function consumeVipToken(tx: any, userId: string): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000)

  const userRes = await tx.execute({
    sql: 'SELECT photo_tokens AS t, photo_tokens_at AS a FROM users WHERE telegram_id = ?',
    args: [userId]
  })

  const user = userRes.rows[0]
  if (!user) return false

  let tokens = Number(user.t || 0)
  let lastAt = Number(user.a) || now

  // Cálculo de acumulación (1 por día, máximo 5)
  const daysPassed = Math.floor((now - lastAt) / DAY_SECONDS)
  if (daysPassed > 0) {
    tokens = Math.min(MAX_TOKENS, tokens + daysPassed)
    lastAt = tokens >= MAX_TOKENS ? now : lastAt + (daysPassed * DAY_SECONDS)
  }

  if (tokens < 1) return false

  // Descontar token
  await tx.execute({
    sql: 'UPDATE users SET photo_tokens = ?, photo_tokens_at = ? WHERE telegram_id = ?',
    args: [tokens - 1, lastAt, userId]
  })

  return true
}

export async function unlockOffer(userId: string, offerId: number) {
  return unlockOfferChecked(userId,offerId)
}
async function unlockOfferChecked(userId:string,offerId:number,checked?:string):Promise<UnlockResult> {
  const tx = await db.transaction('write')
  let imageIdToReward: number | null = null
  let pricePaid = 0
  let paidWithMode = ''

  try {
    // 1. Obtener la oferta y verificar que pertenece al usuario
    const offerRes = await tx.execute({
      sql: `SELECT o.id, o.image_id, o.price_gems, o.state, o.character_id, o.source, CASE WHEN typeof(o.created_at)='integer' AND o.created_at BETWEEN 1 AND 9007199254740991 THEN o.created_at ELSE NULL END AS created_at, typeof(o.created_at) AS created_type, unixepoch() AS checked_at
            FROM photo_offers o
            WHERE o.id = ? AND o.user_id = ?`,
      args: [offerId, userId]
    })
    const offer = offerRes.rows[0]

    if (!offer) {
      await tx.rollback()
      throw new HttpError(404, 'offer_not_found')
    }

    const offerImageId = offer.image_id ? Number(offer.image_id) : null
    const commercialState=await commercialEpoch(tx)
    pricePaid = Number(offer.price_gems)
    const rightsActive=await photoRightsSchemaPresent(tx)
    const canonical=rightsActive && offerImageId ? await resolveCanonicalPhoto(tx,offerImageId) : null
    if((await readPhotoPool(tx)).installed&&(!canonical||canonical.storage_access!=='private')){await tx.rollback();throw new HttpError(409,'historical_photo_delivery_unavailable')}
    const canonicalReference=canonical?photoDeliveryReference(canonical):undefined
    if(canonical){
      await assertPhotoCharacter(tx,userId,Number(offer.character_id),canonical)
      if(await hasPhotoRight(tx,userId,canonical)){
        await tx.execute({sql:"UPDATE photo_offers SET state='unlocked',unlocked_at=COALESCE(unlocked_at,unixepoch()) WHERE id=?",args:[offerId]})
        await tx.commit()
        return {already_unlocked:true,canonical_replay:true,r2_key:canonical.original_key,image_url:canonicalReference}
      }
      await assertPhotoOfferEligibility(tx,userId,offerImageId!,canonical)
    }

    // ✅ FIX #1: Manejo robusto del caso "ya desbloqueada" con image_id null
    if(commercialState&&canonical&&offer.state==='unlocked'){await tx.rollback();throw new HttpError(409,'photo_delivery_requires_reconciliation')}
    if (offer.state === 'unlocked') {
      if (!offerImageId) {
        await tx.rollback()
        throw new HttpError(500, 'corrupted_offer')
      }
      const imgRes = await tx.execute({
        sql: 'SELECT r2_key FROM generated_images WHERE id = ?',
        args: [offerImageId]
      })
      const imgRow = imgRes.rows[0]
      if (!imgRow) {
        await tx.rollback()
        throw new HttpError(404, 'image_not_found')
      }
      await tx.commit()
      return { already_unlocked: true, r2_key: String(imgRow.r2_key) }
    }

    // ✅ FIX #1 (parte 2): Bloquear ofertas con image_id null en estado locked
    // (no debería ocurrir tras el fix de generate-image, pero por si acaso)
    if (!offerImageId) {
      await tx.rollback()
      throw new HttpError(500, 'corrupted_offer')
    }

    const owner=(await tx.execute({sql:'SELECT gender,archetype FROM user_characters WHERE id=? AND telegram_id=?',args:[Number(offer.character_id),userId]})).rows[0]
    if(!owner||!isOfficialCharacter(owner.gender,owner.archetype)){await tx.rollback();throw new HttpError(410,'character_archived')}
    // Allow acquired rights and unlocked replays above; block only a new acquisition.
    if(!commercialPhotosEnabled()||!await commercialPhotoStorageReady()){await tx.rollback();throw new HttpError(503,'commercial_photo_services_unavailable')}
    if(offer.source==='pool'&&!commercialPhotoPoolEnabled()){await tx.rollback();throw new HttpError(503,'commercial_photo_pool_disabled')}
    if(offer.price_gems===null||offer.price_gems===undefined||!['number','bigint'].includes(typeof offer.price_gems)||!Number.isSafeInteger(pricePaid)||pricePaid<0){await tx.rollback();throw new HttpError(503,'invalid_offer_price')}
    if(offer.state!=='locked')throw new HttpError(409,'offer_not_eligible')
    if(offer.created_type!=='integer'||!photoOfferCurrent(Number(offer.created_at),Number(offer.checked_at)))throw new HttpError(409,'offer_expired_or_invalid')
    const image=(await tx.execute({sql:'SELECT r2_key FROM generated_images WHERE id=?',args:[offerImageId]})).rows[0]
    if(!image)throw new HttpError(404,'image_not_found')
    const key=canonical?.original_key??String(image.r2_key)
    if(pricePaid>0&&(await tx.execute({sql:"SELECT id FROM subscriptions WHERE telegram_id=? AND status='active' AND datetime(expires_at) IS NULL LIMIT 1",args:[userId]})).rows.length)throw new HttpError(503,'vip_subscription_unavailable')
    const vipEligible=pricePaid>0&&(await tx.execute({sql:"SELECT id FROM subscriptions WHERE telegram_id=? AND status='active' AND datetime(expires_at)>datetime('now') LIMIT 1",args:[userId]})).rows.length>0
    const identity=JSON.stringify([offer.id,offer.image_id,offer.character_id,offer.price_gems,offer.source,offer.created_at,key,canonical?.storage_namespace,vipEligible])
    if(checked===undefined){
      await tx.rollback()
      const admission=await limitPrivateRequest(userId,'unlock')
      if(admission.ok===false)throw new HttpError(admission.status,admission.code,admission.retryAfter)
      const available=await checkPrivatePhotoAvailable(key,canonical?.storage_namespace)
      if(available!=='available')throw new HttpError(available==='missing'?404:available==='timeout'?504:503,'photo_object_'+available)
      return unlockOfferChecked(userId,offerId,identity)
    }
    if(checked!==identity)throw new HttpError(409,'offer_changed')
    imageIdToReward = offerImageId
    const price = pricePaid
    let paidWith: 'free' | 'token' | 'gems' = 'gems'

    // 2. Lógica de cobro (Prioridad: Gratis > Token VIP > Gemas)
    if (price === 0) {
      paidWith = 'free'
    } else {
      // Eligibility is fixed at the reservation check in THIS write transaction.
      // A later statement's clock must not silently redirect a reserved VIP source to gems.
      const isVip = vipEligible

      if (isVip && (await consumeVipToken(tx, userId))) {
        paidWith = 'token'
      } else {
        // Cobro con gemas (atómico: solo si tiene saldo suficiente)
        const debitRes = await tx.execute({
          sql: `UPDATE users
                SET gems = gems - ?, purchased_gems = purchased_gems - ?
                WHERE telegram_id = ? AND purchased_gems >= ?`,
          args: [price, price, userId, price]
        })

        if (debitRes.rowsAffected === 0) {
          await tx.rollback()
          throw new HttpError(402, 'insufficient_gems')
        }
        paidWith = 'gems'
      }
    }

    paidWithMode = paidWith

    // 3. Marcar la oferta como desbloqueada
    await tx.execute({
      sql: `UPDATE photo_offers SET state = 'unlocked', paid_with = ?, unlocked_at = unixepoch() WHERE id = ?`,
      args: [paidWith, offerId]
    })

    // 4. Registrar en gem_ledger (auditoría técnica)
    await tx.execute({
      sql: `INSERT INTO gem_ledger (user_id, delta, kind, ref) VALUES (?, ?, ?, ?)`,
      args: [
        userId,
        paidWith === 'gems' ? -price : 0,
        `unlock_${paidWith}`,
        `offer:${offerId}`
      ]
    })

    // ✅ FIX #2: Registrar TAMBIÉN en gem_transactions (tabla principal del historial del usuario)
    // Esto permite que el usuario vea el gasto en su historial y que las analíticas lo cuenten.
    if (paidWith === 'gems' && price > 0) {
      const debitLedger=await tx.execute({
        sql: `INSERT INTO gem_transactions
              (telegram_id, amount, transaction_type, description)
              VALUES (?, ?, 'unlock_photo', ?)`,
        args: [userId, -price, `Desbloqueo de foto (oferta:${offerId})`]
      })
      await commercialMoney(tx,{userId,characterId:Number(offer.character_id),ledgerId:Number(debitLedger.lastInsertRowid),delta:-price,offerId,imageId:offerImageId!,photoId:canonical?.id})
    } else if (paidWith === 'token') {
      await tx.execute({
        sql: `INSERT INTO gem_transactions
              (telegram_id, amount, transaction_type, description)
              VALUES (?, 0, 'unlock_photo_token', ?)`,
        args: [userId, `Desbloqueo con token VIP (oferta:${offerId})`]
      })
    }

    // 5. Promoción Diferida (Claude's Rule): Solo las pagadas con gemas pasan a 'active' inmediatamente
    if (paidWith === 'gems') {
      await tx.execute({
        sql: `UPDATE generated_images SET status = 'active' WHERE id = ? AND status = 'candidate'`,
        args: [imageIdToReward]
      })
    }

    if(canonical){
      await grantPhotoRight(tx,userId,canonical,'unlock_'+paidWith,'offer:'+offerId)
      await acquiredCommercialPhoto(tx,{userId,characterId:Number(offer.character_id),photoId:canonical.id,imageId:offerImageId!,offerId,mode:paidWith==='token'?'vip':paidWith,source:'unlock'})
    }
    await tx.commit()

    // 6. Efectos secundarios post-compra (fuera de la transacción, no críticos)
    try {
      if (paidWithMode === 'gems' && pricePaid > 0) {
        await updateSpendState(userId, pricePaid)
      }
      // El bot aprende de la foto (le sumamos 3 puntos a sus gustos)
      if(!await commercialEpoch(db))await rewardUserTags(userId, imageIdToReward, 3)
    } catch (postErr) {
      console.warn('[unlock-engine] Error en efectos secundarios post-compra:', postErr)
    }

    // ✅ FIX #3: SELECT final con optional chaining para no explotar si la imagen fue borrada
    if(commercialState){try{await recoverCommercialPreferences(db,50,{userId,characterId:Number(offer.character_id)})}catch{/* Durable events remain available for scoped recovery. */}}
    const imgRes = await db.execute({
      sql: 'SELECT r2_key FROM generated_images WHERE id = ?',
      args: [imageIdToReward]
    })
    const finalRow = imgRes.rows[0]

    if (!finalRow) {
      // La imagen existía al inicio pero fue borrada entre commit y SELECT (raro).
      // El desbloqueo SÍ se completó, así que devolvemos un error claro pero sin revertir.
      throw new HttpError(500, 'image_disappeared')
    }

    return {
      already_unlocked: false,
      r2_key: canonical?.original_key ?? String(finalRow.r2_key),
      image_url: canonicalReference,
      paid_with: paidWith
    }

  } catch (e) {
    await tx.rollback().catch(() => {})
    throw e
  }
}
