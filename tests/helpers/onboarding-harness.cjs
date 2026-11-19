const fs=require('node:fs'),path=require('node:path')
const base=require('./photo-rights-harness.cjs')
const columns=fs.readFileSync(path.resolve(__dirname,'../../lib/db-queries.ts'),'utf8').match(/export const USER_COLS = \x60([\s\S]*?)\x60/)[1]
function load(db){const state=base.compile('lib/onboarding-state.ts');const core=base.compile('lib/onboarding.ts',{'./onboarding-state':state,'./db-queries':{USER_COLS:columns}});return {db,state,...core}}
function fixture(t){const h=base.room(t);return {...h,...load(h.db)}}
module.exports={fixture,load,base}
