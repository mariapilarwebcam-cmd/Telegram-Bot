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
export function privateAudioNamespace():string {
  const config=configuration();if(!config)throw Error('audio_storage_unavailable')
  return config.account+'/'+config.bucket
}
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
  let body:any,abort:(()=>void)|undefined,closed=false
  const cleanup=()=>{if(closed)return;closed=true;try{body?.destroy?.()}finally{client.destroy()}}
  try {
    signal.throwIfAborted()
    const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: signal })
    body = result.Body
    abort=()=>{try{cleanup()}catch{}}
    signal.addEventListener('abort',abort,{once:true})
    signal.throwIfAborted()
    if (!body || (result.ContentLength !== undefined && (!Number.isSafeInteger(result.ContentLength)||result.ContentLength<12||result.ContentLength>MAX_AUDIO_BYTES)) ||
        !/^audio\/(?:wav|x-wav)(?:;|$)/i.test(result.ContentType ?? '')) throw new Error('invalid_audio_object')
    const parts: Uint8Array[] = []
    let size = 0
    for await (const part of body as AsyncIterable<Uint8Array>) {
      signal.throwIfAborted()
      if(!(part instanceof Uint8Array))throw new Error('invalid_audio_object')
      if(!part.byteLength)continue
      size += part.byteLength
      if (size > MAX_AUDIO_BYTES) throw new Error('audio_too_large')
      parts.push(part)
    }
    if (size < 12 || (result.ContentLength!==undefined&&size!==result.ContentLength)) throw new Error('invalid_audio_object')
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
  } finally { if(abort)signal.removeEventListener('abort',abort);cleanup() }
}

/** Bounded, backpressured delivery. The caller has already authorized this exact key.
 * A streaming response may fail after headers; clients must consume it completely.
 * Hash/length mismatches reject the stream rather than return a complete Blob. */
export async function streamPrivateAudio(key:string,signal:AbortSignal,evidence?:{bytes:number;sha256:string}):Promise<{body:ReadableStream<Uint8Array>;bytes:number}|null>{
  if(!/^private-audio\/v1\/operations\/[1-9][0-9]*[.]wav$/.test(key))throw Error('invalid_audio_key')
  if(evidence&&(!Number.isSafeInteger(evidence.bytes)||evidence.bytes<12||evidence.bytes>MAX_AUDIO_BYTES||!/^[a-f0-9]{64}$/.test(evidence.sha256)))throw Error('invalid_audio_evidence')
  // Validate all bytes BEFORE any audio is exposed. The GET is bounded at8MiB;
  // the HTTP response itself remains a real backpressured stream for Vercel.
  let data:Uint8Array|undefined=(await getPrivateAudio(key,signal))??undefined
  if(!data)return null
  if(evidence){const {createHash}=await import('node:crypto');if(data.byteLength!==evidence.bytes||createHash('sha256').update(data).digest('hex')!==evidence.sha256)throw Error('audio_artifact_evidence_mismatch')}
  signal.throwIfAborted()
  const bytes=data.byteLength;let offset=0,closed=false,controller:ReadableStreamDefaultController<Uint8Array>
  const release=()=>{closed=true;data=undefined;signal.removeEventListener('abort',abort)}
  const abort=()=>{if(closed)return;controller.error(signal.reason);release()}
  const body=new ReadableStream<Uint8Array>({
    start(value){controller=value;signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()},
    pull(value){if(closed)return;try{signal.throwIfAborted();if(offset>=bytes){value.close();release();return}const end=Math.min(bytes,offset+65536);value.enqueue(data!.subarray(offset,end));offset=end}catch(e){value.error(e);release()}},
    cancel(){release()}
  },{highWaterMark:0})
  return {body,bytes}
}
