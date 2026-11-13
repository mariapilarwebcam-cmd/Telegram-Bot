import type { CharacterImageProfile } from '@/lib/character-image-profiles'
import { resolveTurboOutfit } from '@/lib/runware-turbo-outfits'

export const TURBO_COMPOSITOR_VERSION = 1
const scenes = Object.freeze({
  garden: 'romantic secluded garden, warm sunset light',
  bedroom: 'intimate bedroom, warm cinematic light',
  bathroom: 'elegant private bathroom, soft cinematic light',
})
const intensities = [
  'soft sensuality, playful flirtation, natural flattering pose, romantic atmosphere',
  'moderate sensuality, seductive posture, playful intimate atmosphere',
  'high sensuality, boudoir composition, provocative graceful posture',
  'intense sensual boudoir, daring provocative posture, dramatic intimate composition',
  'maximum semi-NSFW sensuality, implied nudity through strategic framing, provocative boudoir posture',
]
const aliases: Readonly<Record<string, keyof typeof scenes | undefined>> = Object.freeze({
  garden: 'garden', jardin: 'garden', bedroom: 'bedroom', habitacion: 'bedroom', bathroom: 'bathroom', bano: 'bathroom',
})
export function turboTagPrefix(characterKey: string): string {
  if (!/^(female|male)_[a-z][a-z0-9_]{0,79}$/.test(characterKey)) throw new Error('turbo_character_invalid')
  return `turbo:${characterKey}:`
}

export function composeTurboPrompt(input: Readonly<{
  characterKey: string; profile: CharacterImageProfile; gender: string; level: number;
  outfitKey?: string | null; outfitPrompt?: string | null;
  preferences?: readonly string[]; hint?: string;
}>) {
  const { level, gender, profile, characterKey } = input
  if (!Number.isInteger(level) || level < 1 || level > 5) throw new Error('turbo_level_invalid')
  if (!characterKey.startsWith(`${gender}_`)) throw new Error('turbo_character_invalid')
  const prefix = turboTagPrefix(characterKey)
  const outfit = resolveTurboOutfit(input)
  let sceneKey: keyof typeof scenes = level === 1 ? 'garden' : 'bedroom'
  for (const preference of input.preferences ?? []) {
    if (preference.startsWith(prefix)) {
      const candidate = preference.slice(prefix.length)
      if (Object.prototype.hasOwnProperty.call(scenes, candidate)) {
        sceneKey = candidate as keyof typeof scenes
        break
      }
    }
  }
  const words = (input.hint ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z]+/)
  const explicit = words.map(word => Object.prototype.hasOwnProperty.call(aliases, word) ? aliases[word] : undefined).find(Boolean)
  if (explicit) sceneKey = explicit
  const face = level <= 2
    ? 'face completely hidden by framing or turned away, no visible facial features'
    : level === 3 ? 'face only partially visible, obscured by hair or framing, no clear full frontal face'
      : 'face may be fully visible, seductive playful expression'
  const blocks = [
    `one unmistakably adult ${gender === 'female' ? 'woman' : 'man'}, mature adult proportions, solo`,
    `wearing ${outfit.description}, retain this outfit`, intensities[level - 1], face,
    scenes[sceneKey], 'anime illustration, coherent anatomy, detailed fabric, cinematic composition',
    'genitals and nipples concealed by opaque material, no directly visible genitals, no visible nipples, no explicit sexual acts',
  ]
  // Add activation exactly once. Reject collisions; never delete legitimate text.
  const trigger = profile.identity.trigger
  const body = blocks.join(', ')
  if (!trigger || body.toLowerCase().includes(trigger.toLowerCase())) throw new Error('turbo_trigger_collision')
  const prompt = `${trigger}, ${body}`
  if (prompt.length > 3000) throw new Error('turbo_prompt_too_long')
  return Object.freeze({ prompt, sceneKey, outfitSignature: `${outfit.key}:1:${outfit.description}`,
    compositorVersion: TURBO_COMPOSITOR_VERSION,
    selectedTags: Object.freeze([`${prefix}${sceneKey}`]),
  })
}