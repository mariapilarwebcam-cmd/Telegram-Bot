// app/api/gacha/spin/route.ts
import { NextResponse } from 'next/server'
import { db, execute } from '@/lib/turso'
import { ensureUser, insertGemTransaction } from '@/lib/db-queries'
import { CHARACTER_NAMES_FEMALE, CHARACTER_NAMES_MALE, PERSONALITIES } from '@/lib/constants' // ✅ NUEVO
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import {
  areInventoryLimitsActive, compensateInventoryOverflow, grantInventoryReward, overflowCompensation,
  type InventoryGrantType,
} from '@/lib/inventory-capacity'

const BASE_COST_GEMS = 50

const GACHA_CHARACTERS_FEMALE = ['succubus', 'fallen_angel', 'werewolf_f', 'cyborg_assassin']
const GACHA_CHARACTERS_MALE = ['demon_lord', 'dragon_lord', 'werewolf_m', 'incubus_lord']

export async function POST(request: Request) {
  let tid: string

  try {
    const authentication = await authenticateTelegramRequest(request)

    if (authentication.ok === false) {
      return NextResponse.json(
        { error: authentication.error },
        { status: authentication.status }
      )
    }

    tid = authentication.telegramId
  } catch {
    return NextResponse.json(
      { error: 'Error interno del servidor' },
      { status: 500 }
    )
  }

  try {
    const user = await ensureUser(tid)
    if (!user) return NextResponse.json({ error: 'Error cargando cuenta' }, { status: 500 })

    const tx = await db.transaction('write')

    try {
      // Verificar la elegibilidad VIP dentro de la transacción de escritura.
      const subscriptions = await tx.execute({
        sql: `SELECT * FROM subscriptions
              WHERE telegram_id = ?
                AND status = 'active'
                AND expires_at > datetime('now')
              ORDER BY expires_at DESC
              LIMIT 1`,
        args: [tid]
      })
      let cost = BASE_COST_GEMS
      let isFreeSpin = false

      if (subscriptions.rows.length > 0) {
        const recentFreeSpin = await tx.execute({
          sql: `SELECT id FROM gacha_history
                WHERE user_id = ? AND cost_gems = 0 AND created_at >= unixepoch('now', '-7 days')
                LIMIT 1`,
          args: [tid]
        })

        if (recentFreeSpin.rows.length === 0) {
          cost = 0
          isFreeSpin = true
        }
      }

      const balances = await tx.execute({
        sql: `SELECT purchased_gems, gems FROM users WHERE telegram_id = ?`,
        args: [tid]
      })
      const currentBalances = balances.rows[0]
      if (!currentBalances) throw new Error('Gacha user not found inside transaction')

      // 1. Cobrar las gemas (si no es gratis)
      let debit = { rowsAffected: 1, rows: [{
        purchased_gems: Number(currentBalances.purchased_gems ?? 0),
        gems: Number(currentBalances.gems ?? 0)
      }] }
      
      if (cost > 0) {
        const res = await tx.execute({
          sql: `UPDATE users 
                SET purchased_gems = purchased_gems - ?, gems = gems - ? 
                WHERE telegram_id = ? AND purchased_gems >= ? 
                RETURNING purchased_gems, gems`,
          args: [cost, cost, tid, cost]
        })
        
        if (res.rows.length === 0) {
          await tx.rollback()
          return NextResponse.json({ error: 'insufficient_gems', message: 'Necesitas 50 gemas compradas.' }, { status: 402 })
        }
        debit = res as any
      }

      // 2. Pity System (Garantía cada 10 tiradas)
      const last9 = await tx.execute({
        sql: `SELECT reward_tier FROM gacha_history WHERE user_id = ? ORDER BY id DESC LIMIT 9`,
        args: [tid]
      })

      let forceEpic = false
      if (last9.rows.length === 9) {
        const hasEpic = last9.rows.some(r => ['epic', 'legendary', 'mythic'].includes(String(r.reward_tier)))
        if (!hasEpic) forceEpic = true
      }

      // 3. RNG Principal
      const roll = Math.random() * 100
      let tier: 'common' | 'rare' | 'epic' | 'legendary' | 'mythic' = 'common'
      let rewardType = ''
      let rewardDetails = ''
      let itemKey = ''

      // C1: limits only while migration 008's inventory_limits_activation holds id=1.
      const limitsActive = await areInventoryLimitsActive(tx)
      // Grants one inventory prize inside this same write transaction. With the
      // limits inactive the exact legacy INSERT is executed, byte for byte.
      const grantInventoryPrize = async (
        itemType: InventoryGrantType, prizeKey: string, legacySql: string, legacyArgs: any[], units = 1
      ): Promise<boolean> => {
        const grant = await grantInventoryReward(tx, {
          userId: tid, itemType, itemKey: prizeKey, units, limitsActive,
          legacy: { sql: legacySql, args: legacyArgs },
        })
        if (grant.status === 'granted') return true
        await compensateInventoryOverflow(tx, tid)
        const compensation = overflowCompensation(grant.reason)
        rewardType = compensation.rewardType
        rewardDetails = compensation.rewardDetails
        itemKey = compensation.itemKey
        return false
      }

      if (forceEpic) {
        const pityRoll = Math.random() * 100
        if (pityRoll < 1.5) tier = 'mythic'
        else if (pityRoll < 15.0) tier = 'legendary'
        else tier = 'epic'
      } else if (roll < 0.5) {
        tier = 'mythic'
      } else if (roll < 1.5) {
        tier = 'legendary'
      } else if (roll < 6.0) {
        tier = 'epic'
      } else if (roll < 30.0) {
        tier = 'rare'
      } else {
        tier = 'common'
      }

      // 4. Asignar Premio
      if (tier === 'mythic' || tier === 'legendary') {
        // ✅ FIX CRÍTICO: Crear el personaje en user_characters
        const isFemale = user.interested_in !== 'male'
        const pool = isFemale ? GACHA_CHARACTERS_FEMALE : GACHA_CHARACTERS_MALE
        const char = pool[Math.floor(Math.random() * pool.length)]
        const charGender = isFemale ? 'female' : 'male'
        const charName = (isFemale ? CHARACTER_NAMES_FEMALE : CHARACTER_NAMES_MALE)[char] || char

        // "Lo tiene" = existe en user_characters (lo que la app realmente usa)
        const alreadyOwned = await tx.execute({
          sql: `SELECT id FROM user_characters WHERE telegram_id = ? AND archetype = ? AND gender = ? LIMIT 1`,
          args: [tid, char, charGender]
        })

        if (alreadyOwned.rows.length > 0) {
          const compensation = 100 
          await tx.execute({
            sql: `UPDATE users SET bonus_gems = COALESCE(bonus_gems, 0) + ? WHERE telegram_id = ?`,
            args: [compensation, tid]
          })
          rewardType = 'bonus_gems'
          rewardDetails = `¡Ya tenías a ${charName}! Te compensamos con ${compensation} Mensajes de Chat.`
          itemKey = String(compensation)
        } else {
          // Insertamos en user_characters (is_active = 0 para no cambiar el personaje actual)
          await tx.execute({
            sql: `INSERT INTO user_characters (telegram_id, character_name, gender, archetype, personality, is_active)
                  VALUES (?, ?, ?, ?, ?, 0)`,
            args: [tid, charName, charGender, char, PERSONALITIES[char] || '']
          })
          // También guardamos en el inventario como registro histórico
          await tx.execute({
            sql: `INSERT INTO user_inventory (user_id, item_type, item_key)
                  SELECT ?, 'gacha_character', ?
                  WHERE NOT EXISTS (
                    SELECT 1 FROM user_inventory WHERE user_id = ? AND item_type = 'gacha_character' AND item_key = ?
                  )`,
            args: [tid, char, tid, char]
          })
          rewardType = 'gacha_character'
          rewardDetails = `¡Has desbloqueado al personaje exclusivo ${charName}!`
          itemKey = char
        }

      } else if (tier === 'epic') {
        const isFantasyPass = Math.random() < 0.5

        if (isFantasyPass) {
          if (await grantInventoryPrize('fantasy_pass', 'level_5',
            `INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, 'fantasy_pass', 'level_5')`, [tid])) {
            rewardType = 'fantasy_pass'
            rewardDetails = '¡Pase de Fantasía! (Foto Nivel 5 Ultra-Secreta)'
            itemKey = 'level_5'
          }
        } else {
          const outfitRoll = Math.random() * 100
          let targetRarity: 'rare' | 'epic' | 'legendary'
          if (outfitRoll < 5) targetRarity = 'legendary'
          else if (outfitRoll < 20) targetRarity = 'epic'
          else targetRarity = 'rare'

          let outfit = await tx.execute({
            sql: `SELECT id, name FROM gacha_outfits WHERE rarity = ? ORDER BY RANDOM() LIMIT 1`,
            args: [targetRarity]
          })

          if (outfit.rows.length === 0) {
            outfit = await tx.execute({
              sql: `SELECT id, name FROM gacha_outfits ORDER BY RANDOM() LIMIT 1`,
              args: []
            })
          }

          if (outfit.rows.length > 0) {
            const o = outfit.rows[0]
            const outfitId = String(o.id)

            const alreadyOwnedOutfit = limitsActive ? null : await tx.execute({
              sql: `SELECT id FROM user_inventory WHERE user_id = ? AND item_type = 'outfit' AND item_key = ? LIMIT 1`,
              args: [tid, outfitId]
            })

            if (alreadyOwnedOutfit && alreadyOwnedOutfit.rows.length > 0) {
              const compensation = 40 
              await tx.execute({
                sql: `UPDATE users SET bonus_gems = COALESCE(bonus_gems, 0) + ? WHERE telegram_id = ?`,
                args: [compensation, tid]
              })
              rewardType = 'bonus_gems'
              rewardDetails = `¡Ya tenías el Outfit "${o.name}"! Te compensamos con ${compensation} Mensajes de Chat.`
              itemKey = String(compensation)
            } else if (await grantInventoryPrize('outfit', outfitId,
              `INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, 'outfit', ?)`, [tid, outfitId])) {
              const rarityPrefix = targetRarity === 'legendary' ? '🔥 ¡OUTFIT LEGENDARIO! ' : targetRarity === 'epic' ? '💜 ' : ''
              rewardType = 'outfit'
              rewardDetails = `${rarityPrefix}¡${o.name}!`
              itemKey = outfitId
            }
          } else if (await grantInventoryPrize('fantasy_pass', 'level_5',
            `INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, 'fantasy_pass', 'level_5')`, [tid])) {
            rewardType = 'fantasy_pass'
            rewardDetails = '¡Pase de Fantasía! (Foto Nivel 5 Ultra-Secreta)'
            itemKey = 'level_5'
          }
        }

      } else if (tier === 'rare') {
        const rareRoll = Math.random() * 100
        
        if (rareRoll < 33) {
          if (await grantInventoryPrize('photo_token', 'level_34',
            `INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, 'photo_token', 'level_34')`, [tid])) {
            rewardType = 'photo_token'
            rewardDetails = '¡Foto Sorpresa (Nivel 3 o 4)!'
            itemKey = 'level_34'
          }
        } else if (rareRoll < 66) {
          const audioAmount = Math.random() < 0.5 ? 1 : 2
          // All-or-nothing: a partially granted prize would break the single
          // compensation per excessive prize, so the whole prize is checked first.
          if (await grantInventoryPrize('audio_token', 'free',
            `INSERT INTO user_inventory (user_id, item_type, item_key) VALUES (?, 'audio_token', 'free')`, [tid], audioAmount)) {
            rewardType = 'audio_token'
            rewardDetails = `¡Has ganado ${audioAmount} Audio(s) Gratis!`
            itemKey = 'free'
          }
        } else {
          let randomMsg = 15
          const gemRoll = Math.random() * 100
          
          if (gemRoll < 80) {
            const opts = [15, 20, 25, 30]
            randomMsg = opts[Math.floor(Math.random() * opts.length)]
          } else if (gemRoll < 94) {
            randomMsg = Math.random() < 0.5 ? 35 : 40
          } else if (gemRoll < 99) {
            randomMsg = 45
          } else {
            const opts = [50, 60, 75]
            randomMsg = opts[Math.floor(Math.random() * opts.length)]
          }

          await tx.execute({
            sql: `UPDATE users SET bonus_gems = COALESCE(bonus_gems, 0) + ? WHERE telegram_id = ?`,
            args: [randomMsg, tid]
          })
          rewardType = 'bonus_gems'
          rewardDetails = `¡Has ganado ${randomMsg} Mensajes de Chat!`
          itemKey = String(randomMsg)
        }

      } else {
        let bonus = 15
        const cRoll = Math.random() * 100
        if (cRoll > 95) bonus = 50
        else if (cRoll > 85) bonus = 40
        else if (cRoll > 65) bonus = 30
        else if (cRoll > 40) bonus = 25
        else bonus = 15

        await tx.execute({
          sql: `UPDATE users SET bonus_gems = COALESCE(bonus_gems, 0) + ? WHERE telegram_id = ?`,
          args: [bonus, tid]
        })
        rewardType = 'bonus_gems'
        rewardDetails = `¡Has ganado ${bonus} Mensajes de Chat!`
        itemKey = String(bonus)
      }

      // ✅ Registramos la tirada (si es gratis, cost_gems será 0)
      await tx.execute({
        sql: `INSERT INTO gacha_history (user_id, cost_gems, reward_tier, reward_details) VALUES (?, ?, ?, ?)`,
        args: [tid, cost, tier, `${rewardType}:${rewardDetails}`]
      })

      if (cost > 0) {
        await tx.execute({
          sql: `INSERT INTO gem_transactions (telegram_id, amount, transaction_type, description) VALUES (?, ?, ?, ?)`,
          args: [tid, -cost, 'gacha_spin', `Tirada de ruleta (${tier})`]
        })
      }

      await tx.commit()

      return NextResponse.json({
        success: true,
        tier,
        reward_type: rewardType,
        reward_details: rewardDetails,
        item_key: itemKey,
        remaining_gems: Number(debit.rows[0]?.gems || 0),
        remaining_purchased_gems: Number(debit.rows[0]?.purchased_gems ?? user.purchased_gems ?? 0), // ✅ NUEVO
        is_free_spin: isFreeSpin 
      })

    } catch (txError) {
      await tx.rollback().catch(() => {})
      throw txError
    }
  } catch (error: any) {
    console.error('[gacha/spin] error:', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
