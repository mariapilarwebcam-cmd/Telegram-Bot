const fs=require('fs'),path=require('path'),vm=require('vm'),ts=require('typescript'),exportsObject={}
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../../lib/character-personalities.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exportsObject,Error,require(){throw Error('Personality module must remain pure')}})
module.exports=exportsObject
