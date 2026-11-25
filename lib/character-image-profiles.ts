// Backend-only model identifiers from the owner-authorized original catalog.
// Registration never enables delivery. No remote compatibility or individual training certificate is asserted.
import { ARCHETYPES_FEMALE, ARCHETYPES_MALE, CHARACTER_FACES } from '@/lib/constants'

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


export type CharacterImageDeliveryRegistry = Readonly<Record<string, Readonly<{deliveryEnabled:boolean}> | undefined>>
export type CharacterImageAvailabilityRegistry = Readonly<Record<string, Readonly<{
  state: 'available' | 'confirmed_absent' | 'unknown'
}> | undefined>>

export const CHARACTER_IMAGE_CATALOG_PROVENANCE = Object.freeze({
  source: 'loras_runware.json',
  sha256: 'a3e17da8880ed7156a1b2a6863c26eee81d0077ddee75a4f5a1007978720854a',
  records: 73, identities: 72, styles: 1,
  architectureBasis: 'owner_and_training_agent_project_confirmation',
  trainingModel: 'Tongyi-MAI/Z-Image-Turbo', trainingArchitecture: 'zimage',
  runwareArchitecture: 'z_image_turbo', inferenceModel: 'runware:z-image@turbo',
  type: 'LoRA', format: 'safetensors', trainingAdapter: 'ostris/zimage_turbo_training_adapter',
  individualValidation: 'pending', remoteCompatibilityCertified: false,
  surfCorrespondenceBasis: 'owner_and_training_agent_confirmation',
  surfTraining: 'female_surfer_f_dual1500_b2_v1',
  surfEvidence: 'modal_runware_10_loras_corregido.py',
})

// Exact AIR/trigger values. Descriptive-name aliases were reviewed and confirmed by the owner.
export const CHARACTER_IMAGE_CATALOG = Object.freeze({
  female_actor: Object.freeze({ sourceName: "female_actor", air: "taboorealm:935008@1", trigger: "factrchar" }),
  female_best_friends_gf: Object.freeze({ sourceName: "Female Best Friends GF - 1500", air: "taboorealm:100@1001", trigger: "fbgfchar" }),
  female_best_friends_sister: Object.freeze({ sourceName: "female_best_friends_sister", air: "taboorealm:935009@1", trigger: "fbfschar" }),
  female_boss: Object.freeze({ sourceName: "female_boss", air: "taboorealm:935010@1", trigger: "fbosschar" }),
  female_chef: Object.freeze({ sourceName: "female_chef", air: "taboorealm:925001@1", trigger: "fchefchar" }),
  female_cyborg_assassin: Object.freeze({ sourceName: "female_cyborg_assassin", air: "taboorealm:925002@1", trigger: "fcyachar" }),
  female_doctor: Object.freeze({ sourceName: "female_doctor", air: "taboorealm:925003@1", trigger: "fdocchar" }),
  female_elf: Object.freeze({ sourceName: "female_elf", air: "taboorealm:925004@1", trigger: "felfchar" }),
  female_fallen_angel: Object.freeze({ sourceName: "female_fallen_angel", air: "taboorealm:925005@1", trigger: "ffachar" }),
  female_foot_fetish_girl: Object.freeze({ sourceName: "female_foot_fetish_girl", air: "taboorealm:925006@1", trigger: "fffgchar" }),
  female_goth_dom: Object.freeze({ sourceName: "female_goth_dom", air: "taboorealm:925007@1", trigger: "fgdchar" }),
  female_hairdresser: Object.freeze({ sourceName: "female_hairdresser", air: "taboorealm:925008@1", trigger: "fhdrchar" }),
  female_kitsune: Object.freeze({ sourceName: "female_kitsune", air: "taboorealm:925009@1", trigger: "fkitchar" }),
  female_maid: Object.freeze({ sourceName: "female_maid", air: "taboorealm:925010@1", trigger: "fmaidchar" }),
  female_model: Object.freeze({ sourceName: "female_model", air: "taboorealm:925011@1", trigger: "fmodchar" }),
  female_model_student: Object.freeze({ sourceName: "female_model_student", air: "taboorealm:980010@1", trigger: "fmstchar" }),
  female_musician: Object.freeze({ sourceName: "female_musician", air: "taboorealm:925012@1", trigger: "fmuscchar" }),
  female_neighbor: Object.freeze({ sourceName: "female_neighbor", air: "taboorealm:980011@1", trigger: "fneichar" }),
  female_nun_fantasy: Object.freeze({ sourceName: "female_nun_fantasy", air: "taboorealm:925013@1", trigger: "fnunchar" }),
  female_nurse: Object.freeze({ sourceName: "Enfermera - Z Image Turbo - 1500 pasos", air: "taboorealm:915005@1", trigger: "female_nurse" }),
  female_psycho: Object.freeze({ sourceName: "female_psycho", air: "taboorealm:935001@1", trigger: "fpsychchar" }),
  female_schoolmate: Object.freeze({ sourceName: "female_schoolmate", air: "taboorealm:935002@1", trigger: "fschmchar" }),
  female_secretary: Object.freeze({ sourceName: "Secretaria - Z Image Turbo - 1500 pasos", air: "taboorealm:915001@1", trigger: "female_secretary" }),
  female_singer: Object.freeze({ sourceName: "Cantante - Z Image Turbo - 1500 pasos", air: "taboorealm:915002@1", trigger: "female_singer" }),
  female_stepmom: Object.freeze({ sourceName: "female_stepmom", air: "taboorealm:935003@1", trigger: "fstmchar" }),
  female_stepsister: Object.freeze({ sourceName: "female_stepsister", air: "taboorealm:935004@1", trigger: "fstschchar" }),
  female_succubus: Object.freeze({ sourceName: "Sucubo - Z Image Turbo - 1500 pasos", air: "taboorealm:915007@1", trigger: "fsuccchar" }),
  female_surfer_f: Object.freeze({ sourceName: "Surfista - Z Image Turbo - 1500 pasos", air: "taboorealm:915008@1", trigger: "fsurfchar" }),
  female_teacher: Object.freeze({ sourceName: "Profesora - Z Image Turbo - 1500 pasos", air: "taboorealm:915006@1", trigger: "fteachchar" }),
  female_trainer: Object.freeze({ sourceName: "female_trainer", air: "taboorealm:980001@1", trigger: "female_trainer" }),
  female_tsundere: Object.freeze({ sourceName: "female_tsundere", air: "taboorealm:935005@1", trigger: "ftsunchar" }),
  female_vampire_lady: Object.freeze({ sourceName: "female_vampire_lady", air: "taboorealm:970001@1", trigger: "vylmora" }),
  female_werewolf_f: Object.freeze({ sourceName: "female_werewolf_f", air: "taboorealm:970002@1", trigger: "wlvaryn" }),
  female_witch: Object.freeze({ sourceName: "female_witch", air: "taboorealm:970003@1", trigger: "viorvex" }),
  female_yandere: Object.freeze({ sourceName: "female_yandere", air: "taboorealm:970004@1", trigger: "ynravi" }),
  female_yoga_instructor: Object.freeze({ sourceName: "female_yoga_instructor", air: "taboorealm:970005@1", trigger: "yogavya" }),
  male_actor: Object.freeze({ sourceName: "male_actor", air: "taboorealm:970006@1", trigger: "actriven" }),
  male_angel_m: Object.freeze({ sourceName: "male_angel_m", air: "taboorealm:970007@1", trigger: "aelvorn" }),
  male_artist: Object.freeze({ sourceName: "male_artist", air: "taboorealm:970008@1", trigger: "artvian" }),
  male_barber: Object.freeze({ sourceName: "male_barber", air: "taboorealm:980009@1", trigger: "mbarberchar" }),
  male_basketball_player: Object.freeze({ sourceName: "male_basketball_player", air: "taboorealm:970009@1", trigger: "male_basketball_player" }),
  male_best_friends_bf: Object.freeze({ sourceName: "male_best_friends_bf", air: "taboorealm:970010@1", trigger: "male_best_friends_bf" }),
  male_best_friends_brother: Object.freeze({ sourceName: "male_best_friends_brother", air: "taboorealm:970011@1", trigger: "male_best_friends_brother" }),
  male_bodyguard: Object.freeze({ sourceName: "male_bodyguard", air: "taboorealm:970012@1", trigger: "male_bodyguard" }),
  male_boss: Object.freeze({ sourceName: "male_boss", air: "taboorealm:970013@1", trigger: "male_boss" }),
  male_ceo: Object.freeze({ sourceName: "male_ceo", air: "taboorealm:970014@1", trigger: "male_ceo" }),
  male_chef: Object.freeze({ sourceName: "male_chef", air: "taboorealm:935006@1", trigger: "mchefchar" }),
  male_childhood_friend: Object.freeze({ sourceName: "male_childhood_friend", air: "taboorealm:970015@1", trigger: "male_childhood_friend" }),
  male_dark_hunter: Object.freeze({ sourceName: "male_dark_hunter", air: "taboorealm:970016@1", trigger: "male_dark_hunter" }),
  male_demon_lord: Object.freeze({ sourceName: "male_demon_lord", air: "taboorealm:970017@1", trigger: "male_demon_lord" }),
  male_doctor: Object.freeze({ sourceName: "male_doctor", air: "taboorealm:970018@1", trigger: "male_doctor" }),
  male_dragon_lord: Object.freeze({ sourceName: "male_dragon_lord", air: "taboorealm:970019@1", trigger: "male_dragon_lord" }),
  male_elf_prince: Object.freeze({ sourceName: "male_elf_prince", air: "taboorealm:970020@1", trigger: "male_elf_prince" }),
  male_firefighter: Object.freeze({ sourceName: "male_firefighter", air: "taboorealm:935007@1", trigger: "mfirechar" }),
  male_incubus_lord: Object.freeze({ sourceName: "male_incubus_lord", air: "taboorealm:980007@1", trigger: "male_incubus_lord" }),
  male_knight: Object.freeze({ sourceName: "Caballero - Z Image Turbo - 1500 pasos", air: "taboorealm:915003@1", trigger: "male_knight" }),
  male_mma_fighter: Object.freeze({ sourceName: "Luchador MMA - Z Image Turbo - 1500 pasos", air: "taboorealm:915009@1", trigger: "mmmafighterchar" }),
  male_musician: Object.freeze({ sourceName: "Musico - Z Image Turbo - 1500 pasos", air: "taboorealm:915004@1", trigger: "male_musician" }),
  male_neighbor: Object.freeze({ sourceName: "male_neighbor", air: "taboorealm:980006@1", trigger: "male_neighbor" }),
  male_oni_male: Object.freeze({ sourceName: "male_oni_male", air: "taboorealm:980008@1", trigger: "male_oni_male" }),
  male_psycho: Object.freeze({ sourceName: "male_psycho", air: "taboorealm:980002@1", trigger: "male_psycho" }),
  male_rapper: Object.freeze({ sourceName: "Rapero - Z Image Turbo - 1500 pasos", air: "taboorealm:915010@1", trigger: "mrapperchar" }),
  male_schoolmate: Object.freeze({ sourceName: "male_schoolmate", air: "taboorealm:980003@1", trigger: "male_schoolmate" }),
  male_stepbrother: Object.freeze({ sourceName: "male_stepbrother", air: "taboorealm:980004@1", trigger: "male_stepbrother" }),
  male_stepdad: Object.freeze({ sourceName: "male_stepdad", air: "taboorealm:980005@1", trigger: "male_stepdad" }),
  male_surfer_m: Object.freeze({ sourceName: "male_surfer_m", air: "taboorealm:925014@1", trigger: "male_surfer_m" }),
  male_tattoo_artist: Object.freeze({ sourceName: "male_tattoo_artist", air: "taboorealm:925015@1", trigger: "male_tattoo_artist" }),
  male_teacher: Object.freeze({ sourceName: "male_teacher", air: "taboorealm:925016@1", trigger: "male_teacher" }),
  male_trainer: Object.freeze({ sourceName: "male_trainer", air: "taboorealm:925017@1", trigger: "male_trainer" }),
  male_vampire_lord: Object.freeze({ sourceName: "male_vampire_lord", air: "taboorealm:925018@1", trigger: "male_vampire_lord" }),
  male_werewolf_m: Object.freeze({ sourceName: "male_werewolf_m", air: "taboorealm:925019@1", trigger: "male_werewolf_m" }),
  male_writer: Object.freeze({ sourceName: "male_writer", air: "taboorealm:925020@1", trigger: "male_writer" }),
})

// Style is historical metadata only: never part of an identity profile or generation payload.
export const CHARACTER_IMAGE_STYLES = Object.freeze({
  elusarcaAnimeStyle: Object.freeze({
    name: 'Elusarca Anime Style', air: 'taboorealm:10011@1', trigger: 'Elusarca', enabled: false,
  }),
})

export const CHARACTER_IMAGE_KEYS: readonly string[] = Object.freeze([
  ...Object.keys(ARCHETYPES_FEMALE.es).map(key => 'female_' + key),
  ...Object.keys(ARCHETYPES_MALE.es).map(key => 'male_' + key),
])

// Original pilot stays byte-for-value compatible with its historical snapshots.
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

const catalog: Readonly<Record<string, Readonly<{sourceName:string;air:string;trigger:string}> | undefined>> = CHARACTER_IMAGE_CATALOG
export const CHARACTER_IMAGE_PROFILES: CharacterImageProfileRegistry = Object.freeze(
  Object.fromEntries(CHARACTER_IMAGE_KEYS.map(key => {
    const entry = catalog[key]
    if (!entry || !CHARACTER_FACES[key]) throw new Error('character_image_catalog_invalid')
    const profile: CharacterImageProfile = key === 'female_best_friends_gf' ? femaleBestFriendsGf : Object.freeze({
      version: 1, architecture: 'z_image_turbo', model: 'runware:z-image@turbo',
      identity: Object.freeze({model:entry.air, trigger:entry.trigger, weight:1.0}),
      steps:8, CFGScale:1, width:768, height:1024,
      appearance:CHARACTER_FACES[key],
    })
    return [key, profile]
  }))
)

// 'available' records the owner's catalog declaration, not a live Runware probe.
// Only explicit confirmed_absent metadata may select Wiro; missing information is not absence.
export const CHARACTER_IMAGE_AVAILABILITY: CharacterImageAvailabilityRegistry = Object.freeze(
  Object.fromEntries(CHARACTER_IMAGE_KEYS.map(key => [key, Object.freeze({state:'available' as const})]))
)

// Delivery permissions remain separate from catalog presence, architecture and availability.
export const CHARACTER_IMAGE_DELIVERY: CharacterImageDeliveryRegistry = Object.freeze(
  Object.fromEntries(CHARACTER_IMAGE_KEYS.map(key => [key, Object.freeze({deliveryEnabled:false})]))
)
