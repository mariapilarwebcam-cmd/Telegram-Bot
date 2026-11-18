import type { ImageProvider } from '@/lib/image-provider'
import { assertImageIdentitySupported } from '@/lib/image-provider'
import { generateWiroImage } from '@/lib/wiro'
import type { WiroImageOptions } from '@/lib/wiro'

export const wiroImageProvider: ImageProvider = {
  async generate(request) {
    assertImageIdentitySupported(request, 'wiro')
    const imageUrl = request.attempt === undefined
      ? await generateWiroImage(request.prompt, request.referenceImageUrl, request.level)
      : await generateWiroImage(request.prompt, request.referenceImageUrl, request.level, undefined, request.attempt)

    return { imageUrl }
  },
}

export function createWiroImageProvider(options: WiroImageOptions): ImageProvider {
  return {
    async generate(request) {
      assertImageIdentitySupported(request, 'wiro')
      const imageUrl = await generateWiroImage(
        request.prompt,
        request.referenceImageUrl,
        request.level,
        options,
        ...(request.attempt !== undefined ? [request.attempt] as const : [])
      )
      return { imageUrl }
    },
  }
}