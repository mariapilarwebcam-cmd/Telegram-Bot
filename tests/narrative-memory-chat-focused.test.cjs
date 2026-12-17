const {test}=require('node:test'),assert=require('node:assert/strict'),{setup}=require('./helpers/chat-operations-harness.cjs'),{loader,root}=require('./helpers/narrative-memory-harness.cjs'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const load=loader(),pol=load('lib/narrative-memory-policy.ts'),mem=load('lib/narrative-memory.ts')
async function paidSetup(t) {
 const h=await setup(t)
 await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations/038_acquired_message_entitlements.sql'),'utf8'))
 await load('lib/acquired-messages.ts').creditAcquiredMessages(h.db,'123456789',1)
 return h
}
const state=()=>({user_id:'123456789',character_id:1,salt:'0'.repeat(64),epoch:'a'.repeat(32),enabled:1,revision:1,memory:pol.emptyMemory()})
function options(s,extra={}){return {narrativePolicy:{NARRATIVE_MEMORY_ENABLED:true},narrativeMemory:{admitMemoryProvider:async(db,snapshot,start)=>({started:await start(db),current:snapshot,useMemory:!!snapshot?.enabled}),readMemory:async()=>s,prepareBatch:async()=>null,afterPublishedMemory:mem.afterPublishedMemory,...extra}}}
test('D off rejects invented generations before reservation, old client still works',async t=>{const h=await setup(t),r=h.route({narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false}});const bad=await r.post({request_id:'m1_'+'f'.repeat(32)+'_'+crypto.randomUUID()});assert.equal(bad.status,409);assert.equal(r.counts.provider,0);assert.equal((await h.db.execute("SELECT count(*) n FROM chat_operations")).rows[0].n,0);assert.equal((await r.post({})).status,200)})
test('D on rejects manipulated generation without debit',async t=>{const h=await setup(t),r=h.route(options(state()));const bad=await r.post({request_id:'m1_'+'b'.repeat(32)+'_'+crypto.randomUUID()});assert.equal(bad.status,409);assert.equal(r.counts.provider,0);assert.equal((await h.db.execute("SELECT bonus_gems FROM users WHERE telegram_id='123456789'")).rows[0].bonus_gems,10)})
test('published dialogue/debit survive applyBatch failure; new replay survives generation rotation',async t=>{const h=await paidSetup(t),s=state();let writes=0;const r=h.route({...options(s),narrativeLearning:{consolidateLearning:async()=>{writes++;throw Error('write failed')}}});const id='m1_'+s.epoch+'_'+crypto.randomUUID();const response=await r.post({request_id:id});assert.equal(response.status,200);assert.equal(writes,1);assert.equal(r.counts.provider,1);assert.equal((await h.db.execute('SELECT count(*) n FROM conversation_history')).rows[0].n,2);assert.equal((await h.db.execute("SELECT bonus_gems FROM users WHERE telegram_id='123456789'")).rows[0].bonus_gems,9);s.epoch='b'.repeat(32);assert.equal((await r.post({request_id:id})).status,200);assert.equal(r.counts.provider,1)})
test('legacy replay preserved and malformed footer hidden in actual POST',async t=>{const h=await setup(t),r=h.route({...options(state()),provider:async()=> 'Visible reply<D:broken>{"through":'});const id=crypto.randomUUID(),first=await r.post({request_id:id});assert.equal(first.status,200);assert.equal((await first.json()).response,'Visible reply');assert.equal((await r.post({request_id:id})).status,200);assert.equal(r.counts.provider,1)})
test('029 parent triggers accepted only by complete reviewed definitions',async t=>{const h=require('./helpers/gift-photo-durable-fixture.cjs').fixture(t);assert.equal((await h.core.checkGiftSchema(h.db)).compatible,true);h.native.exec('DROP TRIGGER narrative_user_deleted; CREATE TABLE unrelated(x); CREATE TRIGGER narrative_user_deleted AFTER DELETE ON unrelated BEGIN SELECT 1; END;');const checked=await h.core.checkGiftSchema(h.db);assert.equal(checked.compatible,false);assert(checked.issues.includes('definition:narrative_user_deleted'))})
test('actual provider uses one call and unchanged 650 output ceiling with malformed footer',async()=>{let calls=0;const ai=loader({fetch:async(_url,init)=>{calls++;assert.equal(JSON.parse(init.body).max_tokens,650);return Response.json({choices:[{message:{content:'Reply<D:nonce>{bad'},finish_reason:'length'}]})}})('lib/ai.ts');const result=await ai.generateNarrativeChatResponse([],'prompt','NORMAL','nonce');assert.equal(result.reply,'Reply');assert.equal(result.delta,undefined);assert.equal(calls,1)})

test('existing reservation wins over stale generation proof during reserve race',async t=>{
 const h=await setup(t),id='m1_'+'a'.repeat(32)+'_'+crypto.randomUUID();let validated=0
 const r=h.route({narrativePolicy:{NARRATIVE_MEMORY_ENABLED:true},narrativeMemory:{readMemory:async()=>{validated++;throw Error('must not validate replay')}},beforeReserve:async()=>{await h.reserve({requestId:id})}})
 const response=await r.post({request_id:id});assert.equal(response.status,202);assert.equal(validated,0);assert.equal(r.counts.provider,0);assert.equal((await h.db.execute("SELECT bonus_gems FROM users WHERE telegram_id='123456789'")).rows[0].bonus_gems,9)
})
test('consolidateLearning failure cannot prevent explicit lower-intensity persistence',async t=>{
 const h=await paidSetup(t),s=state();let controls=0,failures=0
 const r=h.route({...options(s,{persistPace:async(_db,owner,character,epoch,source,pace)=>{controls++;assert.equal(owner,'123456789');assert.equal(epoch,s.epoch);assert(source>0);assert.equal(pace,'sfw')}}),narrativeLearning:{consolidateLearning:async()=>{failures++;throw Error('extraction failed')}}})
 const response=await r.post({request_id:'m1_'+s.epoch+'_'+crypto.randomUUID(),message:'solo amistad'});assert.equal(response.status,200);assert.equal(controls,1);assert.equal(failures,1);assert.equal(r.counts.provider,1)
})
test('D off never calls memory readers or extraction',async t=>{
 const h=await setup(t);let reads=0;const r=h.route({narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},narrativeMemory:{readMemory:async()=>{reads++;throw Error('off read')},prepareBatch:async()=>{throw Error('off extraction')}}})
 assert.equal((await r.post({})).status,200);assert.equal(reads,0)
})
test('historic reset older than persistent restriction cannot lift its ceiling',async t=>{
 const h=await paidSetup(t),s=state();await h.db.execute("WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<90) INSERT INTO conversation_history(telegram_id,character_id,role,content) SELECT '123456789',1,'user',CASE WHEN x=89 THEN 'volvamos al tono habitual' ELSE 'hola' END FROM n")
 s.memory.pace='sfw';s.memory.pace_source=90
 const r=h.route(options(s)),request_id=crypto.randomUUID()
 const response=await r.post({request_id});assert.equal(response.status,200)
 const result=await response.json();assert.equal(result.level,5);assert.equal(result.intensity,'NORMAL')
 const saved=(await h.db.execute('SELECT metadata_json FROM chat_operations WHERE request_id=?',[request_id])).rows[0]
 assert.equal(JSON.parse(saved.metadata_json).resource_policy.ceiling_source,'saved_preference')
})

test('legacy POST persists backend admission epoch once and ignores caller marker',async t=>{
 const h=await paidSetup(t),s=state(),r=h.route(options(s)),id=crypto.randomUUID()
 assert.equal((await r.post({request_id:id,narrative_epoch:'forged'})).status,200)
 const before=(await h.db.execute({sql:'SELECT metadata_json FROM chat_operations WHERE request_id=?',args:[id]})).rows[0].metadata_json
 assert.equal(JSON.parse(before).narrative_epoch,s.epoch)
 s.epoch='b'.repeat(32);assert.equal((await r.post({request_id:id})).status,200)
 assert.equal((await h.db.execute({sql:'SELECT metadata_json FROM chat_operations WHERE request_id=?',args:[id]})).rows[0].metadata_json,before);assert.equal(r.counts.provider,1)
})


test('last acquired chat completes with memory, then the real generation cannot grant advanced context again',async t=>{
 const h=await paidSetup(t),s=state();let reads=0
 const r=h.route(options(s,{readMemory:async()=>{reads++;return s}}))
 const last='m1_'+s.epoch+'_'+crypto.randomUUID()
 assert.equal((await r.post({request_id:last})).status,200)
 assert.equal(reads,1)
 const rejected=await r.post({request_id:'m1_'+s.epoch+'_'+crypto.randomUUID()})
 assert.equal(rejected.status,409)
 assert.equal((await rejected.json()).generation,null)
 assert.equal(r.counts.provider,1)
 assert.equal((await r.post({request_id:last})).status,200)
 assert.equal((await r.post({narrative_epoch:s.epoch,advanced_memory:true})).status,200)
 assert.equal(reads,1)
 assert.equal(r.counts.provider,2)
})
