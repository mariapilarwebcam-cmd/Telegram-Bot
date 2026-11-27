import type { ImageProvider, ImageProviderCapabilities } from '@/lib/image-provider'
import type { ImageGenerationProfileSelection } from '@/lib/image-generation-profile'
import { validateCharacterImageProfile } from '@/lib/image-generation-profile'
import { createRunwareInference } from '@/lib/runware'
import type { ImageOperationOptions } from '@/lib/runware'

type TurboSelection = Extract<ImageGenerationProfileSelection, { mode: 'identity_lora' }>
const capabilities: ImageProviderCapabilities = Object.freeze({
  referenceImages: false, characterLora: true, architecture: 'z_image_turbo',
})

// Trusted server selection only. Legacy SDXL environment options do not apply.
export function createRunwareTurboImageProvider(
  selection: TurboSelection,
  options?: ImageOperationOptions,
  env?: Readonly<Record<string, string | undefined>>
): ImageProvider & { readonly modelId: string; readonly capabilities: ImageProviderCapabilities } {
  if (!selection || selection.mode !== 'identity_lora' || selection.providerId !== 'runware' ||
      typeof selection.characterKey !== 'string' || !/^(female|male)_[a-z][a-z0-9_]{0,79}$/.test(selection.characterKey)) {
    throw new Error('character_image_identity_invalid')
  }
  const profile = validateCharacterImageProfile(selection.profile)
  const mode=(env??process.env).RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL
  if(mode!==undefined&&mode!=='true'&&mode!=='false')throw Error('runware_reference_configuration_invalid')
  const characterKey = selection.characterKey
  if(mode==='true')throw new Error('runware_turbo_img2img_disabled')
  const inference = createRunwareInference(options, env)
  return {
    modelId: profile.model,
    capabilities,
    referenceContract: undefined,
    async generate(request) {
      if(request.referenceContract!==undefined)throw new Error('runware_reference_snapshot_changed')
      const identity = request.identity
      if (!identity || identity.mode !== 'identity_lora' || identity.characterKey !== characterKey ||
          identity.version !== profile.version || identity.referenceImageUrl !== request.referenceImageUrl) {
        throw new Error('character_image_identity_invalid')
      }
      const requestProfile = validateCharacterImageProfile(identity.profile)
      if (JSON.stringify(requestProfile) !== JSON.stringify(profile)) throw new Error('character_image_identity_invalid')
      if (typeof request.prompt !== 'string' || request.prompt.trim().length < 2 || request.prompt.length > 10000 ||
          !Number.isInteger(request.level) || request.level < 1 || request.level > 5) {
        throw new Error('runware_invalid_request')
      }
      // The route composes and records the final prompt once. Send it unchanged.
      return { imageUrl: await inference({
        model: profile.model, positivePrompt: request.prompt,
        width: profile.width, height: profile.height, steps: profile.steps, CFGScale: profile.CFGScale,
        lora: [{ model: profile.identity.model, weight: profile.identity.weight }],
        // Text + individual LoRA only; historical combined snapshots cannot start new inference.
        // CFG 1 ignores negativePrompt: level restrictions stay in positivePrompt.
        // No SDXL IP-Adapter, style LoRA, fallback or extra inference.
      }, request.attempt) }
    },
  }
}