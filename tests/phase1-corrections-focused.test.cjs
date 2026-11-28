const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {fixture,loader}=require('./helpers/phase1-corrections-fixture.cjs');
const services=extra=>({chat:async()=>{},image:async()=>{},audio:async()=>{},gift:async()=>{},stars:async()=>({}),ton:async()=>({}),vip:async()=>({}),discovery:async()=>({body:{status:'pending'}}),alerts:async()=>({}),...extra});
const lanes=(h,extra)=>h.load('lib/operational-recovery-lanes.ts').recoveryLanes(services(extra));
const inspect=h=>h.load('lib/operational-recovery-lanes.ts');
const all={stars:true,ton:true,bot:'123'};
const close=(h,kind,ref)=>h.a.prepare("UPDATE recovery_incidents SET resolved_at=unixepoch(),resolution_actor='123',resolution_evidence=? WHERE kind=? AND reference=? AND resolved_at IS NULL").run('a'.repeat(64),kind,ref);
function invoice(h,ref='late-invoice'){
 h.a.prepare("INSERT INTO crypto_invoices(reference,telegram_id,request_id,package_type,package_index,expected_amount_units,currency,network,jetton_master,recipient,plan_json,display_json,format_version,created_at)VALUES(?,'e-local-owner',?,'gems',0,1000,'USDT','mainnet','master','recipient','{}','{}',1,'2020-01-01 00:00:00')").run(ref,crypto.randomUUID());
}
test('closed incident: newer source evidence opens one new episode; polls and stale observers cannot reopen or alert twice',async t=>{
 const h=fixture(t),alerts=h.load('lib/operational-recovery-alerts.ts');let sent=0;
 await h.lib.incident(h.A,'worker','chat','recovery_unavailable',1);
 await alerts.sendRecoveryAlerts(h.A,async()=>String(++sent),Date.now()+2000);close(h,'worker','chat');
 await h.lib.incident(h.B,'worker','chat','recovery_unavailable',1);
 assert.equal(h.a.prepare("SELECT count(*) n FROM recovery_incidents WHERE resolved_at IS NULL").get().n,0);
 await Promise.all([h.lib.incident(h.A,'worker','chat','recovery_unavailable',2),h.lib.incident(h.B,'worker','chat','recovery_unavailable',2)]);
 await h.lib.incident(h.A,'worker','chat','recovery_unavailable',1);
 await alerts.sendRecoveryAlerts(h.B,async()=>String(++sent),Date.now()+2000);
 assert.equal(sent,2);assert.equal(h.a.prepare("SELECT count(*) n FROM recovery_incidents WHERE kind='worker'").get().n,2);
 const original=h.a.prepare("SELECT resolution_actor,resolution_evidence FROM recovery_incidents WHERE evidence_version=1").get();
 assert.equal(original.resolution_actor,'123');assert.equal(original.resolution_evidence,'a'.repeat(64));
 close(h,'worker','chat');await h.lib.incident(h.A,'worker','chat','recovery_unavailable',2);
 assert.equal(h.a.prepare('SELECT count(*) n FROM recovery_incidents WHERE resolved_at IS NULL').get().n,0);
});
test('open recurrence aggregates new source revisions without restarting alert delivery',async t=>{
 const h=fixture(t);await h.lib.incident(h.A,'worker','chat','recovery_unavailable',1);
 h.a.exec("UPDATE recovery_incidents SET alert_state='uncertain'");
 await h.lib.incident(h.B,'worker','chat','recovery_unavailable',2);
 await h.lib.incident(h.A,'worker','chat','recovery_unavailable',2);
 const r=h.a.prepare('SELECT occurrences,evidence_version,alert_state FROM recovery_incidents').get();
 assert.equal(r.occurrences,2);assert.equal(r.evidence_version,2);assert.equal(r.alert_state,'uncertain');
});
test('human-only multimedia and acknowledged reservations become idle; deferred artifacts remain out of runnable lanes',async t=>{
 const h=fixture(t),o=await h.reserve();await h.started(o.id);h.clock.now+=600;
 let calls=0;const lane=lanes(h,{image:async()=>{calls++}}).find(x=>x.name==='multimedia');
 await lane.run(h.A,'',Date.now()+2000);assert.equal(calls,0);
 close(h,'multimedia',String(o.id));assert.equal(await inspect(h).hasRecoveryWork(h.A,{stars:false,ton:false}),false);
 await lane.run(h.A,'',Date.now()+2000);assert.equal(calls,0);
 // A real newer attempt is distinct evidence, not a repeated scan.
 h.a.prepare("UPDATE recovery_jobs SET next_at=unixepoch()+300 WHERE name='multimedia'").run();
 assert.equal(await inspect(h).hasRecoveryWork(h.A,{stars:false,ton:false}),false);
});
test('discovery retains old unpaid invoices, persists backoff before I/O and discovers valid late arrivals after it',async t=>{
 const h=fixture(t);invoice(h);let probes=0,late=false,found=false;
 const lane=lanes(h,{discovery:async()=>{probes++;if(late)found=true;return {body:{status:late?'paid':'pending'}}}}).find(x=>x.name==='discovery');
 assert((await inspect(h).recoveryWorkLanes(h.A,all)).includes('discovery'));
 await lane.run(h.A,'',Date.now()+2000);assert.equal(probes,1);
 assert(!(await inspect(h).recoveryWorkLanes(h.A,all)).includes('discovery'));
 await lane.run(h.A,'',Date.now()+2000);assert.equal(probes,1);
 h.clock.now+=301;late=true;await lane.run(h.A,'',Date.now()+2000);
 assert.equal(probes,2);assert.equal(found,true);
 const state=h.a.prepare("SELECT failures,next_at FROM recovery_probes WHERE reference='late-invoice'").get();assert.equal(state.failures,2);assert.equal(state.next_at,h.clock.now+600);
});
test('discovery failures do not hot-loop and human review is excluded without dropping unreviewed late invoices',async t=>{
 const h=fixture(t);invoice(h,'failed-probe');let calls=0;
 const lane=lanes(h,{discovery:async()=>{calls++;throw Error('unavailable')}}).find(x=>x.name==='discovery');
 await assert.rejects(lane.run(h.A,'',Date.now()+2000));await lane.run(h.A,'',Date.now()+2000);assert.equal(calls,1);
 h.clock.now+=301;
 const review=lanes(h,{discovery:async()=>({body:{review_required:true}})}).find(x=>x.name==='discovery');await review.run(h.A,'',Date.now()+2000);
 h.clock.now+=100000;assert(!(await inspect(h).recoveryWorkLanes(h.A,all)).includes('discovery'));
 invoice(h,'late-valid');assert((await inspect(h).recoveryWorkLanes(h.A,all)).includes('discovery'));
});
test('work classification respects maturity, bot, lane backoff, terminal history and failed alert ownership',async t=>{
 const h=fixture(t);
 const insert=h.a.prepare("INSERT INTO stars_payment_inbox(bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount,status,applied_at,plan_json)VALUES('123',?,'e-local-owner','p','XTR',1,'applied',CURRENT_TIMESTAMP,'{}')");
 for(let n=0;n<100;n++)insert.run('old-'+n);
 assert.deepEqual(Array.from(await inspect(h).recoveryWorkLanes(h.A,all)),[]);
 h.a.exec("INSERT INTO stars_payment_inbox(bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount,status,next_attempt_at)VALUES('123','later','e-local-owner','p','XTR',1,'pending',datetime('now','+600 seconds'))");
 let active=await inspect(h).recoveryWorkLanes(h.A,all);assert(active.includes('stars_watch'));assert(!active.includes('stars'));
 await lanes(h).find(x=>x.name==='stars_watch').run(h.A,'',Date.now()+2000);close(h,'stars','101');
 assert.deepEqual(Array.from(await inspect(h).recoveryWorkLanes(h.A,all)),[]);
 h.a.exec("UPDATE stars_payment_inbox SET next_attempt_at=datetime('now','-10 seconds') WHERE telegram_charge_id='later'");
 assert((await inspect(h).recoveryWorkLanes(h.A,all)).includes('stars'));
 assert(!(await inspect(h).recoveryWorkLanes(h.A,{...all,bot:'456'})).includes('stars'));
 h.a.exec("INSERT INTO recovery_jobs(name,next_at)VALUES('stars',unixepoch()+600)");
 assert(!(await inspect(h).recoveryWorkLanes(h.A,all)).includes('stars'));
});
test('finishJob rejects stale/unknown completion ACK and committed ACK loss; runner never reports success',async t=>{
 const h=fixture(t),runner=h.load('lib/operational-recovery-runner.ts'),old=await h.lib.claimJob(h.A,'chat',1);
 h.clock.now+=2;const fresh=await h.lib.claimJob(h.B,'chat',60);
 await assert.rejects(h.lib.finishJob(h.A,old,'stale',true,{}),/finish_unconfirmed/);await h.lib.finishJob(h.B,fresh,'fresh',true,{});
 const db={...h.A,async transaction(mode){const tx=await h.A.transaction(mode);let finish=false;return {execute:async q=>{if(q.sql?.startsWith('UPDATE recovery_jobs SET cursor='))finish=true;return tx.execute(q)},commit:async()=>{await tx.commit();if(finish)throw Error('ACK lost')},rollback:()=>tx.rollback(),close:()=>tx.close()}}};
 await assert.rejects(runner.runRecovery(db,[{name:'work',run:async()=>({cursor:'done',processed:1})}],3000),/ACK lost/);
 assert.notEqual(h.a.prepare("SELECT last_code FROM recovery_jobs WHERE name='coordinator'").get().last_code,'ok');
});
test('two connections: lost coordinator or lane fence blocks both supplied and imported-global DB writes',async t=>{
 const h=fixture(t),scope=h.load('lib/recovery-execution-scope.ts'),observed=h.load('lib/recovery-db-metrics.ts').observeRecoveryDB(h.A);
 const coordinator=await h.lib.claimJob(h.A,'coordinator',1),lane=await h.lib.claimJob(h.A,'chat',1);
 await scope.withinRecoveryScope([coordinator,lane],Date.now()+2000,async()=>{
  h.clock.now+=2;assert(await h.lib.claimJob(h.B,'chat',60));
  await assert.rejects(observed.execute("INSERT INTO recovery_jobs(name)VALUES('forbidden')"),/ownership_lost/);
 });
 assert.equal(h.a.prepare("SELECT count(*) n FROM recovery_jobs WHERE name='forbidden'").get().n,0);
});
test('a transaction losing its lease before commit rolls back and cannot publish a late write',async t=>{
 const h=fixture(t),scope=h.load('lib/recovery-execution-scope.ts'),observed=h.load('lib/recovery-db-metrics.ts').observeRecoveryDB(h.A),job=await h.lib.claimJob(h.A,'chat',1);
 await assert.rejects(scope.withinRecoveryScope([job],Date.now()+2000,async()=>{
  const tx=await observed.transaction('write');
  try{await tx.execute("INSERT INTO recovery_jobs(name)VALUES('rolled_back')");h.clock.now+=2;await tx.commit()}catch(e){await tx.rollback();throw e}finally{tx.close()}
 }),/ownership_lost/);
 assert.equal(h.b.prepare("SELECT count(*) n FROM recovery_jobs WHERE name='rolled_back'").get().n,0);
});
test('slow uncooperative work is timed out and its continuation cannot write through the global observer',async t=>{
 const h=fixture(t),scope=h.load('lib/recovery-execution-scope.ts'),observed=h.load('lib/recovery-db-metrics.ts').observeRecoveryDB(h.A),job=await h.lib.claimJob(h.A,'chat',60);
 let resume;const gate=new Promise(r=>resume=r);let late;
 await assert.rejects(scope.withinRecoveryScope([job],Date.now()+30,async()=>{await gate;try{await observed.execute("INSERT INTO recovery_jobs(name)VALUES('too_late')")}catch(e){late=e}}),/deadline_exceeded/);
 resume();await new Promise(r=>setImmediate(r));assert.match(late.message,/deadline_exceeded/);
 assert.equal(h.a.prepare("SELECT count(*) n FROM recovery_jobs WHERE name='too_late'").get().n,0);
});
test('coordinator global deadline rejects slow work and leaves no success heartbeat',async t=>{
 const h=fixture(t),runner=h.load('lib/operational-recovery-runner.ts');let release;const wait=new Promise(r=>release=r);
 await assert.rejects(runner.runRecovery(h.A,[{name:'slow',run:async()=>{await wait;return {cursor:'late',processed:1}}}],1100),/deadline_exceeded/);
 release();await new Promise(r=>setImmediate(r));assert.notEqual(h.a.prepare("SELECT last_code FROM recovery_jobs WHERE name='coordinator'").get().last_code,'ok');
});
async function gift(h){
 // The structural fixture carries historical epoch floors. Reproduce production
 // AUTOINCREMENT high-water marks before creating any new publication.
 for(const [name,column] of [['generated_images','image_floor'],['conversation_history','message_floor']]){
  const floor=h.a.prepare('SELECT '+column+' AS n FROM commercial_epoch').get().n;
  h.a.prepare('INSERT INTO sqlite_sequence(name,seq)SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name=?)').run(name,floor,name);
  h.a.prepare('UPDATE sqlite_sequence SET seq=max(seq,?) WHERE name=?').run(floor,name);
 }

 h.a.exec("INSERT OR IGNORE INTO photo_schema_versions(version)VALUES(13);UPDATE user_characters SET gender='female',archetype='model',character_name='Luna' WHERE id=1;INSERT OR IGNORE INTO gacha_outfits(id,name,prompt_tag,rarity)VALUES('outfit_maid_sexy','Maid','maid outfit','rare');INSERT INTO user_inventory(user_id,item_type,item_key)VALUES('e-local-owner','outfit','outfit_maid_sexy')");
 const core=h.load('lib/gift-events.ts'),service=core.createGiftEventService(h.A,{env:{GIFT_EVENTS_ENABLED:'true'},assertAssignmentReady:async()=>{},generate:async()=>{throw Error('legacy forbidden')}});
 const result=await service.public.create({userId:'e-local-owner',characterId:1,outfitKey:'outfit_maid_sexy',idempotencyKey:'original-gift'});
 const api=h.load('lib/gift-photo-operations.ts'),counts={generated:0},deps={db:h.A,enabled:()=>true,admit:async()=>({assertContext:()=>{},prepareInvocation:async()=>async()=>{counts.generated++;return 'https://invalid.test/gift.webp'}}),prepare:async(tx,e)=>({context:{userId:e.user_id,characterId:Number(e.character_id),eventId:Number(e.id),outfitKey:e.outfit_key,outfitName:'Maid',outfitPrompt:'maid outfit',characterName:'Luna',archetype:'model',gender:'female'},consumedInventoryId:Number(e.consumed_inventory_id),thankYouMessageId:Number(e.thank_you_message_id),providerId:'runware',modelId:'test-only',prompt:'original gifted outfit',referenceImageUrl:'https://invalid.test/reference.webp',namespace:'local/test',previewId:crypto.randomUUID()}),store:async(_url,plan,id,before)=>{
 const key='private-photos/v1/original/'+id+'.webp',previewKey='private-photos/v1/preview/'+plan.previewId+'.webp',hash='a'.repeat(64),metadata={provenance:'gift',eventId:plan.context.eventId,recipientUserId:plan.context.userId,recipientCharacterId:plan.context.characterId,outfit:plan.context.outfitKey,level:1};
 const registration={id,characterKey:'female_model',category:'exclusive',reason:'server_generation_provenance',originalKey:key,previewKey,sha256:hash,metadata};
 await before({key,previewKey,sha256:hash,bytes:20,previewSha256:hash,previewBytes:20,catalog:registration});
 const catalog=loader({'@/lib/turso':{db:h.load('lib/recovery-db-metrics.ts').observeRecoveryDB(h.A)},'@/lib/photo-r2':{privatePhotoNamespace:()=>plan.namespace}})('lib/photo-catalog.ts');
 const stored=await catalog.registerPrivatePhoto(registration);return {...stored,promptUsed:plan.prompt,level:1};
 },recover:async()=>{throw Error('initial dispatcher must not recover')}};
 deps.db=h.load('lib/recovery-db-metrics.ts').observeRecoveryDB(h.A);
 return {api,deps,counts,identity:{userId:'e-local-owner',characterId:1,eventId:result.event.id}};
}
test('authenticated original dispatcher automatically delivers an admitted never-started gift once with no second consumption',async t=>{
 const h=fixture(t),g=await gift(h),dispatch=h.load('lib/gift-delivery-dispatch.ts').dispatchOriginalGiftDeliveries;
 assert.equal((await g.api.processGiftPhoto({...g.deps,recoverOnly:true},g.identity)).kind,'deferred');
 const balances=h.a.prepare('SELECT gems,purchased_gems FROM users ORDER BY telegram_id').all();
 const result=await dispatch(h.A,(identity)=>g.api.processGiftPhoto({...g.deps,initialOnly:true},identity),3000);
 assert.equal(result.processed,1);assert.equal(g.counts.generated,1);
 const snapshot=h.a.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json;
 h.a.exec("UPDATE recovery_jobs SET next_at=0 WHERE name='gift_dispatch'");
 await dispatch(h.B,(identity)=>g.api.processGiftPhoto({...g.deps,initialOnly:true},identity),3000);
 assert.equal(g.counts.generated,1);assert.equal(h.a.prepare('SELECT count(*) n FROM gift_events').get().n,1);
 assert.equal(h.a.prepare("SELECT count(*) n FROM user_inventory WHERE item_key='outfit_maid_sexy'").get().n,0);
 assert.deepEqual(h.a.prepare('SELECT gems,purchased_gems FROM users ORDER BY telegram_id').all(),balances);
 assert.equal(h.a.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json,snapshot);
 assert.equal(h.a.prepare('SELECT photo_status FROM gift_events').get().photo_status,'ready');
});
test('initial dispatcher excludes uncertain providers and preserves historical snapshots, even after the original lease expires',async t=>{
 const h=fixture(t),g=await gift(h),dispatch=h.load('lib/gift-delivery-dispatch.ts').dispatchOriginalGiftDeliveries;
 g.deps.admit=async()=>({assertContext:()=>{},prepareInvocation:async()=>async()=>{g.counts.generated++;throw Error('provider outcome unknown')}});
 await assert.rejects(g.api.processGiftPhoto(g.deps,g.identity));
 const snapshot=h.a.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json;h.clock.now+=1000;
 const r=await dispatch(h.B,identity=>g.api.processGiftPhoto({...g.deps,initialOnly:true},identity),3000);
 assert.equal(r.processed,0);assert.equal(g.counts.generated,1);
 assert.equal((await g.api.processGiftPhoto({...g.deps,initialOnly:true},g.identity)).kind,'deferred');
 assert.equal(h.a.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json,snapshot);
});
test('gift dispatcher route rejects unauthenticated work before DB/provider access',async()=>{
 let accessed=0;const route=loader({'@/lib/vip-inbox':{authorizedVipWorker:()=>false},'@/lib/turso':{db:{}},'@/lib/gift-delivery-dispatch':{dispatchOriginalGiftDeliveries:()=>{accessed++}},'@/lib/gift-photo-adapter':{giftPhotoOperationsEnabled:()=>true,createDurableGiftPhotoWorker:()=>{accessed++}}})('app/api/cron/gift-delivery/route.ts');
 assert.equal((await route.GET(new Request('https://local.invalid/api/cron/gift-delivery'))).status,401);assert.equal(accessed,0);
});

test('production-style global DB observer and coordinator meter share fences without nested transactions',async t=>{
 const h=fixture(t),global=h.load('lib/recovery-db-metrics.ts').observeRecoveryDB(h.A),runner=h.load('lib/operational-recovery-runner.ts');
 const result=await runner.runRecovery(global,[{name:'work',run:async(db)=>{
  await global.execute("INSERT INTO recovery_jobs(name)VALUES('global_write')");
  const tx=await db.transaction('write');try{await tx.execute("INSERT INTO recovery_jobs(name)VALUES('tx_write')");await tx.commit()}catch(e){await tx.rollback();throw e}finally{tx.close()}
  return {cursor:'done',processed:1}
 }}],4000);
 assert.equal(result.errors,0);assert.equal(result.processed,1);assert.equal(h.a.prepare("SELECT count(*) n FROM recovery_jobs WHERE name IN('global_write','tx_write')").get().n,2);
});

test('selection is reused by the coordinator: terminal history creates no lane claims or expensive callbacks',async t=>{
 const h=fixture(t);let invoked=0;const group=lanes(h,{image:async()=>{invoked++},discovery:async()=>{invoked++},alerts:async()=>{invoked++;return {}}});
 const result=await h.load('lib/operational-recovery-runner.ts').runRecovery(h.A,group,3000,{workLanes:db=>inspect(h).recoveryWorkLanes(db,all)});
 assert.equal(result.idle,true);assert.equal(invoked,0);
 assert.equal(h.a.prepare("SELECT count(*) n FROM recovery_jobs WHERE name<>'coordinator'").get().n,0);
});
test('initialOnly repeats eligibility inside the write transaction after concurrent provider admission',async t=>{
 const h=fixture(t),g=await gift(h);let raced=false;
 const original=g.deps.admit;
 const uncertain={...g.deps,db:h.B,admit:async()=>({assertContext:()=>{},prepareInvocation:async()=>async()=>{g.counts.generated++;throw Error('uncertain')}})};
 const result=await g.api.processGiftPhoto({...g.deps,initialOnly:true,admit:async(e,p)=>{
  if(!raced){raced=true;await assert.rejects(g.api.processGiftPhoto(uncertain,g.identity))}
  return original(e,p);
 }},g.identity);
 assert.equal(result.kind,'deferred');assert.equal(g.counts.generated,1);
 assert.equal(h.a.prepare('SELECT attempt_count FROM gift_events').get().attempt_count,1);
});
test('coordinator loss prevents lane cursor completion even when the lane body returned normally',async t=>{
 const h=fixture(t),runner=h.load('lib/operational-recovery-runner.ts');
 await assert.rejects(runner.runRecovery(h.A,[{name:'work',run:async()=>{
  h.clock.now+=61;assert(await h.lib.claimJob(h.B,'coordinator',60));
  return {cursor:'forbidden',processed:1}
 }}],3000),/ownership_lost/);
 assert.equal(h.a.prepare("SELECT cursor FROM recovery_jobs WHERE name='work'").get().cursor,'');
});

test('the global budget also bounds a slow initial schema read and prevents a late coordinator admission',async t=>{
 const h=fixture(t);let resume;const gate=new Promise(r=>resume=r);let first=true;
 const slow={...h.A,async transaction(mode){const tx=await h.A.transaction(mode);return {execute:async q=>{if(first){first=false;await gate}return tx.execute(q)},commit:()=>tx.commit(),rollback:()=>tx.rollback(),close:()=>tx.close()}}};
 const start=Date.now();await assert.rejects(h.load('lib/operational-recovery-runner.ts').runRecovery(slow,[],100),/deadline_exceeded/);
 assert(Date.now()-start<1000);resume();await new Promise(r=>setTimeout(r,10));
 assert.equal(h.a.prepare("SELECT count(*) n FROM recovery_jobs WHERE name='coordinator'").get().n,0);
});
