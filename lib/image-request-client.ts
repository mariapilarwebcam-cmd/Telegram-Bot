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
const isResult = (data: any) => Number.isSafeInteger(data?.message_id) && data.message_id > 0 &&
  (data.is_locked === true
    ? Number.isSafeInteger(data.offer_id) && typeof data.blur_url === 'string' && data.blur_url.length > 0
    : typeof data.image_url === 'string' && data.image_url.length > 0)

export async function requestImage(input: {
  scope: string; body: Record<string, unknown>; send: Send; storage: Store;
  uuid?: () => string
}): Promise<Response> {
  const key = 's32:pending-image:' + input.scope
  if (active.has(key)) return unresolved()
  active.add(key)
  try {
    const saved = input.storage.getItem(key)
    if (saved) {
      const pending: Pending = JSON.parse(saved)
      if (pending.version !== 1 || typeof pending.requestId !== 'string' ||
          !Number.isSafeInteger(pending.body?.character_id)) return unresolved()
      const response = await input.send('/api/image-operations/reconcile', {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request_id: pending.requestId, character_id: pending.body.character_id,
        }),
      })
      if (response.status === 404) return unavailable()
      const data = await response.clone().json()
      if ((response.ok && isResult(data)) ||
          (response.status === 409 && data.error === 'operation_failed')) {
        input.storage.removeItem(key)
        return response
      }
      // Includes unknown/untracked legacy requests, pending, review and conflicts.
      // Never send an economic POST or invent a new ID to escape uncertainty.
      return unresolved()
    }
    // This helper never sends actions to the economic endpoint, even from a future caller.
    if (input.body.action !== undefined) return unresolved()
    const pending: Pending = {
      version: 1, requestId: (input.uuid ?? (() => crypto.randomUUID()))(),
      body: { ...input.body },
    }
    // Durable write must succeed BEFORE sending any economic request.
    input.storage.setItem(key, JSON.stringify(pending))
    const response = await input.send('/api/generate-image', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...pending.body, request_id: pending.requestId }),
    })
    const data = await response.clone().json()
    if (response.ok && isResult(data)) {
      input.storage.removeItem(key)
      return response
    }
    // Explicit pre-consumption rejections are safe to close. Everything else reconciles.
    const noConsumption = new Set([
      'invalid_request_id', 'invalid_operation_input', 'gift_photo_temporarily_unavailable',
      'turbo_delivery_disabled', 'invalid_inventory_item_key', 'insufficient_gems',
      'premium_required', 'rest_mode',
    ])
    if (response.status >= 400 && response.status < 500 && noConsumption.has(data?.error)) {
      input.storage.removeItem(key)
      return response
    }
    return unresolved()
  } catch {
    // Network, malformed JSON, unavailable storage or a lost response remain unresolved.
    return unresolved()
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