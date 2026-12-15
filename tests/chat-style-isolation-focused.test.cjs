const {test}=require('node:test')
const assert=require('node:assert/strict')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {setup}=require('./helpers/chat-operations-harness.cjs')
const load=loader()
test('immersive multi-turn preserves memory consent, commercial eligibility and private D/F/V',async t=>{
 const h=await setup(t,{style:'natural',bonus:8,launch:true})
 const fs=require('node:fs'),path=require('node:path')
 for(const name of ['029_narrative_memory.sql','031_visual_context.sql']){
  await h.db.executeMultiple(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'))
 }
 const memory=load('lib/narrative-memory.ts')
 const state=await memory.createMemory(h.db,'123456789',1)
 await memory.mutateMemory(h.db,state,{type:'enabled',value:true})
 const request='Prefiero respuestas breves. Quiero un audio.'
 const preferences='Prefiero respuestas breves'
 const reply='Estoy en el gimnasio.'
 const offers=[]
 let eligible=true
 const route=h.route({
  realPrompts:true,profile:'vip',vip:true,audioReady:true,
  narrativePolicy:{NARRATIVE_MEMORY_ENABLED:true},
  fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:true,updateCommercialContext:async()=>{}},
  media:{mediaPreflight:async()=>({eligible,explicit:true,revision:0,state:{blocked:[],preferences:[]}})},
  opportunities:{
   conversationalPhotoContext:latest=>latest,
   prepareCommercialOpportunity:async(_db,terms)=>{offers.push(terms);return {enabled:false}},
  },
  provider:async prompt=>{
   const d=/<D:([^>]+)>/.exec(prompt)?.[1], f=/<F:([^>]+)>/.exec(prompt)?.[1], v=/<V:([^>]+)>/.exec(prompt)?.[1]
   assert.ok(d)
   assert.ok(v)
   if(!eligible){assert.equal(f,undefined);assert.match(prompt,/Prefiero respuestas breves/);return 'Claro.'}
   assert.ok(f)
   return reply+'<D:'+d+'>'+JSON.stringify({v:2,seen:[0],ops:[[0,0,preferences.length,'preference']]})+
    '<F:'+f+'>'+JSON.stringify({v:2,fit:'yes',media:'audio',scene:null,source:{turn:0,start:request.indexOf('Quiero'),end:request.length}})+
    '<V:'+v+'>'+JSON.stringify({v:1,ops:[{slot:'scene',value:{base:'gym interior'},subject:'character',time:'current',negated:false,source:{turn:1,start:0,end:reply.length}}]})
  }
 })
 const first=await route.post({message:request})
 const firstBody=await first.json()
 assert.equal(first.status,200,JSON.stringify(firstBody))
 assert.equal(firstBody.response,reply)
 assert.equal(firstBody.display_bubbles,undefined)
 assert.equal(offers.length,1)
 assert.equal(offers[0].signal.media,'audio')
 assert.ok((await memory.readMemory(h.db,'123456789',1)).memory.items.some(f=>f.key==='style:length'))
 const data=(await h.db.execute('SELECT state_json FROM visual_context_states')).rows[0]
 assert.equal(JSON.parse(data.state_json).fields.scene.value.base,'gym interior')
 eligible=false
 const second=await route.post({message:'Cambiemos de tema. Hablemos de libros.'})
 const secondBody=await second.json()
 assert.equal(second.status,200,JSON.stringify(secondBody))
 assert.equal(secondBody.response,'Claro.')
 assert.equal(secondBody.display_bubbles,undefined)
 assert.equal(offers.length,1)
 assert.equal(route.counts.provider,2)
 assert.equal(await h.chat.chatVipUsage(h.db,'123456789'),2)
})

test('expired VIP uses immersive presentation with a saved casual preference and no debit',async t=>{
 const h=await setup(t,{style:'natural',bonus:8,launch:true})
 await h.db.execute("UPDATE user_characters SET archetype='witch' WHERE id=1")
 const r=h.route({narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false}})
 const natural=await r.post({})
 assert.equal(natural.status,403)
 const naturalBody=await natural.json()
 assert.equal(naturalBody.vip_expired,true)
 assert.match(naturalBody.response,/VIP/)
 assert.match(naturalBody.response,/\*/)
 await h.db.execute("UPDATE users SET conversation_style='immersive'")
 const immersive=await r.post({})
 assert.equal(immersive.status,403)
 assert.match((await immersive.json()).response,/\*/)
 assert.equal(r.counts.provider,0)
 assert.equal(await h.count('chat_operations'),0)
 assert.equal(Number((await h.balance()).bonus_gems),8)
})
