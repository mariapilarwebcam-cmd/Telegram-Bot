const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm'),ts=require('typescript'),{DatabaseSync}=require('node:sqlite')
const {fixture,loader,connect,root}=require('./helpers/narrative-memory-harness.cjs')
function two(t){
 const file=path.join(root,'.tmp-d','correction-'+crypto.randomUUID()+'.sqlite'),h=fixture(t,file),other=new DatabaseSync(file);t.after(()=>other.close())
 return {...h,first:connect(h.native),second:connect(other),other}
}
const fact=(id,text,key,confirmed=true)=>({id,kind:'preference',text,key,source:7,start:0,end:text.length,confirmed})
test('proved stale is terminal until explicit new preparation; no obsolete ID loop',async()=>{
 const c=loader()('lib/chat-request-client.ts'),map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},scope='u:1',body={character_id:1,message:'hola',accept_penalty:false}
 const old=c.prepareChatIntent(storage,scope,body,'a'.repeat(32));let calls=0
 await c.requestChat({scope,body,storage,send:async(_url,init)=>{calls++;return Response.json({error:'memory_generation_stale',protocol:'chat_generation_v1',pre_reservation_rejected:true,retry_safe:true,request_id:JSON.parse(init.body).request_id,generation:'b'.repeat(32)},{status:409})}})
 assert.equal(c.pendingChat(storage,scope).stage,'rejected')
 await assert.rejects(c.requestChat({scope,body,storage,send:async()=>{calls++}}),/new_preparation/)
 assert.equal(calls,1)
 const fresh=c.prepareChatIntent(storage,scope,body,'a'.repeat(32));assert.notEqual(fresh.requestId,old.requestId);assert(fresh.requestId.startsWith('m1_'+'b'.repeat(32)))
 assert([...map.values()].some(s=>JSON.parse(s).requestId===old.requestId))
})
test('ambiguous stale preserves the same existing/uncertain ID',async()=>{
 const c=loader()('lib/chat-request-client.ts'),map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},scope='u',body={character_id:1,message:'hola',accept_penalty:false}
 const old=c.prepareChatIntent(storage,scope,body)
 await c.requestChat({scope,body,storage,send:async()=>Response.json({error:'memory_generation_stale',request_id:old.requestId,retry_safe:true},{status:409})})
 assert.equal(c.pendingChat(storage,scope).stage,'sent');assert.equal(c.prepareChatIntent(storage,scope,body,'b'.repeat(32)).requestId,old.requestId)
})
test('forget prunes related candidates/variants without losing unrelated context or epoch',async t=>{
 const h=fixture(t);let s=await h.state();s.memory.items=[fact('a','Me gusta el cafe.','likes:coffee'),fact('b','Creo que me gusta coffee','other',false),fact('c','cafe','fragment',false),fact('j','I like jazz.','likes:jazz')]
 s=await h.lib.saveMemory(h.db,s,s.memory);const epoch=s.epoch,n=await h.lib.mutateMemory(h.db,s,{type:'forget',id:'a'})
 assert.equal(n.epoch,epoch);assert.equal(n.memory.items.length,1);assert.equal(n.memory.items[0].id,'j')
 for(const text of ['cafe','coffee','Creo que me gusta el caf\u00e9'])assert(h.lib.suppressed(n,text))
 const rows=h.lib.filterRecentMemory(n,[{id:100,role:'user',content:'Ma\u00f1ana tengo reunion. Me gusta cafe y jazz.'},{id:101,role:'user',content:'Otra conversacion.'}])
 assert.equal(rows.length,2);assert(rows[0].content.includes('reunion'));assert(rows[0].content.includes('jazz'));assert(!rows[0].content.includes('cafe'));assert.equal(rows[1].content,'Otra conversacion.')
 assert(!JSON.stringify(n.memory).includes('coffee'));assert(!JSON.stringify(n.memory).includes('cafe'))
 const disabled=await h.lib.mutateMemory(h.db,n,{type:'enabled',value:false});assert(!h.lib.filterRecentMemory(disabled,[{id:100,content:'cafe y jazz'}])[0].content.includes('cafe'))
})
test('tea suppression does not redact Spanish te pronoun',async t=>{
 const h=fixture(t);let s=await h.state();s.memory.items=[fact('tea','I like tea.','likes:tea')];s=await h.lib.saveMemory(h.db,s,s.memory);s=await h.lib.mutateMemory(h.db,s,{type:'forget',id:'tea'})
 const rows=h.lib.filterRecentMemory(s,[{id:1,content:'Como te fue? Prefiero el t\u00e9 y jazz.'}]);assert(rows[0].content.includes('te fue'));assert(!rows[0].content.includes('t\u00e9'));assert(rows[0].content.includes('jazz'))
})
test('unknown source provenance redacts only its recorded span',async t=>{
 const h=fixture(t);let s=await h.state();s.memory.items=[{...fact('x','Azul','favorite-color'),source:9,start:5,end:9}];s=await h.lib.saveMemory(h.db,s,s.memory);s=await h.lib.mutateMemory(h.db,s,{type:'forget',id:'x'})
 const row=h.lib.filterRecentMemory(s,[{id:9,content:'ColorAzul y otra frase.'}])[0];assert(row.content.includes('otra frase'));assert(!row.content.includes('Azul'));assert(!JSON.stringify(s.memory).includes('Azul'))
})
test('two independent SQLite connections cannot acquire the same claim',async t=>{
 const h=two(t),s=await h.state();for(let i=0;i<12;i++)h.publish(s)
 const result=await Promise.allSettled([h.lib.prepareBatch(h.first,s,12),h.lib.prepareBatch(h.second,s,12)])
 assert.equal(result.filter(r=>r.status==='fulfilled'&&r.value).length,1);assert.equal(result.filter(r=>r.status==='rejected').length,1)
})
for(const type of ['correct','forget'])test('two connections: '+type+' invalidates old worker but preserves unrelated pending declarations',async t=>{
 const h=two(t);let s=await h.state();s.memory.items=[fact('coffee','Me gusta el cafe.','likes:coffee')];s=await h.lib.saveMemory(h.first,s,s.memory)
 let op;for(let i=0;i<12;i++)op=h.publish(s,'I like jazz.')
 const batch=await h.lib.prepareBatch(h.first,s,12),live=await h.lib.readMemory(h.second,'u',1)
 const changed=await h.lib.mutateMemory(h.second,live,{type,id:'coffee',text:'I prefer tea.'});assert.equal(changed.epoch,s.epoch)
 await h.lib.applyBatch(h.first,batch,undefined,op.id);assert.equal((await h.lib.readMemory(h.first,'u',1)).cursor,s.cursor)
 const fresh=await h.lib.prepareBatch(h.first,await h.lib.readMemory(h.first,'u',1),24);assert(fresh);await h.lib.applyBatch(h.first,fresh,undefined,op.id)
 const n=await h.lib.readMemory(h.second,'u',1);assert(n.memory.items.some(f=>f.key==='likes:jazz'));assert(!n.memory.items.some(f=>f.text==='Me gusta el cafe.'))
})
test('two connections: clear blocks late write while concurrent pace survives extraction failure',async t=>{
 const h=two(t);let s=await h.state();let op;for(let i=0;i<12;i++)op=h.publish(s);const b=await h.lib.prepareBatch(h.first,s,12)
 await h.lib.persistPace(h.second,'u',1,s.epoch,100,'sfw');await h.lib.applyBatch(h.first,b,undefined,op.id);assert.equal((await h.lib.readMemory(h.first,'u',1)).memory.pace,'sfw')
 const live=await h.lib.readMemory(h.second,'u',1);await h.lib.mutateMemory(h.second,live,{type:'clear'});await assert.rejects(h.lib.saveMemory(h.first,live,live.memory),/conflict/);assert.equal((await h.lib.readMemory(h.first,'u',1)).memory.items.length,0)
})
test('provider generation validation and start share one SQLite write transaction',async t=>{
 const h=two(t),s=await h.state();let starts=0,blocked=false
 const chat=loader({'./constants':{isVipArchetype:()=>false}})('lib/chat-operations.ts'),id=crypto.randomUUID()
 const reserve=id=>h.native.prepare("INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units)VALUES(?,'u',?,1,'hash','hola',0,1,'bonus',1)").run(id,crypto.randomUUID());reserve(id)
 const admitted=await h.lib.admitMemoryProvider(h.first,s,async tx=>{starts++;try{await h.lib.mutateMemory(h.second,await h.lib.readMemory(h.second,'u',1),{type:'clear'})}catch(error){blocked=/locked|busy/i.test(error.message)}return chat.beginChatProvider(tx,{id,user_id:'u'})},{user_id:'u',character_id:1})
 assert(admitted.useMemory);assert(blocked);assert.equal(starts,1);assert.equal(h.native.prepare('SELECT status FROM chat_operations WHERE id=?').get(id).status,'provider_started')
 await h.lib.mutateMemory(h.second,await h.lib.readMemory(h.second,'u',1),{type:'clear'})
 const next=crypto.randomUUID();reserve(next);const changed=await h.lib.admitMemoryProvider(h.first,s,tx=>chat.beginChatProvider(tx,{id:next,user_id:'u'}),{user_id:'u',character_id:1});assert.equal(changed.useMemory,false);assert.notEqual(changed.current.epoch,s.epoch)
})
test('legacy sources use immutable backend admission marker, not caller-controlled generation',async t=>{
 const h=fixture(t),s=await h.state();let op
 for(let i=0;i<12;i++){op=h.publish(s,'I like jazz.',crypto.randomUUID(),undefined,{narrative_epoch:s.epoch})}
 const b=await h.lib.prepareBatch(h.db,s,12);assert(b);await h.lib.applyBatch(h.db,b,undefined,op.id);assert.equal((await h.lib.readMemory(h.db,'u',1)).memory.items[0].key,'likes:jazz')
 assert.equal(h.lib.sourceGeneration({request_id:'m1_'+s.epoch+'_'+crypto.randomUUID(),metadata_json:'{"narrative_epoch":"invalid"}'}),null)
})
test('off generator preserves original text; only narrative generator strips protocol',async()=>{
 const text='*Hola* <Dancer>\\n{"ops": "normal visible text"}',ai=loader({fetch:async()=>Response.json({choices:[{message:{content:text},finish_reason:'stop'}]})})('lib/ai.ts')
 assert.equal(await ai.generateChatResponse([],'prompt'),text)
})
test('off frontend effect does not request D state and panel is gated',()=>{
 const source=fs.readFileSync(path.join(root,'app/chat/[id]/page.tsx'),'utf8'),start=source.indexOf('  useEffect(()=>{if(!NARRATIVE_MEMORY_ENABLED)'),end=source.indexOf('  const [character,',start)
 assert(start>=0&&end>start);let requests=0
 vm.runInNewContext(ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,{NARRATIVE_MEMORY_ENABLED:false,useEffect:fn=>fn(),narrativeScope:'u',tgFetch:()=>{requests++},setNarrative(){throw Error('off effect ran')}})
 assert.equal(requests,0);assert.match(source,/\{NARRATIVE_MEMORY_ENABLED && \([\s\S]*?setChatTool\(\{ kind: 'memory', scope: narrativeScope \}\)/)
})

test('shared event variants and fragments use one suppression concept',async t=>{
 const h=fixture(t);let s=await h.state();s.memory.items=[fact('walk','nuestro paseo imaginario','old-event'),fact('candidate','imaginary walk','other-event',false),fact('jazz','I like jazz.','likes:jazz')]
 s=await h.lib.saveMemory(h.db,s,s.memory);s=await h.lib.mutateMemory(h.db,s,{type:'forget',id:'walk'})
 assert.equal(s.memory.items.length,1);for(const text of ['paseo','imaginario','walk','our imaginary walk'])assert(h.lib.suppressed(s,text))
})
for(const type of ['correct','forget','clear'])test('two connections: publication of older reserve after '+type+' respects admission epoch and unrelated sources',async t=>{
 const h=two(t);let s=await h.state();s.memory.items=[fact('coffee','Me gusta el cafe.','likes:coffee')];s=await h.lib.saveMemory(h.first,s,s.memory)
 const id=crypto.randomUUID(),rid=crypto.randomUUID(),oldEpoch=s.epoch
 h.native.prepare("INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units)VALUES(?,'u',?,1,'hash','I like jazz.',0,1,'bonus',1)").run(id,rid)
 const updated=await h.lib.mutateMemory(h.second,await h.lib.readMemory(h.second,'u',1),{type,id:'coffee',text:'I prefer tea.'})
 const late=h.publish(s,'I like jazz.',rid,id,{narrative_epoch:oldEpoch});let op=late
 for(let i=0;i<11;i++)op=h.publish(updated,'I like jazz.')
 const b=await h.lib.prepareBatch(h.second,updated,24);assert(b)
 assert.equal(b.sources.some(source=>source.id===late.source),type!=='clear')
 await h.lib.applyBatch(h.second,b,undefined,op.id)
 assert((await h.lib.readMemory(h.first,'u',1)).memory.items.some(f=>f.key==='likes:jazz'))
})

test('event filtering removes full known phrase but preserves unrelated adjectives',async t=>{
 const h=fixture(t);let s=await h.state();s.memory.items=[fact('walk','our imaginary walk','shared:imaginary_walk')];s=await h.lib.saveMemory(h.db,s,s.memory);s=await h.lib.mutateMemory(h.db,s,{type:'forget',id:'walk'})
 const rows=h.lib.filterRecentMemory(s,[{id:1,content:'Our imaginary walk was nice. Jazz.'},{id:2,content:'Mi amigo imaginario escucha jazz.'},{id:3,content:'An imaginary dragon likes jazz.'}])
 assert(!rows[0].content.includes('imaginary'));assert(!rows[0].content.includes('walk'));assert(rows[0].content.includes('Jazz'));assert.equal(rows[1].content,'Mi amigo imaginario escucha jazz.');assert.equal(rows[2].content,'An imaginary dragon likes jazz.')
})
