// Shared browser/server telemetry boundary. No network, logging, storage or application-side effects.
export const PRIVATE_PHOTO_TELEMETRY_REDACTED = '[private-photo-access-redacted]'
const MAX_DEPTH = 14
const MAX_NODES = 6000
const MAX_STRING = 32768
const accessMarker = /x[-_]?amz[-_]?|aws4-hmac-sha256|r2\.cloudflarestorage\.com|\/api\/photos\/delivery(?:[/?#\s]|$)|(?:[?&#]|^)(?:initdata|tgwebappdata|x-admin-secret|api[_-]?key|access[_-]?token)=|\b(?:tma|bearer)\s+[^\s,]+|api\.telegram\.org\/(?:file\/)?bot[^/\s]+/i
const blockedKeys = new Set(['authorization','proxyauthorization','cookie','setcookie','secret','secretaccesskey','accesskeyid','access','securitytoken','signature','credential','credentials','password','token','apikey','bottoken','xadminsecret','xtelegrambotapisecrettoken','initdata','tgwebappdata'])

function sensitiveText(input: string): boolean {
  let text = input
  for (let i = 0; i < 5; i++) {
    if (accessMarker.test(text)) return true
    const unescaped = text.replace(/\\u([0-9a-f]{4})/gi, (_match, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/\\\//g, '/')
    let decoded = unescaped
    try { decoded = decodeURIComponent(unescaped) } catch { /* Raw markers above still fail closed. */ }
    if (decoded === text) break
    text = decoded
  }
  if (accessMarker.test(text) || /%25/i.test(text)) return true
  // Encoded log payloads are not a reason to forward a bearer URL. Also runs in browser/Edge.
  if (typeof atob === 'function' && /^[a-z0-9+/_=-]{16,}$/i.test(text)) {
    try {
      const decoded = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
      if (accessMarker.test(decoded)) return true
      try { if (accessMarker.test(decodeURIComponent(decoded))) return true } catch { /* Not URI data. */ }
    } catch { /* Not base64 data. */ }
  }
  return false
}

/** A fresh data-only clone; never invokes payload getters/toJSON or returns an unsafe original after errors. */
export function sanitizePhotoTelemetry<T>(input: T): T | null {
  const seen = new WeakSet<object>()
  let nodes = 0
  function copy(value: unknown, depth: number): unknown {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) return PRIVATE_PHOTO_TELEMETRY_REDACTED
    if (typeof value === 'string') return value.length > MAX_STRING || sensitiveText(value) ? PRIVATE_PHOTO_TELEMETRY_REDACTED : value
    if (value === null || value === undefined || typeof value === 'boolean') return value
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    if (typeof value === 'bigint') return value.toString()
    if (typeof value !== 'object') return PRIVATE_PHOTO_TELEMETRY_REDACTED
    if (seen.has(value)) return PRIVATE_PHOTO_TELEMETRY_REDACTED
    seen.add(value)
    // Bodies/blobs/views are opaque; replay/network collection is disabled separately.
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return PRIVATE_PHOTO_TELEMETRY_REDACTED
    const descriptors = Object.getOwnPropertyDescriptors(value)
    if (Array.isArray(value)) {
      const length = descriptors.length?.value
      if (!Number.isSafeInteger(length) || length < 0 || length > MAX_NODES) return PRIVATE_PHOTO_TELEMETRY_REDACTED
      const output: unknown[] = []
      for (let i = 0; i < length; i++) {
        const descriptor = descriptors[String(i)]
        output.push(descriptor && 'value' in descriptor ? copy(descriptor.value, depth + 1) : null)
      }
      return output
    }
    const output: Record<string, unknown> = Object.create(null)
    const names = Object.keys(descriptors)
    if (names.length > MAX_NODES) return PRIVATE_PHOTO_TELEMETRY_REDACTED
    for (const name of names) {
      const normalized = name.toLowerCase().replace(/[^a-z]/g, '')
      if (name === 'toJSON' || name === '__proto__' || name === 'constructor' || blockedKeys.has(normalized) || sensitiveText(name)) continue
      const descriptor = descriptors[name]
      if (!('value' in descriptor)) continue
      output[name] = copy(descriptor.value, depth + 1)
    }
    return output
  }
  try { return copy(input, 0) as T } catch { return null }
}

/** Binary replay snapshots cannot be reliably scrubbed: drop them rather than forwarding opaque payloads. */
export function photoTelemetryBeforeSend<T>(event: T): T | null {
  const safe = sanitizePhotoTelemetry(event)
  if (safe && typeof safe === 'object') {
    const kind = (safe as Record<string, unknown>).event
    if (kind === '$snapshot' || kind === '$recording_snapshot') return null
  }
  return safe
}
