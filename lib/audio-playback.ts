type Send = (url: string, init: RequestInit) => Promise<Response>
const MAX_BYTES = 8 * 1024 * 1024
export function isPrivateAudioReference(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = /^\/api\/audio-operations\/content\?(?:operation_id|message_id)=([1-9][0-9]*)$/.exec(value)
  return !!match && Number.isSafeInteger(Number(match[1]))
}
export function audioMessageReference(content:string) {
  const source=/\[\[audio:([^\]]+)\]\]/.exec(content)?.[1]
  return isPrivateAudioReference(source)?source:undefined
}

export function appendAudioMessage<T extends {id?:number;role:string;content:string}>(
  messages:T[],result:{message_id?:unknown;audio_url?:unknown},
): T[] | (T | {id:number;role:'assistant';content:string})[] {
  const id=result.message_id
  if(typeof id!=='number'||!Number.isSafeInteger(id)||id<=0||!isPrivateAudioReference(result.audio_url)||messages.some(message=>message.id===id))return messages
  const note={id,role:'assistant' as const,content:'[[audio:'+result.audio_url+']]'}
  const next=messages.findIndex(message=>message.id===undefined||message.id>id)
  return next<0?[...messages,note]:[...messages.slice(0,next),note,...messages.slice(next)]
}
// Never fetch an absolute/public URL, or use audio generation as a playback fallback.
export async function loadAuthorizedAudio(
  data: { audio_url?: unknown; audio?: unknown }, send: Send, signal?: AbortSignal
): Promise<Blob> {
  let bytes: Uint8Array
  if (data.audio_url !== undefined) {
    if (!isPrivateAudioReference(data.audio_url)) throw new Error('private_audio_reference_required')
    const response = await send(data.audio_url, {
      method:'GET', cache:'no-store', redirect:'error', credentials:'same-origin',
      headers:{Accept:'audio/wav'}, ...(signal ? {signal} : {}),
    })
    if (!response.ok || !/^audio\/(?:wav|x-wav)(?:;|$)/i.test(response.headers.get('Content-Type') ?? '') ||
        Number(response.headers.get('Content-Length')) > MAX_BYTES || !response.body) {
      throw new Error('audio_playback_unavailable')
    }
    const reader = response.body.getReader()
    const parts: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        if(signal?.aborted)throw new Error('audio_playback_aborted')
        const part = await reader.read()
        if (part.done) break
        size += part.value.byteLength
        if (size > MAX_BYTES) throw new Error('audio_too_large')
        parts.push(part.value)
      }
    } finally { await reader.cancel().catch(()=>{}); reader.releaseLock() }
    bytes = new Uint8Array(size)
    let offset = 0
    for (const part of parts) { bytes.set(part,offset); offset += part.byteLength }
  } else {
    // Compatibility with authenticated legacy base64 responses; never upload these publicly.
    if (typeof data.audio !== 'string') throw new Error('audio_missing')
    const base64 = data.audio.replace(/^data:audio\/(?:wav|x-wav);base64,/, '')
    if (!base64 || base64.length > 12*1024*1024 || base64.length%4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error('invalid_audio')
    const decoded = atob(base64)
    if (decoded.length > MAX_BYTES) throw new Error('audio_too_large')
    bytes = new Uint8Array(decoded.length)
    for (let i=0;i<decoded.length;i++) bytes[i]=decoded.charCodeAt(i)
  }
  if(signal?.aborted)throw new Error('audio_playback_aborted')
  if (bytes.length < 12 || String.fromCharCode(...bytes.slice(0,4))!=='RIFF' ||
      String.fromCharCode(...bytes.slice(8,12))!=='WAVE') throw new Error('invalid_audio_format')
  return new Blob([new Uint8Array(bytes)], {type:'audio/wav'})
}
