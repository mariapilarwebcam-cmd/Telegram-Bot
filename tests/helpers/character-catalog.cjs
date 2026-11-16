// Real catalog helper compiled from repository sources, with no environment files.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const root=path.resolve(__dirname,'../..'),cache=new Map()
function load(file){
 if(cache.has(file))return cache.get(file)
 const exports={}
 const source=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
 vm.runInNewContext(source,{exports,process:{env:{}},require:id=>{
  if(id==='./constants')return load('lib/constants.ts')
  if(id==='./levels')return load('lib/levels.ts')
  throw Error('Unexpected catalog dependency '+id)
 }})
 cache.set(file,exports);return exports
}
module.exports={...load('lib/character-catalog.ts'),constants:load('lib/constants.ts')}
