// Real 035/037 SQL, commercial admission, durable audio coordinator and publication.
// Only provider HTTP/auth/R2 IO use the existing synthetic adapter fixture. No network.
'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {seedCanonicalTurn,reply}=require('./helpers/chat-commercial-turn-fixture.cjs')
const {fixture:audioFixture}=require('./helpers/audio-operation-adapter-fixture.cjs')
const {loader,root}=require('./helpers/narrative-memory-harness.cjs'),pure=loader()
const voices=pure('lib/audio-launch-catalog.ts').AUDIO_LAUNCH_CATALOG
const copy=value=>JSON.parse(JSON.stringify(value))
function fixture(t,{voice,launch=true,bindings=false}={}){
 const h=audioFixture(t,{launch,language:voice?.language??'es',gender:voice?.gender??'female'}),n=h.native
 const has=name=>n.prepare('SELECT 1 FROM sqlite_schema WHERE name=?').get(name)
 for(const [table,file]of [['commercial_events','014_commercial_events_preferences.sql'],['commercial_opportunities','015_commercial_opportunities.sql']])if(!has(table))n.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'))
 if(!has('recovery_jobs'))n.exec('CREATE TABLE recovery_jobs(name TEXT PRIMARY KEY)')
 for(const [table,file]of [['visual_context_states','031_visual_context.sql'],['narrative_learning_feedback','033_individual_learning.sql'],['relationship_context_states','034_relationship_context.sql'],['commercial_audio_opportunities','035_commercial_multimedia.sql']])if(!has(table))n.exec(fs.readFileSync(path.join(root,'migrations',file),'utf8'))
 if(!n.prepare('PRAGMA table_info(commercial_controls)').all().some(c=>c.name==='context_json'))n.exec(fs.readFileSync(path.join(root,'migrations/030_commercial_context.sql'),'utf8'))
 if(!bindings)delete h.env.AUDIO_VOICE_BINDINGS_JSON
 Object.assign(h.env,{OPENROUTER_API_KEY:'synthetic-no-network',DEEPINFRA_TOKEN:'synthetic-no-network',COMMERCIAL_AUDIO_PROMO_ENABLED:'false',COMMERCIAL_AUDIO_PROMO_OWNER_AUTHORIZED:'false'})
 const A=h.load('lib/commercial-audio.ts'),M=h.load('lib/commercial-media.ts'),preferences=h.load('lib/linguistic-preferences.ts')
 async function select(v){
  const old=(await preferences.readLinguisticPreferences(h.db,'u','es')).preferences
  const next=await preferences.saveLinguisticPreferences(h.db,'u',{...old,language:v.language,[v.language+'_'+v.gender]:v.id})
  const snapshot=h.load('lib/audio-voice-contract-v3.ts').launchVoiceSnapshot(v)
  h.state.expectedProviderSnapshot=snapshot
  return {preferences:next,snapshot}
 }
 function persisted(id){const row=n.prepare('SELECT * FROM commercial_audio_opportunities WHERE id=?').get(id);return {...row,terms:JSON.parse(row.context_json)}}
 async function offer(extra={}){
  const message=extra.messageId??Number(n.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'assistant','Synthetic invitation source')").run().lastInsertRowid)
  const character=n.prepare('SELECT * FROM user_characters WHERE id=1').get()
  return A.prepareCommercialAudio(h.db,{userId:'u',character,sequence:100,messageId:message,profile:'new_free',level:1,presentationLevel:1,lang:voice?.language??'es',signal:{scene:null},...extra})
 }
 return {...h,n,A,M,preferences,select,offer,persisted}
}
test('the actual audio and follow-up writers attach presentation to immutable canonical turns',async t=>{
 const migration=fs.readFileSync(path.join(root,'migrations/042_chat_turn_presentation.sql'),'utf8')
 const audio=fixture(t)
 audio.n.exec(migration)
 const first=seedCanonicalTurn(audio.n)
 const offer=(await audio.offer({messageId:first})).opportunity
 assert.equal(audio.one('SELECT content FROM conversation_history WHERE id=?',[first]).content,reply)
 assert.equal(JSON.parse(audio.one('SELECT commercial_json FROM chat_turn_presentations WHERE assistant_message_id=?',[first]).commercial_json).offer.id,offer.id)
 assert.equal((await audio.A.activeCommercialAudio(audio.db,'u',1,offer.id)).id,offer.id)
 await audio.select(voices.find(v=>v.id==='es_es_female'))
 assert.equal(await audio.A.activeCommercialAudio(audio.db,'u',1,offer.id),null)
 noProviders(audio)

 const h=fixture(t)
 h.n.exec(migration)
 const acquired=seedCanonicalTurn(h.n)
 await h.M.mediaEvent(h.db,{user:'u',character:1,media:'audio',reference:'synthetic-acquisition',kind:'acquired',
   key:'synthetic-acquisition',source:'server',message:acquired,sequence:1,now:Math.floor(Date.now()/1000)-3*86400})
 seedCanonicalTurn(h.n)
 const next=seedCanonicalTurn(h.n)
 const followups=h.load('lib/commercial-followups.ts')
 const text=await followups.prepareCommercialFollowup(h.db,{user:'u',character:1,message:next,sequence:100,
   profile:'new_free',latest:'Sobre el audio',language:'es',name:'Synthetic'})
 assert.ok(text)
 assert.equal(h.one('SELECT content FROM conversation_history WHERE id=?',[next]).content,reply)
 const second=h.one('SELECT commercial_json FROM chat_turn_presentations WHERE assistant_message_id=?',[next])
 assert.equal(JSON.parse(second.commercial_json).kind,'followup')
 noProviders(h)
})

function economic(h){return {
 user:copy(h.one("SELECT gems,purchased_gems,audio_tokens,audio_last_refill_at FROM users WHERE telegram_id='u'")),
 stock:copy(h.n.prepare("SELECT id,item_type,item_key FROM user_inventory WHERE user_id='u' ORDER BY id").all()),
 ledger:copy(h.n.prepare('SELECT * FROM gem_transactions ORDER BY id').all()),
 operations:Number(h.one('SELECT count(*) n FROM inventory_operation_results').n),
 reservations:Number(h.one('SELECT count(*) n FROM inventory_consumption_reservations').n),
}}
function noProviders(h){assert.equal(h.calls.phrase,0);assert.equal(h.calls.tts,0);assert.equal(h.calls.put,0);assert.equal(h.calls.oldEconomy,0)}
async function rejection(h,id,before){
 const response=await h.generate(h.body({commercial_opportunity_id:id}))
 assert.equal(response.status,503,JSON.stringify(await response.clone().json()))
 assert.deepEqual(economic(h),before);noProviders(h)
 const row=h.persisted(id);assert.equal(row.status,'ready');assert.equal(row.operation_id,null);assert.equal(row.request_id,null)
}
function operationSnapshot(h){return JSON.parse(h.one('SELECT snapshot_json FROM multimedia_operation_details ORDER BY operation_id DESC LIMIT 1').snapshot_json).terms.plan.providerConfig}

for(const voice of voices)test('035+037 without legacy bindings offers and delivers exact approved voice '+voice.id,async t=>{
 const h=fixture(t,{voice}),{snapshot}=await h.select(voice),before=economic(h)
 assert.equal(h.env.AUDIO_VOICE_BINDINGS_JSON,undefined)
 const p=await h.offer();assert(p.opportunity);assert.equal(p.opportunity.mode,'audio');assert.equal(p.opportunity.price,10)
 const o=h.persisted(p.opportunity.id);assert(Buffer.byteLength(o.context_json,'utf8')<=2048,'035 context capacity');assert.equal(o.terms.v,2);assert.equal(JSON.stringify(o.terms.voiceSnapshot),JSON.stringify(snapshot))
 assert.equal(o.terms.voiceSnapshot.voice.type,voice.type);assert.equal(Object.hasOwn(o.terms.voiceSnapshot.tts,'voice_id'),voice.type==='custom')
 assert.deepEqual(economic(h),before);noProviders(h)
 const body=h.body({commercial_opportunity_id:o.id}),response=await h.generate(body);assert.equal(response.status,200,JSON.stringify(await response.clone().json()))
 assert.equal(JSON.stringify(operationSnapshot(h)),JSON.stringify(snapshot));assert.deepEqual(h.state.providerSnapshots.map(x=>x.phase),['phrase','tts'])
 for(const call of h.state.providerSnapshots)assert.equal(JSON.stringify(call.snapshot),JSON.stringify(snapshot))
 assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1);assert.equal(h.calls.oldEconomy,0)
 assert.equal(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'").purchased_gems,before.user.purchased_gems-10)
 assert.equal(h.one("SELECT count(*) n FROM gem_transactions WHERE amount=-10").n,1)
 assert.equal(h.persisted(o.id).status,'published');assert(h.persisted(o.id).operation_id)
 const saved=h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json
 assert.equal((await h.generate(body)).status,200);assert.equal((await h.reconcile(body)).status,200)
 assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1);assert.equal(h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json,saved)
})

test('prepare returns the same persisted opportunity on repetition, without duplicate invitation or commercial action',async t=>{
 const h=fixture(t),v=voices.find(v=>v.id==='es_female_03');await h.select(v)
 const p=await h.offer(),o=h.persisted(p.opportunity.id),character=h.n.prepare('SELECT * FROM user_characters WHERE id=1').get()
 const before=h.one('SELECT content FROM conversation_history WHERE id=?',[o.message_id]).content
 const replay=await h.A.prepareCommercialAudio(h.db,{userId:'u',character,sequence:100,messageId:o.message_id,profile:'new_free',level:1,presentationLevel:1,lang:'es',signal:{scene:null}})
 assert.equal(replay.opportunity.id,o.id);assert.equal(h.one('SELECT count(*) n FROM commercial_audio_opportunities').n,1)
 assert.equal(h.one('SELECT content FROM conversation_history WHERE id=?',[o.message_id]).content,before)
 assert.equal(h.one("SELECT count(*) n FROM commercial_media_events WHERE kind='action'").n,1);noProviders(h)
})

for(const nextId of ['es_latam_female','en_us_female'])test('changed voice/language invalidates ready acceptance before consumption: '+nextId,async t=>{
 const h=fixture(t);await h.select(voices.find(v=>v.id==='es_female_03'));const p=await h.offer()
 await h.select(voices.find(v=>v.id===nextId));await rejection(h,p.opportunity.id,economic(h))
})

for(const kind of ['disabled','blocked'])test('commercial consent '+kind+' rejects a pending v3 invitation before debit',async t=>{
 const h=fixture(t);await h.select(voices.find(v=>v.id==='es_female_03'));const p=await h.offer()
 await h.M.mutateCommercial(h.db,'u',1,0,kind==='disabled'?{type:'enabled',value:false}:{type:'block',media:'audio'})
 await rejection(h,p.opportunity.id,economic(h))
})

const invalidContexts=[
 ['version',c=>{c.v=99}],['extra field',c=>{c.untrusted=true}],['price',c=>{c.price=0}],
 ['level',c=>{c.level=2}],['presentation ceiling',c=>{c.presentationLevel=5}],
 ['voice synthesis',c=>{c.voiceSnapshot.tts.cfg=0.99}],['voice language',c=>{c.voiceSnapshot.voice.language='en'}],
 ['missing snapshot',c=>{delete c.voiceSnapshot}],['revision',c=>{c.revision++}],['scene type',c=>{c.scene={private:'invalid'}}],
]
for(const [name,mutate]of invalidContexts)test('invalid persisted commercial context rejects before debit: '+name,async t=>{
 const h=fixture(t);await h.select(voices.find(v=>v.id==='es_female_03'));const p=await h.offer(),o=h.persisted(p.opportunity.id),terms=copy(o.terms)
 mutate(terms);h.n.prepare('UPDATE commercial_audio_opportunities SET context_json=? WHERE id=?').run(JSON.stringify(terms),o.id)
 await rejection(h,o.id,economic(h))
})

for(const [level,messages]of [[1,0],[2,5],[3,15],[4,40],[5,90]])test('v3 commercial price remains the approved level '+level+' price',async t=>{
 const h=fixture(t);await h.select(voices.find(v=>v.id==='es_female_03'))
 for(let i=0;i<messages;i++)h.n.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'user','Synthetic level history')").run()
 const before=economic(h),price=pure('lib/levels.ts').getAudioCost(level),p=await h.offer({level,presentationLevel:level})
 assert.equal(p.opportunity.price,price);assert.equal(h.persisted(p.opportunity.id).terms.price,price);assert.deepEqual(economic(h),before)
 const response=await h.generate(h.body({commercial_opportunity_id:p.opportunity.id}));assert.equal(response.status,200,JSON.stringify(await response.clone().json()))
 assert.equal((await response.json()).cost,price);assert.equal(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'").purchased_gems,before.user.purchased_gems-price)
 assert.equal(h.one('SELECT count(*) n FROM gem_transactions WHERE amount=?',[-price]).n,1)
})

function legacyContext(h,o){
 const snapshot=o.terms.voiceSnapshot??h.load('lib/audio-render-policy.ts').newAudioVoiceSnapshot('female','model')
 assert.equal(snapshot.version,2)
 return {v:1,revision:o.revision,voice_id:snapshot.tts.voice_id,profile:snapshot.voice.profile,level:1,presentationLevel:1,scene:null,price:10,campaign:null}
}
test('historical v1 ready context remains usable only with its configured legacy voice and no037',async t=>{
 const h=fixture(t,{launch:false,bindings:true}),p=await h.offer(),o=h.persisted(p.opportunity.id),terms=legacyContext(h,o)
 h.n.prepare('UPDATE commercial_audio_opportunities SET context_json=? WHERE id=?').run(JSON.stringify(terms),o.id)
 const before=economic(h),response=await h.generate(h.body({commercial_opportunity_id:o.id}));assert.equal(response.status,200,JSON.stringify(await response.clone().json()))
 assert.equal(operationSnapshot(h).version,2);assert.equal(operationSnapshot(h).tts.voice_id,terms.voice_id)
 assert.equal(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'").purchased_gems,before.user.purchased_gems-10);assert.equal(h.calls.tts,1)
})
test('historical v1 without bindings fails before consumption rather than guessing a launch voice',async t=>{
 const h=fixture(t,{launch:false,bindings:true}),p=await h.offer(),o=h.persisted(p.opportunity.id),terms=legacyContext(h,o)
 h.n.prepare('UPDATE commercial_audio_opportunities SET context_json=? WHERE id=?').run(JSON.stringify(terms),o.id)
 delete h.env.AUDIO_VOICE_BINDINGS_JSON;await rejection(h,o.id,economic(h))
})
test('a historical v1 voice context cannot authorize a different v3 snapshot after037 installation',async t=>{
 const h=fixture(t,{launch:false,bindings:true}),p=await h.offer(),o=h.persisted(p.opportunity.id),terms=legacyContext(h,o)
 h.n.prepare('UPDATE commercial_audio_opportunities SET context_json=? WHERE id=?').run(JSON.stringify(terms),o.id)
 h.n.exec(fs.readFileSync(path.join(root,'migrations/037_linguistic_preferences.sql'),'utf8'));await h.select(voices.find(v=>v.id==='es_female_03'))
 await rejection(h,o.id,economic(h))
})

test('concurrent acceptance of the same invitation/request creates one debit and one synthesis; replay survives preference changes',async t=>{
 const h=fixture(t);await h.select(voices.find(v=>v.id==='es_female_03'));const p=await h.offer(),body=h.body({commercial_opportunity_id:p.opportunity.id}),before=economic(h)
 const responses=await Promise.all([h.generate(body),h.generate(body)])
 assert(responses.some(r=>r.status===200));assert(responses.every(r=>[200,409].includes(r.status)))
 assert.equal(h.one('SELECT count(*) n FROM inventory_operation_results').n,1);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1)
 assert.equal(h.one('SELECT count(*) n FROM gem_transactions WHERE amount=-10').n,1);assert.equal(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'").purchased_gems,before.user.purchased_gems-10)
 const saved=h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json
 await h.select(voices.find(v=>v.id==='en_us_female'));assert.equal((await h.generate(body)).status,200);assert.equal((await h.reconcile(body)).status,200)
 assert.equal(h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json,saved);assert.equal(h.calls.tts,1)
})

test('lost private PUT acknowledgement recovers the frozen v3 artifact after preference rotation without another inference',async t=>{
 const h=fixture(t);await h.select(voices.find(v=>v.id==='es_female_03'));const p=await h.offer(),body=h.body({commercial_opportunity_id:p.opportunity.id})
 h.state.putFailure=true;const initial=await h.generate(body);assert.equal(initial.status,409);assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1)
 const saved=h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json,manifest=h.one('SELECT artifact_manifest_json FROM multimedia_operation_details').artifact_manifest_json
 assert(manifest);assert.equal(h.one('SELECT count(*) n FROM conversation_history WHERE role=\'assistant\'').n,1)
 await h.select(voices.find(v=>v.id==='en_us_female'));h.clock.seconds+=301;h.state.putFailure=false
 const recovered=await h.reconcile(body);assert.equal(recovered.status,200,JSON.stringify(await recovered.clone().json()))
 assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.calls.put,1);assert(h.calls.get>=1)
 assert.equal(h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json,saved);assert.equal(h.one('SELECT artifact_manifest_json FROM multimedia_operation_details').artifact_manifest_json,manifest)
 assert.equal(h.one('SELECT count(*) n FROM gem_transactions WHERE amount=-10').n,1)
})

// Deliberately inject inconsistencies at SQL boundaries inside the SAME real write TX.
// The test must observe rollback, not a provider stub rejecting after debit.
for(const phase of ['after claim','stored plan'])test('same-transaction commercial bind rejects snapshot disagreement: '+phase,async t=>{
 const h=fixture(t);await h.select(voices.find(v=>v.id==='es_female_03'));const p=await h.offer(),before=economic(h),transaction=h.db.transaction
 let injected=0
 h.db.transaction=async mode=>{
  const tx=await transaction(mode),execute=tx.execute
  tx.execute=async input=>{
   if(phase==='stored plan'&&input.sql.startsWith('INSERT INTO multimedia_operation_details(')){
    const args=[...input.args],snapshot=JSON.parse(args[1]);snapshot.terms.plan.providerConfig=h.load('lib/audio-voice-contract-v3.ts').launchVoiceSnapshot(voices.find(v=>v.id==='en_us_female'));args[1]=JSON.stringify(snapshot);injected++
    return execute({...input,args})
   }
   const result=await execute(input)
   if(phase==='after claim'&&/UPDATE commercial_audio_opportunities SET status='started'/.test(input.sql)){
    await execute({sql:"UPDATE user_linguistic_preferences SET es_female='es_latam_female',revision=revision+1 WHERE user_id='u'",args:[]});injected++
   }
   return result
  }
  return tx
 }
 await rejection(h,p.opportunity.id,before);assert.equal(injected,1)
 assert.equal((await h.preferences.readLinguisticPreferences(h.db,'u','es')).preferences.es_female,'es_female_03')
})


test('037 without a saved preference row selects the approved generic male default without legacy bindings',async t=>{
 const voice=voices.find(v=>v.id==='es_male_03'),h=fixture(t,{voice}),before=economic(h)
 assert.equal(h.one("SELECT count(*) n FROM user_linguistic_preferences WHERE user_id='u'").n,0)
 const p=await h.offer(),o=h.persisted(p.opportunity.id)
 assert.equal(o.terms.voiceSnapshot.voice.id,'es_male_03');assert.equal(o.terms.voiceSnapshot.voice.type,'generic');assert.equal(Object.hasOwn(o.terms.voiceSnapshot.tts,'voice_id'),false)
 const response=await h.generate(h.body({commercial_opportunity_id:o.id}));assert.equal(response.status,200,JSON.stringify(await response.clone().json()))
 assert.equal(h.calls.tts,1);assert.equal(h.one("SELECT purchased_gems FROM users WHERE telegram_id='u'").purchased_gems,before.user.purchased_gems-10)
})

test('a foreign authenticated owner cannot claim the v3 invitation or reach providers',async t=>{
 const h=fixture(t);await h.select(voices.find(v=>v.id==='es_female_03'));const p=await h.offer(),before=economic(h)
 const response=await h.generate(h.body({commercial_opportunity_id:p.opportunity.id}),{auth:'synthetic-other'})
 assert.equal(response.status,404);assert.deepEqual(economic(h),before);noProviders(h);assert.equal(h.persisted(p.opportunity.id).status,'ready')
})
