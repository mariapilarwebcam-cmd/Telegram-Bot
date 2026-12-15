const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {fixture:base,loader,root}=require('./helpers/phase2-learning-fixture.cjs');
const load=loader(),P=load('lib/relationship-context-protocol.ts'),R=load('lib/relationship-context.ts');
function fixture(t){const h=base(t);h.a.exec("ALTER TABLE user_characters ADD COLUMN gender TEXT DEFAULT 'female';ALTER TABLE user_characters ADD COLUMN archetype TEXT DEFAULT 'best_friends_gf'");h.a.exec(fs.readFileSync(path.join(root,'migrations/031_visual_context.sql'),'utf8'));h.a.exec(fs.readFileSync(path.join(root,'migrations/034_relationship_context.sql'),'utf8'));return {...h,r:h.load('lib/relationship-context.ts')}}
const reply='Estoy contenta de compartir esta tarde contigo.';
const change=(text=reply,emotion=1,intensity=1)=>P.relationshipChange([emotion,intensity,1,0,text.length],[{role:'user',content:'Hola'}],text);
async function begin(t){const h=fixture(t),state=await h.activate(),frame=await h.r.readRelationship(h.A,'u',1,0,state);return {...h,state,frame}}
async function apply(h,emotion=1,text=reply){const op=h.publish(h.state,'Hola',undefined,text);return {op,saved:await h.r.applyRelationship(h.A,h.frame,op.id,change(text,emotion),[{role:'user',content:'Hola'}],text)}}
test('034 exact schema, foreign keys and standalone rollback preserve approved data',async t=>{
 const h=base(t);h.a.exec(fs.readFileSync(path.join(root,'migrations/031_visual_context.sql'),'utf8'));const sql=fs.readFileSync(path.join(root,'migrations/034_relationship_context.sql'),'utf8'),count=h.a.prepare('SELECT count(*) n FROM users').get().n;
 assert.throws(()=>h.a.exec(sql.replace('COMMIT;','SELECT missing_function_034();COMMIT;')));if(h.a.isTransaction)h.a.exec('ROLLBACK');
 assert.equal(h.a.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='relationship_context_states'").get().n,0);h.a.exec(sql);
 assert.equal(await h.load('lib/relationship-context-schema.ts').relationshipSchema(h.A),true);assert.equal(h.a.prepare('SELECT count(*) n FROM users').get().n,count);
 assert.equal(h.a.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(h.a.prepare('PRAGMA foreign_key_check').all().length,0);
 h.a.exec('DROP TRIGGER relationship_context_owner;CREATE TRIGGER relationship_context_owner BEFORE INSERT ON relationship_context_states BEGIN SELECT 1;END');
 await assert.rejects(h.load('lib/relationship-context-schema.ts').relationshipSchema(h.A),/schema_invalid/);
});
test('compact V3 coexists with D2/F/V2 and rejects user, past, hypothetical, negated and financial feelings',()=>{
 const split=load('lib/chat-auxiliary-protocol.ts').splitChatAuxiliary,turns=[{role:'user',content:'Hola'}];
 const raw=reply+'<D:d>{"v":2,"seen":[0],"ops":[]}<F:f>{"v":1,"fit":"no","scene":null,"source":{"turn":0,"start":0,"end":4}}<V:v>'+JSON.stringify({v:3,o:[],e:[1,1,1,0,reply.length]});
 const out=split(raw,turns,'d','f','v');assert(out.learning);assert(out.commercial);assert(out.visual);assert.equal(out.relationship.emotion,'joy');assert.equal(out.reply,reply);
 for(const text of ['Estoy triste por tu compra.','I was happy yesterday.','I would feel happy.','I am not happy.','Tu estas contento.'])assert.equal(change(text),undefined,text);
 assert.equal(P.relationshipChange([1,1,0,0,4],turns,reply),undefined);
 assert.equal(split(reply+'< V:partial',turns,'d','f','v').reply,reply);
 for(const tail of [' {"e":[1',' {"o":[]','<V:v>{"v":3,"e":'])assert.equal(split(reply+tail,turns,'d','f','v').reply,reply);
});
test('immediate justified changes can replace joy by calm without templates or extra provider calls',async t=>{
 const h=await begin(t);assert.equal((await apply(h)).saved,true);
 let current=await h.r.readRelationship(h.A,'u',1,1);assert.equal(current.view.emotion,'joy');
 h.frame=current;const next=await apply(h,5,'Estoy tranquila, disfrutando este momento.');assert.equal(next.saved,true);
 current=await h.r.readRelationship(h.B,'u',1,2);assert.equal(current.view.emotion,'calm');
});
test('cadence uses quiet time and new evidence, not purchases, with bounded negative persistence',()=>{
 const doc={v:1,supports:[],feeling:{emotion:'joy',intensity:2,confidence:1,source:1,start:0,end:4,hash:'a'.repeat(64),at:10,count:1}};
 assert.equal(R.relationshipView(doc,20,20000,19999).emotion,'joy');
 assert.equal(R.relationshipView(doc,20,20000,1).emotion,'neutral');
 doc.feeling.emotion='annoyance';assert.equal(R.relationshipView(doc,20,100,99).emotion,'neutral');
 assert.equal(R.relationshipView(doc,2,100,99).emotion,'annoyance');
});
test('two connections fence stale updates, duplicate replay and older published responses',async t=>{
 const h=await begin(t),first=await apply(h);assert(first.saved);
 assert.equal(await h.r.applyRelationship(h.B,h.frame,first.op.id,change(),[{role:'user',content:'Hola'}],reply),false);
 const current=await h.r.readRelationship(h.B,'u',1,1);
 const old=h.publish(h.state,'Earlier',undefined,reply);h.publish(h.state,'Later',undefined,reply);
 assert.equal(await h.r.applyRelationship(h.B,current,old.id,change(),[{role:'user',content:'Hola'}],reply),false);
});
test('consent revocation and cross-relationship frames cannot persist or expose state',async t=>{
 const h=await begin(t);await apply(h);
 assert.equal(await h.r.readRelationship(h.B,'other',2,0),null);
 const frame=await h.r.readRelationship(h.B,'u',1,1);await h.memory.mutateMemory(h.A,h.state,{type:'enabled',value:false});
 assert.equal(await h.r.readRelationship(h.B,'u',1,1),null);assert.equal(h.a.prepare('SELECT count(*) n FROM relationship_context_states').get().n,0);
 const op=h.publish(h.state,'Late',undefined,reply);assert.equal(await h.r.applyRelationship(h.B,frame,op.id,change(),[{role:'user',content:'Hola'}],reply),false);
});
test('familiarity uses full confirmed shared experience evidence, never reactions or profile selection',async t=>{
 const h=await begin(t);let state=h.state;
 const items=[];for(let n=0;n<3;n++){const text=['Nuestro picnic juntos.','Nuestra visita al museo juntos.','Nuestro ensayo juntos.'][n],p=h.publish(state,text,undefined);items.push({id:'event-'+n,kind:'event',text,key:'shared:'+n,source:p.user,start:0,end:20,confirmed:true})}
 state=await h.memory.saveMemory(h.A,state,{...state.memory,items});h.state=state;h.frame=await h.r.readRelationship(h.A,'u',1,3,state);
 assert.equal(h.frame.view.familiarity,3);await apply(h);
 const before=await h.r.readRelationship(h.B,'u',1,1000);assert.equal(before.view.familiarity,3);
 const reduced=await h.memory.mutateMemory(h.A,state,{type:'forget',id:items[0].id});
 assert.equal((await h.r.readRelationship(h.B,'u',1,1000,reduced)).view.familiarity,2);
 const corrected=await h.memory.mutateMemory(h.A,reduced,{type:'correct',id:items[1].id,text:'Me gusta el jazz.'});
 assert((await h.r.readRelationship(h.B,'u',1,1000,corrected)).view.familiarity<3);
});
test('unconfirmed or commercially attributed events never increase familiarity',async t=>{
 const h=await begin(t),item={id:'e',kind:'event',text:'Nuestro regalo juntos.',key:'shared',source:1,start:0,end:5,confirmed:true};
 assert.equal(R.eligibleExperiences({...h.state,memory:{...h.state.memory,items:[item]}}).length,0);item.text='Nuestro paseo juntos.';item.confirmed=false;
 assert.equal(R.eligibleExperiences({...h.state,memory:{...h.state.memory,items:[item]}}).length,0);
});
test('privacy correction retains unrelated supports and invalidates late workers',async t=>{
 const h=await begin(t);const safe=h.publish(h.state,'Nuestro paseo juntos.',undefined);
 h.state=await h.memory.saveMemory(h.A,h.state,{...h.state.memory,items:[{id:'e',kind:'event',text:'Nuestro paseo juntos.',key:'shared',source:safe.user,start:0,end:20,confirmed:true}]});
 h.frame=await h.r.readRelationship(h.A,'u',1,1);await apply(h);const frame=await h.r.readRelationship(h.B,'u',1,2);
 const after=await h.memory.mutateMemory(h.A,h.state,{type:'forget',id:'e'});assert.equal((await h.r.readRelationship(h.B,'u',1,2,after)).view.familiarity,0);
 const op=h.publish(after,'Late',undefined,reply);assert.equal(await h.r.applyRelationship(h.B,frame,op.id,change(),[{role:'user',content:'Hola'}],reply),false);
});
test('one situation retains distinctive approved personalities and shared context does not replace them',()=>{
 const C=load('lib/character-personalities.ts'),view={emotion:'concern',intensity:1,confidence:1,familiarity:2},hint=R.sharedRelationshipPrompt(view),set=new Set();
 for(const [gender,archetype]of [['female','best_friends_gf'],['female','boss'],['male','writer']]){const text=C.composeCharacterPersonality({gender,archetype,level:3,language:'es',name:'Synthetic'});assert(!hint.includes(text));set.add(text+hint)}
 assert.equal(set.size,3);
});
test('audio preparation and photograph context consume the same view without changing provider parameters',async t=>{
 const h=await begin(t);await apply(h);
 h.a.exec("CREATE TABLE subscriptions(telegram_id TEXT,status TEXT,expires_at TEXT);INSERT INTO subscriptions VALUES('u','active','2099-01-01')");
 const audio=await h.load('lib/multimedia-context.ts').loadMultimediaConversation(h.A,'u',1,4);
 const photo=await h.load('lib/turbo-visual-context.ts').loadTurboVisualContext(h.A,'u',1,4,undefined,'female');
 assert(audio.relationshipPrompt.includes('"emotion":"joy"'));assert(['gentle smile','appreciative smile','playful smile'].includes(photo.semanticFields.expression));
 const presentation=h.load('lib/turbo-visual-context.ts').resolveVisualPresentation({characterKey:'female_best_friends_gf',level:4,hint:'serious expression',semantic:true,semanticFields:photo.semanticFields,semanticScope:photo.semanticScope,gender:'female'});assert.equal(presentation.fields.expression,'composed serious expression');
 assert(!audio.relationshipPrompt.includes('exaggeration'));assert(photo.memoryStamp);
});
for(const profile of ['new_free','recurring_free','occasional','habitual','vip'])test('single provider call retains profile budget and hides truncated relationship envelope '+profile,async()=>{
 let calls=0;const policy=load('lib/chat-resource-policy.ts'),ai=loader({fetch:async(_url,init)=>{calls++;const x=JSON.parse(init.body);assert.equal(x.max_tokens,policy.policyFor(profile).output);return Response.json({choices:[{finish_reason:'length',message:{content:reply+'<V:v>{"v":3,"o":[],"e":[1,1,1,0,'}}]})}})('lib/ai.ts');
 const result=await ai.generateCommercialChatResponse([{role:'user',content:'Hola'}],P.relationshipInstruction(null),'NORMAL',undefined,undefined,'v',{profile,maxTokens:policy.policyFor(profile).output});
 assert.equal(calls,1);assert.equal(result.reply,reply);assert.equal(result.relationship,undefined);
});

for(const D of [false,true])for(const F of [false,true])test('real chat integration D/F '+D+'/'+F+' keeps one provider call and publishes V3 independently',async t=>{
 const h=await require('./helpers/chat-operations-harness.cjs').setup(t);
 for(const file of ['029_narrative_memory.sql','031_visual_context.sql'])await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
 await h.db.execute('CREATE TABLE recovery_jobs(name TEXT PRIMARY KEY)');
 for(const file of ['033_individual_learning.sql','034_relationship_context.sql'])await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
 const memory=loader()('lib/narrative-memory.ts');let state=await memory.createMemory(h.db,'123456789',1);state=await memory.mutateMemory(h.db,state,{type:'enabled',value:true});
 const r=h.route({profile:'recurring_free',narrativePolicy:{NARRATIVE_MEMORY_ENABLED:D},fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:F,updateCommercialContext:async()=>{}},provider:async prompt=>{
  const nonce=/<V:([^>]+)>/.exec(prompt)?.[1];assert(nonce);
  if(D)assert(prompt.includes('Fiction CHARACTER R='));else assert(!prompt.includes('Fiction CHARACTER R='));
  return reply+'<V:'+nonce+'>'+JSON.stringify({v:3,o:[],e:[1,1,1,0,reply.length]});
 }});
 const request_id=crypto.randomUUID(),response=await r.post({message:'Hola',request_id});assert.equal(response.status,200);const body=await response.json();assert.equal(body.response,reply);assert.equal(r.counts.provider,1);
 const row=(await h.db.execute('SELECT * FROM relationship_context_states')).rows;
 assert.equal(row.length,D?1:0);await r.post({message:'Hola',request_id});assert.equal(r.counts.provider,1);
});

test('034 preserves strict D, F, 033 and Phase 1 validators on the integrated fixture',async t=>{
 const h=require('./helpers/phase2-integrated-fixture.cjs').fixture(t);
 for(const file of ['033_individual_learning.sql','034_relationship_context.sql'])h.a.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8').replace(/\r\n/g,'\n'));
 await h.load('lib/narrative-memory-schema.ts').narrativeSchema(h.A);
 assert.equal(await h.load('lib/narrative-learning-schema.ts').individualFeedbackInstalled(h.A),true);
 await h.load('lib/operational-recovery-schema.ts').recoverySchema(h.A);
 await h.load('lib/commercial-context.ts').readCommercialContext(h.A,'e-local-owner',1);
 assert.equal(await h.load('lib/relationship-context-schema.ts').relationshipSchema(h.A),true);
});

test('unchanged published turns perform no relationship queries or writes',async t=>{
 const h=await begin(t);await apply(h);const frame=await h.r.readRelationship(h.A,'u',1,1);let calls=0;
 const db={execute:async()=>{calls++;throw Error('unexpected query')},transaction:async()=>{calls++;throw Error('unexpected transaction')}};
 assert.equal(await h.r.applyRelationship(db,frame,'unused',undefined,[],''),false);assert.equal(calls,0);
});
test('confidence remains independent when a new emotion does not change it',async t=>{
 const h=await begin(t),turns=[{role:'user',content:'Hola'}],op=h.publish(h.state,'Hola',undefined,reply);
 const delta=P.relationshipChange([1,1,1,0,reply.length,2],turns,reply);
 assert(await h.r.applyRelationship(h.A,h.frame,op.id,delta,turns,reply));
 h.frame=await h.r.readRelationship(h.B,'u',1,1);await apply(h,5,'Estoy tranquila ahora.');
 assert.equal((await h.r.readRelationship(h.A,'u',1,2)).view.confidence,2);
});
test('provider admission reads state inside the D write transaction and excludes concurrent revocation',async t=>{
 const h=await begin(t);await apply(h);const state=await h.memory.readMemory(h.A,'u',1);
 const admitted=await h.memory.admitMemoryProvider(h.A,state,async tx=>{
  const r=await h.r.readRelationship(tx,'u',1,1);assert.equal(r.view.emotion,'joy');
  await assert.rejects(h.memory.mutateMemory(h.B,state,{type:'enabled',value:false}),/locked|busy/i);return true;
 },{user_id:'u',character_id:1});
 assert.equal(admitted.started,true);assert.equal(admitted.useMemory,true);
 await h.memory.mutateMemory(h.B,state,{type:'enabled',value:false});assert.equal(await h.r.readRelationship(h.A,'u',1,2),null);
});
test('maximum compact provenance remains inside the 1536-byte contract',()=>{
 const supports=Array.from({length:8},(_,n)=>({id:crypto.randomUUID(),hash:'a'.repeat(64),source:100+n}));
 const document={v:1,supports,feeling:{emotion:'embarrassment',intensity:2,confidence:2,source:123,start:0,end:240,hash:'a'.repeat(64),at:1795900000,count:1000}};
 assert(Buffer.byteLength(JSON.stringify(document))<=1536);
});

test('a relationship write failure after publication never refunds, regenerates or loses dialogue',async t=>{
 const h=await require('./helpers/chat-operations-harness.cjs').setup(t);
 for(const file of ['029_narrative_memory.sql','031_visual_context.sql'])await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
 await h.db.execute('CREATE TABLE recovery_jobs(name TEXT PRIMARY KEY)');
 for(const file of ['033_individual_learning.sql','034_relationship_context.sql'])await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
 const memory=loader()('lib/narrative-memory.ts');let state=await memory.createMemory(h.db,'123456789',1);await memory.mutateMemory(h.db,state,{type:'enabled',value:true});
 const transaction=h.db.transaction.bind(h.db);let injected=0;
 h.db.transaction=async(...args)=>{const tx=await transaction(...args),execute=tx.execute.bind(tx);tx.execute=async q=>{if(/INSERT OR IGNORE INTO relationship_context_states/.test(q.sql??q)){injected++;throw Error('synthetic optional relationship failure')}return execute(q)};return tx};
 const r=h.route({profile:'recurring_free',provider:async prompt=>{const nonce=/<V:([^>]+)>/.exec(prompt)[1];return reply+'<V:'+nonce+'>'+JSON.stringify({v:3,o:[],e:[1,1,1,0,reply.length]})}}),request_id=crypto.randomUUID();
 const response=await r.post({message:'Hola',request_id});assert.equal(response.status,200);assert.equal((await response.json()).response,reply);assert.equal(injected,1);assert.equal(r.counts.provider,1);
 const op=(await h.db.execute({sql:'SELECT status,user_message_id,assistant_message_id FROM chat_operations WHERE request_id=?',args:[request_id]})).rows[0];assert.equal(op.status,'published');assert(op.user_message_id&&op.assistant_message_id);
 await r.post({message:'Hola',request_id});assert.equal(r.counts.provider,1);
});

test('third-party, hypothetical and future activities never become shared familiarity',async t=>{
 const h=await begin(t),item={id:'e',kind:'event',key:'shared',source:1,start:0,end:20,confirmed:true};
 for(const text of ['Mi amigo y yo compartimos una excursion juntos.','Our picnic together will happen tomorrow.','Nuestro picnic juntos no ocurrio.']){
  assert.equal(R.eligibleExperiences({...h.state,memory:{...h.state.memory,items:[{...item,text}]}}).length,0,text);
 }
 assert.equal(R.eligibleExperiences({...h.state,memory:{...h.state.memory,items:[{...item,text:'Nuestro picnic juntos.'}]}}).length,1);
});

test('male English character uses the same relationship engine with his approved personality',async t=>{
 const h=await require('./helpers/chat-operations-harness.cjs').setup(t);
 await h.db.execute("UPDATE user_characters SET archetype='writer' WHERE id=2");
 for(const file of ['029_narrative_memory.sql','031_visual_context.sql'])await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
 await h.db.execute('CREATE TABLE recovery_jobs(name TEXT PRIMARY KEY)');
 for(const file of ['033_individual_learning.sql','034_relationship_context.sql'])await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations',file),'utf8'));
 const memory=loader()('lib/narrative-memory.ts');let state=await memory.createMemory(h.db,'123456789',2);await memory.mutateMemory(h.db,state,{type:'enabled',value:true});
 const text="I'm glad to share this afternoon with you.",r=h.route({profile:'habitual',provider:async prompt=>{assert(prompt.includes('Fiction CHARACTER R='));const nonce=/<V:([^>]+)>/.exec(prompt)[1];return text+'<V:'+nonce+'>'+JSON.stringify({v:3,o:[],e:[1,1,1,0,text.length]})}});
 const response=await r.post({character_id:2,message:'Hello'});assert.equal(response.status,200);assert.equal(r.counts.provider,1);
 const rows=(await h.db.execute('SELECT character_id,state_json FROM relationship_context_states')).rows;assert.equal(rows.length,1);assert.equal(rows[0].character_id,2);assert.equal(JSON.parse(rows[0].state_json).feeling.emotion,'joy');
});
