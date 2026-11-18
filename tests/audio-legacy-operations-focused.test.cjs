'use strict'
const {test:nodeTest}=require('node:test'),assert=require('node:assert/strict'),{fixture,identity}=require('./helpers/audio-legacy-fixture.cjs')
const test=(name,fn)=>nodeTest(name,{timeout:30000},fn)
const balance=h=>h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems
const count=(h,table)=>h.native.prepare('SELECT COUNT(*) n FROM '+table).get().n
const vip=h=>h.native.exec("INSERT INTO subscriptions(id,telegram_id,status,expires_at) VALUES(1,'u','active',datetime('now','+5 days'))")
test('gems debit, phrase/TTS phases and durable publication use one operation and replay gate OFF',async t=>{
 const h=fixture(t),i=identity();const first=await h.audio.handleLegacyAudioOperation(i,h.deps)
 assert.equal(first.status,200);assert.equal(first.body.audio,undefined);assert.equal(first.body.base64,undefined);assert.equal(first.body.cost,10);assert.equal(balance(h),90);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.calls.store,1)
 const o=h.native.prepare('SELECT * FROM inventory_operation_results').get(),d=h.native.prepare('SELECT * FROM inventory_audio_details').get()
 assert.equal(o.status,'succeeded');assert.equal(d.phrase_state,'finished');assert.equal(d.tts_state,'finished');assert.equal(d.phrase_text,'Hola, sigo aqui')
 assert.equal(h.calls.phraseAttempt.attemptId,o.provider_attempt_id);assert.equal(h.calls.ttsAttempt.attemptId,o.provider_attempt_id);assert.equal(h.calls.phraseAttempt.phase,'phrase');assert.equal(h.calls.ttsAttempt.phase,'tts');assert.equal(o.provider_reference,null)
 h.env.AUDIO_LEGACY_OPERATIONS_ENABLED='false';const replay=await h.audio.handleLegacyAudioOperation(i,h.deps)
 assert.equal(replay.status,200);assert.equal(replay.body.audio,undefined);assert.equal(replay.body.audio_url,first.body.audio_url);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(count(h,'gem_transactions'),1);assert.equal(count(h,'conversation_history'),1)
})
test('new gate OFF and missing services fail before any reservation',async t=>{
 const h=fixture(t);h.env.AUDIO_LEGACY_OPERATIONS_ENABLED='false';assert.equal((await h.audio.handleLegacyAudioOperation(identity(),h.deps)).status,503)
 h.env.AUDIO_LEGACY_OPERATIONS_ENABLED='true';h.deps.ready=()=>false;assert.equal((await h.audio.handleLegacyAudioOperation(identity(),h.deps)).status,503);assert.equal(count(h,'inventory_operation_results'),0);assert.equal(balance(h),100)
})
test('UUID and conflicting intent reject without a second debit or provider call',async t=>{
 const h=fixture(t);assert.equal((await h.audio.handleLegacyAudioOperation(identity({requestId:'invalid'}),h.deps)).status,400)
 const i=identity();await h.audio.handleLegacyAudioOperation(i,h.deps)
 await assert.rejects(h.audio.handleLegacyAudioOperation({...i,fingerprint:'different'},h.deps),/operation_conflict/);assert.equal(balance(h),90);assert.equal(h.calls.phrase,1)
})
test('legacy-invalid tokens block all funding; later valid key is preserved exactly',async t=>{
 const h=fixture(t);h.native.exec("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u','audio_token',''),('u','audio_token','   ')")
 await assert.rejects(h.audio.handleLegacyAudioOperation(identity(),h.deps),/inventory_legacy_invalid/);assert.equal(balance(h),100);assert.equal(h.calls.phrase,0)
 h.native.exec("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u','audio_token',' original key ')")
 const r=await h.audio.handleLegacyAudioOperation(identity(),h.deps);assert.equal(r.status,200);assert.equal(r.body.free_token_used,true);assert.equal(balance(h),100)
 assert.equal(h.native.prepare('SELECT item_key FROM inventory_consumption_reservations').get().item_key,' original key ');assert.equal(count(h,'user_inventory'),2)
})
test('audio_token_only never falls through to VIP or gems',async t=>{
 const h=fixture(t);vip(h);await assert.rejects(h.audio.handleLegacyAudioOperation(identity({audioTokenOnly:true}),h.deps),/audio_token_unavailable/);assert.equal(balance(h),100);assert.equal(h.calls.phrase,0);assert.equal(count(h,'inventory_operation_results'),0)
})
test('null VIP quota initializes exactly one unit and spends it atomically',async t=>{
 const h=fixture(t);vip(h);h.native.exec("UPDATE users SET audio_tokens=NULL,audio_last_refill_at=NULL WHERE telegram_id='u'")
 const r=await h.audio.handleLegacyAudioOperation(identity(),h.deps);assert.equal(r.status,200);assert.equal(r.body.vip_token_used,true);assert.equal(balance(h),100)
 const u=h.native.prepare("SELECT audio_tokens,audio_last_refill_at FROM users WHERE telegram_id='u'").get();assert.equal(u.audio_tokens,0);assert.match(u.audio_last_refill_at,/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
})
test('daily VIP refill preserves canonical UTC cycle and cap five',async t=>{
 const h=fixture(t);vip(h);h.native.exec("UPDATE users SET audio_tokens=1,audio_last_refill_at=datetime('now','-2 days') WHERE telegram_id='u'")
 const old=h.native.prepare("SELECT audio_last_refill_at FROM users WHERE telegram_id='u'").get().audio_last_refill_at
 await h.audio.handleLegacyAudioOperation(identity(),h.deps)
 assert.equal(h.native.prepare("SELECT audio_tokens FROM users WHERE telegram_id='u'").get().audio_tokens,2)
 const d=h.native.prepare('SELECT vip_cycle_marker FROM multimedia_operation_details').get();assert.notEqual(d.vip_cycle_marker,old)
 const h2=fixture(t);vip(h2);h2.native.exec("UPDATE users SET audio_tokens=4,audio_last_refill_at=datetime('now','-3 days') WHERE telegram_id='u'");await h2.audio.handleLegacyAudioOperation(identity(),h2.deps);assert.equal(h2.native.prepare("SELECT audio_tokens FROM users WHERE telegram_id='u'").get().audio_tokens,4)
})
test('malformed VIP marker and query failures never become free initialization',async t=>{
 const h=fixture(t);vip(h);h.native.exec("UPDATE users SET audio_tokens=1,audio_last_refill_at='2026-02-30 00:00:00' WHERE telegram_id='u'")
 await assert.rejects(h.audio.handleLegacyAudioOperation(identity(),h.deps),/audio_vip_cycle_invalid/);assert.equal(count(h,'inventory_operation_results'),0);assert.equal(balance(h),100)
})
test('last gems concurrent requests reserve and debit only one',async t=>{
 const h=fixture(t);h.native.exec("UPDATE users SET purchased_gems=10,gems=10 WHERE telegram_id='u'")
 const r=await Promise.allSettled([h.audio.handleLegacyAudioOperation(identity(),h.deps),h.audio.handleLegacyAudioOperation(identity(),h.deps)])
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(r.filter(x=>x.status==='rejected'&&x.reason.message==='insufficient_gems').length,1);assert.equal(balance(h),0);assert.equal(h.calls.phrase,1);assert.equal(count(h,'gem_transactions'),1)
})
test('last VIP token concurrent requests cannot both consume it',async t=>{
 const h=fixture(t);vip(h);h.native.exec("UPDATE users SET audio_tokens=1,audio_last_refill_at=datetime('now'),gems=0,purchased_gems=0 WHERE telegram_id='u'")
 const r=await Promise.allSettled([h.audio.handleLegacyAudioOperation(identity(),h.deps),h.audio.handleLegacyAudioOperation(identity(),h.deps)])
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(h.calls.phrase,1);assert.equal(h.native.prepare("SELECT audio_tokens FROM users WHERE telegram_id='u'").get().audio_tokens,0)
})
test('uncertain phrase and TTS failures retain reservation and never regenerate on replay',async t=>{
 for(const phase of ['phrase','tts']){
  const h=fixture(t),i=identity();h.deps[phase==='phrase'?'generatePhrase':'tts']=async()=>{h.calls[phase]++;throw Error('provider timeout')}
  const r=await h.audio.handleLegacyAudioOperation(i,h.deps);assert.equal(r.body.error,'operation_under_review');assert.equal(balance(h),90)
  await h.audio.handleLegacyAudioOperation(i,h.deps);await h.audio.reconcileLegacyAudioOperation(i,h.deps)
  assert.equal(h.calls[phase],1);assert.equal(count(h,'gem_transactions'),1);assert.equal(h.native.prepare('SELECT compensated_at FROM multimedia_operation_details').get().compensated_at,null)
 }
})
test('phrase result is committed before TTS begins',async t=>{
 const h=fixture(t),tts=h.deps.tts
 h.deps.tts=async(...args)=>{const d=h.native.prepare('SELECT * FROM inventory_audio_details').get();assert.equal(d.phrase_state,'finished');assert.equal(d.tts_state,'started');assert.equal(d.phrase_text,'Hola, sigo aqui');return tts(...args)}
 assert.equal((await h.audio.handleLegacyAudioOperation(identity(),h.deps)).status,200)
})
test('same-intent concurrent replay cannot steal initial lease or duplicate provider work',async t=>{
 const h=fixture(t),i=identity();let started,done;const entered=new Promise(r=>started=r),wait=new Promise(r=>done=r),phrase=h.deps.generatePhrase
 h.deps.generatePhrase=async(...a)=>{started();await wait;return phrase(...a)}
 const first=h.audio.handleLegacyAudioOperation(i,h.deps);await entered
 assert.equal((await h.audio.handleLegacyAudioOperation(i,h.deps)).body.error,'operation_in_progress');done();assert.equal((await first).status,200);assert.equal(h.calls.phrase,1);assert.equal(balance(h),90)
})
test('stored artifact and failed publication recover through gate OFF without regenerating or debiting',async t=>{
 const h=fixture(t),i=identity(),publish=h.deps.publish;h.deps.publish=async()=>{throw Error('SQL publication failure')}
 assert.equal((await h.audio.handleLegacyAudioOperation(i,h.deps)).body.error,'operation_in_progress');h.clock.seconds=301;h.deps.publish=publish;h.env.AUDIO_LEGACY_OPERATIONS_ENABLED='false';h.deps.ready=()=>false
 const r=await h.audio.reconcileLegacyAudioOperation({owner:i.owner,characterId:i.characterId,requestId:i.requestId},h.deps)
 assert.equal(r.status,200);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.calls.store,1);assert.equal(h.calls.recover,1);assert.equal(balance(h),90);assert.equal(count(h,'conversation_history'),1)
})
test('lost PUT response recovers bytes already stored; missing artifact remains pending without another PUT',async t=>{
 const h=fixture(t),i=identity(),store=h.deps.store;h.deps.store=async(...a)=>{await store(...a);throw Error('lost PUT response')}
 await h.audio.handleLegacyAudioOperation(i,h.deps);assert.equal(h.native.prepare('SELECT stored_at FROM inventory_operation_results').get().stored_at,null);h.clock.seconds=301
 assert.equal((await h.audio.reconcileLegacyAudioOperation(i,h.deps)).status,200);assert.equal(h.calls.store,1);assert.equal(h.calls.tts,1)
 const h2=fixture(t),i2=identity();h2.deps.store=async(id,data,plan,before)=>{await before({key:'private-audio/v1/operations/'+id+'.wav',sha256:h2.sha(h2.bytes),bytes:h2.bytes.length,namespace:plan.storageNamespace});throw Error('PUT failed')}
 await h2.audio.handleLegacyAudioOperation(i2,h2.deps);h2.clock.seconds=301;assert.equal((await h2.audio.reconcileLegacyAudioOperation(i2,h2.deps)).body.error,'operation_in_progress');assert.equal(h2.calls.phrase,1);assert.equal(h2.calls.tts,1);assert.equal(balance(h2),90)
})
test('owner, character and archived identity checks precede new consumption',async t=>{
 const h=fixture(t);await assert.rejects(h.audio.handleLegacyAudioOperation(identity({characterId:2}),h.deps),/character_not_found/)
 h.native.exec("UPDATE user_characters SET archetype='demon_girl' WHERE id=1");await assert.rejects(h.audio.handleLegacyAudioOperation(identity(),h.deps),/character_archived/);assert.equal(balance(h),100);assert.equal(h.calls.phrase,0)
})
test('unknown reconciliation is query only and old 009 audio identities remain owned by 3.3',async t=>{
 const h=fixture(t),i=identity();assert.equal((await h.audio.reconcileLegacyAudioOperation(i,h.deps)).body.error,'operation_unknown');assert.equal(h.calls.phrase,0)
 const tx=await h.db.transaction('write');await h.inventory.startOperation(tx,{userId:'u',kind:'audio',requestId:i.requestId,fingerprint:i.fingerprint,characterId:1});await tx.commit()
 assert.equal(await h.audio.handleLegacyAudioOperation(i,h.deps),null);assert.equal(await h.audio.reconcileLegacyAudioOperation(i,h.deps),null);assert.equal(balance(h),100)
})
// Faults are scoped to this fixture's transaction object, never SDK globals.
function faultTransactions(h,wrap){const original=h.db.transaction.bind(h.db);h.db.transaction=async()=>wrap(await original())}
test('query errors are propagated and never interpreted as absent VIP or inventory',async t=>{
 for(const needle of ['FROM users WHERE','FROM user_inventory WHERE','FROM subscriptions WHERE']){
  const h=fixture(t);faultTransactions(h,tx=>{const execute=tx.execute.bind(tx);return {...tx,async execute(i){if(i.sql.includes(needle))throw Error('local_query_failure');return execute(i)}}})
  await assert.rejects(h.audio.handleLegacyAudioOperation(identity(),h.deps),/local_query_failure/);assert.equal(balance(h),100);assert.equal(count(h,'inventory_operation_results'),0);assert.equal(h.calls.phrase,0)
 }
})
test('missing required schema objects fail closed before debit or external work',async t=>{
 for(const missing of ['020','012']){
  const h=fixture(t);faultTransactions(h,tx=>{const execute=tx.execute.bind(tx);return {...tx,async execute(i){if(missing==='012'&&i.sql.includes('SELECT snapshot_json,tts_state'))throw Error('local_missing_012');const r=await execute(i);if(missing==='020'&&i.sql.startsWith('SELECT name FROM sqlite_master WHERE name IN'))r.rows=r.rows.filter(x=>x.name!=='multimedia_identity');return r}}})
  await assert.rejects(h.audio.handleLegacyAudioOperation(identity(),h.deps),/schema|missing_012/);assert.equal(balance(h),100);assert.equal(count(h,'inventory_operation_results'),0);assert.equal(h.calls.phrase,0)
 }
})
test('failure inserting 012 rolls back reservation, debit and ledger together',async t=>{
 const h=fixture(t);faultTransactions(h,tx=>{const execute=tx.execute.bind(tx);return {...tx,async execute(i){if(i.sql.startsWith('INSERT INTO inventory_audio_details'))throw Error('local_012_insert_failure');return execute(i)}}})
 await assert.rejects(h.audio.handleLegacyAudioOperation(identity(),h.deps),/local_012_insert_failure/)
 assert.equal(balance(h),100);assert.equal(count(h,'inventory_operation_results'),0);assert.equal(count(h,'multimedia_operation_details'),0);assert.equal(count(h,'gem_transactions'),0);assert.equal(h.calls.phrase,0)
})
test('demonstrated pre-provider failure compensates only its debit once',async t=>{
 const h=fixture(t),i=identity();let fail=true
 faultTransactions(h,tx=>{const execute=tx.execute.bind(tx);return {...tx,async execute(v){if(fail&&v.sql.includes('SET provider_started_at')){fail=false;throw Error('local_before_provider')}return execute(v)}}})
 const result=await h.audio.handleLegacyAudioOperation(i,h.deps);assert.equal(result.body.error,'operation_failed');assert.equal(result.body.refunded,true);assert.equal(balance(h),100);assert.equal(h.calls.phrase,0)
 const ledger=h.native.prepare('SELECT amount,charge_id FROM gem_transactions ORDER BY id').all();assert.deepEqual(ledger.map(r=>r.amount),[-10,10]);assert.match(ledger[1].charge_id,/:compensation$/)
 await h.audio.handleLegacyAudioOperation(i,h.deps);await h.audio.reconcileLegacyAudioOperation(i,h.deps);assert.equal(count(h,'gem_transactions'),2);assert.equal(balance(h),100)
})
test('VIP compensation cannot cross a changed refill cycle after a pre-provider failure',async t=>{
 const h=fixture(t),i=identity();vip(h);h.native.exec("UPDATE users SET audio_tokens=1,audio_last_refill_at=datetime('now') WHERE telegram_id='u'")
 let change=false,fail=true
 faultTransactions(h,tx=>{const execute=tx.execute.bind(tx),rollback=tx.rollback.bind(tx);return {...tx,async execute(v){if(fail&&v.sql.includes('SET provider_started_at')){fail=false;change=true;throw Error('local_before_provider')}return execute(v)},async rollback(){await rollback();if(change){change=false;h.native.exec("UPDATE users SET audio_last_refill_at=datetime('now','+1 day') WHERE telegram_id='u'")}}}})
 const r=await h.audio.handleLegacyAudioOperation(i,h.deps);assert.equal(r.body.error,'operation_under_review');assert.equal(h.native.prepare("SELECT audio_tokens FROM users WHERE telegram_id='u'").get().audio_tokens,0);assert.equal(h.calls.phrase,0)
 assert.equal(h.native.prepare('SELECT compensated_at FROM multimedia_operation_details').get().compensated_at,null);await h.audio.reconcileLegacyAudioOperation(i,h.deps);assert.equal(balance(h),100)
})
test('lost reserve commit acknowledgement keeps one durable debit and replays without generating',async t=>{
 const h=fixture(t),i=identity();let first=true
 faultTransactions(h,tx=>{const commit=tx.commit.bind(tx);return {...tx,async commit(){await commit();if(first){first=false;throw Error('local_lost_commit_ack')}}}})
 await assert.rejects(h.audio.handleLegacyAudioOperation(i,h.deps),/multimedia_commit_uncertain/);assert.equal(balance(h),90);assert.equal(count(h,'gem_transactions'),1);assert.equal(h.calls.phrase,0)
 assert.equal((await h.audio.handleLegacyAudioOperation(i,h.deps)).body.error,'operation_in_progress');assert.equal(count(h,'gem_transactions'),1)
 h.clock.seconds=301;assert.equal((await h.audio.reconcileLegacyAudioOperation(i,h.deps)).body.error,'operation_failed');assert.equal(balance(h),100);assert.equal(count(h,'gem_transactions'),2);assert.equal(h.calls.phrase,0)
})
test('lost provider-start commit acknowledgement preserves uncertain reservation without calling or refunding',async t=>{
 const h=fixture(t),i=identity();let injected=false
 faultTransactions(h,tx=>{const execute=tx.execute.bind(tx),commit=tx.commit.bind(tx);let start=false;return {...tx,async execute(v){if(v.sql.includes('SET provider_started_at'))start=true;return execute(v)},async commit(){await commit();if(start&&!injected){injected=true;throw Error('local_lost_start_ack')}}}})
 const r=await h.audio.handleLegacyAudioOperation(i,h.deps);assert.equal(r.body.error,'operation_under_review');assert.equal(balance(h),90);assert.equal(h.calls.phrase,0);assert.equal(count(h,'gem_transactions'),1);assert.equal(h.native.prepare('SELECT compensated_at FROM multimedia_operation_details').get().compensated_at,null)
})
test('expired worker cannot continue into TTS after a newer fenced reconciler takes ownership',async t=>{
 const h=fixture(t),i=identity();let entered,release;const waiting=new Promise(r=>entered=r),blocked=new Promise(r=>release=r),phrase=h.deps.generatePhrase
 h.deps.generatePhrase=async(...a)=>{entered();await blocked;return phrase(...a)}
 const original=h.audio.handleLegacyAudioOperation(i,h.deps);await waiting;h.clock.seconds=301
 assert.equal((await h.audio.reconcileLegacyAudioOperation(i,h.deps)).body.error,'operation_under_review');release()
 assert.equal((await original).body.error,'operation_under_review');assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,0);assert.equal(h.calls.store,0);assert.equal(balance(h),90)
})
test('published archived character remains replayable; other owner cannot obtain its result',async t=>{
 const h=fixture(t),i=identity();await h.audio.handleLegacyAudioOperation(i,h.deps);h.native.exec("UPDATE user_characters SET archetype='demon_girl' WHERE id=1");h.env.AUDIO_LEGACY_OPERATIONS_ENABLED='false'
 assert.equal((await h.audio.handleLegacyAudioOperation(i,h.deps)).status,200)
 const denied=await h.audio.reconcileLegacyAudioOperation({...i,owner:'other'},h.deps);assert.equal(denied.body.error,'operation_unknown');assert.equal(denied.body.audio_url,undefined);assert.equal(h.calls.phrase,1)
})
