import { createHash } from 'node:crypto'
import type { CharacterImageProfile } from '@/lib/character-image-profiles'

export function buildTurboPoolKey(input: Readonly<{
  characterKey: string; profile: CharacterImageProfile; level: number;
  faceLevel?: number; presentationSignature?: string; compositorVersion: number; outfitSignature: string; sceneKey: string;
}>): string {
  const { profile } = input
  const canonical = JSON.stringify([
    'text-lora-only-v'+input.compositorVersion,
    input.presentationSignature??null, input.characterKey, 'runware', profile.model, profile.version, profile.identity.model,
    profile.identity.trigger, profile.identity.weight, profile.steps, profile.CFGScale,
    profile.width, profile.height, input.compositorVersion, input.level, input.outfitSignature, input.sceneKey,...(input.faceLevel!==undefined&&input.faceLevel>=4&&input.level<=3?['sfw-expression-v1']:[]),...(input.faceLevel!==undefined&&input.faceLevel!==input.level?[input.faceLevel]:[]),
  ])
  return `turbo:v1:${createHash('sha256').update(canonical).digest('hex')}`
}
