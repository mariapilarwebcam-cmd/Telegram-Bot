
'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto'),ts=require('typescript'),{fileURLToPath,pathToFileURL}=require('node:url');
const {loader}=require('./helpers/narrative-memory-harness.cjs'),load=loader(),root=path.resolve(__dirname,'..');
const os=require('node:os'),{DatabaseSync}=require('node:sqlite');
const inheritedTemp={TEMP:process.env.TEMP,TMP:process.env.TMP},fixtureTemp=path.join(root,'.local-test-tmp');fs.mkdirSync(fixtureTemp,{recursive:true});process.env.TEMP=fixtureTemp;process.env.TMP=fixtureTemp;
const testDir=fs.mkdtempSync(path.join(os.tmpdir(),'df-activation-')),database=path.join(testDir,'local.sqlite');
const fixtureDB=new DatabaseSync(database);fixtureDB.exec(JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/visual/approved-e029030.sql.json'),'utf8')).sql);fixtureDB.close();
const sqliteScope=require('./helpers/stars-local-sqlite.cjs').createStarsSqliteScope();
require('node:test').after(()=>{sqliteScope.close();for(const key of ['TEMP','TMP'])if(inheritedTemp[key]===undefined)delete process.env[key];else process.env[key]=inheritedTemp[key]});
const config={TURSO_DATABASE_URL:pathToFileURL(database).href,TURSO_AUTH_TOKEN:'local-only-unused',RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL:'false'};
function localModule(config){
 const e={},js=ts.transpileModule(fs.readFileSync(path.join(root,'lib/turso.ts'),'utf8'),{compilerOptions:{module:1,target:9}}).outputText;
 vm.runInNewContext(js,{exports:e,process:{env:config},Error,console,require(id){if(id==='./recovery-db-metrics')return load('lib/recovery-db-metrics.ts');assert.equal(id,'@libsql/client');return {createClient:settings=>sqliteScope.createClient({url:"file:"+fileURLToPath(settings.url)})}},fetch(){assert.fail('Network forbidden')}});
 return e;
}
test('D and F are actually ON in this copy and the existing client uses the isolated SQLite configuration',async()=>{
 assert.equal(load('lib/narrative-memory-policy.ts').NARRATIVE_MEMORY_ENABLED,true);assert.equal(load('lib/commercial-context.ts').COMMERCIAL_INTELLIGENCE_ENABLED,true);
 assert.equal(config.RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL,'false');assert.equal(config.TURSO_AUTH_TOKEN,'local-only-unused');
 const m=localModule(config);try{assert((await m.db.execute('SELECT sqlite_version() v')).rows[0].v);assert.equal(Number((await m.db.execute('PRAGMA foreign_keys')).rows[0].foreign_keys),1)}finally{m.db.close()}
});

test('local installed 029 and 030 satisfy the actual strict D/F and gift validators',async()=>{
 const m=localModule(config);try{
  await load('lib/narrative-memory-schema.ts').narrativeSchema(m.db);assert(Number.isSafeInteger(await load('lib/narrative-memory.ts').checkHistory(m.db)));
  const f=await load('lib/commercial-context.ts').readCommercialContext(m.db,'e-local-owner',1);assert.equal(f.blocked,1);
  const gifts=await load('lib/gift-events.ts').checkGiftSchema(m.db);assert.equal(gifts.compatible,true,JSON.stringify(gifts));assert.equal(gifts.extended,true);
 }finally{m.db.close()}
});

test('D global activation preserves individual consent: default OFF, explicit opt-in, disable; no implicit extraction',async()=>{
 const m=localModule(config),tx=await m.db.transaction('write'),memory=load('lib/narrative-memory.ts');
 try{
  assert.equal(await memory.readMemory(tx,'e-local-owner',1),null);
  let s=await memory.createMemory(tx,'e-local-owner',1);assert.equal(s.enabled,0);assert.equal(s.memory.items.length,0);
  s=await memory.mutateMemory(tx,s,{type:'enabled',value:true});assert.equal((await memory.readMemory(tx,'e-local-owner',1)).enabled,1);
  s=await memory.mutateMemory(tx,s,{type:'enabled',value:false});assert.equal(s.enabled,0);assert.equal(s.memory.items.length,0);
 }finally{await tx.rollback();tx.close();m.db.close()}
});

test('D activation rejects a missing 029 index without weakening signatures',async()=>{
 const m=localModule(config),tx=await m.db.transaction('write');
 try{await tx.execute('DROP INDEX narrative_source_window');await assert.rejects(load('lib/narrative-memory-schema.ts').narrativeSchema(tx),/memory_schema_invalid/)}
 finally{await tx.rollback();tx.close();m.db.close()}
});

test('F activation rejects a missing 030 column and preserves existing controls',async()=>{
 const m=localModule(config),tx=await m.db.transaction('write');
 try{await tx.execute('ALTER TABLE commercial_controls DROP COLUMN context_revision');await assert.rejects(load('lib/commercial-context.ts').readCommercialContext(tx,'e-local-owner',1),/schema_unavailable/)}
 finally{await tx.rollback();tx.close();m.db.close()}
});

test('both active modules update a local synthetic POST once, preserve consent and hide malformed appendices',async t=>{
 const testPath=path.join(os.tmpdir(),'df-active-'+crypto.randomUUID()+'.sqlite');fs.copyFileSync(database,testPath);
 t.after(()=>{for(const suffix of ['', '-wal','-shm'])try{fs.unlinkSync(testPath+suffix)}catch{}});
 const m=localModule({...config,TURSO_DATABASE_URL:pathToFileURL(testPath).href});
 try{
  await m.db.execute("INSERT INTO users(telegram_id,first_name,age_verified,gender,interested_in,onboarding_complete,hook_used,bonus_gems,gems,purchased_gems)VALUES('123456789','Local synthetic',1,'female','both',1,1,10,0,0)");
  const id=Number((await m.db.execute("INSERT INTO user_characters(telegram_id,gender,archetype,character_name)VALUES('123456789','female','best_friends_gf','Synthetic') RETURNING id")).rows[0].id);
  const r=require('./helpers/chat-operations-harness.cjs').route(m.db,{provider:async()=> 'Local visible reply<D:incomplete<F:incomplete'});
  const request=crypto.randomUUID(),response=await r.post({character_id:id,request_id:request,message:'I like photos in garden.'});
  const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));assert.equal(body.response,'Local visible reply');assert.equal(r.counts.provider,1);
  const context=await load('lib/commercial-context.ts').readCommercialContext(m.db,'123456789',id);
  assert.equal(context.state.preferences.find(x=>x.tag==='scene:garden').choice,'prefer');
  assert.equal(await load('lib/narrative-memory.ts').readMemory(m.db,'123456789',id),null);
  assert.equal((await r.post({character_id:id,request_id:request,message:'I like photos in garden.'})).status,200);assert.equal(r.counts.provider,1);
  assert.equal(Number((await m.db.execute("SELECT bonus_gems FROM users WHERE telegram_id='123456789'")).rows[0].bonus_gems),9);
 }finally{m.db.close()}
});

test('phase7 protected approved audio and multimedia files remain byte for byte',()=>{
 const previous=require('./fixtures/phase7-approved-production-sha256.json');assert.equal(previous.commit,'2b15ed8e754c05a80431bf5a3fad0427929add21');
 const names=['lib/audio-operation-adapter.ts','lib/audio-operations.ts','app/api/generate-audio/route.ts','lib/multimedia-context.ts','lib/multimedia-personality.ts'];
 for(const file of names){const expected=previous.files[file];assert(expected,file);assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'),expected,file)}
});
