// Pilot confirmed by the owner from Runware tests on November 9, 2026.
// Checkpoint: 1500 training steps, not inference steps.
// Requires backend flag AND environment allowlist; both disabled by default.
// Never accept profiles or model selection from an HTTP payload.

export type CharacterImageProfile = Readonly<{
  version: number
  architecture: 'z_image_turbo'
  model: 'runware:z-image@turbo'
  identity: Readonly<{
    model: string
    trigger: string
    weight: number
  }>
  steps: number
  CFGScale: number
  width: number
  height: number
  appearance: string
}>

export type CharacterImageProfileRegistry = Readonly<
  Record<string, CharacterImageProfile | undefined>
>

// Registration and delivery are independent owner authorizations.
export type CharacterImageDeliveryRegistry = Readonly<Record<string, Readonly<{
  deliveryEnabled: boolean
}> | undefined>>
export const CHARACTER_IMAGE_DELIVERY: CharacterImageDeliveryRegistry = Object.freeze({
  female_best_friends_gf: Object.freeze({ deliveryEnabled: false }),
})

const femaleBestFriendsGf: CharacterImageProfile = Object.freeze({
  version: 1,
  architecture: 'z_image_turbo',
  model: 'runware:z-image@turbo',
  identity: Object.freeze({
    model: 'taboorealm:100@1001',
    trigger: 'fbgfchar',
    weight: 1.0,
  }),
  steps: 8,
  CFGScale: 1,
  width: 768,
  height: 1024,
  appearance: [
    'adult anime woman',
    'long voluminous wavy dark brown hair',
    'warm brown eyes',
    'soft feminine facial features',
    'curvy natural body proportions',
  ].join(', '),
})

export const CHARACTER_IMAGE_PROFILES: CharacterImageProfileRegistry =
  Object.freeze({
    female_best_friends_gf: femaleBestFriendsGf,
  })