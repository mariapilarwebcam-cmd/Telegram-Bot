const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {loader,root}=require('./helpers/narrative-memory-harness.cjs'),pure=loader(),P=pure('lib/commercial-policy.ts'),S=pure('lib/commercial-signals.ts');
function fixture(t){
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t),n=h.native;
 const has=name=>n.prepare("SELECT 1 FROM sqlite_schema WHERE name=?").get(name);
 for(const f of ['014_commercial_events_preferences.sql','015_commercial_opportunities.sql'])if(!has(f.startsWith('014')?'commercial_events':'commercial_opportunities'))n.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'));
 if(!has('recovery_jobs'))n.exec('CREATE TABLE recovery_jobs(name TEXT PRIMARY KEY)');
 for(const f of ['031_visual_context.sql','033_individual_learning.sql','034_relationship_context.sql'])if(!has(f.startsWith('031')?'visual_context_states':f.startsWith('033')?'narrative_learning_feedback':'relationship_context_states'))n.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'));
 n.exec(fs.readFileSync(path.join(root,'migrations/035_commercial_multimedia.sql'),'utf8'));
 if(!n.prepare('PRAGMA table_info(commercial_controls)').all().some(c=>c.name==='context_json'))n.exec(fs.readFileSync(path.join(root,'migrations/030_commercial_context.sql'),'utf8'));
 const load=loader({env:h.env,'./audio-operation-adapter':{protectedAudioEnabled:()=>true},'./audio-r2':{privateAudioStorageReady:()=>true},'./ai':{assertDurableAudioProvidersReady(){}}}),M=load('lib/commercial-media.ts');
 const message=()=>Number(n.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','Synthetic local message')").run().lastInsertRowid);
 return {...h,n,load,M,message};
}
test('policy centralizes all five approved profiles and shared caps; explicit requests bypass spontaneous limits',()=>{
 assert.deepEqual(JSON.parse(JSON.stringify(P.COMMERCIAL_PROFILES)),{new_free:{turns:6,seconds:3600,daily:2,weekly:4},recurring_free:{turns:12,seconds:86400,daily:1,weekly:2},occasional:{turns:8,seconds:21600,daily:1,weekly:4},habitual:{turns:6,seconds:21600,daily:2,weekly:6},vip:{turns:8,seconds:43200,daily:1,weekly:4}});
 for(const profile of Object.keys(P.COMMERCIAL_PROFILES)){
 const x={daily:0,weekly:0,globalDaily:0,globalWeekly:0,lastAt:0,lastSequence:0,sequence:100,now:1000000,unproductive:0,pausedUntil:0};
 assert(P.commercialWindow(profile,x));assert(!P.commercialWindow(profile,{...x,globalDaily:2}));assert(!P.commercialWindow(profile,{...x,globalWeekly:6}));assert(P.commercialWindow(profile,{...x,globalWeekly:99},true));
 }
});
test('035 exact schema, integrity, preservation, rollback and absence are local and fail closed',async t=>{
 const h=fixture(t);assert.equal(await h.M.mediaSchema(h.db),true);assert.equal(h.n.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(h.n.prepare('PRAGMA foreign_key_check').all().length,0);
 const schema=h.load('lib/commercial-media-schema.ts');assert.equal(await schema.mediaSchema({execute:async()=>({rows:[]})}),false);
 await assert.rejects(schema.mediaSchema({execute:async()=>({rows:[{name:'commercial_media_events',sql:'wrong'}]})}),/incompatible/);
});
test('shared limits are transactionally visible across two independent SQLite connections',async t=>{
 const h=fixture(t),m=h.message(),tx=await h.db.transaction('write');await h.M.recordAction(tx,'u',1,'photo','one',m,100);await tx.commit();
 const {DatabaseSync}=require('node:sqlite'),second=new DatabaseSync(h.file);
 const db={execute:async q=>{const rows=second.prepare(q.sql??q).all(...q.args??[]);return {rows}}};
 assert.equal((await h.M.windowState(db,'u',1,110)).globalDaily,1);
 const m2=h.message(),tx2=await h.db.transaction('write');await h.M.recordAction(tx2,'u',1,'audio','two',m2,120);await tx2.commit();
 try{
  const ordinary=await h.M.mediaPreflight(db,'u',1,'habitual',999)
  const explicit=await h.M.mediaPreflight(db,'u',1,'habitual',999,true)
  assert.equal(ordinary.eligible,false)
  assert.equal(explicit.eligible,true)
  assert.equal(explicit.spontaneousEligible,false)
  assert.equal(explicit.spontaneousReason,'cooldown')
 }finally{second.close()}
});
test('commercial preference correction and forgetting preserve other preferences and exclude earlier sources',async t=>{
 const h=fixture(t);let r=await h.M.mutateCommercial(h.db,'u',1,0,{type:'prefer',tag:'medium:audio'});
 r=await h.M.mutateCommercial(h.db,'u',1,r.revision,{type:'prefer',tag:'scene:garden'});
 r=await h.M.mutateCommercial(h.db,'u',1,r.revision,{type:'avoid',tag:'medium:audio'});
 assert.equal(r.state.preferences.find(x=>x.tag==='medium:audio').choice,'avoid');
 r=await h.M.mutateCommercial(h.db,'u',1,r.revision,{type:'forget',tag:'medium:audio'});
 assert.equal(r.state.preferences.length,1);assert(r.floor>0);assert(r.state.barriers);
 await assert.rejects(h.M.mutateCommercial(h.db,'u',1,0,{type:'clear'}),/conflict/);
 await assert.rejects(h.M.mutateCommercial(h.db,'other',1,0,{type:'clear'}),/owner_invalid/);
});
test('client observations cannot claim acquisitions, rights or payments',async t=>{
 const h=fixture(t);
 for(const kind of ['acquired','published','economic_debit','interest'])await assert.rejects(h.M.observeMedia(h.db,'u',{character:1,media:'audio',reference:'unknown',kind}),/observation_invalid/);
 assert.equal(h.n.prepare('SELECT count(*) n FROM inventory_operation_results').get().n,0);
});
test('F v2 reuses ordinary context and rejects sensitive, negated, stale or malformed hints',()=>{
 const turns=[{role:'assistant',content:'I am at the beach.'},{role:'user',content:'A photo please.'}],signal={v:2,fit:'yes',media:'photo',scene:'sunset_beach',source:{turn:0,start:0,end:18}};
 assert(S.validateCommercialSignal(signal,turns));
 for(const text of ['Quiero un audio.','I want a photo.']){
  const v={v:2,fit:'yes',media:text.includes('audio')?'audio':'photo',scene:null,source:{turn:0,start:0,end:text.length}};
  assert(S.validateCommercialSignal(v,[{role:'user',content:text}]));
 }
 for(const text of ['I was at the beach yesterday.','I am not at the beach.','I am lonely at the beach.'])assert.equal(S.validateCommercialSignal({...signal,source:{turn:0,start:0,end:text.length}},[{role:'assistant',content:text}]),undefined,text);
 const split=pure('lib/chat-auxiliary-protocol.ts').splitChatAuxiliary;
 for(const tail of ['<F:f>{"v":2,','< F:','<F:f>{"v":2,"fit":"yes"}'])assert.equal(split('Visible.'+tail,turns,undefined,'f').reply,'Visible.');
});
test('audio promotions are OFF without owner authorization and integral bound evidence',()=>{
 const A=pure('lib/commercial-promotions.ts');assert.equal(A.promotionConfiguration({}).enabled,false);
 assert.equal(A.promotionConfiguration({COMMERCIAL_AUDIO_PROMO_ENABLED:'true',COMMERCIAL_AUDIO_PROMO_OWNER_AUTHORIZED:'true'}).enabled,false);
});
test('new audio opportunity can be accepted once without changing existing request identities',async t=>{
 const h=fixture(t),A=h.load('lib/commercial-audio.ts'),character=h.n.prepare('SELECT * FROM user_characters WHERE id=1').get(),message=h.message();
 const prepared=await A.prepareCommercialAudio(h.db,{userId:'u',character,sequence:100,messageId:message,profile:'new_free',level:1,presentationLevel:1,lang:'en',signal:{scene:null}});
 assert(prepared.opportunity);
 const body=h.body({commercial_opportunity_id:prepared.opportunity.id}),before=h.one("SELECT gems,purchased_gems FROM users WHERE telegram_id='u'");
 const response=await h.generate(body);assert.equal(response.status,200);const result=await response.json();assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);
 const replay=await h.generate(body);assert.equal(replay.status,200);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);
 assert.equal(h.n.prepare('SELECT count(*) n FROM inventory_operation_results').get().n,1);
});
module.exports={fixture};

function promoEnv(h){
 Object.assign(h.env,{COMMERCIAL_AUDIO_PROMO_ENABLED:'true',COMMERCIAL_AUDIO_PROMO_OWNER_AUTHORIZED:'true',COMMERCIAL_AUDIO_PROMO_CAMPAIGN:'synthetic-local',COMMERCIAL_AUDIO_PROMO_COST_EVIDENCE_SHA256:'a'.repeat(64),COMMERCIAL_AUDIO_PROMO_INTEGRAL_BOUND_MICROUSD:'2000'});
}
async function opportunity(h,extra={}){
 return h.load('lib/commercial-audio.ts').prepareCommercialAudio(h.db,{userId:'u',character:h.n.prepare('SELECT * FROM user_characters WHERE id=1').get(),sequence:100,messageId:h.message(),profile:'new_free',level:1,presentationLevel:1,lang:'en',signal:{scene:null},...extra});
}
test('confirmed promotion uses only server budget, no gems, inventory or VIP; replay consumes nothing',async t=>{
 const h=fixture(t);promoEnv(h);h.token();const p=await opportunity(h);assert.equal(p.opportunity.mode,'audio_promo');
 const before=h.one("SELECT gems,purchased_gems,audio_tokens FROM users WHERE telegram_id='u'"),stock=h.one('SELECT count(*) n FROM user_inventory').n;
 const body=h.body({commercial_opportunity_id:p.opportunity.id});assert.equal((await h.generate(body)).status,200);
 assert.deepEqual(h.one("SELECT gems,purchased_gems,audio_tokens FROM users WHERE telegram_id='u'"),before);assert.equal(h.one('SELECT count(*) n FROM user_inventory').n,stock);
 assert.equal(h.one("SELECT count(*) n FROM commercial_promotion_budgets WHERE user_id='u'").n,1);assert.equal(h.one("SELECT state FROM commercial_promotion_budgets WHERE user_id='u'").state,'settled');
 await h.generate(body);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);
 assert.equal(h.one("SELECT SUM(spent_microusd) n FROM commercial_promotion_budgets WHERE state='counter'").n,4000);
});
test('uncertain promotion retains budget and never retries or consumes another resource',async t=>{
 const h=fixture(t);promoEnv(h);const p=await opportunity(h),body=h.body({commercial_opportunity_id:p.opportunity.id});h.state.ttsFailure=true;
 const before=h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'");await h.generate(body);await h.generate(body);
 assert.deepEqual(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'"),before);assert.equal(h.calls.tts,1);
 const r=h.one("SELECT state,reserved_microusd,operation_id FROM commercial_promotion_budgets WHERE user_id='u'");assert.equal(r.state,'held');assert.equal(r.reserved_microusd,2000);assert(r.operation_id);
});
test('malicious or stale audio acceptance fails before consumption and new inference',async t=>{
 const h=fixture(t),p=await opportunity(h);await h.M.mutateCommercial(h.db,'u',1,0,{type:'block',media:'audio'});
 const before=h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'");const response=await h.generate(h.body({commercial_opportunity_id:p.opportunity.id}));
 assert.equal(response.status,503);assert.deepEqual(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'"),before);assert.equal(h.calls.phrase,0);assert.equal(h.one('SELECT count(*) n FROM inventory_operation_results').n,0);
});
test('audio replay remains available with 035 absent and voices rotated',async t=>{
 const h=fixture(t);const body=h.body();assert.equal((await h.generate(body)).status,200);
 h.n.exec('PRAGMA foreign_keys=OFF;DROP TABLE commercial_followups;DROP TABLE commercial_media_events;DROP TABLE commercial_learning_states;DROP TABLE commercial_promotion_budgets;DROP TABLE commercial_audio_opportunities;PRAGMA foreign_keys=ON');
 delete h.env.AUDIO_VOICE_BINDINGS_JSON;assert.equal((await h.generate(body)).status,200);assert.equal(h.calls.tts,1);
});
test('client playback observations are idempotent, isolated, ordered and never mean satisfaction',async t=>{
 const h=fixture(t),p=await opportunity(h),id=p.opportunity.id;
 await h.M.observeMedia(h.db,'u',{character:1,media:'audio',reference:id,kind:'presented'});
 assert.equal(h.one("SELECT count(*) n FROM commercial_media_events WHERE kind='presented'").n,1);
 await h.M.observeMedia(h.db,'u',{character:1,media:'audio',reference:id,kind:'presented'});
 assert.equal(h.one("SELECT count(*) n FROM commercial_media_events WHERE kind='presented'").n,1);
 await assert.rejects(h.M.observeMedia(h.db,'other',{character:1,media:'audio',reference:id,kind:'play_started'}),/owner_invalid/);
 assert.equal((await h.generate(h.body({commercial_opportunity_id:id}))).status,200);
 await assert.rejects(h.M.observeMedia(h.db,'u',{character:1,media:'audio',reference:id,kind:'play_ended'}),/order/);
 for(const kind of ['delivered','play_started','play_ended'])await h.M.observeMedia(h.db,'u',{character:1,media:'audio',reference:id,kind});
 assert.equal(h.one("SELECT count(*) n FROM commercial_media_events WHERE kind='play_ended'").n,1);
 assert.equal((await h.load('lib/commercial-media-learning.ts').mediaAffinity(h.db,'u',1,'audio',null)).score,0);
});
test('forget blocks replayed historical audio from reconstructing commercial learning',async t=>{
 const h=fixture(t),body=h.body();assert.equal((await h.generate(body)).status,200);const count=h.one("SELECT count(*) n FROM commercial_media_events WHERE kind='acquired'").n;assert.equal(count,1);
 const r=await h.M.mutateCommercial(h.db,'u',1,0,{type:'clear'});
 await h.load('lib/commercial-audio.ts').synchronizeAudioCommerce(h.db,'u',1);
 assert.equal(h.one("SELECT count(*) n FROM commercial_media_events WHERE kind='acquired'").n,count);
 assert.equal((await h.load('lib/commercial-media-learning.ts').mediaAffinity(h.db,'u',1,'audio',null)).samples,0);
});
test('commercial learning needs three independent contents on two dates; preferences apply immediately',async t=>{
 const h=fixture(t),L=h.load('lib/commercial-media-learning.ts'),now=Math.floor(Date.now()/1000),message=h.message();
 for(let i=0;i<3;i++)await h.M.mediaEvent(h.db,{user:'u',character:1,media:'audio',reference:'test:'+i,kind:'acquired',key:'test:'+i,source:'server',message,payload:{funding:'gems'},now:now-i*86400});
 const learned=await L.mediaAffinity(h.db,'u',1,'audio',null);assert(learned.score>0);assert.equal(learned.samples,3);
 await h.M.mutateCommercial(h.db,'u',1,0,{type:'avoid',tag:'medium:audio'});assert.equal((await L.mediaAffinity(h.db,'u',1,'audio',null)).veto,true);
});
test('035 rolls back on injected failure and rejects additional sidecar triggers without weakening old validators',async t=>{
 const h=fixture(t),schema=h.load('lib/commercial-media-schema.ts');
 h.n.exec("CREATE TRIGGER unapproved_media BEFORE UPDATE ON commercial_learning_states BEGIN SELECT 1; END");
 await assert.rejects(schema.mediaSchema(h.db),/incompatible/);h.n.exec('DROP TRIGGER unapproved_media');
 const {DatabaseSync}=require('node:sqlite'),local=new DatabaseSync(':memory:');try{
 local.exec('PRAGMA foreign_keys=ON;CREATE TABLE users(telegram_id TEXT PRIMARY KEY);CREATE TABLE user_characters(id INTEGER PRIMARY KEY);CREATE TABLE conversation_history(id INTEGER PRIMARY KEY);CREATE TABLE inventory_operation_results(id INTEGER PRIMARY KEY);CREATE TABLE relationship_context_states(id INTEGER);CREATE TABLE commercial_opportunities(id TEXT);CREATE TABLE multimedia_operation_details(id INTEGER)');
 const sql=fs.readFileSync(path.join(root,'migrations/035_commercial_multimedia.sql'),'utf8');
 assert.throws(()=>local.exec(sql.replace('COMMIT;','SELECT nonexistent_035();COMMIT;')));if(local.isTransaction)local.exec('ROLLBACK');
 assert.equal(local.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='commercial_media_events'").get().n,0);
 local.exec(sql);assert.equal(local.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 }finally{local.close()}
});

test('actual concurrent SQLite writers cannot exceed shared per-user limits across characters',async t=>{
 const h=fixture(t),cols=h.n.prepare('PRAGMA table_info(user_characters)').all().map(c=>c.name),row=h.n.prepare('SELECT * FROM user_characters WHERE id=1').get();
 for(const id of [101,102])h.n.prepare('INSERT INTO user_characters('+cols.join(',')+') VALUES('+cols.map(()=>'?').join(',')+')').run(...cols.map(k=>k==='id'?id:row[k]));
 const seed=h.message(),tx=await h.db.transaction('write');await h.M.recordAction(tx,'u',1,'photo','seed',seed,10);await tx.commit();
 const messages=[101,102].map(character=>Number(h.n.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',?,'assistant','Local candidate')").run(character).lastInsertRowid));
 const {Worker}=require('node:worker_threads'),gate=new Int32Array(new SharedArrayBuffer(4));let ready=0;const workers=[];
 const jobs=[101,102].map((character,i)=>new Promise((resolve,reject)=>{
 const code=`const {parentPort,workerData:w}=require('node:worker_threads'),{DatabaseSync}=require('node:sqlite'),n=new DatabaseSync(w.file);n.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=10000');const db={async execute(q){if(typeof q==='string')q={sql:q};const s=n.prepare(q.sql);if(s.columns().length)return {rows:s.all(...q.args??[]),rowsAffected:n.prepare('SELECT changes() n').get().n};const r=s.run(...q.args??[]);return {rows:[],rowsAffected:r.changes}}};const M=require(w.loader).loader()('lib/commercial-media.ts');parentPort.postMessage('ready');Atomics.wait(new Int32Array(w.gate),0,0);(async()=>{try{n.exec('BEGIN IMMEDIATE');const f=await M.mediaPreflight(db,'u',w.character,'habitual',100);if(f?.eligible)await M.recordAction(db,'u',w.character,'audio','concurrent:'+w.character,w.message,100);n.exec('COMMIT');parentPort.postMessage({accepted:!!f?.eligible})}catch(e){if(n.isTransaction)n.exec('ROLLBACK');throw e}finally{n.close()}})().catch(e=>{throw e})`;
 const worker=new Worker(code,{eval:true,workerData:{file:h.file,character,message:messages[i],loader:require.resolve('./helpers/narrative-memory-harness.cjs'),gate:gate.buffer}});workers.push(worker);
 worker.on('error',reject);worker.on('message',x=>{if(x==='ready'){if(++ready===2){Atomics.store(gate,0,1);Atomics.notify(gate,0,2)}}else resolve(x)});worker.on('exit',code=>{if(code)reject(Error('worker exit '+code))});
 }));
 const results=await Promise.all(jobs);await Promise.all(workers.map(w=>w.threadId===-1?Promise.resolve():new Promise(r=>w.on('exit',r))));
 assert.equal(results.filter(x=>x.accepted).length,1);assert.equal(h.one("SELECT count(*) n FROM commercial_media_events WHERE kind='action'").n,2);
});
test('follow-up is contextual, acquired-only, once per content and once per week',async t=>{
 const h=fixture(t),message=h.message(),now=Math.floor(Date.now()/1000),F=h.load('lib/commercial-followups.ts');
 await h.M.mediaEvent(h.db,{user:'u',character:1,media:'audio',reference:'audio:synthetic',kind:'acquired',key:'followup-source',source:'server',message,now:now-3*86400,payload:{funding:'gems'}});
 for(let i=0;i<2;i++)h.n.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'user','A new turn')").run();
 const input={user:'u',character:1,message:h.message(),sequence:100,profile:'habitual',latest:'We were discussing that audio.',language:'en',name:'Individual'};
 assert.equal(await F.prepareCommercialFollowup(h.db,{...input,latest:'Tell me about your day.'}),null);
 assert.match(await F.prepareCommercialFollowup(h.db,input),/What did you think/);
 assert.equal(await F.prepareCommercialFollowup(h.db,{...input,message:h.message(),sequence:200}),null);
 assert.equal(h.one("SELECT count(*) n FROM commercial_followups").n,1);
});
test('only confirmed exposed and matured opportunities can become unanswered, never unshown offers',async t=>{
 const h=fixture(t),p=await opportunity(h),now=Math.floor(Date.now()/1000),F=h.load('lib/commercial-followups.ts');
 h.n.prepare('UPDATE commercial_audio_opportunities SET created_at=?,expires_at=? WHERE id=?').run(now-3*86400,now-2*86400,p.opportunity.id);
 for(let i=0;i<3;i++)h.n.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'user','Later turn')").run();
 assert.equal(await F.matureCommercialExposures(h.db,'u',1),0);
 await h.M.mediaEvent(h.db,{user:'u',character:1,media:'audio',reference:p.opportunity.id,kind:'presented',key:'real-exposure',source:'client',message:p.opportunity.message_id,now:now-3*86400});
 assert.equal(await F.matureCommercialExposures(h.db,'u',1),1);assert.equal(await F.matureCommercialExposures(h.db,'u',1),0);
 assert.equal(h.one("SELECT count(*) n FROM commercial_media_events WHERE kind='rejected'").n,0);
});
test('correction CAS and consent changes are visible through a separate physical connection',async t=>{
 const h=fixture(t),{DatabaseSync}=require('node:sqlite'),n=new DatabaseSync(h.file),adapter=require('./helpers/narrative-memory-harness.cjs').connect(n);
 try{
 await h.M.mutateCommercial(h.db,'u',1,0,{type:'prefer',tag:'medium:audio'});
 await assert.rejects(h.M.mutateCommercial(adapter,'u',1,0,{type:'avoid',tag:'medium:audio'}),/conflict/);
 const current=await h.M.commercialState(adapter,'u',1);assert.equal(current.revision,1);
 await h.M.mutateCommercial(adapter,'u',1,1,{type:'enabled',value:false});assert.equal((await h.M.mediaPreflight(h.db,'u',1,'habitual',100,true)).eligible,false);
 }finally{n.close()}
});

test('global promotional budget exhaustion rolls back acceptance without touching user resources',async t=>{
 const h=fixture(t);promoEnv(h);const p=await opportunity(h),campaign=h.env.COMMERCIAL_AUDIO_PROMO_CAMPAIGN,date=new Date().toISOString().slice(0,10);
 h.n.prepare("INSERT INTO commercial_promotion_budgets(budget_key,campaign,state,reserved_microusd) VALUES(?,?,'counter',20000)").run('day:'+date,campaign);
 const before=h.one("SELECT gems,purchased_gems FROM users WHERE telegram_id='u'"),response=await h.generate(h.body({commercial_opportunity_id:p.opportunity.id}));
 assert.equal(response.status,503);assert.deepEqual(h.one("SELECT gems,purchased_gems FROM users WHERE telegram_id='u'"),before);assert.equal(h.calls.phrase,0);assert.equal(h.one("SELECT count(*) n FROM commercial_promotion_budgets WHERE user_id='u'").n,0);assert.equal(h.one('SELECT count(*) n FROM inventory_operation_results').n,0);
});
test('commercial projection failure after publication cannot refund, charge twice or regenerate',async t=>{
 const h=fixture(t),p=await opportunity(h),body=h.body({commercial_opportunity_id:p.opportunity.id});
 h.faults.push({pattern:/INSERT INTO commercial_media_events/,remaining:2});
 assert.equal((await h.generate(body)).status,200);assert.equal((await h.generate(body)).status,200);
 assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.one("SELECT refunded FROM inventory_operation_results").refunded,0);assert.equal(h.one("SELECT count(*) n FROM inventory_operation_results").n,1);
});
test('new media preferences correct and forget legacy scene preferences without changing narrative intensity',async t=>{
 const h=fixture(t),state={v:1,pace:{value:'sfw',source:1},preferences:[{tag:'scene:garden',choice:'avoid',source:1}],control_source:0};
 h.n.prepare('INSERT INTO commercial_controls(user_id,character_id,blocked,context_json) VALUES(?,?,?,?)').run('u',1,1,JSON.stringify(state));
 await h.M.mutateCommercial(h.db,'u',1,0,{type:'forget',tag:'scene:garden'});
 const old=JSON.parse(h.one('SELECT context_json FROM commercial_controls').context_json);assert.equal(old.pace.value,'sfw');assert.equal(old.preferences.length,0);
 await h.M.mutateCommercial(h.db,'u',1,1,{type:'resume',media:'photo'});assert.equal(h.one('SELECT blocked FROM commercial_controls').blocked,0);
});
test('commercial analytics distinguishes playback from satisfaction and bounds from billed cost',async t=>{
 const h=fixture(t),p=await opportunity(h);await h.M.observeMedia(h.db,'u',{character:1,media:'audio',reference:p.opportunity.id,kind:'presented'});
 await h.generate(h.body({commercial_opportunity_id:p.opportunity.id}));
 const report=await h.load('lib/commercial-media-analytics.ts').multimediaPerformanceReport(h.db,'u',1);
 assert.equal(report.media.audio.presented,1);assert.equal(report.media.audio.acquired,1);assert.equal(report.media.audio.satisfaction,null);assert.equal(report.net_margin,null);assert.equal(report.promotion.reported_cost_microusd,null);
});
test('new photo opportunities share policy and require current commercial revision on acceptance',async t=>{
 const h=fixture(t);h.commerce={...h.commerce,commercialPhotoStorageReady:async()=>true,commercialPhotoGenerationReady:async()=>true};const photo=require('./helpers/commercial-opportunities-harness.cjs').moduleFor(h,{f:true}),character={...h.n.prepare('SELECT * FROM user_characters WHERE id=1').get()};
 // Explicit requests remain admissible despite exhausted spontaneous caps.
 const stringSQL=db=>({execute:q=>db.execute(typeof q==='string'?{sql:q}:q),async transaction(mode){const tx=await db.transaction(mode);return {...tx,execute:q=>tx.execute(typeof q==='string'?{sql:q}:q)}}});
 const compatible=stringSQL(h.db);
 const result=await photo.prepareCommercialOpportunity(compatible,{userId:'u',character,level:1,presentationLevel:1,faceLevel:1,f:true,profile:'new_free',explicit:true,signal:{v:2,fit:'yes',media:'photo',scene:'garden',source:{turn:0,start:0,end:6}},messageId:h.message(),sequence:100,text:'quiero foto jardin',contextText:'garden',eligible:true,lang:'es',privateReady:true});
 assert(result.opportunity);assert.equal(JSON.parse(result.opportunity.context_json).media_revision,0);
 const r=await h.M.mutateCommercial(h.db,'u',1,0,{type:'block',media:'photo'});assert.equal(r.revision,1);
 const context=h.load('lib/commercial-context.ts');await assert.rejects(context.revalidateCommercialTerms(compatible,'u',1,JSON.parse(result.opportunity.context_json)),/context_changed/);
});

test('035 coexists with full approved E D F 031 032 033 034 validators and preserves installed data',async t=>{
 const h=require('./helpers/phase2-integrated-fixture.cjs').fixture(t);
 for(const f of ['033_individual_learning.sql','034_relationship_context.sql'])h.a.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'));
 const before=h.a.prepare("SELECT name,type,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all(),users=h.a.prepare('SELECT * FROM users ORDER BY telegram_id').all();
 h.a.exec(fs.readFileSync(path.join(root,'migrations/035_commercial_multimedia.sql'),'utf8'));
 assert.equal(await h.load('lib/commercial-media-schema.ts').mediaSchema(h.A),true);
 assert.deepEqual(h.a.prepare('SELECT * FROM users ORDER BY telegram_id').all(),users);
 for(const old of before)assert.deepEqual(h.a.prepare('SELECT name,type,sql FROM sqlite_schema WHERE name=?').get(old.name),old);
 assert.equal(h.a.prepare('PRAGMA foreign_key_check').all().length,0);
 assert.equal(await h.load('lib/relationship-context-schema.ts').relationshipSchema(h.A),true);
 await h.m.requireMultimediaCompatibility(h.A);
});

test('two independent writers cannot reserve two promotional samples for the same user and campaign',async t=>{
 const h=fixture(t),ids=[crypto.randomUUID(),crypto.randomUUID()],messages=[h.message(),h.message()];
 ids.forEach((id,i)=>h.n.prepare("INSERT INTO commercial_audio_opportunities(id,user_id,character_id,message_id,mode,revision,context_json,invitation,expires_at) VALUES(?,'u',1,?,'audio_promo',0,'{}','Synthetic local offer',unixepoch()+86400)").run(id,messages[i]));
 const {Worker}=require('node:worker_threads'),gate=new Int32Array(new SharedArrayBuffer(4));let ready=0;const workers=[];
 const results=await Promise.all(ids.map(opportunity=>new Promise((resolve,reject)=>{
 const code=`const {parentPort,workerData:w}=require('node:worker_threads'),{DatabaseSync}=require('node:sqlite'),n=new DatabaseSync(w.file);n.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=10000');const tx={async execute(q){if(typeof q==='string')q={sql:q};const s=n.prepare(q.sql);if(s.columns().length)return {rows:s.all(...q.args??[]),rowsAffected:n.prepare('SELECT changes() n').get().n};const r=s.run(...q.args??[]);return {rows:[],rowsAffected:r.changes}}};const A=require(w.loader).loader()('lib/commercial-promotions.ts');parentPort.postMessage('ready');Atomics.wait(new Int32Array(w.gate),0,0);(async()=>{try{n.exec('BEGIN IMMEDIATE');await A.reserveAudioPromotion(tx,{user:'u',opportunity:w.opportunity,request:w.request},{enabled:true,campaign:'concurrency',max:2000,daily:20000,monthly:200000,bound:2000,pauseSeconds:604800});n.exec('COMMIT');parentPort.postMessage({accepted:true})}catch(e){if(n.isTransaction)n.exec('ROLLBACK');if(!/already_claimed/.test(e.message))throw e;parentPort.postMessage({accepted:false})}finally{n.close()}})().catch(e=>{throw e})`;
 const worker=new Worker(code,{eval:true,workerData:{file:h.file,opportunity,request:crypto.randomUUID(),loader:require.resolve('./helpers/narrative-memory-harness.cjs'),gate:gate.buffer}});workers.push(worker);
 worker.on('error',reject);worker.on('message',x=>{if(x==='ready'){if(++ready===2){Atomics.store(gate,0,1);Atomics.notify(gate,0,2)}}else resolve(x)});worker.on('exit',c=>{if(c)reject(Error('worker exit '+c))});
 })));
 await Promise.all(workers.map(w=>w.threadId===-1?Promise.resolve():new Promise(r=>w.on('exit',r))));
 assert.equal(results.filter(x=>x.accepted).length,1);
 assert.equal(h.one("SELECT count(*) n FROM commercial_promotion_budgets WHERE user_id='u'").n,1);
 assert.equal(h.one("SELECT SUM(reserved_microusd) n FROM commercial_promotion_budgets WHERE state='counter'").n,4000);
 assert.equal(h.one('SELECT count(*) n FROM inventory_operation_results').n,0);
});

test('published bilingual explicit preferences update immediately with verifiable provenance',async t=>{
 const h=fixture(t),L=h.load('lib/commercial-media-learning.ts');
 async function publish(text){
 const id=crypto.randomUUID(),rid='m1_'+'a'.repeat(32)+'_'+crypto.randomUUID();
 h.n.prepare("INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units) VALUES(?,'u',?,1,'intent',?,0,1,'bonus',1)").run(id,rid,text);
 h.n.prepare("UPDATE chat_operations SET status='provider_started' WHERE id=?").run(id);h.n.prepare("UPDATE chat_operations SET status='response_ready',response_text='Reply' WHERE id=?").run(id);
 const u=Number(h.n.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'user',?)").run(text).lastInsertRowid),a=h.message();
 h.n.prepare("UPDATE chat_operations SET status='published',user_message_id=?,assistant_message_id=?,result_json='{}' WHERE id=?").run(u,a,id);return u;
 }
 for(const text of ['Me gustan mas los audios que las fotos.','I prefer photos to audio.']){
 const source=await publish(text);assert.equal(await L.applyMediaDeclaration(h.db,'u',1,source,text),true);
 }
 const state=await h.M.commercialState(h.db,'u',1);assert(state.state.preferences.some(p=>p.tag==='medium:audio'));assert(state.state.preferences.some(p=>p.tag==='medium:photo'));assert(state.state.preferences.every(p=>p.source>0));
 await assert.rejects(L.applyMediaDeclaration(h.db,'other',1,1,'I prefer photos to audio.'),/owner_invalid/);
});

test('phase5 photo eligibility uses relevance and central limits rather than legacy hot reactions',async t=>{
 const h=fixture(t);h.commerce={...h.commerce,commercialPhotoStorageReady:async()=>true,commercialPhotoGenerationReady:async()=>true};
 const photo=require('./helpers/commercial-opportunities-harness.cjs').moduleFor(h,{f:true}),stringSQL=db=>({execute:q=>db.execute(typeof q==='string'?{sql:q}:q),async transaction(mode){const tx=await db.transaction(mode);return {...tx,execute:q=>tx.execute(typeof q==='string'?{sql:q}:q)}}}),db=stringSQL(h.db);
 const input={userId:'u',character:{...h.n.prepare('SELECT * FROM user_characters WHERE id=1').get()},level:1,presentationLevel:1,faceLevel:1,f:true,profile:'new_free',explicit:false,signal:{v:2,fit:'yes',media:'photo',scene:'garden',source:{turn:0,start:0,end:6}},messageId:h.message(),sequence:100,text:'Hola',contextText:'garden',eligible:false,lang:'es',privateReady:true};
 assert((await photo.prepareCommercialOpportunity(db,input)).opportunity);
 const next=await photo.prepareCommercialOpportunity(db,{...input,messageId:h.message(),sequence:101});assert.equal(next.opportunity,undefined);
 assert.equal(h.one("SELECT count(*) n FROM commercial_media_events WHERE kind='action'").n,1);
});
