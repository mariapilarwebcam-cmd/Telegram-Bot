'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {fixture}=require('./helpers/audio-operation-adapter-fixture.cjs')
const parse=async response=>({status:response.status,body:await response.json(),headers:response.headers})
function noBase64(body){assert.equal(body.audio,undefined);assert.equal(body.audio_base64,undefined);assert(!JSON.stringify(body).includes('UklGRj'));assert.match(body.audio_url,/^\/api\/audio-operations\/content\?operation_id=[1-9][0-9]*$/)}

for(const mode of ['inventory','vip','gems'])test('real adapter '+mode+': one debit, 012 phases, private manifest and atomic publisher callback',async t=>{
 const h=fixture(t),body=h.body()
 if(mode==='inventory')h.token()
 if(mode==='vip')h.native.exec("UPDATE users SET audio_tokens=2,audio_last_refill_at=datetime('now') WHERE telegram_id='u';INSERT INTO subscriptions(id,telegram_id,status,expires_at) VALUES(1,'u','active',datetime('now','+10 days'))")
 const result=await parse(await h.generate(body))
 assert.equal(result.status,200);noBase64(result.body)
 assert.match(result.headers.get('Cache-Control'),/private, no-store/);assert.equal(result.headers.get('Vary'),'Authorization')
 const row=h.one('SELECT o.*,d.funding_kind,d.result_json,d.artifact_manifest_json,a.phrase_state,a.tts_state FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id JOIN inventory_audio_details a ON a.operation_id=o.id')
 assert.equal(row.status,'succeeded');assert.equal(row.phrase_state,'finished');assert.equal(row.tts_state,'finished')
 assert.equal(row.funding_kind,mode==='vip'?'vip_audio':mode)
 const durable=JSON.parse(row.result_json),manifest=JSON.parse(row.artifact_manifest_json)
 assert.equal(durable.audio_url,result.body.audio_url);assert.equal(durable.message_id,result.body.message_id);assert.equal(durable.audio,undefined)
 assert.equal(manifest.sha256,h.sha(h.bytes));assert.equal(manifest.namespace,h.namespace);assert.equal(manifest.key,row.audio_r2_key)
 assert.equal(h.one('SELECT COUNT(*) n FROM conversation_history').n,1)
 assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1)
 if(mode==='gems'){assert.equal(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'").purchased_gems,90);assert.equal(result.body.cost,10);assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,1)}
 else{assert.equal(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'").purchased_gems,100);assert.equal(result.body.cost,0)}
 if(mode==='vip')assert.equal(h.one("SELECT audio_tokens FROM users WHERE telegram_id='u'").audio_tokens,1)
 if(mode==='inventory'){assert.equal(h.one("SELECT COUNT(*) n FROM user_inventory WHERE item_type='audio_token'").n,0);assert.equal(h.one('SELECT item_key FROM inventory_consumption_reservations').item_key,' token exact ')}
})

test('v2 authentication ignores forged validated headers and rejects malformed intent before economics',async t=>{
 const h=fixture(t),body=h.body()
 assert.equal((await h.generate(body,{auth:null,validatedHeader:'u'})).status,401)
 for(const extra of [{request_id:'unknown'},{character_id:0},{audio_token_only:'true'},{action:'reconcile_operation'}])assert.equal((await h.generate({...body,...extra})).status,400)
 assert.equal(h.one('SELECT COUNT(*) n FROM inventory_operation_results').n,0);assert.equal(h.calls.phrase,0);assert.equal(h.calls.tts,0)
 assert.equal((await h.generate(body,{auth:'synthetic-other'})).status,404)
 assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,0)
})

test('gates OFF retain original replay/reconciliation and private reference without new economic/provider work',async t=>{
 const h=fixture(t),body=h.body(),first=await parse(await h.generate(body));assert.equal(first.status,200)
 h.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED='false';h.env.AUDIO_LEGACY_OPERATIONS_ENABLED='false';h.state.providersReady=false;h.state.storageReady=false
 for(const response of [await h.generate(body),await h.reconcile(body)]){const result=await parse(response);assert.equal(result.status,200);noBase64(result.body);assert.equal(result.body.message_id,first.body.message_id)}
 assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1);assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,1)
 const other=await h.reconcile(body,{auth:'synthetic-other'});assert.equal(other.status,409)
 assert.equal(h.one('SELECT COUNT(*) n FROM conversation_history').n,1)
})

test('gates/services unavailable reject new v2 intent without reservations, provider calls or debit',async t=>{
 const h=fixture(t)
 for(const disable of ['gate','provider','storage']){
  h.env.AUDIO_LEGACY_OPERATIONS_ENABLED=disable==='gate'?'false':'true';h.state.providersReady=disable!=='provider';h.state.storageReady=disable!=='storage'
  assert.equal((await h.generate(h.body())).status,503)
 }
 assert.equal(h.one('SELECT COUNT(*) n FROM inventory_operation_results').n,0);assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,0);assert.equal(h.calls.phrase,0)
})

test('concurrent acceptance uses one durable identity, one debit and one publication',async t=>{
 const h=fixture(t),body=h.body(),responses=await Promise.all([h.generate(body),h.generate(body)])
 assert(responses.some(r=>r.status===200));assert(responses.every(r=>[200,409].includes(r.status)))
 const replay=await parse(await h.generate(body));assert.equal(replay.status,200);noBase64(replay.body)
 assert.equal(h.one('SELECT COUNT(*) n FROM inventory_operation_results').n,1);assert.equal(h.one('SELECT COUNT(*) n FROM conversation_history').n,1)
 assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,1);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1)
})

test('two distinct token-only intents compete for the final inventory unit without gems fallback',async t=>{
 const h=fixture(t);h.token()
 const results=await Promise.all([h.generate(h.body({audio_token_only:true})),h.generate(h.body({audio_token_only:true}))])
 assert.deepEqual(results.map(r=>r.status).sort(),[200,402]);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1)
 assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,0);assert.equal(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'").purchased_gems,100)
})

for(const fault of ['sqlAfterPut','putAcknowledgement'])test('stored private artifact survives '+fault+' and recovers by GET without replaying either AI phase',async t=>{
 const h=fixture(t),body=h.body()
 if(fault==='sqlAfterPut')h.faults.push({pattern:/SET stored_at\s*=/,remaining:1})
 else h.state.putFailure=true
 const first=await parse(await h.generate(body));assert.equal(first.status,409)
 const row=h.one('SELECT o.*,d.artifact_manifest_json FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id')
 assert.equal(row.status,'pending');assert.notEqual(row.artifact_manifest_json,null);assert.equal(row.refunded,0);assert.equal(h.objects.size,1)
 h.clock.seconds+=301;h.env.AUDIO_LEGACY_OPERATIONS_ENABLED='false';h.state.providersReady=false;h.state.putFailure=false
 const recovered=await parse(await h.reconcile(body));assert.equal(recovered.status,200);noBase64(recovered.body)
 assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1);assert.equal(h.calls.get,1)
 assert.equal(h.one('SELECT COUNT(*) n FROM conversation_history').n,1);assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,1)
})

for(const phase of ['phrase','tts'])test('uncertain '+phase+' response preserves economic receipt for review without retry/refund',async t=>{
 const h=fixture(t),body=h.body();h.state[phase==='phrase'?'phraseFailure':'ttsFailure']=true
 const first=await parse(await h.generate(body));assert.equal(first.status,409)
 assert.equal(h.one('SELECT status FROM inventory_operation_results').status,'review')
 h.clock.seconds+=301
 assert.equal((await h.generate(body)).status,409);assert.equal((await h.reconcile(body)).status,409)
 assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,phase==='tts'?1:0);assert.equal(h.calls.put,0)
 assert.equal(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'").purchased_gems,90);assert.equal(h.one("SELECT COUNT(*) n FROM gem_transactions WHERE transaction_type='refund'").n,0)
})

test('explicit context conflict cannot consume or substitute a second result',async t=>{
 const h=fixture(t),body=h.body();const first=await parse(await h.generate(body));assert.equal(first.status,200)
 const changed=await h.generate({...body,recent_messages:[{role:'user',content:'Explicitly different scene'}]})
 assert.equal(changed.status,409);assert.equal(h.calls.phrase,1);assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,1)
})

test('legacy generate route dispatches protected work when enabled and replay when gates turn OFF',async t=>{
 const h=fixture(t),body=h.body(),route=h.load('app/api/generate-audio/route.ts')
 const invoke=b=>route.POST(h.request(b,{validatedHeader:'u'}))
 assert.equal((await invoke({...body,request_id:undefined})).status,400)
 const first=await parse(await invoke(body));assert.equal(first.status,200);noBase64(first.body)
 h.env.AUDIO_LEGACY_OPERATIONS_ENABLED='false'
 const replay=await parse(await invoke(body));assert.equal(replay.status,200);assert.equal(replay.body.message_id,first.body.message_id)
 assert.equal(h.calls.oldEconomy,0);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1)
})

test('historical 3.3 identity is replayed by its original publisher without upgrade or another debit',async t=>{
 const h=fixture(t),body=h.body(),audio=h.load('lib/audio-operations.ts'),http=h.load('lib/inventory-operations-http.ts');h.token(' historical exact ')
 const tx=await h.db.transaction('write')
 const op=await h.inventory.startOperation(tx,{userId:'u',kind:'audio',requestId:body.request_id,characterId:1,fingerprint:audio.audioFingerprint(1,body)}),id=op.operation.id
 await h.inventory.consumeForOperation(tx,{operationId:id,userId:'u',itemType:'audio_token'})
 await tx.execute({sql:'INSERT INTO inventory_audio_details(operation_id,snapshot_json) VALUES(?,?)',args:[id,JSON.stringify({messages:audio.audioContext(body),prompt:'Historic character prompt',lang:'es',level:1,gender:'female'})]})
 await h.inventory.markProviderStarted(tx,id)
 await tx.execute({sql:"UPDATE inventory_audio_details SET phrase_state='finished',phrase_text='Historic spoken result',emotion='neutral',exaggeration=0.5,tts_state='finished' WHERE operation_id=?",args:[id]})
 await h.inventory.markProviderFinished(tx,{operationId:id});await h.inventory.markGenerated(tx,id)
 await h.inventory.markStored(tx,{operationId:id,audio:{audioR2Key:'private-audio/v1/operations/'+id+'.wav'}})
 await http.publishAudioOperation(tx,{operationId:id,telegramId:'u',characterId:1,audioR2Key:'private-audio/v1/operations/'+id+'.wav',messageContent:'Historic spoken result'})
 await tx.commit();tx.close?.()
 const result=await parse(await h.generate(body));assert.equal(result.status,200);assert.equal(result.body.audio_text,'Historic spoken result');assert.equal(result.body.idempotency_scope,'audio_token_only')
 assert.equal(h.one('SELECT COUNT(*) n FROM multimedia_operation_details').n,0);assert.equal(h.calls.phrase,0);assert.equal(h.calls.tts,0);assert.equal(h.calls.put,0);assert.equal(h.one('SELECT COUNT(*) n FROM gem_transactions').n,0)
})


test('012 remains the durable transcript; result JSON stores only message and private reference',async t=>{
 const h=fixture(t);h.state.phraseText='A harmless spoken X-Amz- example, without any transport signature.'
 const r=await parse(await h.generate(h.body()));assert.equal(r.status,200);noBase64(r.body);assert.equal(r.body.audio_text,h.state.phraseText)
 const durable=JSON.parse(h.one('SELECT result_json FROM multimedia_operation_details').result_json)
 assert.deepEqual(Object.keys(durable).sort(),['audio_url','message_id']);assert.equal(h.one('SELECT phrase_text FROM inventory_audio_details').phrase_text,h.state.phraseText)
})
