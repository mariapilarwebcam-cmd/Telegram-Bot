const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
const {loader,root}=require('./helpers/narrative-memory-harness.cjs');
function fixture(t){
 const n=new DatabaseSync(':memory:');t.after(()=>n.close());
 n.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(telegram_id TEXT PRIMARY KEY,balance INTEGER DEFAULT 100);CREATE TABLE user_characters(id INTEGER PRIMARY KEY,telegram_id TEXT);CREATE TABLE conversation_history(id INTEGER PRIMARY KEY);CREATE TABLE inventory_operation_results(id INTEGER PRIMARY KEY,user_id TEXT,character_id INTEGER,operation_kind TEXT,status TEXT,refunded INTEGER DEFAULT 0,published_at INTEGER);CREATE TABLE commercial_opportunities(id TEXT);CREATE TABLE relationship_context_states(id INTEGER);CREATE TABLE multimedia_operation_details(id INTEGER);INSERT INTO users(telegram_id) VALUES('candidate');INSERT INTO user_characters VALUES(1,'candidate');INSERT INTO conversation_history VALUES(1)");
 n.exec(fs.readFileSync(path.join(root,'migrations/035_commercial_multimedia.sql'),'utf8'));
 const execute=async q=>{if(typeof q==='string')q={sql:q};const s=n.prepare(q.sql);if(s.columns().length)return{rows:s.all(...q.args??[]),rowsAffected:n.prepare('SELECT changes() n').get().n};const r=s.run(...q.args??[]);return{rows:[],rowsAffected:r.changes}};
 const db={execute,async transaction(){n.exec('BEGIN IMMEDIATE');let active=true;return{execute,async commit(){n.exec('COMMIT');active=false},async rollback(){if(active){n.exec('ROLLBACK');active=false}},close(){if(active){n.exec('ROLLBACK');active=false}}}}};
 const env={COMMERCIAL_AUDIO_PROMO_ENABLED:'true',COMMERCIAL_AUDIO_PROMO_OWNER_AUTHORIZED:'true',COMMERCIAL_AUDIO_PROMO_CAMPAIGN:'local',COMMERCIAL_AUDIO_PROMO_COST_EVIDENCE_SHA256:'a'.repeat(64),COMMERCIAL_AUDIO_PROMO_INTEGRAL_BOUND_MICROUSD:'2000'};
 const load=loader({env,'./audio-r2':{privateAudioStorageReady:()=>false},'./ai':{assertDurableAudioProvidersReady(){}}}),P=load('lib/commercial-promotions.ts'),now=2000000;
 function sample(id,at=now-8*86400){
 const user='sample-'+id;n.prepare('INSERT INTO users(telegram_id) VALUES(?)').run(user);
 n.prepare("INSERT INTO inventory_operation_results VALUES(?,?,1,'audio','succeeded',0,?)").run(id,user,at);
 n.prepare("INSERT INTO commercial_promotion_budgets(budget_key,campaign,user_id,operation_id,state) VALUES(?,'local',?,?,'settled')").run('once:local:'+user,user,id);
 }
 async function group(first,at=now-8*86400){for(let i=first;i<first+10;i++)sample(i,at)}
 const review=()=>n.prepare("SELECT * FROM commercial_promotion_budgets WHERE budget_key='review:local'").get();
 return{n,db,P,load,env,now,sample,group,review};
}
test('corrective pause persists across rejected acceptance rollback without consuming or reserving resources',async t=>{
 const h=fixture(t);await h.group(1);const id=crypto.randomUUID();
 h.n.prepare("INSERT INTO commercial_audio_opportunities(id,user_id,character_id,message_id,mode,revision,context_json,invitation,created_at,expires_at) VALUES(?,'candidate',1,1,'audio_promo',0,'{}','Offer',?,?)").run(id,h.now,h.now+86400);
 // Actual adapter pre-admission entry, independently committed before the funding transaction.
 const realNow=Date.now;Date.now=()=>h.now*1000;try{await h.load('lib/commercial-audio.ts').reviewPromotionAcceptance(h.db,'candidate',1,id)}finally{Date.now=realNow}
 const tx=await h.db.transaction();await assert.rejects(h.P.reserveAudioPromotion(tx,{user:'candidate',opportunity:id,request:crypto.randomUUID(),now:h.now}),/paused/);await tx.rollback();
 assert.equal(h.review().paused_until,h.now+604800);assert.equal(h.review().samples,10);
 assert.equal(h.n.prepare("SELECT balance FROM users WHERE telegram_id='candidate'").get().balance,100);
 assert.equal(h.n.prepare("SELECT count(*) n FROM commercial_promotion_budgets WHERE reserved_microusd>0").get().n,0);
 assert.equal(h.n.prepare("SELECT status FROM commercial_audio_opportunities WHERE id=?").get(id).status,'ready');
});
test('corrective converted group advances and a historical conversion cannot immunize a later group',async t=>{
 const h=fixture(t);await h.group(1);h.n.prepare("INSERT INTO commercial_media_events(event_key,user_id,character_id,media,reference,kind,source,payload_json,created_at) VALUES('conversion','sample-1',1,'audio','paid','acquired','server','{\"funding\":\"gems\"}',?)").run(h.now-7*86400);
 assert.equal(await h.P.reviewAudioPromotionCampaign(h.db,undefined,h.now),false);assert.equal(h.review().samples,10);
 assert.equal(h.n.prepare("SELECT count(*) n FROM commercial_promotion_budgets WHERE budget_key LIKE 'review-sample:%'").get().n,10);
 await h.group(11);assert.equal(await h.P.reviewAudioPromotionCampaign(h.db,undefined,h.now),true);assert.equal(h.review().samples,20);
 assert.equal(h.review().paused_until,h.now+604800);
 await h.P.reviewAudioPromotionCampaign(h.db,undefined,h.now+604801);assert.equal(h.review().samples,20);assert.equal(h.review().paused_until,h.now+604800);
});
test('corrective receipts include late older IDs and do not advance an incomplete group',async t=>{
 const h=fixture(t);await h.group(101);
 await h.P.reviewAudioPromotionCampaign(h.db,undefined,h.now);assert.equal(h.review().samples,10);
 for(let i=1;i<=9;i++)h.sample(i,h.now-86400); // not yet mature
 await h.P.reviewAudioPromotionCampaign(h.db,undefined,h.now+604801);assert.equal(h.review().samples,10);
 h.sample(10,h.now-86400);await h.P.reviewAudioPromotionCampaign(h.db,undefined,h.now+604801);
 assert.equal(h.review().samples,20);assert(h.n.prepare("SELECT budget_key FROM commercial_promotion_budgets WHERE budget_key='review-sample:local:1'").get());
});
test('corrective failed review rolls back receipts and cursor together',async t=>{
 const h=fixture(t);await h.group(1);const failing={async transaction(mode){const tx=await h.db.transaction(mode);return {...tx,async execute(q){if(q.sql?.startsWith('INSERT INTO commercial_promotion_budgets(budget_key,campaign,state,samples,paused_until)'))throw Error('injected review failure');return tx.execute(q)}}}};
 await assert.rejects(h.P.reviewAudioPromotionCampaign(failing,undefined,h.now),/injected review failure/);
 assert.equal(h.review(),undefined);assert.equal(h.n.prepare("SELECT count(*) n FROM commercial_promotion_budgets WHERE budget_key LIKE 'review-sample:%'").get().n,0);
});
