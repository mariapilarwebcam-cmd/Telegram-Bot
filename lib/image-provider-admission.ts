// Server-only policy for NEW image generations. A1 deliberately has no route callers.
// A2 must authenticate and look up durable operations FIRST. Existing snapshots,
// replays, R2 recovery and delivery do not pass through these new-admission APIs.
import { createImageProvider } from '@/lib/image-provider-factory'
import { isCharacterImageDeliveryEnabled } from '@/lib/image-generation-profile'
import type { ServerCharacterImageIdentity } from '@/lib/image-generation-profile'
import type { ImageProviderId } from '@/lib/image-provider'
import type { ImageOperationOptions } from '@/lib/runware'

if (typeof window !== 'undefined') throw new Error('image_provider_admission_server_only')

type Selection = Awaited<ReturnType<typeof createImageProvider>>
export type NewImageGenerationAdmission = Readonly<{ providerId: ImageProviderId; modelId: string; referenceContract?: import('./runware-character-reference').TurboReferenceContract }>
type Context = Readonly<{ character?: ServerCharacterImageIdentity }>
type Evidence = { character?: ServerCharacterImageIdentity; signature: string; revalidating: boolean }
// Process-local proof, not an economic reservation or a serializable recovery token.
const issued = new WeakMap<NewImageGenerationAdmission, Evidence>()
const fail = (code: string): never => { throw new Error(code) }

function restricted(): boolean {
  const flag = process.env.IMAGE_PROVIDER_RESTRICTIVE_ADMISSION_ENABLED
  if (flag === undefined || flag === 'false') return false
  if (flag === 'true') return true
  return fail('image_provider_admission_configuration_invalid')
}
function characterCopy(context: Context): ServerCharacterImageIdentity | undefined {
  if (!context || typeof context !== 'object' || Array.isArray(context) ||
      Object.keys(context).some(k => k !== 'character')) return fail('image_provider_admission_input_invalid')
  if (context.character === undefined) return undefined
  const c = context.character
  if (!c || typeof c !== 'object' || Array.isArray(c) ||
      !['female', 'male'].includes(c.gender) || typeof c.archetype !== 'string' ||
      !/^[a-z][a-z0-9_]{0,79}$/.test(c.archetype)) return fail('image_provider_admission_input_invalid')
  return Object.freeze({ gender: c.gender, archetype: c.archetype })
}
function canonical(value: unknown): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => [k, canonical(v)]))
  return fail('image_provider_admission_configuration_invalid')
}
function signature(selected: Selection, character?: ServerCharacterImageIdentity): string {
  try {
    return JSON.stringify(canonical({ providerId: selected.providerId, modelId: selected.modelId,
      character: character ?? null, capabilities: selected.capabilities,
      ...(selected.provider.referenceContract?{referenceContract:selected.provider.referenceContract}:{}),
      identity: selected.identityProfile ?? { mode: 'reference' } }))
  } catch { return fail('image_provider_admission_configuration_invalid') }
}
function operationOptions(options?: ImageOperationOptions): ImageOperationOptions | undefined {
  if (options === undefined) return undefined
  try {
    if (!options || typeof options !== 'object' || Array.isArray(options) ||
        Reflect.ownKeys(options).some(k => k !== 'deadlineAt' && k !== 'signal')) {
      return fail('image_provider_admission_input_invalid')
    }
    const { deadlineAt, signal } = options
    if (deadlineAt !== undefined && (typeof deadlineAt !== 'number' || !Number.isFinite(deadlineAt))) {
      return fail('image_provider_admission_input_invalid')
    }
    if (signal !== undefined) {
      // Native brand check: duck-typed objects cannot impersonate an AbortSignal.
      const aborted = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted')!.get!
      aborted.call(signal)
    }
    // Snapshot options once; preserve the real signal and existing budget semantics.
    return Object.freeze({ deadlineAt, signal })
  } catch { return fail('image_provider_admission_input_invalid') }
}
async function configured(character?: ServerCharacterImageIdentity, options?: ImageOperationOptions): Promise<Selection> {
  options = operationOptions(options)
  let selected: Selection
  try {
    // Reuse real factory/profile/configuration validation; construction performs no HTTP.
    selected = await createImageProvider(options, character)
    if (!selected || !['runware', 'wiro'].includes(selected.providerId) ||
        typeof selected.modelId !== 'string' || !selected.modelId.trim() ||
        (selected.identityProfile && !isCharacterImageDeliveryEnabled(selected.identityProfile))) {
      return fail('image_provider_admission_configuration_invalid')
    }
  } catch { return fail('image_provider_admission_configuration_invalid') }
  // Re-read AFTER asynchronous construction: policy changes cannot be hidden by an await.
  if (restricted() && selected.providerId === 'wiro') return fail('image_provider_new_generation_denied')
  return selected
}

/** Provider readiness only. Existing commercial/storage gates and ownership remain mandatory. */
export async function prepareNewImageGenerationAdmission(context: Context = {}): Promise<NewImageGenerationAdmission> {
  restricted() // Reject ambiguous configuration before invoking the factory.
  const character = characterCopy(context)
  const selected = await configured(character)
  const admission = Object.freeze({ providerId: selected.providerId, modelId: selected.modelId, ...(selected.provider.referenceContract?{referenceContract:selected.provider.referenceContract}:{}) })
  issued.set(admission, { character, signature: signature(selected, character), revalidating: false })
  return admission
}

/** Call just before the external-start boundary; use THIS returned provider, not another factory call.
 * A2 still owns leases, fencing and provider-start persistence. This token never authorizes retry,
 * compensation or a new debit, and it cannot be restored from JSON after a process restart.
 */
export async function revalidateNewImageGenerationAdmission(
  admission: NewImageGenerationAdmission,
  options?: ImageOperationOptions,
): Promise<Readonly<Selection>> {
  const evidence = admission && typeof admission === 'object' ? issued.get(admission) : undefined
  if (!evidence) return fail('image_provider_admission_invalid')
  if (evidence.revalidating) return fail('image_provider_admission_in_use')
  // Claim synchronously before any await, including option accessors/factory work.
  evidence.revalidating = true
  try {
    restricted()
    const selected = await configured(evidence.character, options)
    if (signature(selected, evidence.character) !== evidence.signature) return fail('image_provider_admission_changed')
    const result = Object.freeze(selected)
    issued.delete(admission) // A successful check permanently consumes this process-local proof.
    return result
  } finally {
    // A failed local readiness check performs no external work and does not consume the proof.
    evidence.revalidating = false
  }
}
