import type {SQL} from './narrative-memory'
import {createHash} from 'node:crypto'
import {ddlHash,RECOVERY_DDL} from './operational-recovery-schema'

const MEMORY_SHA256='cafc9833300b5e2ab1dfef0ad27730c409d6ec4903e959dd271694ef88955b55'
const TABLE_SHA256='14d62e6538a3fff09671b3af0417f1e338d0d07890656d688a3bf39f36ec57e3'
const REFUND_SHA256='442dd85efdb776e577f356e8cd7b348bb75472f123d822b8e91bc66ef334ec9e'
const PRESENTATION_TABLE_SHA256='a096652c492ba32f11f93be128acd39320794a8c23ecfce4696b5ec34a495d48'
const PRESENTATION_TRIGGER_SHA256='bb4207f2d33e51f6aef36ddd1a87dd3007ec471789eb3ce27af3c5c63717b737'
const normalizeSql=(value:unknown)=>String(value??'').replace(/\s+/g,' ').trim().replace(/;$/,'').toLowerCase()
const sqlDigest=(value:unknown)=>createHash('sha256').update(normalizeSql(value)).digest('hex')


// The unified path is selected only by the complete, reviewed 043 shape.
export async function conversationProjectionInstalled(db: SQL) {
  const rows = await db.execute({
    sql: "SELECT type,name,sql FROM sqlite_schema WHERE name IN('narrative_memories','conversation_projection_admissions','conversation_projection_refund','chat_turn_presentations','chat_canonical_dialogue_immutable','recovery_jobs')",
    args: [],
  })
  const memory=rows.rows.find((row:any)=>row.type==='table'&&row.name==='narrative_memories')
  const table=rows.rows.find((row:any)=>row.type==='table'&&row.name==='conversation_projection_admissions')
  const refund=rows.rows.find((row:any)=>row.type==='trigger'&&row.name==='conversation_projection_refund')
  const presentation=rows.rows.find((row:any)=>row.type==='table'&&row.name==='chat_turn_presentations')
  const immutable=rows.rows.find((row:any)=>row.type==='trigger'&&row.name==='chat_canonical_dialogue_immutable')
  if(!memory||sqlDigest(memory.sql)!==MEMORY_SHA256){
   if(!table&&!refund&&!/\bconversation_json\b/.test(memory?.sql??''))return false
   throw Error('conversation_projection_schema_invalid')
  }
  const recovery=rows.rows.find((row:any)=>row.type==='table'&&row.name==='recovery_jobs')
  if (!recovery||ddlHash(recovery.sql)!==RECOVERY_DDL.recovery_jobs.hash||rows.rows.length!==6||!table||!refund||!presentation||!immutable
    ||sqlDigest(table.sql)!==TABLE_SHA256||sqlDigest(refund.sql)!==REFUND_SHA256
    ||sqlDigest(presentation.sql)!==PRESENTATION_TABLE_SHA256||sqlDigest(immutable.sql)!==PRESENTATION_TRIGGER_SHA256) {
   throw Error('conversation_projection_schema_invalid')
  }
  return true
}
