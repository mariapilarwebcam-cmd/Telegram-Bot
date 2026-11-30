const {test}=require('node:test'),assert=require('node:assert/strict')
const {loader}=require('./helpers/narrative-memory-harness.cjs'),load=loader(),catalog=load('lib/audio-launch-catalog.ts'),contract=load('lib/audio-voice-contract-v3.ts')
const ids=['01yk7gp5zag9l7otgrbn','ptxqxe2ist8r5yjy7kfc','kylfnb4s9em3rjrvz3vf',null,'pb5mai35nhjwsuc1u8j0','hg23dmmdwyywne2kuoyo','q8cyk1xownjipkpr7dl5','6gcxshm8n514wkfjuqxr',null,'890r7hwlp4ol1u4zntg7']
test('launch catalog has exactly ten approved voices, eight exact IDs and four defaults',()=>{
 const voices=catalog.AUDIO_LAUNCH_CATALOG
 assert.equal(voices.length,10);assert.equal(new Set(voices.map(v=>v.id)).size,10);assert.equal(voices.filter(v=>v.default).length,4)
 voices.forEach((v,i)=>{assert.equal(v.voice_id??null,ids[i]);assert.equal(v.commercialAuthorization,'unverified');assert.equal(v.authorizationEvidence,null)})
 assert.equal(voices.find(v=>v.id==='es_es_female').providerName,'es_es_female_v2')
 for(const lang of ['es','en'])for(const gender of ['male','female'])assert.equal(catalog.launchVoice(lang,gender).order,1)
 assert(!JSON.stringify(catalog.publicVoiceOptions()).includes('voice_id'))
})
test('all ten snapshots freeze exact approved parameters and official payload names',()=>{
 const parameters=[[.4,.3,.8,777],[.3,.7,.7,123],[.3,.5,.9,123],[.4,.3,.8,777],[.3,.5,.9,123],[.3,.5,.9,123],[.5,.5,.9,777],[.3,.7,.9,123],[.5,.3,.8,777],[.4,.5,.9,123]]
 catalog.AUDIO_LAUNCH_CATALOG.forEach((v,i)=>{
  const s=contract.launchVoiceSnapshot(v),p=contract.launchVocalPayload(s,'Hello.',v.language,v.synthesis.exaggeration)
  assert(Object.isFrozen(s));assert(Object.isFrozen(s.tts));assert.deepEqual([p.exaggeration,p.cfg,p.temperature,p.seed],parameters[i])
  assert.equal(p.language_id,v.language);assert.equal(p.response_format,'wav');assert.equal(p.top_p,.95);assert.equal(p.min_p,0);assert.equal(p.repetition_penalty,1);assert.equal(p.top_k,1000)
  assert(!('language' in p));assert(!('reference_audio' in p));assert.equal('voice_id' in p,v.type==='custom')
  assert.throws(()=>contract.assertAudioVoiceSnapshotV3({...s,tts:{...s.tts,seed:999}}),/snapshot_changed/)
  assert.throws(()=>contract.assertAudioVoiceSnapshotV3({...s,tts:{...s.tts,voice_id:''}}),/snapshot_changed/)
 })
})
test('v3 validation uses its frozen archive rather than a future active catalog',()=>{
 const isolated=loader(),c=isolated('lib/audio-launch-catalog.ts'),v=isolated('lib/audio-voice-contract-v3.ts'),s=v.launchVoiceSnapshot(c.launchVoice('es','female'))
 c.AUDIO_LAUNCH_CATALOG=[];c.AUDIO_LAUNCH_CATALOG_V1=[];c.LAUNCH_MODEL='future-model'
 v.assertAudioVoiceSnapshotV3(s);assert.equal(v.launchVocalPayload(s,'Hola.','es',.4).voice_id,'01yk7gp5zag9l7otgrbn')
 assert.throws(()=>v.assertAudioVoiceSnapshotV3({...s,voice:{...s.voice,id:'__proto__'}}),/snapshot_changed/)
})
test('foreign language, gender and excluded IDs never resolve to a generic fallback',()=>{
 for(const input of [['es','female','es_male_03'],['en','female','es_female_03'],['es','female','es_co_female'],['en','male','missing']])assert.throws(()=>catalog.launchVoice(...input),/selection_invalid/)
})
test('launch template and official schema agree with every emitted field and type',()=>{
 const fs=require('node:fs'),path=require('node:path'),template=JSON.parse(fs.readFileSync(path.join(__dirname,'../CONFIG/AUDIO-LAUNCH-VOICES.example.json'),'utf8')),official=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/deepinfra-chatterbox-input-schema.json'),'utf8')).schema
 assert.deepEqual(template.voices,JSON.parse(JSON.stringify(catalog.AUDIO_LAUNCH_CATALOG)))
 for(const v of catalog.AUDIO_LAUNCH_CATALOG){const p=contract.launchVocalPayload(contract.launchVoiceSnapshot(v),'Hello.',v.language,v.synthesis.exaggeration);for(const [key,value] of Object.entries(p)){const rule=official.properties[key];assert(rule,key);assert.equal(typeof value,rule.type==='integer'?'number':rule.type);if(rule.type==='integer')assert(Number.isInteger(value));if(rule.minimum!==undefined)assert(value>=rule.minimum);if(rule.maximum!==undefined)assert(value<=rule.maximum)}}
 assert(official.definitions.TtsResponseFormat.enum.includes('wav'))
})

test('uncertain v3 audio never re-resolves preferences or repeats inference',async t=>{
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t,{launch:true}),body=h.body();h.state.phraseFailure=true
 assert.equal((await h.generate(body)).status,409);const snapshot=h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json
 const p=load('lib/linguistic-preferences.ts').defaultLinguisticPreferences('en');await h.load('lib/linguistic-preferences.ts').saveLinguisticPreferences(h.db,'u',p)
 h.state.phraseFailure=false;assert.equal((await h.generate(body)).status,409);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,0);assert.equal(h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json,snapshot)
 assert.equal(h.one("SELECT count(*) n FROM gem_transactions WHERE transaction_type='refund'").n,0)
})
test('commercial readiness and effective admission resolve the same selected voice without historical bindings',async t=>{
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t,{launch:true}),p=h.load('lib/linguistic-preferences.ts'),before=h.one("SELECT gems,purchased_gems FROM users WHERE telegram_id='u'")
 h.env.OPENROUTER_API_KEY='synthetic-no-network';h.env.DEEPINFRA_TOKEN='synthetic-no-network'
 await p.saveLinguisticPreferences(h.db,'u',{...p.defaultLinguisticPreferences('es'),es_female:'es_es_female'})
 assert.deepEqual(h.one("SELECT gems,purchased_gems FROM users WHERE telegram_id='u'"),before);delete h.env.AUDIO_VOICE_BINDINGS_JSON
 const character=h.one('SELECT * FROM user_characters WHERE id=1'),context=await h.load('lib/conversation-language.ts').resolveConversationLanguage(h.db,'u','female','es')
 assert.equal(await h.load('lib/commercial-audio.ts').audioCommercialReady(character,context),true)
 let effective
 h.ai.generateShortAudioLine=async(messages,prompt)=>{h.calls.phrase++;assert.match(prompt,/peninsular/);return {text:'Me alegra hablar contigo.',emotion:'calm',exaggeration:.3}}
 h.ai.generateAudio=async(text,gender,lang,exaggeration,signal,options)=>{h.calls.tts++;effective=options.snapshot;return h.bytes.toString('base64')}
 const response=await h.generate(h.body());assert.equal(response.status,200,JSON.stringify(await response.json()));assert.equal(effective.voice.id,context.voice.id);assert.equal(effective.tts.voice_id,'kylfnb4s9em3rjrvz3vf');assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1)
})

function preferenceFixture(t){
 const {DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),db=new DatabaseSync(':memory:');t.after(()=>db.close())
 db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(telegram_id TEXT PRIMARY KEY);INSERT INTO users VALUES('u'),('other');")
 db.exec(fs.readFileSync(require('node:path').join(__dirname,'../migrations/037_linguistic_preferences.sql'),'utf8'))
 const execute=async({sql,args=[]})=>{const s=db.prepare(sql);if(s.columns().length)return {rows:s.all(...args),rowsAffected:db.prepare('SELECT changes() n').get().n};return {rows:[],rowsAffected:s.run(...args).changes}}
 const adapter={execute,async transaction(){db.exec('BEGIN IMMEDIATE');let done=false;return {execute,async commit(){db.exec('COMMIT');done=true},async rollback(){if(!done){db.exec('ROLLBACK');done=true}},close(){}}}}
 return {db,adapter,p:load('lib/linguistic-preferences.ts')}
}
test('037 adds only preferences, keeps users and permits future voice IDs at SQL level',async t=>{
 const h=preferenceFixture(t);assert.equal(h.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(h.db.prepare('PRAGMA foreign_key_check').all().length,0)
 assert.equal(h.db.prepare('SELECT count(*) n FROM users').get().n,2)
 h.db.prepare('INSERT INTO user_linguistic_preferences VALUES(?,?,?,?,?,?,?)').run('u','es','future_female','future_male','future_female_en','future_male_en',1)
 assert.throws(()=>h.db.prepare('INSERT INTO user_linguistic_preferences VALUES(?,?,?,?,?,?,?)').run('missing','es','a','b','c','d',1),/FOREIGN KEY/)
})
test('037 preserves old data, sequences, indexes and triggers and rolls back failed/repeated installation',t=>{
 const {DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),path=require('node:path'),sql=fs.readFileSync(path.join(__dirname,'../migrations/037_linguistic_preferences.sql'),'utf8'),db=new DatabaseSync(':memory:');t.after(()=>db.close())
 db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id INTEGER PRIMARY KEY,telegram_id TEXT UNIQUE);INSERT INTO users VALUES(1,'u');CREATE TABLE prior(id INTEGER PRIMARY KEY AUTOINCREMENT,value TEXT UNIQUE);CREATE INDEX prior_value ON prior(value);CREATE TRIGGER prior_guard BEFORE UPDATE ON prior WHEN NEW.value='' BEGIN SELECT RAISE(ABORT,'empty');END;INSERT INTO prior VALUES(7,'preserved');")
 const before={data:db.prepare('SELECT * FROM prior').all(),sequences:db.prepare('SELECT * FROM sqlite_sequence').all(),objects:db.prepare('SELECT name,type,sql FROM sqlite_master ORDER BY name').all()}
 db.exec(sql);assert.deepEqual(db.prepare('SELECT * FROM prior').all(),before.data);assert.deepEqual(db.prepare('SELECT * FROM sqlite_sequence').all(),before.sequences)
 for(const object of before.objects)assert.deepEqual(db.prepare('SELECT name,type,sql FROM sqlite_master WHERE name=?').get(object.name),object)
 assert.equal(db.prepare("SELECT count(*) n FROM sqlite_temp_master WHERE name LIKE 'linguistic_install_%'").get().n,0)
 assert.throws(()=>db.exec(sql),/037 preflight/);assert.deepEqual(db.prepare('SELECT * FROM prior').all(),before.data);db.exec('BEGIN IMMEDIATE;ROLLBACK;')
 const broken=new DatabaseSync(':memory:');t.after(()=>broken.close());broken.exec("CREATE TABLE users(telegram_id TEXT);INSERT INTO users VALUES('kept')")
 assert.throws(()=>broken.exec(sql),/037 preflight/);assert.equal(broken.prepare("SELECT count(*) n FROM sqlite_master WHERE name='user_linguistic_preferences'").get().n,0);assert.equal(broken.prepare('SELECT telegram_id FROM users').get().telegram_id,'kept');broken.exec('BEGIN IMMEDIATE;ROLLBACK;')
})
test('preferences preserve per-language selections, defaults, isolation and CAS',async t=>{
 const {adapter,p}=preferenceFixture(t);const initial=await p.readLinguisticPreferences(adapter,'u','en');assert.equal(initial.preferences.language,'en');assert.equal(initial.preferences.revision,0)
 const a={...initial.preferences,language:'es',es_female:'es_es_female',en_female:'en_us_female'}
 const saved=await p.saveLinguisticPreferences(adapter,'u',a);assert.equal(saved.revision,1)
 await assert.rejects(p.saveLinguisticPreferences(adapter,'u',a),/revision_conflict/)
 const english=await p.saveLinguisticPreferences(adapter,'u',{...saved,language:'en'});assert.equal(english.es_female,'es_es_female');assert.equal(english.en_female,'en_us_female')
 const other=await p.readLinguisticPreferences(adapter,'other','es');assert.equal(other.preferences.revision,0);assert.equal(other.preferences.es_female,'es_female_03')
 await assert.rejects(p.saveLinguisticPreferences(adapter,'u',{...english,es_female:'es_male_03'}),/selection_invalid/)
 await assert.rejects(p.saveLinguisticPreferences(adapter,'u',{...english,owner:'other'}),/preference_invalid/)
})
test('schema tampering fails closed without changing preferences',async t=>{
 const h=preferenceFixture(t);h.db.exec('CREATE TRIGGER unexpected AFTER INSERT ON user_linguistic_preferences BEGIN SELECT 1; END')
 await assert.rejects(h.p.readLinguisticPreferences(h.adapter,'u','es'),/schema_invalid/)
})
test('lost preference commit acknowledgement preserves the durable revision without replay writes',async t=>{
 const h=preferenceFixture(t),initial=h.p.defaultLinguisticPreferences('es'),db={execute:h.adapter.execute,async transaction(mode){const tx=await h.adapter.transaction(mode);return {...tx,async commit(){await tx.commit();throw Error('synthetic lost acknowledgement')}}}}
 await assert.rejects(h.p.saveLinguisticPreferences(db,'u',initial),/commit_unconfirmed/)
 const persisted=await h.p.readLinguisticPreferences(h.adapter,'u','es');assert.equal(persisted.preferences.revision,1)
 await assert.rejects(h.p.saveLinguisticPreferences(h.adapter,'u',initial),/revision_conflict/)
 assert.equal((await h.p.readLinguisticPreferences(h.adapter,'u','es')).preferences.revision,1)
})
for(const literal of ["'ES','EN'","'e s','en'"])test('037 schema validator preserves literal '+literal,async t=>{
 const h=preferenceFixture(t),fs=require('node:fs'),sql=fs.readFileSync(require('node:path').join(__dirname,'../migrations/037_linguistic_preferences.sql'),'utf8')
 h.db.exec('DROP TABLE user_linguistic_preferences');h.db.exec(sql.replace("'es','en'",literal));await assert.rejects(h.p.readLinguisticPreferences(h.adapter,'u','es'),/schema_invalid/)
})
test('037 validator never merges SQL tokens into a fake primary key',async t=>{
 const h=preferenceFixture(t),fs=require('node:fs'),sql=fs.readFileSync(require('node:path').join(__dirname,'../migrations/037_linguistic_preferences.sql'),'utf8')
 h.db.exec('DROP TABLE user_linguistic_preferences');h.db.exec(sql.replace('user_id TEXT PRIMARY KEY','user_id TEXTPRIMARYKEY'));await assert.rejects(h.p.readLinguisticPreferences(h.adapter,'u','es'),/schema_invalid/)
})
test('linguistic style is shared and peninsular only for the selected character voice',()=>{
 const p=load('lib/linguistic-preferences.ts'),style=load('lib/conversation-language.ts'),defaults=p.defaultLinguisticPreferences('es')
 assert.equal(style.conversationStyle(defaults,'female'),'');assert.equal(style.conversationStyle(defaults,'male'),'')
 const chosen={...defaults,es_female:'es_es_female'};assert.match(style.conversationStyle(chosen,'female'),/peninsular/);assert.equal(style.conversationStyle(chosen,'male'),'')
 assert.equal(style.conversationStyle({...chosen,language:'en'},'female'),'')
})

test('two independent SQLite connections reject stale preference writers and preserve the winning choices',async t=>{
 const {DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..'),temp=path.join(root,'.local-test-tmp'),file=path.join(temp,'linguistic-'+require('node:crypto').randomUUID()+'.sqlite')
 assert(path.resolve(file).startsWith(temp+path.sep));const a=new DatabaseSync(file)
 a.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(telegram_id TEXT PRIMARY KEY);INSERT INTO users VALUES('u');");a.exec(fs.readFileSync(path.join(root,'migrations/037_linguistic_preferences.sql'),'utf8'));const b=new DatabaseSync(file);b.exec('PRAGMA foreign_keys=ON')
 t.after(()=>{a.close();b.close();assert(path.resolve(file).startsWith(temp+path.sep));fs.rmSync(file)})
 function adapter(db){const execute=async({sql,args=[]})=>{const q=db.prepare(sql);return q.columns().length?{rows:q.all(...args),rowsAffected:db.prepare('SELECT changes() n').get().n}:{rows:[],rowsAffected:q.run(...args).changes}};return {execute,async transaction(){db.exec('BEGIN IMMEDIATE');let done=false;return {execute,async commit(){db.exec('COMMIT');done=true},async rollback(){if(!done){db.exec('ROLLBACK');done=true}},close(){}}}}}
 const A=adapter(a),B=adapter(b),p=load('lib/linguistic-preferences.ts'),first=(await p.readLinguisticPreferences(A,'u','es')).preferences,stale=(await p.readLinguisticPreferences(B,'u','es')).preferences
 const winner=await p.saveLinguisticPreferences(A,'u',{...first,es_female:'es_es_female'});await assert.rejects(p.saveLinguisticPreferences(B,'u',{...stale,language:'en'}),/revision_conflict/)
 const actual=(await p.readLinguisticPreferences(B,'u','es')).preferences;assert.equal(actual.es_female,'es_es_female');assert.equal(actual.revision,winner.revision)
 await p.saveLinguisticPreferences(B,'u',{...actual,language:'en'});assert.equal((await p.readLinguisticPreferences(A,'u','es')).preferences.es_female,'es_es_female')
})
for(const language of ['es','en'])for(const gender of ['female','male'])test('effective v3 durable preparation, one synthesis and frozen replay '+language+'/'+gender,async t=>{
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t,{launch:true,language,gender}),calls=[],expected=catalog.launchVoice(language,gender)
 const real=loader({env:{OPENROUTER_API_KEY:'synthetic',DEEPINFRA_TOKEN:'synthetic'},fetch:async(url,init)=>{
  const body=JSON.parse(init.body);calls.push(body)
  if(url.includes('openrouter'))return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({v:2,text:language==='es'?'Me alegra pasar este momento contigo.':'I am glad to share this moment with you.',delivery:'calm'})}}]})
  assert.deepEqual(body,JSON.parse(JSON.stringify(contract.launchVocalPayload(contract.launchVoiceSnapshot(expected),body.text,language,expected.synthesis.exaggeration))));return Response.json({audio:h.bytes.toString('base64'),inference_status:{cost:.0001,runtime_ms:12}})
 }})('lib/ai.ts')
 h.ai.generateShortAudioLine=(...args)=>{h.calls.phrase++;return real.generateShortAudioLine(...args)};h.ai.generateAudio=(...args)=>{h.calls.tts++;return real.generateAudio(...args)}
 const body=h.body(),response=await h.generate(body);assert.equal(response.status,200,JSON.stringify(await response.json()));assert.equal(calls.length,2)
 const frozen=h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json,plan=JSON.parse(frozen).terms.plan
 assert.equal(plan.providerConfig.version,3);assert.equal(plan.providerConfig.voice.id,expected.id);assert.equal(plan.audioSnapshot.lang,language)
 h.native.prepare("UPDATE users SET language=?,gender='male' WHERE telegram_id='u'").run(language==='en'?'es':'en')
 const changed=load('lib/linguistic-preferences.ts').defaultLinguisticPreferences(language==='en'?'es':'en');await h.load('lib/linguistic-preferences.ts').saveLinguisticPreferences(h.db,'u',changed)
 assert.equal((await h.generate(body)).status,200);assert.equal(calls.length,2);assert.equal(h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json,frozen)
})

for(const D of [false,true])for(const F of [false,true])test('037 preserves one-call chat, 031, consent and replay with D/F '+D+'/'+F,async t=>{
 const fs=require('node:fs'),path=require('node:path'),{setup,OWNER}=require('./helpers/chat-operations-harness.cjs'),h=await setup(t)
 await h.db.execute({sql:'UPDATE users SET language=? WHERE telegram_id=?',args:['es',OWNER]})
 for(const f of ['029_narrative_memory.sql','031_visual_context.sql','037_linguistic_preferences.sql'])await h.db.executeMultiple(fs.readFileSync(path.join(__dirname,'../migrations',f),'utf8'))
 const memory=load('lib/narrative-memory.ts');let s=await memory.createMemory(h.db,OWNER,1);await memory.mutateMemory(h.db,s,{type:'enabled',value:true})
 const p=load('lib/linguistic-preferences.ts');await p.saveLinguisticPreferences(h.db,OWNER,p.defaultLinguisticPreferences('en'))
 const r=h.route({realPrompts:true,narrativePolicy:{NARRATIVE_MEMORY_ENABLED:D},fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:F,updateCommercialContext:async()=>{}}}),request_id=require('node:crypto').randomUUID(),response=await r.post({request_id,message:'Hello.'}),body=await response.json()
 assert.equal(response.status,200,JSON.stringify(body));assert.equal(r.counts.provider,1);assert(r.counts.prompt.startsWith('Respond ONLY in English.'));assert.doesNotMatch(body.response,/<[DFV]:/)
 assert.equal((await r.post({request_id,message:'Hello.'})).status,200);assert.equal(r.counts.provider,1)
 assert.equal((await h.db.execute({sql:'SELECT language FROM users WHERE telegram_id=?',args:[OWNER]})).rows[0].language,'es')
})
