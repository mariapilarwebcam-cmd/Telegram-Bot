import { withPrivateRoute } from '@/lib/private-route'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import * as audioAccess from '@/lib/audio-access'
import * as audioR2 from '@/lib/audio-r2'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60
const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  Pragma: 'no-cache', Expires: '0', Vary: 'Authorization',
  'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
}
const errorReply = (error: string, status: number) => Response.json({ error }, { status, headers })

async function bl12_GET(request: Request) {
  try {
    const auth = await authenticateTelegramRequest(request)
    if (auth.ok === false) return errorReply(auth.error, auth.status)
    const params = new URL(request.url).searchParams
    const operation = params.getAll('operation_id'), message = params.getAll('message_id')
    const value = operation[0] ?? message[0]
    if (operation.length + message.length !== 1 || !value || !/^[1-9][0-9]*$/.test(value) ||
        !Number.isSafeInteger(Number(value))) return errorReply('invalid_operation_input',400)
    const identity = { telegramId: auth.telegramId,
      ...(operation.length ? { operationId: Number(value) } : { messageId: Number(value) }),
    }
    const artifact:{key:string;manifest?:import('@/lib/audio-storage').AudioArtifactManifest}|null=typeof audioAccess.ownedAudioArtifact==='function'
      ?await audioAccess.ownedAudioArtifact(identity)
      :await audioAccess.ownedAudioKey(identity).then(key=>key?{key}:null)
    if (!artifact) return errorReply('audio_not_found',404)
    if (!audioR2.privateAudioStorageReady()) return errorReply('audio_storage_unavailable',503)
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30000)])
    const manifest=artifact.manifest
    if(manifest&&manifest.namespace!==audioR2.privateAudioNamespace())return errorReply('audio_not_found',404)
    const streamed=await audioR2.streamPrivateAudio(artifact.key,signal,manifest)
    if(!streamed)return errorReply('audio_not_found',404)
    return new Response(streamed.body,{status:200,headers:{...headers,'Content-Type':'audio/wav',
      'Content-Length':String(streamed.bytes),'Content-Disposition':'inline; filename="audio.wav"','Accept-Ranges':'none'}})
  } catch { return errorReply('audio_download_failed',502) }
}

export const GET=withPrivateRoute('read',bl12_GET)
