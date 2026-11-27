import type { ImageProvider } from '@/lib/image-provider'
import type { ImageOperationOptions } from '@/lib/runware'
// Compatibility import only; historical recovery does not need generation.
export function createRunwareImageProvider(_options?: ImageOperationOptions, _env?: Readonly<Record<string,string|undefined>>): ImageProvider & {readonly modelId:string} {
 throw new Error('runware_sdxl_retired')
}
