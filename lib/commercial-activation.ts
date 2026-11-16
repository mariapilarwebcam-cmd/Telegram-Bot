import type { ServerCharacterImageIdentity } from '@/lib/image-generation-profile'

// Operational authorization, independent of schema/version markers. Never infer ON.
export function commercialPhotosEnabled(env: Readonly<Record<string,string|undefined>> = process.env): boolean {
  return env.COMMERCIAL_PHOTOS_ENABLED === 'true'
}
export function commercialPhotoPoolEnabled(env: Readonly<Record<string,string|undefined>> = process.env): boolean {
  return commercialPhotosEnabled(env) && env.COMMERCIAL_PHOTO_POOL_ENABLED === 'true'
}
// Configuration readiness only: constructors perform no provider or R2 HTTP request.
export async function commercialPhotoStorageReady(): Promise<boolean> {
  if (!commercialPhotosEnabled() || process.env.PHOTO_PRIVATE_DELIVERY_ENABLED !== 'true') return false
  try { return (await import('@/lib/photo-r2')).privatePhotoStorageReady() } catch { return false }
}
export async function commercialPhotoGenerationReady(character?: ServerCharacterImageIdentity): Promise<boolean> {
  if (!await commercialPhotoStorageReady()) return false
  try {
    const rawBase = process.env.NEXT_PUBLIC_ASSETS_BASE_URL ?? ''
    if (!rawBase || rawBase.length > 4096 || /\s/.test(rawBase) || rawBase.includes(String.fromCharCode(92)) || /%2f|%5c/i.test(rawBase)) return false
    const base = new URL(rawBase)
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash ||
        base.port || !base.hostname.includes('.') || /^[\d.]+$/.test(base.hostname) ||
        /\.(local|internal|localhost)$/.test(base.hostname)) return false
    const selected = await (await import('@/lib/image-provider-factory')).createImageProvider(undefined, character)
    if (selected.identityProfile &&
        !(await import('@/lib/image-generation-profile')).isCharacterImageDeliveryEnabled(selected.identityProfile)) return false
    return true
  } catch { return false }
}
