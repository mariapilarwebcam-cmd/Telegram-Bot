const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
function ai(fetcher){
 const exports={},seen=[]
 const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/ai.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS}}).outputText
 vm.runInNewContext(code,{exports,process:{env:{}},console:{log(){},warn(){},error(){}},fetch:fetcher,
   AbortSignal:{timeout:ms=>{seen.push(ms);return AbortSignal.timeout(15)}},
   require:id=>{if(id==='./chat-auxiliary-protocol')return require('./helpers/narrative-memory-harness.cjs').loader()('lib/chat-auxiliary-protocol.ts');if(id==='./narrative-memory-protocol')return require('./helpers/narrative-memory-harness.cjs').loader()('lib/narrative-memory-protocol.ts');if(id==='./content-policy')return require('./helpers/content-policy.cjs');if(id==='./levels')return {};if(['./audio-render-policy','./audio-preparation-protocol','./audio-voice-contract-v3','./chat-resource-policy','./chat-text-usage','./chat-auxiliary-protocol','./content-policy'].includes(id))return require('./helpers/content-policy.cjs').loadPresentationModule('lib/'+id.slice(2)+'.ts');throw Error('Unexpected import '+id)}})
 return {...exports,seen}
}
test('durable chat uses one bounded provider attempt and classifies uncertain outcomes',async()=>{
 for(const failure of ['network',500,200]){
  let calls=0
  const lib=ai(async()=>{calls++;if(failure==='network')throw Error('lost answer');return Response.json(failure===200?{choices:[]}: {},{status:failure})})
  await assert.rejects(lib.generateChatResponse([{role:'user',content:'hi'}],'prompt'),e=>e.definiteNoResult===false)
  assert.equal(calls,1);assert.deepEqual(lib.seen,[25000])
 }
})
test('explicit provider rejection has no result, no model fallback; success remains reusable',async()=>{
 let calls=0;const bad=ai(async()=>{calls++;return Response.json({}, {status:401})})
 await assert.rejects(bad.generateChatResponse([],'prompt'),e=>e.definiteNoResult===true);assert.equal(calls,1)
 const ok=ai(async()=>Response.json({choices:[{message:{content:'answer'},finish_reason:'stop'}]}))
 assert.equal(await ok.generateChatResponse([],'prompt'),'answer')
})
test('provider timeout is uncertain and does not invoke another model',async()=>{
 let calls=0
 const lib=ai(async(_url,init)=>{calls++;return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error('timed out')),{once:true}))})
 const keepAlive=setTimeout(()=>{},1000)
 try{await assert.rejects(lib.generateChatResponse([],'prompt'),e=>e.definiteNoResult===false)}finally{clearTimeout(keepAlive)}
 assert.equal(calls,1)
})
test('legacy generator keeps its existing fallback contract for unrelated flows',async()=>{
 let calls=0;const lib=ai(async()=>{calls++;return calls===1?Response.json({}, {status:401}):Response.json({choices:[{message:{content:'legacy answer'},finish_reason:'stop'}]})})
 assert.equal(await lib.generateAIResponse([],'prompt'),'legacy answer');assert.equal(calls,2)
})
