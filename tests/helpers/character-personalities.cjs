const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')
const ts=require('typescript')

function load(file, dependencies={}) {
  const exports={}
  const source=fs.readFileSync(path.join(__dirname,'../../lib',file+'.ts'),'utf8')
  const compiled=ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }}).outputText
  vm.runInNewContext(compiled,{exports,Error,require(id){
    if(!Object.hasOwn(dependencies,id))throw Error('Unexpected personality dependency '+id)
    return dependencies[id]
  }})
  return exports
}

module.exports=load('character-personalities',{'./chat-digital-profiles':load('chat-digital-profiles')})
