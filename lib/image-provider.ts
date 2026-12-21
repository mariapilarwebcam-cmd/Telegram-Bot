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
  architecture: 'seedream' | 'z_image_turbo'
}>

// Describes implemented adapters, not everything a remote provider might support.
export const IMAGE_PROVIDER_CAPABILITIES: Readonly<Record<ImageProviderId, ImageProviderCapabilities>> = Object.freeze({
  runware: Object.freeze({ referenceImages: false, characterLora: true, architecture: 'z_image_turbo' }),
  wiro: Object.freeze({ referenceImages: true, characterLora: false, architecture: 'seedream' }),
})

// Backend-only correlation. It does not grant permission to retry external work.
export type ImageGenerationAttempt = Readonly<{
  attemptId: string
  onReference?: (reference: string) => Promise<void>
  // Only the transport can attest that it stopped before calling fetch.
  onNotSent?: (reference: string) => Promise<void>
  onTransportStage?: (stage: 'http_attempted' | 'http_response') => void
}>

export function assertImageGenerationAttempt(attempt: ImageGenerationAttempt | undefined): void {
  if (attempt === undefined) return
  if (!attempt || typeof attempt.attemptId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attempt.attemptId) ||
      (attempt.onReference !== undefined && typeof attempt.onReference !== 'function') ||
      (attempt.onNotSent !== undefined && typeof attempt.onNotSent !== 'function') ||
      (attempt.onTransportStage !== undefined && typeof attempt.onTransportStage !== 'function')) {
    throw new Error('image_provider_attempt_invalid')
  }
}

// Backend contract. Optional identity preserves existing legacy/gift callers.
export type ImageGenerationRequest = Readonly<{
  prompt: string
  referenceImageUrl: string
  level: number
  referenceContract?: import("./runware-character-reference").TurboReferenceContract
  identity?: CharacterImageIdentity
  attempt?: ImageGenerationAttempt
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
  readonly referenceContract?: import("./runware-character-reference").TurboReferenceContract
  generate(request: ImageGenerationRequest): Promise<{
    imageUrl: string
  }>
}