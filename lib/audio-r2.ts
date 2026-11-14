import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3'

export const MAX_AUDIO_BYTES = 8 * 1024 * 1024
type Configuration = { account: string; access: string; secret: string; bucket: string }
function configuration(): Configuration | null {
  const account = process.env.AUDIO_R2_ACCOUNT_ID
  const access = process.env.AUDIO_R2_ACCESS_KEY_ID
  const secret = process.env.AUDIO_R2_SECRET_ACCESS_KEY
  const bucket = process.env.AUDIO_R2_BUCKET_NAME
  if (!account || !/^[a-f0-9]{32}$/i.test(account) || !access || !secret || !bucket ||
      !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
      bucket === process.env.R2_BUCKET_NAME) return null
  return { account, access, secret, bucket }
}
// Never inherit image credentials, image bucket or a public URL.
export function privateAudioStorageReady(): boolean { return configuration() !== null }
function connection() {
  const config = configuration()
  if (!config) throw new Error('audio_storage_unavailable')
  const client = new S3Client({
    region: 'auto', endpoint: 'https://' + config.account + '.r2.cloudflarestorage.com',
    credentials: { accessKeyId: config.access, secretAccessKey: config.secret },
    maxAttempts: 1,
  })
  return { client, bucket: config.bucket }
}
export async function putPrivateAudio(key: string, data: Uint8Array, signal: AbortSignal): Promise<void> {
  const { client, bucket } = connection()
  try {
    signal.throwIfAborted()
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: data, ContentType: 'audio/wav',
      CacheControl: 'private, no-store, max-age=0',
    }), { abortSignal: signal })
    signal.throwIfAborted()
  } finally { client.destroy() }
}
export async function getPrivateAudio(key: string, signal: AbortSignal): Promise<Uint8Array | null> {
  const { client, bucket } = connection()
  let body: any
  try {
    signal.throwIfAborted()
    const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: signal })
    body = result.Body
    if (!body || (result.ContentLength !== undefined && result.ContentLength > MAX_AUDIO_BYTES) ||
        !/^audio\/(?:wav|x-wav)(?:;|$)/i.test(result.ContentType ?? '')) throw new Error('invalid_audio_object')
    const parts: Uint8Array[] = []
    let size = 0
    for await (const part of body as AsyncIterable<Uint8Array>) {
      signal.throwIfAborted()
      size += part.byteLength
      if (size > MAX_AUDIO_BYTES) throw new Error('audio_too_large')
      parts.push(part)
    }
    if (size < 12) throw new Error('invalid_audio_object')
    const data = new Uint8Array(size)
    let offset = 0
    for (const part of parts) { data.set(part, offset); offset += part.byteLength }
    if (String.fromCharCode(...data.slice(0,4)) !== 'RIFF' ||
        String.fromCharCode(...data.slice(8,12)) !== 'WAVE') throw new Error('invalid_audio_object')
    return data
  } catch (error: any) {
    if (error?.name === 'NoSuchKey' || error?.name === 'NotFound' ||
        error?.$metadata?.httpStatusCode === 404) return null
    throw error
  } finally { body?.destroy?.(); client.destroy() }
}
