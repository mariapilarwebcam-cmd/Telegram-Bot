const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),crypto=require('crypto'),{DatabaseSync}=require('node:sqlite');
const root=path.resolve(__dirname,'..'),saved={TEMP:process.env.TEMP,TMP:process.env.TMP},temp=path.join(root,'.local-test-tmp');fs.mkdirSync(temp,{recursive:true});process.env.TEMP=temp;process.env.TMP=temp;after(()=>{for(const k of ['TEMP','TMP'])if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k]});
const {setup}=require('./helpers/chat-operations-harness.cjs'),{loader}=require('./helpers/narrative-memory-harness.cjs');
for(const D of [false,true])for(const F of [false,true])test('real chat route D/F '+D+'/'+F+' plus 031 uses one call, private metadata and replay',async t=>{
 const h=await setup(t);for(const file of ['029_narrative_memory.sql','031_visual_context.sql'])await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
 const memory=loader()('lib/narrative-memory.ts');let state=await memory.createMemory(h.db,'123456789',1);state=await memory.mutateMemory(h.db,state,{type:'enabled',value:true});
 const text='Prefiero respuestas breves.',r=h.route({profile:'recurring_free',narrativePolicy:{NARRATIVE_MEMORY_ENABLED:D},fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:F,updateCommercialContext:async()=>{}},provider:async prompt=>{
  const nonce=/<D:([^>]+)>/.exec(prompt)?.[1],visual=/<V:([^>]+)>/.exec(prompt)?.[1];assert(visual);
  return 'Claro, lo tendre en cuenta.'+(nonce?'<D:'+nonce+'>'+JSON.stringify({v:2,seen:[0],ops:[[0,0,text.length,'preference']]}):'')+'<V:'+visual+'>'+JSON.stringify({v:2,o:[]});
 }});
 const request_id=crypto.randomUUID(),response=await r.post({message:text,request_id});assert.equal(response.status,200);const body=await response.json();assert.equal(r.counts.provider,1);
 assert(!JSON.stringify(body).includes('resource_policy'));assert(!JSON.stringify(body).includes('"learning"'));assert(!body.response.includes('<D'));
 const op=(await h.db.execute({sql:'SELECT metadata_json FROM chat_operations WHERE request_id=?',args:[request_id]})).rows[0],metadata=JSON.parse(op.metadata_json);assert.equal(metadata.resource_policy.profile,'recurring_free');
 if(D)assert((await memory.readMemory(h.db,'123456789',1)).memory.items.some(f=>f.key==='style:length'));
 else assert.equal((await memory.readMemory(h.db,'123456789',1)).memory.items.length,0);
 await r.post({message:text,request_id});assert.equal(r.counts.provider,1);
});
test('male and female routes preserve current request, latest pair and individual personality under reduced context',async t=>{
 const h=await setup(t);for(const file of ['029_narrative_memory.sql','031_visual_context.sql'])await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
 await h.db.execute("UPDATE user_characters SET archetype='actor' WHERE id=2")
 for(const character_id of [1,2]){
  for(let n=0;n<8;n++)await h.db.execute({sql:'INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES(?,?,?,?)',args:['123456789',character_id,n%2?'assistant':'user',('context '+n+' ').repeat(30)]});
  const text='Ahora contesta a esta pregunta completa.',r=h.route({profile:'recurring_free',provider:async()=> 'A complete answer.'});
  const response=await r.post({character_id,message:text});assert.equal(response.status,200);
  assert.equal(r.counts.messages.at(-1).content,text);assert.equal(r.counts.messages.length,3);
  assert(r.counts.messages[0].content.startsWith('context 6 '));assert(r.counts.messages[1].content.startsWith('context 7 '));assert(r.counts.personalityLevels.length>0);
 }
});
test('malformed spaced markers and bare reserved JSON are never visible',()=>{
 const protocol=loader()('lib/chat-auxiliary-protocol.ts'),turns=[{role:'user',content:'Hola'}];
 for(const raw of ['Visible< D :wrong>{bad','Visible {"v":2,"seen":[0]','Visible<V:partial','Visible<']){
  const out=protocol.splitChatAuxiliary(raw,turns,'d','f','v');assert.equal(out.reply,'Visible');assert.equal(out.learning,undefined);
 }
});
test('feedback without memory consent stores no learned fact and enabling consent does not import old votes',async t=>{
 const {fixture}=require('./helpers/phase2-learning-fixture.cjs'),h=fixture(t),feedback=h.load('lib/narrative-feedback.ts');
 const id=Number(h.a.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'assistant','Short reply')").run().lastInsertRowid);
 await feedback.recordIndividualFeedback(h.A,'u',id,-1,0,'new_free');
 let state=await h.memory.readMemory(h.A,'u',1);assert.equal(state.enabled,0);
 await feedback.consolidateFeedback(h.A,'u',1,'new_free',6);assert.equal((await h.memory.readMemory(h.A,'u',1)).memory.items.length,0);
 await h.memory.mutateMemory(h.A,state,{type:'enabled',value:true});assert.equal(h.a.prepare('SELECT count(*) n FROM narrative_learning_feedback').get().n,0);
});
test('real SQL classification uses applied receipts and preserves historical buyers independently of their balance',async t=>{
 const {fixture}=require('./helpers/phase2-integrated-fixture.cjs'),h=fixture(t),policy=h.load('lib/chat-resource-policy.ts');
 h.a.exec("INSERT INTO users(telegram_id)VALUES('phase2-owner')");
 assert.equal((await policy.economicProfile(h.A,'phase2-owner',false)).profile,'new_free');
 for(let n=0;n<3;n++){
  const charge='phase2-charge-'+n,date='2026-11-'+(24+n)+' 10:00:00';
  h.a.prepare("INSERT INTO stars_payment_inbox(bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount,status,applied_at,plan_json)VALUES('123',?,'phase2-owner','p','XTR',1,'applied',?,'{}')").run(charge,date);
  h.a.prepare("INSERT INTO star_purchases(telegram_id,stars_amount,gems_amount,telegram_charge_id,status,applied_at)VALUES('phase2-owner',1,0,?,'applied',?)").run(charge,date);
 }
 assert.equal((await policy.economicProfile(h.A,'phase2-owner',false)).profile,'habitual');
 assert.equal((await policy.economicProfile(h.A,'phase2-owner',true)).profile,'vip');
 assert.equal((await policy.economicProfile(h.A,'phase2-owner',false)).profile,'habitual');
});

test('negative opinion and existing emoji coexist with 033 without global learning or economic effects',async t=>{
 const {setup:feedbackSetup}=require('./helpers/feedback-harness.cjs'),h=feedbackSetup(t);
 for(const file of ['018_chat_operations.sql','029_narrative_memory.sql'])h.native.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
 h.native.exec('CREATE TABLE recovery_jobs(name TEXT PRIMARY KEY)');h.native.exec(fs.readFileSync(path.join(root,'migrations/033_individual_learning.sql'),'utf8'));
 const mem=h.load('lib/narrative-memory.ts');let state=await mem.createMemory(h.db,'123',1);state=await mem.mutateMemory(h.db,state,{type:'enabled',value:true});
 const id=Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('123',1,'assistant','A short reply')").run().lastInsertRowid);
 const emoji=h.load('lib/content-feedback.ts').REACTIONS[0],before=h.native.prepare("SELECT gems,purchased_gems FROM users WHERE telegram_id='123'").get();
 assert.equal((await h.reaction({message_id:id,reaction:emoji,expected_revision:0})).status,200);
 assert.equal((await h.reaction({message_id:id,feedback:-1,expected_revision:0})).status,200);
 assert.equal(h.native.prepare('SELECT count(*) n FROM narrative_learning_feedback WHERE message_id=?').get(id).n,2);
 assert.equal(h.native.prepare('SELECT count(*) n FROM learned_triggers').get().n,0);
 assert.deepEqual(h.native.prepare("SELECT gems,purchased_gems FROM users WHERE telegram_id='123'").get(),before);assert.equal(h.counts.network,0);
});
test('individual feedback client recovers a lost acknowledgement by GET without resubmission',async()=>{
 const api=loader()('lib/feedback-client.ts');let state={ok:true,version:2,message_id:1,feedback:0,revision:0},posts=0;
 const send=async(_url,init)=>{if(init?.method==='POST'){posts++;state={...state,feedback:-1,revision:1};throw Error('ack lost')}return Response.json(state)};
 const r=await api.changeIndividualFeedbackClient(1,-1,send);assert.equal(r.kind,'confirmed');assert.equal(r.state.feedback,-1);assert.equal(posts,1);
 await api.changeIndividualFeedbackClient(1,-1,send);assert.equal(posts,1);
});
