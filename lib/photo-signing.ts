// Node/server only. This primitive is called AFTER the application's owner/operation checks.
// It accepts an internal storage key, never an HTTP URL, caller TTL, method or endpoint.
import { createHash, createHmac, type Hash, type Hmac } from 'node:crypto'
import { SignatureV4 } from '@smithy/signature-v4'
import type { Hash as SmithyHash, HttpRequest, SourceData } from '@smithy/types'

if (typeof window !== 'undefined') throw new Error('photo_signing_server_only')

export const PRIVATE_PHOTO_SIGNED_TTL_SECONDS = 120
export type PrivatePhotoSigningInput = Readonly<{
  account: string
  access: string
  secret: string
  bucket: string
  key: string
}>

function bytes(source: SourceData, encoding: 'utf8' | 'ascii' | 'latin1' = 'utf8'): Buffer {
  if (typeof source === 'string') return Buffer.from(source, encoding)
  if (ArrayBuffer.isView(source)) return Buffer.from(source.buffer, source.byteOffset, source.byteLength)
  return Buffer.from(source)
}

// Smithy's standard signer supplies the canonical request and key derivation. Node supplies SHA-256/HMAC.
class NodeSha256 implements SmithyHash {
  private readonly hash: Hash | Hmac
  constructor(secret?: SourceData) {
    this.hash = secret === undefined ? createHash('sha256') : createHmac('sha256', bytes(secret))
  }
  update(source: SourceData, encoding?: 'utf8' | 'ascii' | 'latin1'): void {
    this.hash.update(bytes(source, encoding))
  }
  async digest(): Promise<Uint8Array> {
    return this.hash.digest()
  }
}

const fields = ['account', 'access', 'secret', 'bucket', 'key']
const privateKey = /^private-photos\/v1\/(original|preview)\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/

export async function presignPrivatePhoto(
  input: PrivatePhotoSigningInput,
  now: Date = new Date(),
): Promise<{ url: string; expires_at: number }> {
  if (!input || typeof input !== 'object' || Object.keys(input).length !== fields.length ||
      Object.keys(input).some(key => !fields.includes(key)) ||
      typeof input.account !== 'string' || !/^[a-f0-9]{32}$/i.test(input.account) ||
      typeof input.access !== 'string' || !/^[A-Za-z0-9]{1,128}$/.test(input.access) ||
      typeof input.secret !== 'string' || !/^[\x21-\x7e]{1,256}$/.test(input.secret) ||
      typeof input.bucket !== 'string' || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(input.bucket) || input.bucket.includes('..') ||
      typeof input.key !== 'string' || !privateKey.test(input.key)) {
    throw new Error('invalid_photo_signing_configuration')
  }
  let timestamp: number
  try { timestamp = Date.prototype.getTime.call(now) } catch { throw new Error('invalid_photo_signing_time') }
  if (!Number.isFinite(timestamp) || timestamp < 0 || timestamp >= Date.UTC(10000, 0, 1) - PRIVATE_PHOTO_SIGNED_TTL_SECONDS * 1000) {
    throw new Error('invalid_photo_signing_time')
  }
  // SigV4 timestamps have second precision. Return the exact protocol deadline, not an extra fractional second.
  const issuedAt = Math.floor(timestamp / 1000)
  const hostname = input.account.toLowerCase() + '.r2.cloudflarestorage.com'
  const path = '/' + input.bucket + '/' + input.key
  const request: HttpRequest = {
    protocol: 'https:', hostname, method: 'GET', path, query: {},
    headers: { host: hostname, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD' },
  }
  const signer = new SignatureV4({
    credentials: { accessKeyId: input.access, secretAccessKey: input.secret },
    region: 'auto', service: 's3', sha256: NodeSha256, uriEscapePath: false,
  })
  const signed = await signer.presign(request, {
    signingDate: new Date(issuedAt * 1000), expiresIn: PRIVATE_PHOTO_SIGNED_TTL_SECONDS,
  })
  const url = new URL('https://' + hostname + path)
  for (const name of Object.keys(signed.query ?? {}).sort()) {
    const value = signed.query![name]
    if (typeof value !== 'string') throw new Error('invalid_photo_signature')
    url.searchParams.append(name, value)
  }
  return { url: url.toString(), expires_at: issuedAt + PRIVATE_PHOTO_SIGNED_TTL_SECONDS }
}
