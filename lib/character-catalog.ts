import { ARCHETYPES_FEMALE, ARCHETYPES_MALE } from './constants'

// Exact catalog pair; never apply this NEW-activity guard to historical reads,
// acquired rights, replay, reconciliation or in-flight finalization.
export function isOfficialCharacter(gender: unknown, archetype: unknown): boolean {
  if (typeof archetype !== 'string') return false
  const catalog = gender === 'female' ? ARCHETYPES_FEMALE.es
    : gender === 'male' ? ARCHETYPES_MALE.es : null
  return catalog !== null && Object.prototype.hasOwnProperty.call(catalog, archetype)
}
