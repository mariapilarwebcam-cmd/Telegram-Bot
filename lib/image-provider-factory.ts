import type { ImageProvider } from '@/lib/image-provider'
import { IMAGE_PROVIDER_CAPABILITIES } from '@/lib/image-provider'
import type { ImageProviderCapabilities } from '@/lib/image-provider'
import type { ImageOperationOptions } from '@/lib/runware'
import { resolveImageGenerationProfile } from '@/lib/image-generation-profile'
import type { ImageGenerationProfileSelection, ServerCharacterImageIdentity } from '@/lib/image-generation-profile'

// Backend selection only. No HTTP on construction, no fallback or automatic retry.
export async function createImageProvider(
  options?: ImageOperationOptions,
  character?: ServerCharacterImageIdentity
): Promise<{ provider: ImageProvider; providerId: 'runware' | 'wiro'; modelId: string; capabilities: ImageProviderCapabilities;
  identityProfile?: Extract<ImageGenerationProfileSelection, { mode: 'identity_lora' }> }> {
  const env = process.env
  if (options?.deadlineAt !== undefined && !Number.isFinite(options.deadlineAt)) {
    throw new Error('invalid_operation_deadline')
  }
  const configuredProvider = env.IMAGE_PROVIDER?.trim() ?? 'runware'
  if (configuredProvider !== 'runware' && configuredProvider !== 'wiro') throw new Error('image_provider_invalid')
  const profile = character ? resolveImageGenerationProfile(character, { env }) : undefined
  // A confirmed per-character absence can select Wiro without changing the global provider.
  // Calls without character (including gifts) retain the configured legacy behavior.
  const selected = profile?.mode === 'legacy' ? profile.providerId : configuredProvider
  if (profile?.mode === 'identity_lora') {
    const { createRunwareTurboImageProvider } = await import('@/lib/runware-turbo-image-provider')
    const provider = createRunwareTurboImageProvider(profile, options, env)
    return { provider, providerId: 'runware', modelId: provider.modelId,
      capabilities: provider.capabilities, identityProfile: profile }
  }
  if (selected === 'runware') {
    const { createRunwareImageProvider } = await import('@/lib/runware-image-provider')
    const provider = createRunwareImageProvider(options, env)
    return { provider, providerId: 'runware', modelId: provider.modelId, capabilities: IMAGE_PROVIDER_CAPABILITIES.runware }
  }
  if (selected === 'wiro') {
    // Wiro retains its existing credential lookup at generation time.
    if (!env.WIRO_API_KEY?.trim()) throw new Error('wiro_api_key_missing')
    const { createWiroImageProvider, wiroImageProvider } = await import('@/lib/wiro-image-provider')
    const provider = options ? createWiroImageProvider({
      deadlineAt: Math.min(options.deadlineAt ?? Infinity, Date.now() + 150_000),
      signal: options.signal ?? new AbortController().signal,
      startTimeoutMs: 15_000, waitTimeoutMs: 90_000,
    }) : wiroImageProvider
    return { provider, providerId: 'wiro', modelId: 'bytedance/seedream-v4-5-uncensored', capabilities: IMAGE_PROVIDER_CAPABILITIES.wiro }
  }
  throw new Error('image_provider_invalid')
}
