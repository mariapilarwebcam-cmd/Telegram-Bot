import { createHash } from 'node:crypto'
import type { CharacterImageProfile } from '@/lib/character-image-profiles'

export function buildTurboPoolKey(input: Readonly<{
  characterKey: string; profile: CharacterImageProfile; level: number;
  compositorVersion: number; outfitSignature: string; sceneKey: string;
}>): string {
  const { profile } = input
  const canonical = JSON.stringify([
    input.characterKey, 'runware', profile.model, profile.version, profile.identity.model,
    profile.identity.trigger, profile.identity.weight, profile.steps, profile.CFGScale,
    profile.width, profile.height, input.compositorVersion, input.level, input.outfitSignature, input.sceneKey,
  ])
  return `turbo:v1:${createHash('sha256').update(canonical).digest('hex')}`
}