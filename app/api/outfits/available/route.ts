import {poolWardrobeSchema} from '@/lib/pool-wardrobe-schema'
import {readWardrobe} from '@/lib/visual-wardrobe'
import {db} from '@/lib/turso'
import { withPrivateRoute } from '@/lib/private-route'
import { NextResponse } from 'next/server'
import { query, queryOne } from '@/lib/turso'
import { groupOutfitInventory, type OutfitUnit, type OutfitCatalogItem } from '@/lib/outfits'

export const dynamic = 'force-dynamic'

async function bl12_GET(request: Request) {
  try {
    const tid = request.headers.get('x-telegram-id-validated')
    if (!tid) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const url = new URL(request.url)
    const characterId = url.searchParams.get('character_id')

    // 1. Outfits en el inventario global
    const inventory = await query<OutfitUnit>(`SELECT id, item_key FROM user_inventory WHERE user_id = ? AND item_type = 'outfit'`, [tid])
    const catalog = await query<OutfitCatalogItem>('SELECT id, name FROM gacha_outfits')

    // 2. Outfits en el armario del personaje
    let owned: string[] = []
    let equipped: string | null = null
    if (characterId) {
      const char = await queryOne<{ equipped_outfit: string, owned_outfits: string }>(
        `SELECT equipped_outfit, owned_outfits FROM user_characters WHERE id = ? AND telegram_id = ?`,
        [characterId, tid]
      )
      if (char) {
        equipped = char.equipped_outfit
        try { owned = JSON.parse(char.owned_outfits || '[]') } catch { owned = [] }
      }
    }

    let wardrobeState=null
    if(characterId)try{if(await poolWardrobeSchema(db))wardrobeState=await readWardrobe(db,tid,Number(characterId))}catch{/* Historical armory remains readable. */}
    return NextResponse.json({
      wardrobe_state:wardrobeState,
      inventory_items: inventory,
      inventory_stacks: groupOutfitInventory(inventory),
      outfit_catalog: catalog,
      character_owned: owned,
      character_equipped: equipped
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
export const GET=withPrivateRoute('read',bl12_GET)
