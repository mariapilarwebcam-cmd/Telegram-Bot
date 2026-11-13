import { getOutfitCompatibilityError } from '@/lib/outfits'

// IDs verified against lib/outfits and the gacha showcase. Garment descriptions
// come from the server catalog prompt_tag, never guessed from an ID or the client.
const minimumLevels: Readonly<Record<string, number>> = Object.freeze({
  outfit_red_lace: 3, outfit_sheer_white: 4, outfit_corset_red: 3,
})

export function resolveTurboOutfit(input: Readonly<{
  gender: string; level: number; outfitKey?: string | null; outfitPrompt?: string | null;
}>) {
  const { gender, level, outfitKey } = input
  if (gender !== 'female' && gender !== 'male') throw new Error('turbo_gender_invalid')
  if (!Number.isInteger(level) || level < 1 || level > 5) throw new Error('turbo_level_invalid')
  if (!outfitKey) {
    const description = gender === 'female'
      ? ['flattering opaque summer dress', 'fitted top and short skirt with opaque underwear',
        'lace lingerie with opaque intimate panels', 'revealing lingerie, sheer accents with opaque intimate panels',
        'minimal lingerie with opaque intimate panels and strategically draped silk'][level - 1]
      : ['flattering fitted shirt and trousers', 'open shirt and fitted trousers',
        'fitted opaque briefs and open silk robe', 'minimal opaque briefs and loose silk robe',
        'minimal opaque briefs and strategically draped silk'][level - 1]
    return Object.freeze({ key: 'default', description })
  }
  if (getOutfitCompatibilityError(outfitKey, gender)) throw new Error('turbo_outfit_incompatible')
  const description = input.outfitPrompt?.trim()
  if (!description || description.length > 1000 || /[\u0000-\u001f\u007f]/.test(description)) {
    throw new Error('turbo_outfit_catalog_invalid')
  }
  // Known text conflicts only; this is not a visual classifier or a full parser.
  if (/\b(naked|nude|topless|exposed genitals|visible nipples|transparent intimate panels)\b/i.test(description)) {
    throw new Error('turbo_outfit_coverage_incompatible')
  }
  const minimum = minimumLevels[outfitKey] ?? 1
  if (level < minimum || (level < 3 && /\b(lingerie|underwear only|boudoir)\b/i.test(description)) ||
      (level < 4 && /\b(sheer|transparent|see-through)\b/i.test(description))) {
    throw new Error('turbo_outfit_level_incompatible')
  }
  return Object.freeze({ key: outfitKey, description })
}