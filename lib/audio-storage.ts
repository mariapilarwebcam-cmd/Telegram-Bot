import {wavDuration} from './audio-wave-metrics'
import { putPrivateAudio, privateAudioStorageReady } from '@/lib/audio-r2'

// Dedicated private audio transport. Never use the public image upload helper.
export function audioStorageReady(): boolean { return privateAudioStorageReady() }
export function decodeAudio(data: string): Buffer {
  const value = data.replace(/^data:audio\/(?:wav|x-wav);base64,/, '')
  if (!value || value.length > 12 * 1024 * 1024 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) throw new Error('invalid_audio')
  const buffer = Buffer.from(value, 'base64')
  if (buffer.length < 12 || buffer.length > 8 * 1024 * 1024 ||
      buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('invalid_audio_format')
  }
  return buffer
}
export async function storeAudio(operationId: number, data: string, signal: AbortSignal, options?: {onPrepared?:(manifest:AudioArtifactManifest)=>Promise<void>;includeBase64?:boolean}) {
  const buffer = decodeAudio(data)
  const duration=wavDuration(buffer)
  try{console.info?.('[audio-duration]',{duration_seconds:duration,bytes:buffer.length,source:'wav_header',measured:duration!==null})}catch{}
  if (!Number.isSafeInteger(operationId) || operationId<=0) throw new Error('invalid_operation_id')
  const key = 'private-audio/v1/operations/' + operationId + '.wav'
  let manifest:AudioArtifactManifest|undefined
  if(options?.onPrepared){
    const {createHash}=await import('node:crypto'),{privateAudioNamespace}=await import('@/lib/audio-r2')
    manifest=Object.freeze({key,sha256:createHash('sha256').update(buffer).digest('hex'),bytes:buffer.length,namespace:privateAudioNamespace(),mime:'audio/wav' as const,...(duration===null?{}:{duration_seconds:duration})})
    await options.onPrepared(manifest);signal.throwIfAborted()
  }
  await putPrivateAudio(key, buffer, signal)
  // Protected delivery needs only its durable reference; legacy callers retain base64 by default.
  return { key, ...(options?.includeBase64===false?{}:{base64:buffer.toString('base64')}),...(manifest?{manifest}:{}) }
}

export type AudioArtifactManifest=Readonly<{key:string;sha256:string;bytes:number;namespace:string;mime:'audio/wav';duration_seconds?:number}>
export function assertAudioArtifactManifest(m:AudioArtifactManifest):void {
  if(!m||typeof m.key!=='string'||!/^private-audio\/v1\/operations\/[1-9][0-9]*[.]wav$/.test(m.key)||
    !Number.isSafeInteger(Number(m.key.split('/').pop()!.slice(0,-4)))||typeof m.sha256!=='string'||!/^[a-f0-9]{64}$/.test(m.sha256)||
    !Number.isSafeInteger(m.bytes)||m.bytes<12||m.bytes>8*1024*1024||m.mime!=='audio/wav'||
    (m.duration_seconds!==undefined&&(!Number.isFinite(m.duration_seconds)||m.duration_seconds<=0))||typeof m.namespace!=='string'||!m.namespace||m.namespace.includes('://'))throw Error('invalid_audio_artifact_manifest')
}
// Recovery accepts only the backend-persisted manifest; it cannot write or call TTS.
export async function recoverStoredAudio(manifest:AudioArtifactManifest,signal:AbortSignal){
  assertAudioArtifactManifest(manifest);signal.throwIfAborted()
  const {getPrivateAudio,privateAudioNamespace}=await import('@/lib/audio-r2')
  if(manifest.namespace!==privateAudioNamespace())throw Error('audio_artifact_namespace_mismatch')
  const bytes=await getPrivateAudio(manifest.key,signal);signal.throwIfAborted()
  if(!bytes)return null
  const {createHash}=await import('node:crypto')
  if(bytes.length!==manifest.bytes||createHash('sha256').update(bytes).digest('hex')!==manifest.sha256)throw Error('audio_artifact_evidence_mismatch')
  return {key:manifest.key,manifest}
}
