// Backend storage pipeline. Legacy public mode; private mode registers an internal catalog reference.
import sharp from 'sharp'
import crypto from 'node:crypto'
import { downloadImage, uploadToR2 } from '@/lib/r2-upload'

export async function storeGeneratedImage(rawUrl: string, signal?: AbortSignal, context?: {characterKey:string;category:'private'|'exclusive'|'reusable'|'unclassified';metadata:Record<string,unknown>;poolTicket?:import('@/lib/commercial-events').PhotoPoolTicket}): Promise<{
  r2Key: string
  blurR2Key: string
  imageUrl: string
}> {
  if (process.env.PHOTO_PRIVATE_DELIVERY_ENABLED==='true' && !context) throw new Error('photo_context_required')
  signal?.throwIfAborted()
  const { buffer } = signal ? await downloadImage(rawUrl, signal) : await downloadImage(rawUrl)
  signal?.throwIfAborted()
  // Encode actual WebP bytes; a .webp key/MIME alone does not convert JPEG/PNG.
  const originalBuffer = await sharp(buffer)
    .webp({ quality: 90 })
    .toBuffer()
  signal?.throwIfAborted()
  const blurBuffer = await sharp(originalBuffer)
    .resize(24, 35, { fit: 'cover' })
    .blur(1.2)
    .webp({ quality: 60 })
    .toBuffer()
  signal?.throwIfAborted()

  if (process.env.PHOTO_PRIVATE_DELIVERY_ENABLED==='true') {
    const { privatePhotoStorageReady,putPrivatePhoto }=await import('@/lib/photo-r2')
    const { requirePhotoSchema,registerPrivatePhoto,reusePrivatePhoto }=await import('@/lib/photo-catalog')
    if(!privatePhotoStorageReady())throw new Error('photo_storage_unavailable')
    await requirePhotoSchema()
    const id=context!.poolTicket?.generationId??crypto.randomUUID(),r2Key=`private-photos/v1/original/${id}.webp`,
      blurR2Key=`private-photos/v1/preview/${context!.poolTicket?.previewId??crypto.randomUUID()}.webp`
    if(originalBuffer.length>4*1024*1024||blurBuffer.length>4*1024*1024)throw Error('photo_too_large')
    const registration={id,characterKey:context!.characterKey,category:context!.category,
      reason:'server_generation_provenance',originalKey:r2Key,previewKey:blurR2Key,poolTicket:context!.poolTicket,
      sha256:crypto.createHash('sha256').update(originalBuffer).digest('hex'),metadata:context!.metadata}
    const duplicate=await reusePrivatePhoto(registration)
    if(duplicate)return duplicate
    const uploads=await Promise.allSettled([putPrivatePhoto(r2Key,originalBuffer,signal),putPrivatePhoto(blurR2Key,blurBuffer,signal)])
    const failed=uploads.find((r):r is PromiseRejectedResult=>r.status==='rejected')
    if(failed)throw failed.reason
    signal?.throwIfAborted()
    const registered=await registerPrivatePhoto(registration)
    return registered
  }
  const key = crypto.randomUUID()
  const r2Key = `orig/${key}.webp`
  const blurR2Key = `blur/${key}.webp`

  if (signal) {
    // Both uploads share one deadline; settle both before returning a failure.
    const uploads = await Promise.allSettled([
      uploadToR2(r2Key, originalBuffer, 'image/webp', signal),
      uploadToR2(blurR2Key, blurBuffer, 'image/webp', signal),
    ])
    const failed = uploads.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    )
    if (failed) throw failed.reason
    signal.throwIfAborted()
  } else {
    await Promise.all([
      uploadToR2(r2Key, originalBuffer, 'image/webp'),
      uploadToR2(blurR2Key, blurBuffer, 'image/webp'),
    ])
  }

  const r2BaseUrl = process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.replace(/\/$/, '') || ''
  return {
    r2Key,
    blurR2Key,
    imageUrl: `${r2BaseUrl}/${r2Key}`,
  }
}