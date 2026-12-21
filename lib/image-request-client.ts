// Client-only orchestration. No assumption of server idempotency outside photo_token.
// One unresolved image intent per account/character, persisted across page reloads.
type Pending = { version: 1; requestId: string; body: Record<string, unknown> }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Send = (url: string, init: RequestInit) => Promise<Response>
const active = new Set<string>()
const unresolved = () => Response.json({
  error: 'image_request_unresolved',
  message: 'La foto sigue pendiente de confirmacion. No se iniciara otra solicitud.',
}, { status: 409 })
const unavailable = () => Response.json({
  error: 'image_reconciliation_unavailable',
  message: 'No se puede comprobar la foto en esta version. La solicitud sigue pendiente; no se generara otra foto.',
}, { status: 409 })
type OperationError = { error?: unknown; refunded?: unknown }
const terminalFailure = (status: number, data: OperationError | null) =>
  status === 409 && data?.error === 'operation_failed' && typeof data.refunded === 'boolean'
const review = () => Response.json({ error: 'operation_under_review' }, { status: 409 })

const isResult = (data: any, accepts: (reference: string) => boolean) => Number.isSafeInteger(data?.message_id) && data.message_id > 0 &&
  (data.is_locked === true
    ? Number.isSafeInteger(data.offer_id) && data.offer_id > 0 && typeof data.blur_url === 'string' && accepts(data.blur_url)
    : typeof data.image_url === 'string' && accepts(data.image_url))

export function photoRequestError(data: OperationError | null, lang: string): string {
  const es = lang === 'es'
  switch (data?.error) {
    case 'operation_failed':
      if (data.refunded === true) return es ? 'No se pudo preparar la foto. Se devolvió el recurso utilizado.' : 'The photo could not be prepared. The resource used was returned.'
      return es ? 'No se pudo preparar la foto. Puedes volver a intentarlo.' : 'The photo could not be prepared. You can try again.'
    case 'operation_under_review':
      return es ? 'La foto está en revisión. Puedes comprobar esta misma solicitud sin un nuevo cobro.' : 'The photo is under review. You can check this same request without another charge.'
    case 'insufficient_gems':
      return es ? 'No tienes suficientes gemas compradas.' : 'You do not have enough purchased gems.'
    case 'image_request_unresolved':
    case 'image_reconciliation_unavailable':
      return es ? 'La foto sigue pendiente. Puedes comprobar esta misma solicitud en el chat.' : 'The photo is still pending. You can check this same request in the chat.'
    default:
      return es ? 'No se pudo solicitar la foto en este momento.' : 'The photo could not be requested right now.'
  }
}

export function audioRequestError(data: OperationError | null, lang: string): string {
  const es = lang === 'es'
  switch (data?.error) {
    case 'operation_failed':
      if (data.refunded === true) return es ? 'No se pudo preparar el audio. Se devolvió el recurso utilizado.' : 'The audio could not be prepared. The resource used was returned.'
      break
    case 'operation_under_review':
      return es ? 'El audio está en revisión. Puedes comprobar esta misma solicitud sin un nuevo cobro.' : 'The audio is under review. You can check this same request without another charge.'
    case 'operation_unknown':
      return es ? 'Ya no hay una solicitud de audio pendiente.' : 'There is no longer a pending audio request.'
    case 'audio_request_unresolved':
    case 'audio_reconciliation_unavailable':
      return es ? 'El audio sigue pendiente. Puedes comprobar esta misma solicitud en el chat.' : 'The audio is still pending. You can check this same request in the chat.'
  }
  return es ? 'No se pudo obtener el audio.' : 'The audio could not be retrieved.'
}

export async function requestImage(input: {
  scope: string; body: Record<string, unknown>; send: Send; storage: Store;
  uuid?: () => string; media?: 'audio'; onResult?: (data: any, requestId: string) => void
  reconcileOnly?: boolean; acceptsImageReference?: (reference: string) => boolean
}): Promise<Response> {
  const audio=input.media==='audio'
  const key = (audio ? 'a33:pending-audio:' : 's32:pending-image:') + input.scope
  const clearPending=(requestId:string)=>{const current=input.storage.getItem(key);if(current&&JSON.parse(current).requestId===requestId)input.storage.removeItem(key)}
  const validResult = audio ? (data: any) =>
    (Number.isSafeInteger(data?.message_id) && data.message_id>0 &&
      typeof data.audio_url==='string' && /^\/api\/audio-operations\/content\?(?:operation_id|message_id)=[1-9][0-9]*$/.test(data.audio_url)) ||
    (typeof data?.audio==='string' && data.audio.length>0)
    : (data: any) => isResult(data, input.acceptsImageReference ?? (value => value.length > 0))
  const pendingResponse=()=>audio?Response.json({error:'audio_request_unresolved',message:'Audio pendiente de confirmacion; no se iniciara otro.'},{status:409}):unresolved()
  const unavailableResponse=()=>audio?Response.json({error:'audio_reconciliation_unavailable',message:'No se puede comprobar el audio; la solicitud sigue pendiente.'},{status:409}):unavailable()
  if (active.has(key)) return pendingResponse()
  active.add(key)
  try {
    const saved = input.storage.getItem(key)
    if (saved) {
      const pending: Pending = JSON.parse(saved)
      if (pending.version !== 1 || typeof pending.requestId !== 'string' ||
          !Number.isSafeInteger(pending.body?.character_id)) return pendingResponse()
      const response = await input.send(audio ? '/api/audio-operations/v2/reconcile' : pending.body.commercial_opportunity_id ? '/api/photos/opportunities/reconcile' : '/api/image-operations/reconcile', {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request_id: pending.requestId, character_id: pending.body.character_id, ...(pending.body.commercial_opportunity_id?{commercial_opportunity_id:pending.body.commercial_opportunity_id}:{}),
        }),
      })
      if (response.status === 404) return unavailableResponse()
      const data = await response.clone().json()
      if ((response.ok && validResult(data)) ||
          terminalFailure(response.status, data)) {
        if(response.ok) input.onResult?.(data,pending.requestId)
        clearPending(pending.requestId)
        return response
      }
      if (response.status === 409 && data?.error === 'operation_under_review') return review()
      // Includes unknown/untracked legacy requests, pending and conflicts.
      // Never send an economic POST or invent a new ID to escape uncertainty.
      return pendingResponse()
    }
    if (input.reconcileOnly) return Response.json({error:'operation_unknown'}, {status:409})
    // This helper never sends actions to the economic endpoint, even from a future caller.
    if (input.body.action !== undefined) return pendingResponse()
    const pending: Pending = {
      version: 1, requestId: (input.uuid ?? (() => crypto.randomUUID()))(),
      body: { ...input.body },
    }
    // Durable write must succeed BEFORE sending any economic request.
    input.storage.setItem(key, JSON.stringify(pending))
    const response = await input.send(audio ? '/api/audio-operations/v2/generate' : pending.body.commercial_opportunity_id ? '/api/photos/opportunities/accept' : '/api/generate-image', {
      method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...pending.body, ...(!audio ? {photo_protocol:1}:{}), request_id: pending.requestId }),
    })
    const data = await response.clone().json()
    if (response.ok && validResult(data)) {
      input.onResult?.(data,pending.requestId)
      clearPending(pending.requestId)
      return response
    }
    if (response.status === 409 && data?.error === 'operation_under_review') return review()
    // Explicit pre-consumption rejections are safe to close. Everything else reconciles.
    const noConsumption = new Set([
      'invalid_request_id', 'invalid_operation_input', 'gift_photo_temporarily_unavailable',
      'turbo_delivery_disabled', 'invalid_inventory_item_key', 'insufficient_gems',
      'premium_required', 'rest_mode', 'audio_token_unavailable', 'audio_request_invalid',
    ])
    if ((response.status >= 400 && response.status < 500 && noConsumption.has(data?.error)) ||
        (audio && response.status===503 && ['audio_storage_unavailable','audio_services_unavailable','audio_operations_disabled','audio_legacy_operations_disabled','audio_voice_not_configured','audio_voice_configuration_invalid'].includes(data?.error)) ||
        terminalFailure(response.status, data) ||
        (!audio && ((response.status===503 && ['photo_storage_unavailable','photo_schema_unavailable','commercial_photos_disabled','image_services_unavailable',
            'commercial_photo_services_unavailable','commercial_photo_pool_disabled','photo_private_configuration_required'].includes(data?.error)) ||
          (response.status===409 && data?.error==='photo_client_update_required')))) {
      clearPending(pending.requestId)
      return response
    }
    return pendingResponse()
  } catch {
    // Network, malformed JSON, unavailable storage or a lost response remain unresolved.
    return pendingResponse()
  } finally { active.delete(key) }
}

export function appendUniqueMessage<T extends { id?: number }>(messages: T[], incoming: T): T[] {
  if (!Number.isSafeInteger(incoming.id) || Number(incoming.id) <= 0) return messages
  const index = messages.findIndex(message => message.id === incoming.id)
  if (index < 0) return [...messages, incoming]
  return messages
    .filter((message, i) => message.id !== incoming.id || i === index)
    .map(message => message.id === incoming.id ? incoming : message)
}
/** Audio uses the same pending/reconciliation discipline, scoped independently. */
export async function requestAudio(input: {
  scope: string; body: Record<string, unknown>; send: Send; storage: Store;
  uuid?: () => string; newIntent?: boolean; reconcileOnly?: boolean
}): Promise<Response> {
  try {
    const key='a33:last-audio:'+input.scope
    const pending=input.storage.getItem('a33:pending-audio:'+input.scope)
    if(input.reconcileOnly&&!pending) return Response.json({error:'operation_unknown'},{status:409})
    if(!pending && !input.newIntent && !input.body.commercial_opportunity_id) {
      const saved=input.storage.getItem(key)
      if(saved) {
        const data=JSON.parse(saved)
        if(typeof data.legacy_request_id==='string'){
          return input.send('/api/audio-operations/v2/reconcile',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:data.legacy_request_id,character_id:input.body.character_id})})
        }
        if(data.audio_url!==undefined &&
          (typeof data.audio_url!=='string'||!/^\/api\/audio-operations\/content\?(?:operation_id|message_id)=[1-9][0-9]*$/.test(data.audio_url))) {
          return Response.json({error:'private_audio_reference_required'},{status:409})
        }
        return Response.json({...data, replay:true})
      }
    }
    const response=await requestImage({...input,media:'audio',onResult(data,requestId) {
      // Persist a small durable pointer before clearing pending. Legacy results remain session-only.
      const saved=data.audio_url?{message_id:data.message_id,audio_url:data.audio_url}:{legacy_request_id:requestId}
      input.storage.setItem(key,JSON.stringify(saved))
    }})
    return response
  } catch { return Response.json({error:'audio_request_unresolved'}, {status:409}) }
}
