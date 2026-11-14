import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { ownedAudioKey } from '@/lib/audio-access'
import { privateAudioStorageReady, getPrivateAudio } from '@/lib/audio-r2'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60
const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  Pragma: 'no-cache', Expires: '0', Vary: 'Authorization',
  'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
}
const errorReply = (error: string, status: number) => Response.json({ error }, { status, headers })

export async function GET(request: Request) {
  try {
    const auth = await authenticateTelegramRequest(request)
    if (auth.ok === false) return errorReply(auth.error, auth.status)
    const params = new URL(request.url).searchParams
    const operation = params.getAll('operation_id'), message = params.getAll('message_id')
    const value = operation[0] ?? message[0]
    if (operation.length + message.length !== 1 || !value || !/^[1-9][0-9]*$/.test(value) ||
        !Number.isSafeInteger(Number(value))) return errorReply('invalid_operation_input',400)
    const key = await ownedAudioKey({ telegramId: auth.telegramId,
      ...(operation.length ? { operationId: Number(value) } : { messageId: Number(value) }),
    })
    if (!key) return errorReply('audio_not_found',404)
    if (!privateAudioStorageReady()) return errorReply('audio_storage_unavailable',503)
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30000)])
    const data = await getPrivateAudio(key, signal)
    if (!data) return errorReply('audio_not_found',404)
    return new Response(new Uint8Array(data), { status:200, headers:{
      ...headers, 'Content-Type':'audio/wav', 'Content-Length':String(data.byteLength),
      'Content-Disposition':'inline; filename="audio.wav"', 'Accept-Ranges':'none',
    } })
  } catch { return errorReply('audio_download_failed',502) }
}
