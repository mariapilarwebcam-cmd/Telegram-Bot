'use strict'
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),base=require('./multimedia-existing-fixture.cjs')
async function run(file,scope){
 const h=base.load(file),exports={}
 const code=ts.transpileModule(fs.readFileSync(path.join(base.root,'lib/image-commercial-events.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 vm.runInNewContext(code,{exports,require(id){if(id==='@/lib/commercial-events')return h.commerce;throw Error('Unexpected import '+id)}},{filename:'image-commercial-events.ts'})
 return exports.repairImageCommercialEvents(h.db,scope)
}
if(require.main===module)run(process.argv[2],JSON.parse(process.argv[3])).then(state=>{process.stdout.write(state);if(state!=='ready')process.exitCode=1},()=>{process.exitCode=1})
module.exports={run}
