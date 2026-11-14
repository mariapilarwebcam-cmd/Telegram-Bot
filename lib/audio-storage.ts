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
export async function storeAudio(operationId: number, data: string, signal: AbortSignal) {
  const buffer = decodeAudio(data)
  if (!Number.isSafeInteger(operationId) || operationId<=0) throw new Error('invalid_operation_id')
  const key = 'private-audio/v1/operations/' + operationId + '.wav'
  await putPrivateAudio(key, buffer, signal)
  return { key, base64: buffer.toString('base64') }
}
