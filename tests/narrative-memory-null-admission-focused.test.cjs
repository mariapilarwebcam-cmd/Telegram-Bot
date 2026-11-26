const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite')
const {fixture,loader,connect,root}=require('./helpers/narrative-memory-harness.cjs')
const {setup}=require('./helpers/chat-operations-harness.cjs')
const scope={user_id:'u',character_id:1}
function two(t){
 const file=path.join(root,'.tmp-d','null-admission-'+crypto.randomUUID()+'.sqlite')
 const h=fixture(t,file),other=new DatabaseSync(file);t.after(()=>other.close())
 return {...h,other,first:connect(h.native),second:connect(other)}
}
for(const activate of [false,true])test('null snapshot: concurrent creation'+(activate?' and activation':'')+' is observed under admission lock',async t=>{
 const h=two(t),initial=await h.lib.readMemory(h.first,'u',1);assert.equal(initial,null)
 let created=await h.lib.createMemory(h.second,'u',1)
 if(activate)created=await h.lib.mutateMemory(h.second,created,{type:'enabled',value:true})
 const chat=loader({'./constants':{isVipArchetype:()=>false}})('lib/chat-operations.ts'),id=crypto.randomUUID()
 h.native.prepare("INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units)VALUES(?,'u',?,1,'hash','hola',0,1,'bonus',1)").run(id,crypto.randomUUID())
 let locked=false,starts=0
 const result=await h.lib.admitMemoryProvider(h.first,initial,async tx=>{
  starts++
  try{await h.lib.saveMemory(h.second,await h.lib.readMemory(h.second,'u',1),created.memory)}catch(error){locked=/busy|locked/i.test(error.message)}
  return chat.beginChatProvider(tx,{id,user_id:'u'})
 },scope)
 assert.equal(result.started,true);assert.equal(result.useMemory,false)
 assert.equal(result.current?.epoch,created.epoch);assert.equal(result.current?.enabled,activate?1:0)
 assert.equal(locked,true);assert.equal(starts,1)
 assert.equal(h.other.prepare('SELECT status FROM chat_operations WHERE id=?').get(id).status,'provider_started')
})
test('null snapshot: no concurrent memory preserves normal admission without creating a row',async t=>{
 const h=two(t);let starts=0
 const result=await h.lib.admitMemoryProvider(h.first,null,async()=>{starts++;return true},scope)
 assert.equal(result.started,true);assert.equal(result.current,null);assert.equal(result.useMemory,false);assert.equal(starts,1)
 assert.equal(h.other.prepare('SELECT count(*) n FROM narrative_memories').get().n,0)
})
for(const enabled of [0,1])test('actual POST rebuilds filtered context for memory appearing after null snapshot; enabled='+enabled,async t=>{
 const h=await setup(t),mem=loader()('lib/narrative-memory.ts'),policy=loader()('lib/narrative-memory-policy.ts')
 const fresh={user_id:'123456789',character_id:1,epoch:'a'.repeat(32),revision:1,enabled,salt:'0'.repeat(64),memory:policy.emptyMemory()}
 fresh.memory.pace='sfw';fresh.memory.pace_source=90;fresh.memory.suppressed.push(mem.digest(fresh,'likes:coffee'))
 await h.db.execute("WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<90) INSERT INTO conversation_history(telegram_id,character_id,role,content) SELECT '123456789',1,'user',CASE WHEN x=90 THEN 'Me gusta cafe y jazz.' ELSE 'hola' END FROM n")
 let admissions=0
 const r=h.route({narrativePolicy:{NARRATIVE_MEMORY_ENABLED:true},narrativeMemory:{
  readMemory:async()=>null,prepareBatch:async()=>{throw Error('No extraction from a null snapshot')},
  admitMemoryProvider:async(db,snapshot,start,identity)=>{
   assert.equal(snapshot,null);assert.equal(identity?.user_id,'123456789');assert.equal(identity?.character_id,1);admissions++
   return {started:await start(db),current:fresh,useMemory:false}
  }
 }})
 const id=crypto.randomUUID(),response=await r.post({request_id:id,message:'hola'});assert.equal(response.status,200)
 assert.equal(admissions,1);assert.equal(r.counts.provider,1)
 const history=r.counts.messages.map(m=>m.content).join('\n');assert(!history.includes('cafe'));assert(history.includes('jazz'))
 assert.equal(r.counts.personalityLevels.at(-1),enabled?1:5)
 assert.equal((await h.db.execute("SELECT bonus_gems FROM users WHERE telegram_id='123456789'")).rows[0].bonus_gems,9)
 const row=(await h.db.execute({sql:'SELECT metadata_json FROM chat_operations WHERE request_id=?',args:[id]})).rows[0]
 assert.equal(JSON.parse(row.metadata_json).narrative_epoch,null,'Do not relabel the original reservation after concurrent activation')
 assert.equal((await r.post({request_id:id,message:'hola'})).status,200);assert.equal(r.counts.provider,1)
})
