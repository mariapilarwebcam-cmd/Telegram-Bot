const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {loader}=require('./helpers/narrative-memory-harness.cjs'),root=path.resolve(__dirname,'..'),pure=loader(),catalog=pure('lib/audio-voice-catalog.ts'),render=pure('lib/audio-render-policy.ts'),protocol=pure('lib/audio-preparation-protocol.ts');
const binding=(id,validated=false)=>({voice_id:id,validated,rights:'synthetic',evidence_sha256:'a'.repeat(64)});
function environment(){return {AUDIO_VOICE_BINDINGS_JSON:JSON.stringify({version:1,voices:Object.fromEntries(Object.keys(catalog.AUDIO_VOICE_PROFILES).map(p=>[p,binding('fixture_'+p)]))}),OPENROUTER_API_KEY:'synthetic-no-network',DEEPINFRA_TOKEN:'synthetic-no-network'}}
test('eight adult profiles explicitly cover all 72 approved identities and never depend on users or emotion',()=>{
 const keys=Object.keys(pure('lib/character-personalities.ts').CHARACTER_PERSONALITIES).sort(),assigned=Object.keys(catalog.CHARACTER_VOICES).sort();assert.deepEqual(JSON.parse(JSON.stringify(assigned)),keys);
 assert.equal(keys.length,72);assert.equal(Object.keys(catalog.AUDIO_VOICE_PROFILES).length,8);
 for(const key of keys){const [gender,...role]=key.split('_'),p=catalog.characterVoice(gender,role.join('_'));assert.equal(catalog.AUDIO_VOICE_PROFILES[p].gender,gender);assert(catalog.AUDIO_VOICE_PROFILES[p].description.startsWith('Adult'));assert.equal(catalog.characterVoice(gender,role.join('_')),p)}
});
test('prepared, configured and validated are distinct; no default ID is invented',()=>{
 assert.equal(catalog.voiceReadiness('f_warm',{}).status,'prepared');
 const env=environment();assert.equal(catalog.voiceReadiness('f_warm',env).status,'configured');
 const x=JSON.parse(env.AUDIO_VOICE_BINDINGS_JSON);x.voices.f_warm.validated=true;env.AUDIO_VOICE_BINDINGS_JSON=JSON.stringify(x);assert.equal(catalog.voiceReadiness('f_warm',env).status,'validated');
 const empty=pure('lib/audio-render-policy.ts');assert.throws(()=>empty.newAudioVoiceSnapshot('female','chef'),/not_configured/);
 x.voices.f_warm.voice_id='https://untrusted.invalid/audio';env.AUDIO_VOICE_BINDINGS_JSON=JSON.stringify(x);assert.throws(()=>catalog.voiceReadiness('f_warm',env),/configuration_invalid/);
});
test('frozen v2 snapshot survives environment rotation without silently changing voice',()=>{
 const env=environment(),load=loader({env}),r=load('lib/audio-render-policy.ts'),s=r.newAudioVoiceSnapshot('female','best_friends_gf');
 assert.equal(s.voice.validated,false);assert(Object.isFrozen(s));assert(Object.isFrozen(s.tts));assert(Object.isFrozen(s.voice));
 env.AUDIO_VOICE_BINDINGS_JSON='';r.assertAudioVoiceSnapshot(s);assert.equal(r.vocalPayload(s,'Hola.','es',0.5).voice_id,'fixture_f_bright');
 assert.throws(()=>r.assertAudioVoiceSnapshot({...s,tts:{...s.tts,cfg:999}}),/snapshot_changed/);
 assert.throws(()=>r.assertAudioVoiceSnapshot({...s,voice:{...s.voice,profile:'m_warm'}}),/snapshot_changed/);
});
for(const lang of ['es','en'])test('one preparation and one synthesis send exact documented parameters and stable voice in '+lang,async()=>{
 const env=environment(),calls=[],load=loader({env,fetch:async(url,init)=>{calls.push({url,payload:JSON.parse(init.body)});return Response.json(url.includes('openrouter')?{choices:[{finish_reason:'stop',message:{content:JSON.stringify({v:2,text:lang==='es'?'Me alegra compartir esta tarde contigo.':'I am glad to share this afternoon with you.',delivery:'joy'})}}]}:{audio:'AAAA',cost_usd:0.0001})}});
 const ai=load('lib/ai.ts'),snapshot=load('lib/audio-render-policy.ts').newAudioVoiceSnapshot('female','best_friends_gf'),options={attemptId:crypto.randomUUID(),snapshot};
 const line=await ai.generateShortAudioLine([{role:'user',content:'Hola'}],'Individual personality',lang,3,undefined,options);
 assert.equal(line.emotion,'joy');assert.equal(line.exaggeration,0.5);await ai.generateAudio(line.text,'female',lang,line.exaggeration,undefined,options);
 assert.equal(calls.length,2);assert.equal(calls[0].payload.max_tokens,650);assert(calls[0].payload.messages[0].content.includes('Record a new spoken message in '+lang));assert.equal(calls[0].payload.reasoning.enabled,false);assert(calls[0].payload.messages[0].content.includes('SFW'));
 const p=calls[1].payload;assert.equal(p.voice_id,'fixture_f_bright');assert.equal(p.language,lang);assert.equal(p.cfg,0.5);assert.equal(p.temperature,0.8);assert.equal(p.exaggeration,0.5);assert.equal(p.seed,undefined);
 assert.deepEqual(Object.keys(p).sort(),['text','language','voice_id','exaggeration','cfg','temperature'].sort());assert(!p.text.includes('"delivery"'));assert(!p.text.includes('"v"'));
});
test('v1 remains frozen and retains its original default-voice three-field payload',async()=>{
 const calls=[],env=environment(),ai=loader({env,fetch:async(url,init)=>{calls.push(JSON.parse(init.body));return Response.json({audio:'AAAA'})}})('lib/ai.ts'),snapshot=ai.getDurableAudioProviderSnapshot();
 assert.equal(snapshot.version,1);assert.equal(snapshot.tts.voice,'provider_default');assert.equal(snapshot.line.model,'deepseek/deepseek-v4-flash-0731');
 await ai.generateAudio('A historical line.','female','en',0.55,undefined,{attemptId:crypto.randomUUID(),snapshot});
 assert.equal(calls.length,1);assert.equal(calls[0].voice_id,undefined);assert.deepEqual(Object.keys(calls[0]).sort(),['text','language','exaggeration'].sort());
});
test('invalid/truncated preparation never reaches TTS or a repair/fallback request',async()=>{
 for(const raw of ['{"v":2,"text":"incomplete',JSON.stringify({v:2,text:'<V:secret>',delivery:'joy'}),JSON.stringify({v:2,text:'hello',delivery:'joy',voice_id:'other'})]){
  let calls=0;const env=environment(),load=loader({env,fetch:async()=>{calls++;return Response.json({choices:[{finish_reason:'stop',message:{content:raw}}]})}}),ai=load('lib/ai.ts'),snapshot=load('lib/audio-render-policy.ts').newAudioVoiceSnapshot('male','writer');
  await assert.rejects(ai.generateShortAudioLine([{role:'user',content:'hello'}],'personality','en',1,undefined,{attemptId:crypto.randomUUID(),snapshot}),/invalid/);assert.equal(calls,1);
 }
 assert.throws(()=>protocol.parseAudioPreparation('{"v":2,"text":"Complete.","delivery":"neutral"}',1,'length'),{message:'audio_phrase_truncated'});
});
test('character ceilings preserve complete sentences and reject oversized runs without a safe boundary',()=>{
 const text='A complete sentence that fits comfortably. '.repeat(8),line=protocol.parseAudioPreparation(JSON.stringify({v:2,text,delivery:'calm'}),1);
 assert(line.text.length<=240);assert(line.text.endsWith('.'));assert(!line.text.includes('delivery'));
 assert.throws(()=>protocol.parseAudioPreparation(JSON.stringify({v:2,text:'a'.repeat(241),delivery:'neutral'}),1),/invalid/);
 assert.equal(protocol.parseAudioPreparation(JSON.stringify({v:2,text:'No quiero apresurar esta charla.',delivery:'calm'}),1).emotion,'calm');
});
function wav(seconds,codec=1){const rate=8000,size=seconds*rate*2,b=Buffer.alloc(44+size);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVE',8);b.write('fmt ',12);b.writeUInt32LE(16,16);b.writeUInt16LE(codec,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(size,40);return b}
test('WAV duration is measured from actual sample bytes without regenerating or assuming a sample rate',()=>{
 const W=pure('lib/audio-wave-metrics.ts');assert.equal(W.wavDuration(wav(10)),10);assert.equal(W.wavDuration(wav(15)),15);
 assert.equal(W.wavDuration(wav(10,7)),null);assert.equal(W.wavDuration(Buffer.from('RIFF0000WAVEaudio-test')),null);assert.equal(W.wavDuration(wav(10).subarray(0,100)),null);
});
test('missing voice fails before reserve, debit, inventory consumption or any provider attempt',async t=>{
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t);delete h.env.AUDIO_VOICE_BINDINGS_JSON;h.token();
 const before=h.one("SELECT gems,purchased_gems FROM users WHERE telegram_id='u'"),response=await h.generate(h.body());assert.equal(response.status,503);
 assert.equal((await response.json()).error,'audio_voice_not_configured');assert.deepEqual(h.one("SELECT gems,purchased_gems FROM users WHERE telegram_id='u'"),before);
 assert.equal(h.one('SELECT count(*) n FROM inventory_operation_results').n,0);assert.equal(h.one('SELECT count(*) n FROM user_inventory').n,1);assert.equal(h.calls.phrase,0);assert.equal(h.calls.tts,0);
});
test('prepared text and interpretation are durable before synthesis, with a fixed voice snapshot',async t=>{
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t),body=h.body({audio_request:'Dime algo tranquilo.'}),response=await h.generate(body);
 assert.equal(response.status,200);const d=h.one('SELECT snapshot_json,phrase_text,emotion,exaggeration FROM inventory_audio_details'),snapshot=JSON.parse(d.snapshot_json),plan=JSON.parse(h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json).terms.plan;
 assert(snapshot.messages.some(m=>m.role==='user'&&m.content==='Dime algo tranquilo.'));assert.equal(plan.providerConfig.version,2);assert.equal(plan.providerConfig.tts.voice_id,'fixture_f_firm');
 assert.equal(d.phrase_text,'Synthetic spoken result');assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);
 delete h.env.AUDIO_VOICE_BINDINGS_JSON;const replay=await h.generate(body);assert.equal(replay.status,200);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);
});
test('client voice overrides cannot select another identity and explicit request has its own fingerprint',()=>{
 const audio=loader({'@/lib/turso':{db:{}},'@/lib/inventory-operations-http':{},'@/lib/audio-storage':{},'@/lib/ai':{}})('lib/audio-operations.ts'),base={recent_messages:[{role:'user',content:'Hello'}]},old=audio.audioFingerprint(1,base);
 assert.equal(audio.audioFingerprint(1,{...base,voice_id:'attacker'}),old);assert.notEqual(audio.audioFingerprint(1,{...base,audio_request:'Speak calmly.'}),old);
 assert.throws(()=>audio.audioFingerprint(1,{...base,audio_request:'x'.repeat(301)}),/request_invalid/);
});
test('memory consent, learned preferences and relationship context use only the authorized scope',async t=>{
 const h=require('./helpers/phase2-learning-fixture.cjs').fixture(t);for(const f of ['031_visual_context.sql','034_relationship_context.sql'])h.a.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'));
 h.a.exec("CREATE TABLE subscriptions(telegram_id TEXT,status TEXT,expires_at TEXT);INSERT INTO subscriptions VALUES('u','active','2099-01-01')");
 let state=await h.activate();state=await h.memory.mutateMemory(h.A,state,{type:'add',text:'Prefiero respuestas breves.'});
 const conversation=h.load('lib/multimedia-context.ts').loadMultimediaConversation
 const readContext=()=>conversation(h.A,'u',1,3,'Hablame de hoy.',true)
 assert.doesNotMatch((await readContext()).memoryPrompt,/Prefiero respuestas breves/)
 h.a.exec('ALTER TABLE chat_operations ADD COLUMN conversation_style TEXT')
 h.a.exec('ALTER TABLE conversation_history ADD COLUMN display_bubbles_json TEXT')
 const turn=h.publish(state,'Prefiero respuestas breves.')
 h.a.prepare("UPDATE chat_operations SET conversation_style='immersive' WHERE id=?").run(turn.id)
 for(const text of ['Hoy llueve.','Volvi a casa.']){
  const later=h.publish(state,text)
  h.a.prepare("UPDATE chat_operations SET conversation_style='immersive' WHERE id=?").run(later.id)
 }
 state=await h.memory.saveMemory(h.A,state,{...state.memory,items:state.memory.items.map(item=>({...item,source:turn.user}))})
 const context=await h.load('lib/multimedia-context.ts').loadMultimediaConversation(h.A,'u',1,3,'Hablame de hoy.',true);assert(context.memoryPrompt.includes('Prefiero respuestas breves.'));
 const other=await h.load('lib/multimedia-context.ts').loadMultimediaConversation(h.A,'other',2,3,undefined,true);assert.equal(other.memoryPrompt,'');
 await h.memory.mutateMemory(h.A,state,{type:'enabled',value:false});const revoked=await h.load('lib/multimedia-context.ts').loadMultimediaConversation(h.A,'u',1,3,undefined,true);assert.equal(revoked.memoryPrompt,'');assert.equal(revoked.relationshipPrompt,'');
});
module.exports={wav};

test('all eight configured base profiles retain the same identity for both languages',()=>{
 const env=environment(),r=loader({env})('lib/audio-render-policy.ts');
 for(const profile of Object.keys(catalog.AUDIO_VOICE_PROFILES)){
  const key=Object.keys(catalog.CHARACTER_VOICES).find(k=>catalog.CHARACTER_VOICES[k]===profile),[gender,...role]=key.split('_'),s=r.newAudioVoiceSnapshot(gender,role.join('_'));
  for(const lang of ['es','en'])assert.equal(r.vocalPayload(s,'A complete line.',lang,0.5).voice_id,'fixture_'+profile);
 }
});
test('a provider rejection creates no retry, voice fallback or secondary model call',async()=>{
 let calls=0;const env=environment(),load=loader({env,fetch:async()=>{calls++;return new Response('',{status:500})}}),ai=load('lib/ai.ts'),snapshot=load('lib/audio-render-policy.ts').newAudioVoiceSnapshot('male','writer');
 await assert.rejects(ai.generateShortAudioLine([{role:'user',content:'Hello'}],'personality','en',1,undefined,{attemptId:crypto.randomUUID(),snapshot}),/provider_failed/);assert.equal(calls,1);
});
test('measured WAV duration is persisted with new artifact metadata before PUT and recovery never synthesizes',async()=>{
 const data=wav(10),namespace='synthetic-account/private-audio',calls={put:0,get:0},prepared=[];
 const load=loader({'@/lib/audio-r2':{privateAudioNamespace:()=>namespace,privateAudioStorageReady:()=>true,getPrivateAudio:async()=>{calls.get++;return data},putPrivateAudio:async()=>{calls.put++;assert.equal(prepared[0].duration_seconds,10)}},'./audio-r2':{privateAudioNamespace:()=>namespace,getPrivateAudio:async()=>{calls.get++;return data}}}),storage=load('lib/audio-storage.ts');
 const stored=await storage.storeAudio(77,data.toString('base64'),AbortSignal.timeout(1000),{includeBase64:false,onPrepared:async m=>prepared.push(m)});
 assert.equal(stored.manifest.duration_seconds,10);assert.equal(stored.base64,undefined);assert.equal(calls.put,1);
 const recovered=await storage.recoverStoredAudio(stored.manifest,AbortSignal.timeout(1000));assert.equal(recovered.manifest.duration_seconds,10);assert.equal(calls.get,1);assert.equal(calls.put,1);
 const old={...stored.manifest};delete old.duration_seconds;assert.equal((await storage.recoverStoredAudio(old,AbortSignal.timeout(1000))).manifest.duration_seconds,undefined);
});
test('a changed explicit audio request cannot reuse an admitted identity or consume twice',async t=>{
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t),body=h.body({audio_request:'Saludame con calma.'});
 assert.equal((await h.generate(body)).status,200);const balance=h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'").purchased_gems;
 const other=await h.generate({...body,audio_request:'Cuenta algo distinto.'});assert.equal(other.status,409);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'").purchased_gems,balance);
});

test('new legacy-entry requests cannot bypass durable operations or obtain a default voice',async t=>{
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t);h.env.AUDIO_LEGACY_OPERATIONS_ENABLED='false';h.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED='false';
 const route=h.load('app/api/generate-audio/route.ts'),response=await route.POST(h.request(h.body(),{validatedHeader:'u'}));
 assert.equal(response.status,503);assert.equal(h.calls.oldEconomy,0);assert.equal(h.calls.phrase,0);assert.equal(h.calls.tts,0);assert.equal(h.one('SELECT count(*) n FROM inventory_operation_results').n,0);
});
test('actual compact preparation flows through durable 012 into one TTS with immutable voice parameters',async t=>{
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t),calls=[],spoken='Estoy tranquila y me alegra compartir este momento contigo.';
 const real=loader({env:{...h.env,OPENROUTER_API_KEY:'synthetic-line',DEEPINFRA_TOKEN:'synthetic-tts'},fetch:async(url,init)=>{
  const payload=JSON.parse(init.body);calls.push({url,payload});
  if(url.includes('openrouter'))return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({v:2,text:spoken,delivery:'calm'})}}]});
  const row=h.one('SELECT phrase_text,phrase_state,tts_state,emotion,exaggeration FROM inventory_audio_details');assert.equal(row.phrase_text,spoken);assert.equal(row.phrase_state,'finished');assert.equal(row.tts_state,'started');assert.equal(row.emotion,'calm');assert.equal(row.exaggeration,0.5);assert.equal(payload.text,spoken);assert.equal(payload.voice_id,'fixture_f_firm');
  return Response.json({audio:h.bytes.toString('base64')});
 }})('lib/ai.ts');
 h.ai.generateShortAudioLine=(...args)=>{h.calls.phrase++;return real.generateShortAudioLine(...args)};
 h.ai.generateAudio=(...args)=>{h.calls.tts++;return real.generateAudio(...args)};
 const body=h.body(),response=await h.generate(body);assert.equal(response.status,200);assert.equal(calls.length,2);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);
 await h.generate(body);assert.equal(calls.length,2);
});
test('lower intensity preserves the acquired 15-second objective and the 320-character ceiling',async()=>{
 let system
 const env=environment(),load=loader({env,fetch:async(_url,init)=>{system=JSON.parse(init.body).messages[0].content;return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({v:2,text:'A complete calm and friendly message.',delivery:'calm'})}}]})}}),ai=load('lib/ai.ts'),snapshot=load('lib/audio-render-policy.ts').newAudioVoiceSnapshot('female','best_friends_gf');
 await ai.generateShortAudioLine([{role:'user',content:'Less intensity, please.'}],'personality','en',5,undefined,{attemptId:crypto.randomUUID(),snapshot,presentationLevel:2});
 assert.match(system,/SFW/)
 assert.match(system,/about 15 seconds \(38[-–]45 words in two or three connected sentences\)/)
 assert.match(system,/320 UTF16/)
});

test('historical v2 validates against frozen assignment and model contracts despite active catalog evolution',()=>{
 const env=environment(),original=loader({env})('lib/audio-render-policy.ts').newAudioVoiceSnapshot('female','best_friends_gf');
 const futureCatalog={...catalog,AUDIO_VOICE_CATALOG_VERSION:2,CHARACTER_VOICES:{...catalog.CHARACTER_VOICES,female_best_friends_gf:'f_firm'}};
 const r=loader({env,'./audio-voice-catalog':futureCatalog})('lib/audio-render-policy.ts');
 r.AUDIO_LINE_MODEL='future-line-model';r.AUDIO_TTS_MODEL='future-tts-model';
 r.assertAudioVoiceSnapshot(original);
 assert.equal(r.vocalPayload(original,'Hola.','es',0.5).voice_id,'fixture_f_bright');
 for(const patch of [{voice:{...original.voice,profile:'f_firm'}},{voice:{...original.voice,catalogVersion:2}},{renderVersion:3},{version:3},{line:{...original.line,model:'future-line-model'}},{tts:{...original.tts,model:'future-tts-model'}}]){
  assert.throws(()=>r.assertAudioVoiceSnapshot({...original,...patch}),/snapshot_changed/);
 }
 assert(Object.isFrozen(catalog.AUDIO_VOICE_ASSIGNMENTS_V1));
});
test('different base profiles reject a duplicate voice even if the requested profile is missing',()=>{
 const env=environment(),config=JSON.parse(env.AUDIO_VOICE_BINDINGS_JSON);
 config.voices.m_warm.voice_id=config.voices.f_bright.voice_id;
 env.AUDIO_VOICE_BINDINGS_JSON=JSON.stringify(config);
 for(const profile of Object.keys(catalog.AUDIO_VOICE_PROFILES))assert.throws(()=>catalog.voiceReadiness(profile,env),/configuration_invalid/);
 delete config.voices.f_firm;env.AUDIO_VOICE_BINDINGS_JSON=JSON.stringify(config);
 assert.throws(()=>catalog.voiceReadiness('f_firm',env),/configuration_invalid/);
});
test('characters of one base profile intentionally share one configured voice',()=>{
 const env=environment(),r=loader({env})('lib/audio-render-policy.ts'),a=r.newAudioVoiceSnapshot('female','chef'),b=r.newAudioVoiceSnapshot('female','doctor');
 assert.equal(a.voice.profile,b.voice.profile);assert.equal(a.tts.voice_id,b.tts.voice_id);
 r.assertAudioVoiceSnapshot(a);r.assertAudioVoiceSnapshot(b);
});
test('duplicate base voice rejects a new durable operation before consumption or provider calls',async t=>{
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t),config=JSON.parse(h.env.AUDIO_VOICE_BINDINGS_JSON);
 config.voices.m_warm.voice_id=config.voices.f_firm.voice_id;h.env.AUDIO_VOICE_BINDINGS_JSON=JSON.stringify(config);h.token();
 const before=h.one("SELECT gems,purchased_gems FROM users WHERE telegram_id='u'"),response=await h.generate(h.body());
 assert.equal(response.status,503);assert.equal((await response.json()).error,'audio_voice_configuration_invalid');
 assert.deepEqual(h.one("SELECT gems,purchased_gems FROM users WHERE telegram_id='u'"),before);
 assert.equal(h.one('SELECT count(*) n FROM inventory_operation_results').n,0);
 assert.equal(h.one('SELECT count(*) n FROM user_inventory').n,1);
 assert.equal(h.calls.phrase,0);assert.equal(h.calls.tts,0);
});

for(const lang of ['es','en'])test('new audio uses recipient grammar but keeps the character voice and frozen replay in '+lang,async t=>{
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t),grammar=loader()('lib/gender.ts'),original=h.ai.generateShortAudioLine,captured=[];
 h.ai.generateShortAudioLine=(...args)=>{captured.push(args);return original(...args)};
 const voices=[];
 for(const userGender of ['male','female']){
  h.native.prepare("UPDATE users SET language=?,gender=? WHERE telegram_id='u'").run(lang,userGender);
  const body=h.body(),response=await h.generate(body);assert.equal(response.status,200,JSON.stringify(await response.json()));
  const plan=JSON.parse(h.one('SELECT snapshot_json FROM multimedia_operation_details ORDER BY operation_id DESC').snapshot_json).terms.plan;
  const expected=grammar.buildGenderRules(userGender,'female',lang);
  assert.equal(plan.audioSnapshot.prompt.split(expected).length-1,1);assert.equal(captured.at(-1)[1],plan.audioSnapshot.prompt);assert.equal(captured.at(-1)[2],lang);
  assert.equal(plan.audioSnapshot.gender,'female');assert.equal(plan.providerConfig.tts.voice_id,'fixture_f_firm');voices.push(plan.providerConfig);
  assert.doesNotMatch(plan.audioSnapshot.prompt,/Contexto romántico:|Romantic context:|heterosexual|\bstraight\b/);
  h.native.prepare("UPDATE users SET gender=? WHERE telegram_id='u'").run(userGender==='male'?'female':'male');
  const calls={...h.calls};assert.equal((await h.generate(body)).status,200);assert.deepEqual(h.calls,{...calls,auth:calls.auth+1});
  assert.equal(JSON.parse(h.one('SELECT snapshot_json FROM multimedia_operation_details ORDER BY operation_id DESC').snapshot_json).terms.plan.audioSnapshot.prompt,plan.audioSnapshot.prompt);
 }
 assert.deepEqual(voices[0],voices[1]);assert.equal(h.calls.phrase,2);assert.equal(h.calls.tts,2);
});

test('pending historical audio retains its prompt and voice after recipient gender changes without another inference',async t=>{
 const h=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t),composer=h.load('lib/multimedia-personality.ts'),original=composer.audioCharacterPrompt;
 h.native.prepare("UPDATE users SET gender='male' WHERE telegram_id='u'").run();
 composer.audioCharacterPrompt=()=> 'Historical frozen prompt without recipient gender rules.';
 h.state.phraseFailure=true;const body=h.body(),first=await h.generate(body);assert.equal(first.status,409);
 assert.equal(h.one('SELECT status FROM inventory_operation_results').status,'review');
 const before=h.one('SELECT operation_id,snapshot_json FROM multimedia_operation_details');
 assert.equal(JSON.parse(before.snapshot_json).terms.plan.audioSnapshot.prompt,'Historical frozen prompt without recipient gender rules.');
 composer.audioCharacterPrompt=original;h.native.prepare("UPDATE users SET gender='female' WHERE telegram_id='u'").run();
 h.state.phraseFailure=false;delete h.env.AUDIO_VOICE_BINDINGS_JSON;
 const calls={...h.calls},replay=await h.generate(body);assert.equal(replay.status,409);assert.deepEqual(h.calls,{...calls,auth:calls.auth+1});
 assert.deepEqual(h.one('SELECT operation_id,snapshot_json FROM multimedia_operation_details'),before);
 assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,0);
});
