'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {scenario,uuid}=require('./helpers/bl22-operation-worker.cjs')
const same=(a,b)=>assert.deepEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(b)))
async function credit(h){const p=await h.stars();assert.equal((await p.apply()).status,200);return p}
function check(id,fn){test(id,{timeout:180000},async t=>{const s=await scenario(t);await fn(s,t);s.h.integrity();t.diagnostic(id+' confirmed using physical workers, IPC barriers and synthetic SQLite; no external services')})}
check('B01 killed payment transaction rolls back; independent concurrent replays credit once',async s=>{
 const p=await s.h.stars(),w=await s.launch({action:'payment',payment:p.body,checkpoint:{phase:'commit_before',match:'INSERT INTO star_purchases'}})
 await s.checkpoint(w);assert.equal(s.h.count('star_purchases'),0);assert.equal(s.h.balance().purchased_gems,0);await w.stop()
 const [a,b]=await Promise.all([s.launch({action:'payment',payment:p.body}),s.launch({action:'payment',payment:p.body})]);const rs=await Promise.all([a.finish(),b.finish()]);assert.ok(rs.every(x=>x.result.status===200),JSON.stringify(rs.map(x=>x.result)))
 assert.equal(s.h.count('star_purchases'),1);assert.equal(s.h.count('gem_transactions'),1);assert.equal(s.h.balance().purchased_gems,p.plan.credit_gems)
 assert.notEqual(a.child.pid,b.child.pid);assert.equal(s.counts.image??0,0)
})
check('B01 paid spin killed before commit has no debit, inventory or history; restart commits once',async s=>{
 await credit(s.h);const balance=s.h.balance(),ledger=s.h.count('gem_transactions'),id=uuid(),w=await s.launch({action:'spin',id,checkpoint:{phase:'commit_before',match:'INSERT INTO gacha_spin_operations'}})
 await s.checkpoint(w);assert.equal(s.h.count('gacha_spin_operations'),0);assert.equal(s.h.count('gacha_history'),0);assert.equal(s.h.count('user_inventory'),0);same(s.h.balance(),balance);assert.equal(s.h.count('gem_transactions'),ledger);await w.stop()
 const a=await s.launch({action:'spin',id}),b=await s.launch({action:'spin',id}),rs=await Promise.all([a.finish(),b.finish()]);assert.ok(rs.every(x=>x.result.status===200));same(rs[0].result.body,rs[1].result.body)
 assert.equal(s.h.count('gacha_spin_operations'),1);assert.equal(s.h.count('gacha_history'),1);assert.equal(s.h.count('gem_transactions'),ledger+1);assert.equal(s.h.balance().purchased_gems,balance.purchased_gems-50);const rng=s.counts.rng
 same((await s.run({action:'spin',id})).body,rs[0].result.body);assert.equal(s.counts.rng,rng);assert.equal(s.h.count('gem_transactions'),ledger+1)
})
check('B02 reserved image and committed outfit survive process death without a second consumption',async s=>{
 await credit(s.h);const initial=s.h.balance(),id=uuid(),w=await s.launch({action:'image',id,checkpoint:{phase:'commit_after',match:'INSERT INTO multimedia_operation_details'}})
 await s.checkpoint(w);const saved=s.h.one('SELECT snapshot_json,units FROM multimedia_operation_details'),balance=s.h.balance();assert.equal(balance.purchased_gems,initial.purchased_gems-saved.units);assert.equal(s.counts.image??0,0);await w.stop()
 await s.run({action:'image',id,clockOffsetSeconds:301});assert.equal(s.h.count('inventory_operation_results'),1);assert.equal(s.h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json,saved.snapshot_json)
 assert.equal(s.h.balance().purchased_gems,initial.purchased_gems);assert.equal(s.h.count('gem_transactions',"transaction_type='refund'"),1);await s.run({action:'image',id,clockOffsetSeconds:602});assert.equal(s.h.count('gem_transactions',"transaction_type='refund'"),1)
 // Obtain a real outfit through the real paid spin, not a synthetic inventory insertion.
 s.h.rng.push(0.03,0.9,0.9);assert.equal((await s.h.spin()).body.reward_type,'outfit')
 const key=uuid(),g=await s.launch({action:'assign',id:key,checkpoint:{phase:'commit_after',match:'INSERT INTO gift_events'}})
 await s.checkpoint(g);assert.equal(s.h.count('gift_events'),1);assert.equal(s.h.count('user_inventory',"item_type='outfit'"),0);const event=s.h.one('SELECT id FROM gift_events');await g.stop()
 assert.equal((await s.h.assign(key)).event.id,event.id);assert.equal((await s.run({action:'gift',eventId:event.id})).kind,'ready');assert.equal((await s.run({action:'gift',eventId:event.id})).kind,'ready');assert.equal(s.counts.image,1);assert.equal(s.h.count('gift_events'),1)
})
for(const phase of ['before','after'])check('B03 '+phase+' provider-start commit acknowledgement failure never invokes',async s=>{
 await credit(s.h);const before=s.h.balance(),id=uuid(),r=await s.run({action:'image',id,commitFault:{phase,match:'SET provider_started_at = unixepoch'}})
 assert.equal(r.status,503,JSON.stringify(r));assert.equal(s.counts.image??0,0)
 const op=s.h.one('SELECT * FROM inventory_operation_results'),details=s.h.one('SELECT * FROM multimedia_operation_details');assert.equal(op.provider_started_at!==null,phase==='after');assert.equal(op.refunded,0);assert.equal(s.h.balance().purchased_gems,before.purchased_gems-details.units)
 await s.run({action:'image',id,clockOffsetSeconds:301});assert.equal(s.counts.image??0,0)
 assert.equal(s.h.one('SELECT refunded FROM inventory_operation_results').refunded,phase==='before'?1:0)
})
for(const [action,effect]of [['image','image'],['audio','phrase'],['audio','tts']])check('B04 accepted '+effect+' lost response is uncertain and never regenerated or refunded',async s=>{
 await credit(s.h);const id=uuid(),w=await s.launch({action,id,holdEffect:effect});assert.equal((await w.wait('effectHeld')).type,'effectHeld');const before=s.h.balance(),op=s.h.one('SELECT * FROM inventory_operation_results');assert.ok(op.provider_started_at!==null);await w.stop()
 const initial={...s.counts};for(let k=1;k<=2;k++)await s.run({action,id,clockOffsetSeconds:k*601})
 same(s.h.balance(),before);assert.equal(s.h.count('inventory_operation_results'),1);assert.equal(s.h.count('gem_transactions',"transaction_type='refund'"),0)
 assert.equal(s.counts[effect],1);assert.equal(s.counts.image??0,initial.image??0);assert.equal(s.counts.phrase??0,initial.phrase??0);assert.equal(s.counts.tts??0,initial.tts??0)
 if(action==='audio'){const d=s.h.one('SELECT * FROM inventory_audio_details');assert.equal(effect==='phrase'?d.phrase_state:d.tts_state,'started')}
})
check('B05 two accepted PUTs survive worker death and recover by verified GET without generation',async s=>{
 await credit(s.h);const id=uuid(),w=await s.launch({action:'image',id,holdEffect:'put'});assert.equal((await w.wait('effectHeld')).type,'effectHeld');assert.equal((await w.wait('effectHeld')).type,'effectHeld')
 assert.equal(s.objects.size,2);assert.ok(s.h.one('SELECT artifact_manifest_json FROM multimedia_operation_details').artifact_manifest_json);assert.equal(s.h.count('conversation_history'),0);const b=s.h.balance();await w.stop()
 const r=await s.run({action:'image',id,clockOffsetSeconds:301});assert.equal(r.status,200,JSON.stringify(r));assert.equal(s.counts.image,1);assert.equal(s.counts.put,2);assert.ok(s.counts.get>=2);same(s.h.balance(),b);assert.equal(s.h.count('conversation_history'),1)
 same((await s.run({action:'image',id,clockOffsetSeconds:602})).body,r.body);assert.equal(s.counts.image,1);assert.equal(s.counts.put,2);assert.equal(s.h.count('conversation_history'),1)
 const photo=s.h.one('SELECT image_id FROM inventory_operation_results'),rights=s.h.load('lib/photo-rights.ts'),canonical=await rights.resolveCanonicalPhoto(s.h.db,Number(photo.image_id));assert.equal(await rights.hasPhotoRight(s.h.db,s.h.owner,canonical),true);assert.equal(await rights.hasPhotoRight(s.h.db,s.h.other,canonical),false)
})
for(const corruption of ['size','sha256'])check('B05 corrupted '+corruption+' object rejects recovery without publication, regeneration or speculative refund',async s=>{
 await credit(s.h);const id=uuid(),w=await s.launch({action:'image',id,holdEffect:'put'})
 assert.equal((await w.wait('effectHeld')).type,'effectHeld');assert.equal((await w.wait('effectHeld')).type,'effectHeld');await w.stop()
 const saved=s.h.one('SELECT snapshot_json,artifact_manifest_json FROM multimedia_operation_details'),manifest=JSON.parse(saved.artifact_manifest_json),valid=Buffer.from(s.objects.get(manifest.key)),hash=b=>require('node:crypto').createHash('sha256').update(b).digest('hex')
 assert.equal(valid.length,manifest.bytes);assert.equal(hash(valid),manifest.sha256)
 const broken=corruption==='size'?Buffer.concat([valid,Buffer.from([0])]):Buffer.from(valid)
 if(corruption==='sha256')broken[broken.length-1]^=1
 assert.equal(broken.toString('ascii',8,12),'WEBP');assert.notEqual(hash(broken),manifest.sha256)
 assert.equal(broken.length===manifest.bytes,corruption==='sha256');s.objects.set(manifest.key,broken)
 const balance=s.h.balance(),ledger=s.h.count('gem_transactions')
 await assert.rejects(s.h.load('lib/image-storage.ts').recoverStoredGeneratedImage(manifest,new AbortController().signal),/photo_artifact_evidence_mismatch/)
 for(const clockOffsetSeconds of [301,602]){
  const r=await s.run({action:'image',id,clockOffsetSeconds});assert.equal(r.status,409,JSON.stringify(r));assert.equal(r.body.error,'operation_in_progress');assert.equal(r.body.refunded,false);assert.equal(r.body.image_url,undefined);assert.equal(r.body.message_id,undefined)
  const op=s.h.one('SELECT status,refunded,image_id,published_at FROM inventory_operation_results'),detail=s.h.one('SELECT compensated_at,result_json FROM multimedia_operation_details')
  assert.equal(op.status,'pending');assert.equal(op.refunded,0);assert.equal(op.image_id,null);assert.equal(op.published_at,null);assert.equal(detail.compensated_at,null);assert.equal(detail.result_json,null)
  same(s.h.one('SELECT snapshot_json,artifact_manifest_json FROM multimedia_operation_details'),saved);same(s.h.balance(),balance)
  assert.equal(s.h.count('gem_transactions'),ledger);assert.equal(s.h.count('gem_transactions',"transaction_type='refund'"),0);assert.equal(s.h.count('photo_access_grants'),0);assert.equal(s.h.count('conversation_history'),0);assert.equal(s.h.count('inventory_operation_results'),1)
 }
 assert.equal(s.counts.image,1);assert.equal(s.counts.download,1);assert.equal(s.counts.put,2);assert.ok(s.counts.get>=6)
})
for(const [action,match,table]of [['chat',"SET status='published'",'chat_operations'],['spin','INSERT INTO gacha_spin_operations','gacha_spin_operations']])check('B06 '+action+' committed publication replays after lost worker response',async s=>{
 const p=await s.h.stars('hybrid');assert.equal((await p.apply()).status,200);const id=uuid(),w=await s.launch({action,id,checkpoint:{phase:'commit_after',match}});await s.checkpoint(w)
 const b=s.h.balance(),result=s.h.one('SELECT result_json FROM '+table).result_json,ledger=s.h.count('gem_transactions'),history=s.h.count('conversation_history'),rng=s.counts.rng??0;await w.stop()
 // A committed chat result needs the existing two-minute presentation recovery path.
 if(action==='chat'){assert.equal((await s.run({action,id})).body.status,'pending');assert.equal(s.h.one('SELECT presentation_json FROM chat_operations').presentation_json,null)}
 const r=await s.run({action:action==='chat'?'recoverChat':action,id,nowOffsetMilliseconds:action==='chat'?121000:undefined});same(r.body,JSON.parse(result));same(s.h.balance(),b);assert.equal(s.h.count('gem_transactions'),ledger);assert.equal(s.h.count('conversation_history'),history);assert.equal(s.counts.rng??0,rng);assert.equal(s.h.count(table),1)
})
// B07 scope: dispatchProtectedImage (BL07 adapter) only, with the three flags below jointly OFF.
// The observed new-admission rejection is the commercial-photo gate. No claim about
// independent flag coverage, HTTP authentication, legacy/S32 routes, audio, gifts or gacha.
check('B07 BL07 image adapter commercial gate rejects new identity while published replay survives',async s=>{
 await credit(s.h);const id=uuid(),done=await s.run({action:'image',id});assert.equal(done.status,200)
 const before=s.h.balance(),calls={...s.counts},ledger=s.h.count('gem_transactions'),env={MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'false',IMAGE_LEGACY_OPERATIONS_ENABLED:'false',COMMERCIAL_PHOTOS_ENABLED:'false'}
 same((await s.run({action:'image',id,env})).body,done.body);const denied=await s.run({action:'image',id:uuid(),env});assert.equal(denied.status,503);assert.equal(denied.body.error,'commercial_photo_services_unavailable');same(s.h.balance(),before);same(s.counts,calls);assert.equal(s.h.count('gem_transactions'),ledger);assert.equal(s.h.count('inventory_operation_results'),1)
})
check('B08 stale live worker is fenced after lease expiry and a new recovery claim',async s=>{
 await credit(s.h);const id=uuid(),w=await s.launch({action:'image',id,holdEffect:'image'}),held=await w.wait('effectHeld');assert.equal(held.type,'effectHeld');const old=s.h.one('SELECT operation_id,lease_token,fence FROM multimedia_operation_details'),balance=s.h.balance()
 const r=await s.run({action:'image',id,clockOffsetSeconds:301});assert.notEqual(r.status,200);const fresh=s.h.one('SELECT fence FROM multimedia_operation_details');assert.ok(fresh.fence>old.fence)
 await w.resume(held);const late=await w.finish();assert.notEqual(late.result.status,200);assert.equal(s.counts.image,1);assert.equal(s.h.count('conversation_history'),0);same(s.h.balance(),balance);assert.equal(s.h.count('gem_transactions',"transaction_type='refund'"),0)
 const rejected=await s.launch({action:'fencedStart',clockOffsetSeconds:302,lease:{operationId:old.operation_id,token:old.lease_token,fence:old.fence}});assert.equal((await rejected.failure()).code,'multimedia_lease_lost')
})
check('B10 actual previous image client retains pending then recovers against current backend only',async s=>{
 await credit(s.h);const previous='3465921029c6b23426bdbd5ae0ba7200c5c36288',id=uuid(),urls=[],scope=s.h.owner+':1',key='s32:pending-image:'+scope
 for(const file of ['package.json','package-lock.json'])assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(path.resolve(__dirname,'..',file))).digest('hex'),require('node:crypto').createHash('sha256').update(require('node:child_process').execFileSync('git',['show',previous+':'+file],{cwd:path.resolve(__dirname,'..'),env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}})).digest('hex'))
 s.setServer(async(url,body)=>{
  urls.push(url);assert.equal(body.request_id,id);assert.equal(body.character_id,1)
  if(url==='/api/generate-image'){
   assert.equal(urls.length,1,'Only the original current client may admit generation')
   const w=await s.launch({action:'image',id,holdEffect:'put'});assert.equal((await w.wait('effectHeld')).type,'effectHeld');assert.equal((await w.wait('effectHeld')).type,'effectHeld');await w.stop()
   return {status:503,body:{error:'synthetic_response_lost'}}
  }
  assert.equal(url,'/api/image-operations/reconcile','Rolled-back client may only reconcile')
  return s.h.post('app/api/image-operations/reconcile/route.ts',body)
 })
 const original=await s.launch({action:'clientImage',id}),first=await original.finish();assert.equal(first.result.status,409);assert.equal(first.result.uuidCalls,1)
 const pending=new Map(first.result.storage);assert.equal(JSON.parse(pending.get(key)).requestId,id)
 const saved=s.h.one('SELECT snapshot_json,artifact_manifest_json FROM multimedia_operation_details'),balance=s.h.balance(),ledger=s.h.count('gem_transactions')
 // Keep the CURRENT backend; only its synthetic image-admission flags are closed.
 Object.assign(s.h.env,{MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'false',IMAGE_LEGACY_OPERATIONS_ENABLED:'false',COMMERCIAL_PHOTOS_ENABLED:'false'})
 // Probe the SAME current fixture/module graph used by POST reconcile, not a new worker's defaults.
 const refusedId=uuid(),beforeRefusal={...s.counts}
 const refused=await s.h.image(s.h.imageInput(refusedId))
 assert.equal(refused.status,503);assert.equal(refused.body.error,'commercial_photo_services_unavailable')
 assert.equal(s.h.one('SELECT id FROM inventory_operation_results WHERE operation_key=?',[refusedId]),undefined)
 same(s.h.balance(),balance);same(s.counts,beforeRefusal);assert.equal(s.h.count('gem_transactions'),ledger);assert.equal(s.h.count('inventory_operation_results'),1)
 const beforeExpiry=await (await s.launch({action:'clientImage',id,revision:previous,storage:first.result.storage,recoverOnly:true})).finish()
 assert.equal(beforeExpiry.result.status,409);assert.equal(beforeExpiry.result.uuidCalls,0);same(beforeExpiry.result.storage,first.result.storage);assert.equal(s.h.count('photo_access_grants'),0)
 s.h.advanceClock(301)
 const rolledBack=await (await s.launch({action:'clientImage',id,revision:previous,storage:beforeExpiry.result.storage,recoverOnly:true})).finish()
 assert.equal(rolledBack.result.status,200,JSON.stringify(rolledBack.result));assert.equal(rolledBack.result.uuidCalls,0);assert.equal(new Map(rolledBack.result.storage).has(key),false);assert.ok(rolledBack.result.body.message_id);assert.match(rolledBack.result.body.image_url,/^\/api\/photos\/content\?/)
 const replay=await (await s.launch({action:'clientImage',id,revision:previous,storage:beforeExpiry.result.storage,recoverOnly:true})).finish();assert.equal(replay.result.status,200);assert.equal(replay.result.uuidCalls,0);same(replay.result.body,rolledBack.result.body)
 for(const message of [beforeExpiry,rolledBack,replay]){assert.ok(message.sourceTrace.some(x=>x.file==='lib/image-request-client.ts'));assert.ok(message.sourceTrace.every(x=>x.release===previous))}
 assert.ok(first.sourceTrace.every(x=>x.release==='working'));assert.ok(s.h.sourceTrace.every(x=>x.release==='working'),'No previous backend source loaded')
 assert.deepEqual(urls,['/api/generate-image','/api/image-operations/reconcile','/api/image-operations/reconcile','/api/image-operations/reconcile'])
 same(s.h.one('SELECT snapshot_json,artifact_manifest_json FROM multimedia_operation_details'),saved);same(s.h.balance(),balance);assert.equal(s.h.count('gem_transactions'),ledger);assert.equal(s.h.count('star_purchases'),1);assert.equal(s.h.count('inventory_operation_results'),1);assert.equal(s.h.count('photo_access_grants'),1);assert.equal(s.h.count('conversation_history'),1)
 assert.equal(s.counts.image,1);assert.equal(s.counts.download,1);assert.equal(s.counts.put,2)
})
check('B11 old capture is blocked before output and cannot replace later receipts or high sequences',async(s,t)=>{
 await credit(s.h);const manifests=require('../scripts/backup-manifest.cjs'),{inspectDatabase,sha}=require('../scripts/backup-validation.cjs'),{rehearse}=require('../scripts/backup-recovery-rehearsal.cjs')
 const captureFile=path.join(s.h.dir,'old-synthetic-capture.db');fs.copyFileSync(s.h.file,captureFile,fs.constants.COPYFILE_EXCL)
 const source=uuid(),old=manifests.create({database:captureFile,sourceId:source,commit:'3465921029c6b23426bdbd5ae0ba7200c5c36288'}),meta={mode:'local_simulation',consistency:'verified',coverage:'verified',sourceRevisionSha256:sha('synthetic-source'),scopeSha256:sha('synthetic-scope'),reasonCodes:[]};const candidate=manifests.extend(old,meta)
 await s.run({action:'exchange',id:uuid()});await s.run({action:'image',id:uuid()});s.h.native.prepare("UPDATE sqlite_sequence SET seq=seq+1000 WHERE name='gem_transactions'").run();const max=Number(s.h.one('SELECT MAX(id) n FROM gem_transactions').n),seq=Number(s.h.one("SELECT seq FROM sqlite_sequence WHERE name='gem_transactions'").seq);assert.ok(seq>max)
 const current=manifests.extend(manifests.create({database:s.h.file,sourceId:source,commit:old.commit}),meta),before=inspectDatabase(s.h.file),balance=s.h.balance(),grants=s.h.count('photo_access_grants'),destination=path.join(s.h.dir,'must-not-exist')
 assert.equal(manifests.assess(candidate,current,{referenceConfirmed:true}),'stale_or_divergent_review_required');const r=await rehearse({capture:{status:'complete',manifest:candidate,databasePath:captureFile,objects:[]},destinationRoot:destination,currentReference:current,referenceConfirmed:true});assert.equal(r.status,'blocked');assert.deepEqual(r.reasonCodes,['recovery_unproven']);assert.equal(fs.existsSync(destination),false)
 same(inspectDatabase(s.h.file),before);same(s.h.balance(),balance);assert.equal(s.h.count('photo_access_grants'),grants);assert.equal(Number(s.h.one("SELECT seq FROM sqlite_sequence WHERE name='gem_transactions'").seq),seq);assert.equal(s.h.count('star_purchases'),1)
})
