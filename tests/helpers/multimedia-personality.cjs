const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),exportsObject={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../../lib/multimedia-personality.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exportsObject,Error,require(id){if(id==='@/lib/character-personalities')return require('./character-personalities.cjs');throw Error('Unexpected multimedia personality dependency '+id)}});
module.exports=exportsObject;
