const {test}=require('node:test'),assert=require('node:assert/strict')
const {compile}=require('./helpers/audio-operations-harness.cjs')
const levels={getIntensityFromLevel:()=> 'NORMAL',getLevelFromMessages:()=>({level:1})}
test('audio providers pass the same abort signal through OpenRouter and TTS',async()=>{
 const seen=[],controller=new AbortController()
 const ai=compile('lib/ai.ts',{'./levels':levels},{fetch:async(url,opts)=>{
  seen.push({url,signal:opts.signal})
  return Response.json(url.includes('openrouter')?{choices:[{message:{content:'Synthetic audio sentence'}}]}:{audio:'AAAA'})
 }})
 const phrase=await ai.generateShortAudioLine([{role:'user',content:'hi'}],'Synthetic','en',1,controller.signal)
 await ai.generateAudio(phrase.text,'female','en',phrase.exaggeration,controller.signal)
 assert.equal(seen.length,2);assert(seen.every(x=>x.signal===controller.signal))
})
test('aborted phrase request cannot launch the next fallback model',async()=>{
 const controller=new AbortController();let calls=0
 const ai=compile('lib/ai.ts',{'./levels':levels},{fetch:async()=>{
  calls++;controller.abort();return Response.json({error:'synthetic'},{status:503})
 }})
 await assert.rejects(()=>ai.generateShortAudioLine([],'Synthetic','en',1,controller.signal))
 assert.equal(calls,1)
})
test('TTS malformed/failed result is an error rather than a fabricated audio result',async()=>{
 for(const response of [()=>Response.json({}),()=>Response.json({error:'synthetic'},{status:503})]){
  const ai=compile('lib/ai.ts',{'./levels':levels},{fetch:async()=>response()})
  await assert.rejects(()=>ai.generateAudio('Synthetic','female','en'))
 }
})
