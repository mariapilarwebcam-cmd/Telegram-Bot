const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const primary='deepseek/deepseek-v4-flash-0731'
const secondary='deepseek/deepseek-v4.1-flash-1017'
const noEndpoint=()=>Response.json({error:{code:404,message:'No endpoints found that support the requested parameters.'}}, {status:404})
const answer=(model)=>Response.json({model,provider:'LocalStub',choices:[{message:{content:'answer'},finish_reason:'stop'}],usage:{prompt_tokens:70,completion_tokens:6,cost:0.00001}})
const modes=[
 ['basic',(lib,messages,prompt,options)=>lib.generateChatResponse(messages,prompt,'HIGH',options)],
 ['narrative',async(lib,messages,prompt,options)=>(await lib.generateNarrativeChatResponse(messages,prompt,'HIGH',undefined,options)).reply],
 ['commercial',async(lib,messages,prompt,options)=>(await lib.generateCommercialChatResponse(messages,prompt,'HIGH',undefined,undefined,undefined,options)).reply]
]
function ai(fetcher,timeoutOverride){
 const exports={},seen=[]
 const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/ai.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS}}).outputText
 vm.runInNewContext(code,{exports,process:{env:{}},console:{log(){},warn(){},error(){}},fetch:fetcher,
   AbortSignal:{timeout:ms=>{seen.push(ms);return AbortSignal.timeout(timeoutOverride??ms)}},
   require:id=>{if(id==='./chat-auxiliary-protocol')return require('./helpers/narrative-memory-harness.cjs').loader()('lib/chat-auxiliary-protocol.ts');if(id==='./narrative-memory-protocol')return require('./helpers/narrative-memory-harness.cjs').loader()('lib/narrative-memory-protocol.ts');if(id==='./content-policy')return require('./helpers/content-policy.cjs');if(id==='./levels')return {};if(['./audio-render-policy','./audio-preparation-protocol','./audio-voice-contract-v3','./chat-resource-policy','./chat-text-usage','./chat-auxiliary-protocol','./content-policy'].includes(id))return require('./helpers/content-policy.cjs').loadPresentationModule('lib/'+id.slice(2)+'.ts');throw Error('Unexpected import '+id)}})
 return {...exports,seen}
}
test('durable chat classifies uncertain outcomes without issuing another request',async()=>{
 for(const failure of ['network','invalid_json','upstream_error','contradictory_http',500,200]){
  let calls=0
  const lib=ai(async()=>{
    calls++
    if(failure==='network')throw Error('lost answer')
    if(failure==='invalid_json')return new Response('invalid')
    if(failure==='upstream_error')return Response.json({choices:[{message:{content:'partial'},finish_reason:'error'}]})
    if(failure==='contradictory_http')return Response.json({error:{code:404,message:'No endpoints found.'},usage:{completion_tokens:1}}, {status:404})
    return Response.json(failure===200?{choices:[]}: {},{status:failure})
  })
  await assert.rejects(lib.generateChatResponse([{role:'user',content:'hi'}],'prompt'),e=>e.definiteNoResult===false)
  assert.equal(calls,1);assert.deepEqual(lib.seen,[25000])
 }
})
for(const [name,generate] of modes){
 test(name+' chat prefers 0731 and only falls back after a confirmed routing rejection',async()=>{
  for(const fallback of [false,true]){
   const calls=[],signals=[],usage=[]
   const messages=[{role:'user',content:'Hello'}]
   const lib=ai(async(_url,init)=>{
    const payload=JSON.parse(init.body)
    calls.push(payload);signals.push(init.signal)
    return fallback&&calls.length===1?noEndpoint():answer(payload.model)
   })
   assert.equal(await generate(lib,messages,'system prompt',{profile:'recurring_free',maxTokens:384,onUsage:value=>usage.push(value)}),'answer')
   assert.deepEqual(calls.map(call=>call.model),fallback?[primary,secondary]:[primary])
   assert.deepEqual(lib.seen,[25000])
   assert.ok(signals.every(signal=>signal===signals[0]))
   for(const {model,...payload} of calls)assert.deepEqual(payload,{
    messages:[{role:'system',content:'system prompt'},...messages],temperature:0.9,max_tokens:384,
    reasoning:{enabled:false},provider:{sort:'price',require_parameters:true,allow_fallbacks:false}
   })
   assert.equal(usage.length,calls.length)
   assert.equal(usage.at(-1).model,fallback?secondary:primary)
   assert.equal(usage.at(-1).input_tokens,70)
   assert.equal(usage.at(-1).reported_cost_usd,0.00001)
  }
 })
}
test('a provider 404 and non-routing rejections never trigger a model fallback',async()=>{
 for(const response of [
  Response.json({error:{code:404,message:'Not found'}},{status:404}),
  Response.json({error:{code:404,message:'No endpoints found.',metadata:{provider_name:'Upstream'}}},{status:404}),
  Response.json({error:{code:404,message:'No endpoints found.',metadata:{raw:'Upstream error'}}},{status:404}),
  Response.json({error:{code:429,message:'Rate limit'}},{status:429})
 ]){
  let calls=0
  const lib=ai(async()=>{calls++;return response})
  await assert.rejects(lib.generateChatResponse([],'prompt'),e=>e.definiteNoResult===true)
  assert.equal(calls,1)
 }
})
test('an uncertain fallback result remains in review without a third call',async()=>{
 let calls=0
 const lib=ai(async()=>++calls===1?noEndpoint():Response.json({},{status:502}))
 await assert.rejects(lib.generateChatResponse([],'prompt'),e=>e.definiteNoResult===false)
 assert.equal(calls,2)
})
test('explicit provider rejection has no result, no model fallback; success remains reusable',async()=>{
 let calls=0;const bad=ai(async()=>{calls++;return Response.json({}, {status:401})})
 await assert.rejects(bad.generateChatResponse([],'prompt'),e=>e.definiteNoResult===true);assert.equal(calls,1)
 const ok=ai(async()=>Response.json({choices:[{message:{content:'answer'},finish_reason:'stop'}]}))
 assert.equal(await ok.generateChatResponse([],'prompt'),'answer')
})
test('provider timeout is uncertain and does not invoke another model',async()=>{
 let calls=0
 const lib=ai(async(_url,init)=>{calls++;return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error('timed out')),{once:true}))},15)
 const keepAlive=setTimeout(()=>{},1000)
 try{await assert.rejects(lib.generateChatResponse([],'prompt'),e=>e.definiteNoResult===false)}finally{clearTimeout(keepAlive)}
 assert.equal(calls,1)
})
test('a confirmed routing rejection after the deadline cannot start the fallback',async()=>{
 let calls=0
 const lib=ai(async(_url,init)=>{
  calls++
  if(calls>1)return answer(secondary)
  return new Promise(resolve=>init.signal.addEventListener('abort',()=>resolve(noEndpoint()),{once:true}))
 },15)
 const keepAlive=setTimeout(()=>{},1000)
 try{await assert.rejects(lib.generateChatResponse([],'prompt'),e=>e.definiteNoResult===true)}finally{clearTimeout(keepAlive)}
 assert.equal(calls,1)
})
test('legacy generator keeps its existing fallback contract for unrelated flows',async()=>{
 const calls=[]
 const lib=ai(async(_url,init)=>{
  calls.push(JSON.parse(init.body))
  return calls.length===1?Response.json({}, {status:401}):Response.json({choices:[{message:{content:'legacy answer'},finish_reason:'stop'}]})
 })
 assert.equal(await lib.generateAIResponse([],'prompt'),'legacy answer')
 assert.deepEqual(calls.map(call=>call.model),['deepseek/deepseek-v4-flash-0731','deepseek/deepseek-chat'])
 assert.ok(calls.every(call=>call.provider.sort==='throughput'&&!('reasoning' in call)))
})
