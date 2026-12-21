import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
export const MAX_PHOTO_BYTES=4*1024*1024
function configuration() {
  const account=process.env.PHOTO_R2_ACCOUNT_ID,access=process.env.PHOTO_R2_ACCESS_KEY_ID,
    secret=process.env.PHOTO_R2_SECRET_ACCESS_KEY,bucket=process.env.PHOTO_R2_BUCKET_NAME
  if(process.env.PHOTO_R2_PRIVATE_CONFIRMED!=='true' || process.env.PHOTO_R2_SHARED_BUCKET_POLICY!=='private-bucket-v1' ||
    process.env.PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED!=='true' || !account || !/^[a-f0-9]{32}$/i.test(account) ||
    !access || !secret || !bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
    bucket===process.env.AUDIO_R2_BUCKET_NAME)return null
  // Whole bucket must be private; the old public Worker policy is no longer accepted.
  if(bucket===process.env.R2_BUCKET_NAME && account!==process.env.R2_ACCOUNT_ID)return null
  return {account,access,secret,bucket}
}
export function privatePhotoSigningConfiguration(){const c=configuration();if(!c)throw Error('photo_storage_unavailable');return c}
export function privatePhotoStorageReady(){return configuration()!==null}
export function privatePhotoNamespace(){const c=configuration();if(!c)throw Error('photo_storage_unavailable');return c.account+'/'+c.bucket}
function connection(){const c=configuration();if(!c)throw Error('photo_storage_unavailable');return {
  bucket:c.bucket,client:new S3Client({region:'auto',endpoint:'https://'+c.account+'.r2.cloudflarestorage.com',
  credentials:{accessKeyId:c.access,secretAccessKey:c.secret},maxAttempts:1})}}
export function validPhotoBytes(bytes:Uint8Array):boolean {
  return bytes.length>=12 && bytes.length<=MAX_PHOTO_BYTES &&
    Buffer.from(bytes.subarray(0,4)).toString()==='RIFF' && Buffer.from(bytes.subarray(8,12)).toString()==='WEBP'
}
export async function putPrivatePhoto(key:string,bytes:Uint8Array,signal?:AbortSignal){
  if(!validPhotoBytes(bytes))throw Error('invalid_photo_object')
  const {client,bucket}=connection()
  try {signal?.throwIfAborted();await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,
    ContentType:'image/webp',CacheControl:'private, no-store, max-age=0'}),{abortSignal:signal})}
  finally {client.destroy()}
}
// Only fill an absent object. A concurrent winner is verified by the caller.
export async function putMissingPrivatePhoto(key:string,bytes:Uint8Array,signal:AbortSignal){
  if(!validPhotoBytes(bytes))throw Error('invalid_photo_object')
  const {client,bucket}=connection()
  try{
    signal.throwIfAborted()
    await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,IfNoneMatch:'*',
      ContentType:'image/webp',CacheControl:'private, no-store, max-age=0'}),{abortSignal:signal})
  }catch(error:any){
    if(error?.name!=='PreconditionFailed'&&error?.$metadata?.httpStatusCode!==412)throw error
  }finally{client.destroy()}
}
export async function getPrivatePhoto(key:string,signal:AbortSignal):Promise<Uint8Array|null>{
  const {client,bucket}=connection();let body:any
  try {const r=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}),{abortSignal:signal});body=r.Body
    if(!body || (r.ContentLength!==undefined&&r.ContentLength>MAX_PHOTO_BYTES) || r.ContentType!=='image/webp')throw Error('invalid_photo_object')
    const chunks:Uint8Array[]=[];let size=0
    for await(const chunk of body as AsyncIterable<Uint8Array>){signal.throwIfAborted();size+=chunk.byteLength;
      if(size>MAX_PHOTO_BYTES)throw Error('photo_too_large');chunks.push(chunk)}
    const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength}
    if(!validPhotoBytes(bytes))throw Error('invalid_photo_object');return bytes
  } catch(e:any){if(e?.name==='NoSuchKey'||e?.$metadata?.httpStatusCode===404)return null;throw e}
  finally {body?.destroy?.();client.destroy()}
}
export type PhotoAvailability = 'available'|'missing'|'forbidden'|'timeout'|'unavailable'
/** Internal canonical keys only. HEAD is a point-in-time check, never proof of ownership. */
export async function checkPrivatePhotoAvailable(key:string,namespace?:string):Promise<PhotoAvailability>{
  if(!/^private-photos\/v1\/(original|preview)\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/.test(key))return 'unavailable'
  if(!privatePhotoStorageReady() || (namespace!==undefined&&namespace!==privatePhotoNamespace()))return 'unavailable'
  const {client,bucket}=connection(),signal=AbortSignal.timeout(3000)
  try{
    const result=await client.send(new HeadObjectCommand({Bucket:bucket,Key:key}),{abortSignal:signal})
    if(signal.aborted)return 'timeout'
    return result.ContentType==='image/webp' && Number.isSafeInteger(result.ContentLength) &&
      result.ContentLength! >= 12 && result.ContentLength! <= MAX_PHOTO_BYTES ? 'available':'unavailable'
  }catch(error:any){
    if(signal.aborted||error?.name==='TimeoutError'||error?.name==='AbortError')return 'timeout'
    if(error?.name==='NoSuchBucket')return 'unavailable'
    if(error?.name==='NoSuchKey'||error?.name==='NotFound'||error?.$metadata?.httpStatusCode===404)return 'missing'
    if(error?.name==='AccessDenied'||[401,403].includes(error?.$metadata?.httpStatusCode))return 'forbidden'
    return 'unavailable'
  }finally{client.destroy()}
}
