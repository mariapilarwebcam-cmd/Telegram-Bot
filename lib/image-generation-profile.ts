// Backend composition only. Reference and LoRA identities come from server records.
// Pass identity from an ownership-verified server record, never an HTTP body.
// Environment and registry overrides are for trusted backend composition/tests.

import { identityInstruction,validatedPresentation,imageFaceRule } from '@/lib/character-image-composition'
import { CHARACTER_IMAGE_PROFILES, CHARACTER_IMAGE_DELIVERY, CHARACTER_IMAGE_AVAILABILITY, CHARACTER_IMAGE_KEYS } from '@/lib/character-image-profiles'
import type { CharacterImageDeliveryRegistry, CharacterImageAvailabilityRegistry } from '@/lib/character-image-profiles'
import type { CharacterImageIdentity } from '@/lib/image-provider'
import type {
  CharacterImageProfile,
  CharacterImageProfileRegistry,
} from '@/lib/character-image-profiles'

type Environment = Readonly<Record<string, string | undefined>>

export type ServerCharacterImageIdentity = Readonly<{
  gender: string
  archetype: string
}>

// Current reference identity revision. Bump when the visual catalog changes.
// Does not enable LoRA profiles or change pool eligibility.
export function resolveCharacterImageIdentity(
  character: ServerCharacterImageIdentity,
  referenceImageUrl: string
): CharacterImageIdentity {
  if (!record(character) ||
      (character.gender !== 'female' && character.gender !== 'male') ||
      typeof character.archetype !== 'string' ||
      !/^[a-z][a-z0-9_]{0,79}$/.test(character.archetype) ||
      typeof referenceImageUrl !== 'string' || !referenceImageUrl) {
    return fail('character_image_identity_invalid')
  }
  return Object.freeze({
    characterKey: `${character.gender}_${character.archetype}`,
    version: 1,
    referenceImageUrl,
    mode: 'reference',
  })
}

export type ImageGenerationProfileSelection =
  | Readonly<{
      mode: 'legacy'
      providerId: 'runware' | 'wiro'
      reason: 'disabled' | 'confirmed_lora_absent'
    }>
  | Readonly<{
      mode: 'identity_lora'
      providerId: 'runware'
      characterKey: string
      profile: CharacterImageProfile
    }>

export function isCharacterImageDeliveryEnabled(
  selection: ImageGenerationProfileSelection,
  permissions: CharacterImageDeliveryRegistry = CHARACTER_IMAGE_DELIVERY
): boolean {
  if (selection.mode !== 'identity_lora' || !record(permissions) ||
      !Object.prototype.hasOwnProperty.call(permissions, selection.characterKey)) return false
  const permission = permissions[selection.characterKey]
  return record(permission) && Object.prototype.hasOwnProperty.call(permission, 'deliveryEnabled') &&
    permission.deliveryEnabled === true
}

// Derived catalog, not a second hardcoded authorization list.
// Adding a registry entry still requires explicit environment authorization.
export const CHARACTER_IMAGE_PROFILE_ALLOWLIST: readonly string[] =
  Object.freeze(Object.keys(CHARACTER_IMAGE_PROFILES))

function fail(code: string): never {
  throw new Error(code)
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[]
): boolean {
  const keys = Reflect.ownKeys(value)
  return keys.length === expected.length &&
    keys.every(key => typeof key === 'string' && expected.includes(key)) &&
    expected.every(key => Object.prototype.hasOwnProperty.call(value, key))
}

function text(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maxLength &&
    value === value.trim() &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(value)
}

function integer(
  value: unknown,
  minimum: number,
  maximum: number
): value is number {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
}

function dimension(value: unknown): value is number {
  return integer(value, 128, 2048) && value % 16 === 0
}

export function validateCharacterImageProfile(value: unknown): CharacterImageProfile {
  if (!record(value) || !exactKeys(value, [
    'version',
    'architecture',
    'model',
    'identity',
    'steps',
    'CFGScale',
    'width',
    'height',
    'appearance',
  ])) {
    return fail('character_image_profile_invalid')
  }

  const identity = value.identity
  if (!record(identity) || !exactKeys(identity, [
    'model',
    'trigger',
    'weight',
  ])) {
    return fail('character_image_profile_invalid')
  }

  // Local Phase 1 policy: reviewed Turbo base, positive identity strength,
  // no style adapters, and CFG 1. These checks do not verify remote access.
  if (
    !integer(value.version, 1, Number.MAX_SAFE_INTEGER) ||
    value.architecture !== 'z_image_turbo' ||
    value.model !== 'runware:z-image@turbo' ||
    !text(identity.model, 200) ||
    !/^[a-zA-Z0-9_-]+:[a-zA-Z0-9_.-]+@[a-zA-Z0-9_.-]+$/.test(identity.model) ||
    !text(identity.trigger, 200) ||
    typeof identity.weight !== 'number' ||
    !Number.isFinite(identity.weight) ||
    identity.weight <= 0 ||
    identity.weight > 2 ||
    !integer(value.steps, 1, 50) ||
    value.CFGScale !== 1 ||
    !dimension(value.width) ||
    !dimension(value.height) ||
    !text(value.appearance, 1000)
  ) {
    return fail('character_image_profile_invalid')
  }

  return Object.freeze({
    version: value.version,
    architecture: value.architecture,
    model: value.model,
    identity: Object.freeze({
      model: identity.model,
      trigger: identity.trigger,
      weight: identity.weight,
    }),
    steps: value.steps,
    CFGScale: value.CFGScale,
    width: value.width,
    height: value.height,
    appearance: value.appearance,
  })
}

export function resolveImageGenerationProfile(
  character: ServerCharacterImageIdentity,
  options: Readonly<{
    env?: Environment
    profiles?: CharacterImageProfileRegistry
    availability?: CharacterImageAvailabilityRegistry
    delivery?: CharacterImageDeliveryRegistry
  }> = {}
): ImageGenerationProfileSelection {
  const env = options.env ?? process.env
  const providerId = env.IMAGE_PROVIDER?.trim() ?? 'runware'

  if (providerId !== 'runware' && providerId !== 'wiro') {
    return fail('image_provider_invalid')
  }

  const enabled = env.CHARACTER_IMAGE_PROFILES_ENABLED?.trim()
  if (enabled === undefined || enabled === 'false') {
    if (providerId === 'runware') return fail('runware_turbo_profile_required')
    return Object.freeze({
      mode: 'legacy',
      providerId,
      reason: 'disabled',
    })
  }

  if (enabled !== 'true') return fail('character_image_profiles_flag_invalid')
  if (!record(character) || (character.gender !== 'female' && character.gender !== 'male') ||
      typeof character.archetype !== 'string' || !/^[a-z][a-z0-9_]{0,79}$/.test(character.archetype)) {
    return fail('character_image_identity_invalid')
  }
  const characterKey = character.gender + '_' + character.archetype
  if (!CHARACTER_IMAGE_KEYS.includes(characterKey)) return fail('character_image_identity_invalid')
  const profiles = options.profiles === undefined ? CHARACTER_IMAGE_PROFILES : options.profiles
  const availability = options.availability === undefined ? CHARACTER_IMAGE_AVAILABILITY : options.availability
  if (!record(availability) || !Object.prototype.hasOwnProperty.call(availability, characterKey) ||
      !record(availability[characterKey]) ||
      !Object.prototype.hasOwnProperty.call(availability[characterKey], 'state')) {
    return fail('character_image_availability_unverified')
  }
  const state = availability[characterKey]!.state
  if (state === 'confirmed_absent') {
    if (!record(profiles) || Object.prototype.hasOwnProperty.call(profiles, characterKey)) {
      return fail('character_image_availability_conflict')
    }
    return Object.freeze({mode:'legacy', providerId:'wiro', reason:'confirmed_lora_absent'})
  }
  if (state !== 'available') return fail('character_image_availability_unverified')
  if (!record(profiles) || !Object.prototype.hasOwnProperty.call(profiles, characterKey)) {
    return fail('character_image_profile_missing')
  }
  // Reject incompatibility or missing configuration; never translate uncertainty into Wiro.
  const profile = validateCharacterImageProfile(profiles[characterKey])
  const allowed = (env.CHARACTER_IMAGE_PROFILE_ALLOWLIST?.trim() || '')
    .split(',').map(key => key.trim()).filter(Boolean)
  const selection = Object.freeze({mode:'identity_lora' as const, providerId:'runware' as const, characterKey, profile})
  if (!allowed.includes(characterKey) ||
      !isCharacterImageDeliveryEnabled(selection, (options.delivery === undefined ? CHARACTER_IMAGE_DELIVERY : options.delivery))) {
    return fail('character_image_profile_not_authorized')
  }
  return selection
}

// Compose once in the route, before prompt_used is assigned. Never in transport.
export function composeCharacterImagePrompt(scene: string, profile: CharacterImageProfile): string {
  // Remove duplicate literal activation words (e.g. a repeated scene hint).
  const trigger = profile.identity.trigger
  const escaped = trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const withoutTrigger = scene.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '').trim()
  return [trigger, identityInstruction('unspecified'), ...Object.values(validatedPresentation(withoutTrigger)), /fully dressed/i.test(scene)?'fully dressed in conventional opaque clothing':'', /face (?:NOT visible|hidden)/i.test(scene)?imageFaceRule(1):/face partially visible/i.test(scene)?imageFaceRule(3):''].filter(Boolean).join(', ')
}