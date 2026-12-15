export type ConversationStyle = 'natural' | 'immersive'

// One launch policy for both the public selectors and new server admissions.
export const NATURAL_CONVERSATION_ENABLED = false

export function isConversationStyle(value: unknown): value is ConversationStyle {
  return value === 'natural' || value === 'immersive'
}

export function effectiveConversationStyle(value: unknown): ConversationStyle {
  return !NATURAL_CONVERSATION_ENABLED || value === 'immersive' ? 'immersive' : 'natural'
}
