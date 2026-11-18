import type { ImageProvider } from '@/lib/image-provider'
import { assertImageIdentitySupported } from '@/lib/image-provider'
import { createRunwareClient } from '@/lib/runware'
import type { ImageOperationOptions } from '@/lib/runware'

export function createRunwareImageProvider(
  options?: ImageOperationOptions,
  env?: Readonly<Record<string, string | undefined>>
): ImageProvider & { readonly modelId: string } {
  const client = createRunwareClient(options, env)
  return {
    modelId: client.modelId,
    async generate(request) {
      assertImageIdentitySupported(request, 'runware')
      const imageUrl = await client.generate(request.prompt, request.referenceImageUrl, request.level, request.attempt)
      return { imageUrl }
    },
  }
}