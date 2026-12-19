import type {SQL} from './narrative-memory'

export async function conversationProjectionInstalled(db: SQL) {
  const result = await db.execute({
    sql: "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='conversation_projections'",
    args: [],
  })
  return result.rows.length === 1
}
