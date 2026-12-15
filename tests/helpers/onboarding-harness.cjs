const fs=require('node:fs'),path=require('node:path')
const base=require('./photo-rights-harness.cjs')
const root=path.resolve(__dirname,'../..')
const columns=fs.readFileSync(path.join(root,'lib/db-queries.ts'),'utf8').match(/export const USER_COLS = \x60([\s\S]*?)\x60/)[1]
const styleLoad=require('./narrative-memory-harness.cjs').loader()
function load(db,launch=false){
 const core=styleLoad('lib/onboarding-state.ts')
 const style=styleLoad('lib/conversation-style.ts')
 const loader=require('./narrative-memory-harness.cjs').loader({'./db-queries':{USER_COLS:columns},
  './conversation-style':launch?style:{...style,NATURAL_CONVERSATION_ENABLED:true}})
 return {db,state:core,...loader('lib/onboarding.ts')}
}
function fixture(t,launch=false){
 const h=base.room(t)
 h.native.exec("ALTER TABLE users ADD COLUMN conversation_style TEXT; ALTER TABLE conversation_history ADD COLUMN display_bubbles_json TEXT")
 h.native.exec(fs.readFileSync(path.join(root,'migrations/037_linguistic_preferences.sql'),'utf8'))
 return {...h,...load(h.db,launch)}
}
module.exports={fixture,load,base}
