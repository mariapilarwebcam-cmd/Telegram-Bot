const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{setup}=require('./helpers/chat-operations-harness.cjs'),{loader}=require('./helpers/narrative-memory-harness.cjs')
for(const D of [false,true])for(const F of [false,true])test('real POST D/F '+D+'/'+F+' retains economics and F authorized context',async t=>{
 const h=await setup(t),policy=loader()('lib/narrative-memory-policy.ts'),mem=loader()('lib/narrative-memory.ts')
 await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('123456789',1,'user','Me gusta cafe y jardin.')")
 const s={user_id:'123456789',character_id:1,epoch:'a'.repeat(32),revision:1,enabled:1,salt:'0'.repeat(64),memory:policy.emptyMemory()};s.memory.suppressed.push(mem.digest(s,'likes:coffee'))
 let memoryReads=0,contextWrites=0
 const r=h.route({narrativePolicy:{NARRATIVE_MEMORY_ENABLED:D},fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:F,updateCommercialContext:async()=>{contextWrites++}},
 narrativeMemory:{readMemory:async()=>{memoryReads++;throw Error('A free turn must not read advanced memory')},readMemoryPrivacy:async()=>({salt:s.salt,memory:{suppressed:s.memory.suppressed,forgotten:[]}}),prepareBatch:async()=>null,admitMemoryProvider:async(db,snapshot,start)=>({started:await start(db),useMemory:true,current:snapshot})},
 provider:async prompt=>{const nonce=/<F:([^>]+)>/.exec(prompt)?.[1];return 'Dialogue'+(nonce?'<F:'+nonce+'>'+JSON.stringify({v:1,fit:'yes',scene:'garden',source:{turn:1,start:15,end:21}}):'')}
 })
 const id=crypto.randomUUID();assert.equal((await r.post({request_id:id,message:'quiero foto en jardin'})).status,200);assert.equal(r.counts.provider,1);assert.equal(contextWrites,F?1:0)
 assert.equal(memoryReads,0)
 if(F&&D){assert(!r.counts.messages.some(m=>m.content.includes('cafe')));assert(r.counts.messages.some(m=>m.content.includes('jardin')))}
 assert.equal((await r.post({request_id:id,message:'quiero foto en jardin'})).status,200);assert.equal(r.counts.provider,1)
 assert.equal((await h.db.execute("SELECT bonus_gems FROM users WHERE telegram_id='123456789'")).rows[0].bonus_gems,9)
})

test('post-publication F context failure cannot refund, regenerate or erase dialogue',async t=>{
 const h=await setup(t),r=h.route({fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:true,updateCommercialContext:async()=>{throw Error('synthetic F failure')}},provider:async()=> 'Visible reply<Fbroken'});const id=crypto.randomUUID();const first=await r.post({request_id:id,message:'hola'});assert.equal(first.status,200);assert.equal(r.counts.provider,1);assert.equal((await h.db.execute('SELECT COUNT(*) n FROM conversation_history')).rows[0].n,2);assert.equal((await h.db.execute("SELECT bonus_gems FROM users WHERE telegram_id='123456789'")).rows[0].bonus_gems,9);assert.equal((await r.post({request_id:id,message:'hola'})).status,200);assert.equal(r.counts.provider,1);assert.equal((await h.db.execute("SELECT content FROM conversation_history WHERE role='assistant'")).rows[0].content,'Visible reply')
})
