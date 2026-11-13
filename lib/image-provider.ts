import type { CharacterImageProfile } from '@/lib/character-image-profiles'

export type ImageProviderId = 'runware' | 'wiro'

// Visual catalog identity, not the user's character row ID or display name.
export type CharacterImageIdentity = Readonly<{
  characterKey: string
  version: number
  referenceImageUrl: string
}> & (
  | Readonly<{ mode: 'reference' }>
  | Readonly<{ mode: 'identity_lora'; profile: CharacterImageProfile }>
)

export type ImageProviderCapabilities = Readonly<{
  referenceImages: boolean
  characterLora: boolean
  architecture: 'sdxl' | 'seedream' | 'z_image_turbo'
}>

// Describes implemented adapters, not everything a remote provider might support.
export const IMAGE_PROVIDER_CAPABILITIES: Readonly<Record<ImageProviderId, ImageProviderCapabilities>> = Object.freeze({
  runware: Object.freeze({ referenceImages: true, characterLora: false, architecture: 'sdxl' }),
  wiro: Object.freeze({ referenceImages: true, characterLora: false, architecture: 'seedream' }),
})

// Backend contract. Optional identity preserves existing legacy/gift callers.
export type ImageGenerationRequest = Readonly<{
  prompt: string
  referenceImageUrl: string
  level: number
  identity?: CharacterImageIdentity
}>

export function assertImageIdentitySupported(request: ImageGenerationRequest, providerId: ImageProviderId): void {
  const identity = request.identity
  if (identity === undefined) return
  if (!identity || typeof identity.characterKey !== 'string' ||
      !/^(female|male)_[a-z][a-z0-9_]{0,79}$/.test(identity.characterKey) ||
      !Number.isSafeInteger(identity.version) || identity.version < 1 ||
      identity.referenceImageUrl !== request.referenceImageUrl) {
    throw new Error('character_image_identity_invalid')
  }
  // No silent downgrade of a LoRA identity to a reference-only adapter.
  if (identity.mode !== 'reference' || !IMAGE_PROVIDER_CAPABILITIES[providerId].referenceImages) {
    throw new Error('image_provider_identity_unsupported')
  }
}

export interface ImageProvider {
  generate(request: ImageGenerationRequest): Promise<{
    imageUrl: string
  }>
}