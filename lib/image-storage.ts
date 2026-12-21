// Backend storage pipeline. Legacy public mode; private mode registers an internal catalog reference.
import sharp from 'sharp'
import crypto from 'node:crypto'
import type { ImageProviderId } from '@/lib/image-provider'
import { downloadImage, uploadToR2 } from '@/lib/r2-upload'

export type GeneratedImageManifest = Readonly<{
  key:string;previewKey:string;sha256:string;bytes:number;previewSha256:string;previewBytes:number
  storageNamespace?:string
  catalog:Parameters<typeof import('@/lib/photo-catalog').registerPrivatePhoto>[0]
}>
export type GeneratedImageStorageOptions = {providerId?:ImageProviderId;identifiers?:{originalId:string;previewId:string};onPrepared?:(manifest:GeneratedImageManifest)=>Promise<void>}
type StoredGeneratedImage={r2Key:string;blurR2Key:string;imageUrl:string;manifest?:GeneratedImageManifest}
function immutableManifest(value:GeneratedImageManifest):GeneratedImageManifest {
  const copy=JSON.parse(JSON.stringify(value))
  const freeze=(v:any):any=>{if(v&&typeof v==='object'){for(const item of Object.values(v))freeze(item);Object.freeze(v)}return v}
  return freeze(copy)
}

const encodeOriginal=(buffer:Uint8Array)=>sharp(buffer).webp({quality:90}).toBuffer()
const encodePreview=(buffer:Uint8Array)=>sharp(buffer).resize(24,35,{fit:'cover'}).blur(1.2).webp({quality:60}).toBuffer()

export async function storeGeneratedImage(rawUrl: string, signal?: AbortSignal, context?: {characterKey:string;category:'private'|'exclusive'|'reusable'|'unclassified';metadata:Record<string,unknown>;poolTicket?:import('@/lib/commercial-events').PhotoPoolTicket}, options?:GeneratedImageStorageOptions): Promise<StoredGeneratedImage> {
  if(options?.providerId!==undefined&&options.providerId!=='runware'&&options.providerId!=='wiro')throw Error('invalid_photo_storage_provider')
  if(options?.identifiers&&(!options.onPrepared||!['originalId','previewId'].every(k=>/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(options.identifiers![k as 'originalId'|'previewId']))||context?.poolTicket))throw Error('invalid_photo_storage_identifiers')
  if(options?.onPrepared&&process.env.PHOTO_PRIVATE_DELIVERY_ENABLED!=='true')throw Error('photo_private_configuration_required')
  if (process.env.PHOTO_PRIVATE_DELIVERY_ENABLED==='true' && !context) throw new Error('photo_context_required')
  signal?.throwIfAborted()
  // Backend-only provenance. A Runware failure must never retry through the legacy transport.
  const { buffer } = options?.providerId==='runware'
    ? await (await import('@/lib/image-download')).downloadRunwareImage(rawUrl,signal)
    : signal ? await downloadImage(rawUrl, signal) : await downloadImage(rawUrl)
  signal?.throwIfAborted()
  // Encode actual WebP bytes; a .webp key/MIME alone does not convert JPEG/PNG.
  const originalBuffer = await encodeOriginal(buffer)
  signal?.throwIfAborted()
  const blurBuffer = await encodePreview(originalBuffer)
  signal?.throwIfAborted()

  if (process.env.PHOTO_PRIVATE_DELIVERY_ENABLED==='true') {
    const { privatePhotoStorageReady,privatePhotoNamespace,putPrivatePhoto }=await import('@/lib/photo-r2')
    const { requirePhotoSchema,registerPrivatePhoto,reusePrivatePhoto }=await import('@/lib/photo-catalog')
    if(!privatePhotoStorageReady())throw new Error('photo_storage_unavailable')
    await requirePhotoSchema()
    const id=options?.identifiers?.originalId??context!.poolTicket?.generationId??crypto.randomUUID(),r2Key=`private-photos/v1/original/${id}.webp`,
      blurR2Key=`private-photos/v1/preview/${options?.identifiers?.previewId??context!.poolTicket?.previewId??crypto.randomUUID()}.webp`
    if(originalBuffer.length>4*1024*1024||blurBuffer.length>4*1024*1024)throw Error('photo_too_large')
    const registration={id,characterKey:context!.characterKey,category:context!.category,
      reason:'server_generation_provenance',originalKey:r2Key,previewKey:blurR2Key,poolTicket:context!.poolTicket,
      sha256:crypto.createHash('sha256').update(originalBuffer).digest('hex'),metadata:context!.metadata}
    if(options?.onPrepared){
      // reusePrivatePhoto can restrict duplicate catalog entries; protected plans must not mutate/adopt them.
      const {db}=await import('@/lib/turso')
      const known=await db.execute({sql:'SELECT id FROM photo_assets WHERE content_sha256=? LIMIT 1',args:[registration.sha256]})
      if(known.rows.length)throw Error('photo_generated_duplicate_requires_review')
    }else{
      const duplicate=await reusePrivatePhoto(registration)
      if(duplicate)return duplicate
    }
    const manifest=options?.onPrepared?immutableManifest({key:r2Key,previewKey:blurR2Key,storageNamespace:privatePhotoNamespace(),
      sha256:registration.sha256,bytes:originalBuffer.length,
      previewSha256:crypto.createHash('sha256').update(blurBuffer).digest('hex'),previewBytes:blurBuffer.length,catalog:registration}):undefined
    if(manifest){await options!.onPrepared!(manifest);signal?.throwIfAborted()}
    const uploads=await Promise.allSettled([putPrivatePhoto(r2Key,originalBuffer,signal),putPrivatePhoto(blurR2Key,blurBuffer,signal)])
    const failed=uploads.find((r):r is PromiseRejectedResult=>r.status==='rejected')
    if(failed)throw failed.reason
    signal?.throwIfAborted()
    const registered=await registerPrivatePhoto(manifest?.catalog??registration)
    if(manifest&&(registered.r2Key!==manifest.key||registered.blurR2Key!==manifest.previewKey))throw Error('photo_artifact_catalog_conflict')
    return manifest?{...registered,manifest}:registered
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
function assertRecoveryManifest(m:GeneratedImageManifest){
  const uuid='[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',c=m?.catalog
  if(!m||!c||!new RegExp('^'+uuid+'$').test(c.id)||m.key!=='private-photos/v1/original/'+c.id+'.webp'||
    !new RegExp('^private-photos/v1/preview/'+uuid+'[.]webp$').test(m.previewKey)||c.originalKey!==m.key||c.previewKey!==m.previewKey||
    c.sha256!==m.sha256||![m.sha256,m.previewSha256].every(v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v))||
    ![m.bytes,m.previewBytes].every(v=>Number.isSafeInteger(v)&&v>=12&&v<=4*1024*1024)||
    !/^(female|male)_[a-z][a-z0-9_]{0,79}$/.test(c.characterKey)||
    !['private','exclusive','reusable','unclassified'].includes(c.category)||c.reason!=='server_generation_provenance'||
    !c.metadata||typeof c.metadata!=='object'||Array.isArray(c.metadata))throw Error('invalid_photo_artifact_manifest')
}
export type PhotoRepair = { original:()=>Promise<string|null>; beforeWrite:()=>Promise<void> }

// Only accepts a server-persisted immutable manifest, never a client key or URL.
export async function recoverStoredGeneratedImage(manifest:GeneratedImageManifest,signal:AbortSignal,repair?:PhotoRepair):Promise<StoredGeneratedImage|null>{
  assertRecoveryManifest(manifest);signal.throwIfAborted()
  const {privatePhotoStorageReady,privatePhotoNamespace,getPrivatePhoto,putMissingPrivatePhoto,validPhotoBytes}=await import('@/lib/photo-r2')
  const {requirePhotoSchema,registerPrivatePhoto}=await import('@/lib/photo-catalog')
  if(!privatePhotoStorageReady())throw Error('photo_storage_unavailable')
  await requirePhotoSchema()
  const objects=await Promise.allSettled([getPrivatePhoto(manifest.key,signal),getPrivatePhoto(manifest.previewKey,signal)])
  signal.throwIfAborted()
  if(objects.some(r=>r.status==='rejected'))throw Error('photo_artifact_recovery_unavailable')
  const [original,preview]=objects.map(r=>(r as PromiseFulfilledResult<Uint8Array|null>).value)
  const check=(bytes:Uint8Array,size:number,hash:string)=>{
    if(!validPhotoBytes(bytes)||bytes.length!==size||crypto.createHash('sha256').update(bytes).digest('hex')!==hash)throw Error('photo_artifact_evidence_mismatch')
  }
  if(manifest.storageNamespace!==undefined&&manifest.storageNamespace!==privatePhotoNamespace())throw Error('photo_storage_context_changed')
  if(original)check(original,manifest.bytes,manifest.sha256)
  if(preview)check(preview,manifest.previewBytes,manifest.previewSha256)
  const {db}=await import('@/lib/turso'),c=manifest.catalog
  const found=await db.execute({sql:'SELECT id,character_key,category,storage_namespace,storage_access,original_key,preview_key,content_sha256,metadata_json FROM photo_assets WHERE id=?',args:[c.id]})
  const row=found.rows[0]
  if(row){
    if(row.character_key!==c.characterKey||row.category!==c.category||row.storage_namespace!==privatePhotoNamespace()||row.storage_access!=='private'||
      row.original_key!==manifest.key||row.preview_key!==manifest.previewKey||row.content_sha256!==manifest.sha256)throw Error('photo_artifact_catalog_conflict')
    const metadata=JSON.parse(String(row.metadata_json))
    if(Object.entries(c.metadata).some(([k,v])=>JSON.stringify(metadata[k])!==JSON.stringify(v)))throw Error('photo_artifact_catalog_conflict')
  }
  if(!original||!preview){
    // A legacy namespace is evidenced by a catalog binding or verified sibling.
    if(!repair||(!manifest.storageNamespace&&!row&&!original&&!preview))return null
    let exactOriginal=original
    if(!exactOriginal){
      const url=await repair.original()
      if(!url)return null
      const {buffer}=await (await import('@/lib/image-download')).downloadRunwareImage(url,signal)
      exactOriginal=await encodeOriginal(buffer)
      check(exactOriginal,manifest.bytes,manifest.sha256)
    }
    const exactPreview=preview??await encodePreview(exactOriginal)
    check(exactPreview,manifest.previewBytes,manifest.previewSha256)
    for(const [present,key,bytes] of [[original,manifest.key,exactOriginal],[preview,manifest.previewKey,exactPreview]] as const){
      if(present)continue
      await repair.beforeWrite()
      await putMissingPrivatePhoto(key,bytes,signal)
    }
    // Verify both objects, including any object placed by a concurrent writer.
    return recoverStoredGeneratedImage(manifest,signal)
  }
  if(row){
    const {photoReference}=await import('@/lib/photo-contracts')
    return {r2Key:manifest.key,blurR2Key:manifest.previewKey,imageUrl:photoReference(c.id),manifest}
  }
  signal.throwIfAborted()
  const registered=await registerPrivatePhoto(c)
  if(registered.r2Key!==manifest.key||registered.blurR2Key!==manifest.previewKey)throw Error('photo_artifact_catalog_conflict')
  return {...registered,manifest}
}
