import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3'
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