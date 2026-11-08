import type { ImageProvider } from '@/lib/image-provider'
import type { ImageOperationOptions } from '@/lib/runware'

// Backend selection only. No HTTP on construction, no fallback or automatic retry.
export async function createImageProvider(
  options?: ImageOperationOptions
): Promise<{ provider: ImageProvider; providerId: 'runware' | 'wiro'; modelId: string }> {
  const env = process.env
  if (options?.deadlineAt !== undefined && !Number.isFinite(options.deadlineAt)) {
    throw new Error('invalid_operation_deadline')
  }
  const selected = env.IMAGE_PROVIDER?.trim() ?? 'runware'
  if (selected === 'runware') {
    const { createRunwareImageProvider } = await import('@/lib/runware-image-provider')
    const provider = createRunwareImageProvider(options, env)
    return { provider, providerId: 'runware', modelId: provider.modelId }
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
    return { provider, providerId: 'wiro', modelId: 'bytedance/seedream-v4-5-uncensored' }
  }
  throw new Error('image_provider_invalid')
}