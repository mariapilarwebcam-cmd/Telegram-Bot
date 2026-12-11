export type ConversationStyle = 'natural' | 'immersive'

export function isConversationStyle(value: unknown): value is ConversationStyle {
  return value === 'natural' || value === 'immersive'
}

export function effectiveConversationStyle(value: unknown): ConversationStyle {
  return value === 'immersive' ? 'immersive' : 'natural'
}
