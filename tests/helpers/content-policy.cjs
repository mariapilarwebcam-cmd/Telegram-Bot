// Real pure presentation modules. No environment files, providers or application services.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const root=path.resolve(__dirname,'../..'),cache=new Map()
function load(file){
 if(!['lib/content-policy.ts','lib/levels.ts','lib/ai.ts','lib/dialogue-format.ts','lib/chat-history-presentation.ts','lib/immersive-progression.ts','lib/narrative-memory-policy.ts','lib/chat-evidence.ts','lib/narrative-memory-protocol.ts','lib/chat-auxiliary-protocol.ts','lib/commercial-signals.ts','lib/chat-resource-policy.ts','lib/chat-text-usage.ts','lib/narrative-learning-protocol.ts','lib/relationship-context-protocol.ts','lib/audio-render-policy.ts','lib/audio-preparation-protocol.ts','lib/audio-voice-catalog.ts','lib/visual-context-protocol.ts','lib/audio-launch-catalog.ts','lib/audio-voice-contract-v3.ts','lib/audio-wave-metrics.ts'].includes(file))throw Error('Forbidden presentation module '+file)
 if(cache.has(file))return cache.get(file)
 const exports={};cache.set(file,exports)
 const source=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 vm.runInNewContext(source,{exports,Error,TextEncoder,AbortSignal,process:{env:{}},console:{log(){},warn(){},error(){}},
  fetch(){throw Error('Network forbidden')},require(id){return load(path.posix.normalize(path.posix.join(path.posix.dirname(file),id+'.ts')))}})
 return exports
}
module.exports={...load('lib/content-policy.ts'),loadPresentationModule:load}
