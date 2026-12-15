// Economic route units have empty server history and no consented memory.
// Execute the real context/policy composer; integration suites validate real SQL and ownership.
const {loader,dualModeStyle}=require('./narrative-memory-harness.cjs')
const actual=loader({'./conversation-style':dualModeStyle,'./narrative-memory':{readMemory:async()=>null,filterRecentMemory:(_state,rows)=>rows},'./relationship-context':{readRelationship:async()=>null,sharedRelationshipPrompt:()=>''}})('lib/multimedia-context.ts')
const empty={async execute(q){if(!q.sql.startsWith('SELECT h.id,h.role,h.content FROM conversation_history'))throw Error('Unexpected economic-unit context SQL');return {rows:[]}}}
module.exports={loadMultimediaConversation:(db,...args)=>actual.loadMultimediaConversation(db??empty,...args)}
