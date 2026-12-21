const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto'),{DatabaseSync}=require('node:sqlite');
const {loader}=require('./helpers/narrative-memory-harness.cjs'),root=path.resolve(__dirname,'..');
const inheritedTemp={TEMP:process.env.TEMP,TMP:process.env.TMP},isolated=path.join(root,'.local-test-tmp');fs.mkdirSync(isolated,{recursive:true});process.env.TEMP=isolated;process.env.TMP=isolated;require('node:test').after(()=>{for(const k of ['TEMP','TMP'])if(inheritedTemp[k]===undefined)delete process.env[k];else process.env[k]=inheritedTemp[k]});
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'phase1-')),file=path.join(dir,'case.sqlite'),a=new DatabaseSync(file);
 a.exec(JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/visual/approved-e029030.sql.json'),'utf8')).sql);a.exec(fs.readFileSync(path.join(root,'migrations/031_visual_context.sql'),'utf8').replace(/\r\n/g,'\n'));
 const before=a.prepare("SELECT type,name,sql FROM sqlite_schema ORDER BY name").all();
 a.exec(fs.readFileSync(path.join(root,'migrations/032_operational_recovery.sql'),'utf8').replace(/\r\n/g,'\n'));a.exec('PRAGMA foreign_keys=ON');
 const b=new DatabaseSync(file);b.exec('PRAGMA foreign_keys=ON');
 const clock={now:Math.floor(Date.now()/1000)};for(const native of [a,b]){native.function('unixepoch',()=>clock.now);native.function('datetime',{varargs:true},(value,...mods)=>{let at=value==='now'?clock.now*1000:Date.parse(String(value)+'Z');for(const mod of mods){const m=/^([+-]?[0-9]+) seconds$/.exec(String(mod));if(m)at+=Number(m[1])*1000}return new Date(at).toISOString().slice(0,19).replace('T',' ')})}
 function adapter(n){const execute=async q=>{if(typeof q==='string')q={sql:q};const st=n.prepare(q.sql);if(st.columns().length){const rows=st.all(...(q.args??[]));return {rows,rowsAffected:n.prepare('SELECT changes() n').get().n}}const r=st.run(...(q.args??[]));return {rows:[],rowsAffected:r.changes,lastInsertRowid:r.lastInsertRowid}};return {execute,async transaction(){n.exec('BEGIN IMMEDIATE');let active=true;return {execute,async commit(){n.exec('COMMIT');active=false},async rollback(){if(active){n.exec('ROLLBACK');active=false}},close(){if(active){n.exec('ROLLBACK');active=false}}}}}}
 const A=adapter(a),B=adapter(b),load=loader({crypto,'@aws-sdk/client-s3':{},'@/lib/turso':{db:A},'./turso':{db:A}}),lib=load('lib/operational-recovery.ts'),m=load('lib/multimedia-operations.ts'),ops=load('lib/inventory-operations.ts');
 t.after(()=>{a.close();b.close();fs.rmSync(dir,{recursive:true,force:true})});
 async function reserve(funding={kind:'gems',units:15},kind='image'){
  a.exec("UPDATE users SET purchased_gems=1000,gems=1000 WHERE telegram_id='e-local-owner'");
  const requestId=crypto.randomUUID(),r=await m.reserveMultimedia(A,{owner:'e-local-owner',kind,requestId,characterId:1,fingerprint:'f',snapshot:{test:true},funding});
  return {id:r.operation.id,requestId};
 }
 async function started(id){
  const l=await m.acquireMultimediaLease(A,id,60);
  await m.withMultimediaLease(A,l,(tx,p)=>p('operation',()=>ops.markProviderStarted(tx,id)));
  clock.now+=61;
 }
 return {a,b,A,B,load,lib,m,ops,reserve,started,before,clock};
}
async function runwareAttempt(h, funding, review = true) {
 const plan={tagKey:'test',prompt:'original scene',providerId:'runware',modelId:'runware:z-image@turbo'}
 const requestId=crypto.randomUUID(), input={owner:'e-local-owner',characterId:1,requestId,fingerprint:'image',body:{isDirectRequest:true}}
 h.a.exec("UPDATE users SET purchased_gems=1000,gems=1000,photo_tokens=3,photo_tokens_at=1234567890 WHERE telegram_id='e-local-owner'")
 const reserved=await h.m.reserveMultimedia(h.A,{...input,kind:'image',funding,snapshot:{artifactOrigin:'generated',plan,economicSelection:{funding}}})
 const id=reserved.operation.id, lease=await h.m.acquireMultimediaLease(h.A,id,60)
 const ref=await h.m.withMultimediaLease(h.A,lease,async(tx,permit)=>{
  const attempt=await permit('operation',()=>h.ops.markProviderStarted(tx,id))
  await permit('operation',()=>tx.execute({sql:'UPDATE inventory_operation_results SET provider_reference=? WHERE id=?',args:[attempt.attemptId,id]}))
  if(review)await permit('operation',()=>h.ops.markReview(tx,{operationId:id,reason:'provider_outcome_unknown'}))
  return attempt.attemptId
 })
 h.clock.now+=601
 return {input,id,ref}
}
const idleMediaServices = {
 chat:async()=>{}, audio:async()=>{}, gift:async()=>{}, stars:async()=>({}), ton:async()=>({}),
 vip:async()=>({}), discovery:async()=>({}), alerts:async()=>({}),
}
const ledgerBalance=h=>h.a.prepare("SELECT purchased_gems,photo_tokens FROM users WHERE telegram_id='e-local-owner'").get()
test('new economic policy fences competing requests, settles expiry once and leaves technical outcome unknown',async t=>{
 const h=fixture(t),owner='e-local-owner',kind='image',requestId=crypto.randomUUID()
 h.a.exec("UPDATE users SET purchased_gems=1000,gems=1000 WHERE telegram_id='e-local-owner'")
 const submit=operationId=>h.m.reserveMultimedia(h.A,{owner,kind,requestId:operationId,characterId:1,fingerprint:'policy',
  snapshot:{failurePolicy:h.lib.clientFailurePolicy},funding:{kind:'gems',units:40},requireInactiveScope:true,
  onReserved:async(tx,id)=>{await tx.execute({sql:"UPDATE multimedia_operation_details SET lease_token='original-fixture-lease',lease_until=unixepoch()+75,fence=1 WHERE operation_id=?",args:[id]})}
 })
 const initial=await submit(requestId),id=initial.operation.id,lease={operationId:id,token:'original-fixture-lease',fence:1}
 await h.m.withMultimediaLease(h.A,lease,(tx,p)=>p('operation',()=>h.ops.markProviderStarted(tx,id)))
 assert.equal((await submit(requestId)).replay,true)
 await assert.rejects(submit(crypto.randomUUID()),/media_generation_active/)
 assert.equal(ledgerBalance(h).purchased_gems,960)
 assert.equal(await h.lib.settleExpiredClientMedia(h.B,id),false)
 h.clock.now+=80
 let external=0
 const lane=h.load('lib/operational-recovery-lanes.ts').recoveryLanes({...idleMediaServices,image:async()=>{external++}}).find(l=>l.name==='multimedia')
 await lane.run(h.B,'',Date.now()+3000)
 await lane.run(h.B,'',Date.now()+3000)
 assert.equal(external,0)
 assert.equal(ledgerBalance(h).purchased_gems,1000)
 assert.equal((await h.lib.resolutionReply(h.B,owner,kind,requestId)).body.refunded,true)
 const receipt=h.a.prepare('SELECT actor,units,effect_reference FROM recovery_resolutions').get()
 assert.equal(receipt.actor,'system:media_deadline_elapsed');assert.equal(receipt.units,40)
 assert.equal(h.a.prepare('SELECT amount FROM gem_transactions WHERE charge_id=?').get(receipt.effect_reference).amount,40)
 assert.equal(h.a.prepare('SELECT provider_finished_at FROM inventory_operation_results WHERE id=?').get(id).provider_finished_at,null)
 await assert.rejects(h.m.withMultimediaLease(h.A,lease,(tx,p)=>p('operation',()=>h.ops.markGenerated(tx,id))),/multimedia_lease_lost|recovery_operation_resolved/)
 const fresh=await submit(crypto.randomUUID())
 assert.notEqual(fresh.operation.id,id)
 assert.equal(h.a.prepare('SELECT count(*) n FROM recovery_resolutions').get().n,1)
})
for(const fundingKind of ['inventory','audio_inventory','vip_photo','vip_audio'])test('new economic policy restores exact '+fundingKind+' under the original cycle',async t=>{
 const h=fixture(t),owner='e-local-owner',kind=['audio_inventory','vip_audio'].includes(fundingKind)?'audio':'image'
 const marker='2026-12-21 00:00:00'
 h.a.exec("UPDATE users SET photo_tokens=3,photo_tokens_at=1234567890,audio_tokens=3,audio_last_refill_at='"+marker+"' WHERE telegram_id='e-local-owner'")
 const itemType=kind==='audio'?'audio_token':'photo_token'
 h.a.prepare("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('e-local-owner',?,'refund-exact')").run(itemType)
 const funding=fundingKind.endsWith('inventory')?{kind:'inventory',itemType,itemKey:'refund-exact'}:
  {kind:fundingKind,cycleMarker:kind==='audio'?marker:'1234567890',before:3,after:2}
 const requestId=crypto.randomUUID()
 const r=await h.m.reserveMultimedia(h.A,{owner,kind,requestId,characterId:1,fingerprint:'test',snapshot:{failurePolicy:h.lib.clientFailurePolicy},funding})
 const lease=await h.m.acquireMultimediaLease(h.A,r.operation.id,60)
 assert.equal(await h.lib.compensateUnpublishedMultimedia(h.A,lease,'request_failed'),true)
 assert.equal(await h.lib.compensateUnpublishedMultimedia(h.B,lease,'request_failed'),true)
 await assert.rejects(h.m.withMultimediaLease(h.B,lease,tx=>tx.execute({sql:"UPDATE multimedia_operation_details SET artifact_manifest_json='{}' WHERE operation_id=?",args:[r.operation.id]})),/recovery_operation_resolved/)
 const u=h.a.prepare("SELECT photo_tokens,audio_tokens FROM users WHERE telegram_id='e-local-owner'").get()
 assert.equal(u.photo_tokens,3);assert.equal(u.audio_tokens,3)
 assert.equal(h.a.prepare("SELECT count(*) n FROM user_inventory WHERE user_id='e-local-owner' AND item_key='refund-exact' AND item_type=?").get(itemType).n,1)
 assert.equal(h.a.prepare('SELECT count(*) n FROM recovery_resolutions').get().n,1)
})
for(const scenario of ['paid_cancelled','free_cancelled','paid_dispatched'])test('Runware original invocation '+scenario,async t=>{
 const abortBeforeFetch=scenario!=='paid_dispatched', paid=scenario!=='free_cancelled'
 const h=fixture(t),controller=new AbortController(),diagnostics=[]
 const env={MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true',IMAGE_LEGACY_OPERATIONS_ENABLED:'true',RUNWARE_API_KEY:'synthetic-key'}
 let dispatched=0
 const load=loader({env,crypto,'@aws-sdk/client-s3':{},'@/lib/turso':{db:h.A},'./turso':{db:h.A},
  globals:{console:{warn:(event,fields)=>diagnostics.push({event,...fields})}},
  fetch:async()=>{
   dispatched++
   controller.abort()
   throw Error('private upstream body')
  }})
 const image=load('lib/image-operations.ts')
 const invoke=load('lib/runware.ts').createRunwareInference({signal:controller.signal},env)
 h.a.exec(`CREATE TABLE IF NOT EXISTS spend_state(user_id TEXT PRIMARY KEY,gems_spent_24h INTEGER DEFAULT 0,level TEXT,last_updated INTEGER,rest_until INTEGER);
 UPDATE users SET purchased_gems=1000,gems=1000 WHERE telegram_id='e-local-owner';`)
 if(paid)h.a.exec(`INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('e-local-owner',1,'before','legacy',1)`)
 const input={owner:'e-local-owner',characterId:1,requestId:crypto.randomUUID(),fingerprint:'image',body:{isDirectRequest:true}}
 const deps={db:h.A,ready:()=>true,
  prepare:async()=>({tagKey:'test',prompt:'private example',providerId:'runware',modelId:'runware:z-image@turbo'}),
  admitGenerated:async()=>({assertContext(){},prepareInvocation:async()=>async attempt=>({
   imageUrl:await invoke({model:'runware:z-image@turbo'},{...attempt,async onReference(reference){
    await attempt.onReference(reference)
    if(abortBeforeFetch)controller.abort()
   }}),
  })}),
  store:()=>assert.fail('must not store'),publish:()=>assert.fail('must not publish')}
 const response=await image.handleImageOperation(input,deps)
 const op=h.a.prepare('SELECT id,provider_reference,provider_attempt_id,provider_finished_at,published_at FROM inventory_operation_results').get()
 assert.equal(op.provider_reference,op.provider_attempt_id)
 assert.equal(op.provider_finished_at,null);assert.equal(op.published_at,null)
 assert.equal(dispatched,abortBeforeFetch?0:1)
 assert.deepEqual(diagnostics,[{event:'[image-operation-failure]',operationId:op.id,
  stage:abortBeforeFetch?'http_not_sent':'http_attempted',code:'operation_deadline_exceeded'}])
 const otherConnection={...deps,db:h.B}
 const replay=await image.handleImageOperation(input,otherConnection)
 assert.equal(replay.body.error,abortBeforeFetch?'operation_failed':'operation_under_review')
 assert.equal(replay.body.refunded,abortBeforeFetch&&paid)
 assert.deepEqual(replay,response)
 assert.equal(dispatched,abortBeforeFetch?0:1)
 assert.equal(ledgerBalance(h).purchased_gems,abortBeforeFetch?1000:985)
 const ledger=h.a.prepare('SELECT amount,charge_id FROM gem_transactions ORDER BY id').all().map(row=>[row.amount,row.charge_id])
 const expected=paid?[[-15,`multimedia:v1:${op.id}:debit`]]:[]
 if(abortBeforeFetch&&paid)expected.push([15,`multimedia:v1:${op.id}:resolution`])
 assert.deepEqual(ledger,expected)
 assert.equal(h.a.prepare('SELECT actor FROM recovery_resolutions').get()?.actor,abortBeforeFetch?'system:runware_not_sent':undefined)
 if(abortBeforeFetch){
  const saved=h.a.prepare('SELECT lease_token AS token,fence FROM multimedia_operation_details WHERE operation_id=?').get(op.id)
  const lease={operationId:op.id,...saved}
  assert.equal(await h.lib.resolveUnsentRunwareImage(h.B,lease,crypto.randomUUID()),false)
  assert.equal(await h.lib.resolveUnsentRunwareImage(h.B,lease,op.provider_reference),true)
  assert.equal(h.a.prepare('SELECT count(*) n FROM recovery_resolutions').get().n,1)
  assert.equal(h.a.prepare('SELECT count(*) n FROM gem_transactions').get().n,expected.length)
 }
 if(!paid)assert.equal((await image.selectImageEconomy(h.A,input)).firstPhoto,true)
})


for(const failure of ['admission','http-rejection','invalid-reply','deadline','lost-transport'])test('new image coordinator settles '+failure+' once through protected handling',async t=>{
 const h=fixture(t),owner='e-local-owner'
 h.a.exec(`CREATE TABLE IF NOT EXISTS spend_state(user_id TEXT PRIMARY KEY,gems_spent_24h INTEGER DEFAULT 0,level TEXT,last_updated INTEGER,rest_until INTEGER);
 UPDATE users SET purchased_gems=1000,gems=1000 WHERE telegram_id='e-local-owner';
 INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('e-local-owner',1,'seed','fixture',1)`)
 const controller=new AbortController(),env={RUNWARE_API_KEY:'fixture',MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true',IMAGE_LEGACY_OPERATIONS_ENABLED:'true'}
 let calls=0
 const load=loader({env,crypto,'@aws-sdk/client-s3':{},'@/lib/turso':{db:h.A},'./turso':{db:h.A},fetch:async()=>{
  calls++
  if(failure==='http-rejection')return new Response('{}',{status:429})
  if(failure==='invalid-reply')return Response.json({data:[{taskType:'imageInference',imageURL:'https://im.runware.ai/fixture.webp'}]})
  if(failure==='deadline')controller.abort()
  throw Error('synthetic transport failure')
 }})
 const service=load('lib/image-operations.ts'),invoke=load('lib/runware.ts').createRunwareInference({signal:controller.signal},env)
 const input={owner,characterId:1,requestId:crypto.randomUUID(),fingerprint:'new-policy',body:{isDirectRequest:true}}
 const deps={db:h.A,ready:()=>true,settleFailures:true,signal:controller.signal,
  prepare:async()=>({tagKey:'test',prompt:'synthetic',providerId:'runware',modelId:'runware:z-image@turbo'}),
  admitGenerated:async()=>({assertContext(){},prepareInvocation:async()=>{
   if(failure==='admission')throw Error('visual_context_changed')
   return async attempt=>({imageUrl:await invoke({model:'runware:z-image@turbo'},attempt)})
  }}),
  store:()=>assert.fail('must not store'),publish:()=>assert.fail('must not publish')}
 const response=await service.handleImageOperation(input,deps)
 assert.equal(response.body.refunded,true)
 assert.deepEqual(await service.reconcileImageOperation(input,{...deps,db:h.B}),response)
 assert.equal(calls,failure==='admission'?0:1)
 assert.equal(ledgerBalance(h).purchased_gems,1000)
 assert.deepEqual(h.a.prepare('SELECT amount FROM gem_transactions ORDER BY id').all().map(r=>r.amount),[-15,15])
})

for (const funding of [{kind:'gems',units:15},{kind:'inventory',itemType:'photo_token',itemKey:'exact-key'},{kind:'vip_photo'}]) {
 test('confirmed Runware rejection restores its exact '+funding.kind+' once across cron and client',async t=>{
  const h=fixture(t)
  if(funding.kind==='inventory')h.a.exec("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('e-local-owner','photo_token','exact-key')")
  const {input,id,ref}=await runwareAttempt(h,funding)
  assert.equal(ledgerBalance(h).purchased_gems,funding.kind==='gems'?985:1000)
  assert.equal(ledgerBalance(h).photo_tokens,funding.kind==='vip_photo'?2:3)
  let probes=0, outcome={kind:'unconfirmed'}
  const dependencies={db:h.A,lookupRunwareResult:async key=>{assert.equal(key,ref);probes++;return outcome},
   admitGenerated:()=>assert.fail('must not generate'), store:()=>assert.fail('must not store'), publish:()=>assert.fail('must not publish')}
  const image=h.load('lib/image-operations.ts'), recovery=h.load('lib/operational-recovery-lanes.ts')
  const lane=recovery.recoveryLanes({...idleMediaServices,image:async()=>image.reconcileImageOperation(input,dependencies)}).find(x=>x.name==='multimedia')
  const tick=()=>lane.run(h.A,'',Date.now()+4000)
  await tick(); await tick()
  assert.equal(probes,1)
  assert.equal(h.a.prepare('SELECT count(*) n FROM recovery_resolutions').get().n,0)
  assert.equal(h.a.prepare('SELECT reason FROM recovery_incidents').get().reason,'outcome_uncertain')
  const route=loader({'@/lib/private-route':{withPrivateRoute:(_k,f)=>f},'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:'123'})},'@/lib/turso':{db:h.A},env:{STARS_REVIEW_ADMIN_IDS:'123'},crypto})('app/api/admin/recovery/route.ts')
  const incident=h.a.prepare('SELECT incident_key FROM recovery_incidents').get().incident_key
  const ack=await route.POST(new Request('https://local.invalid/api/admin/recovery',{method:'POST',body:JSON.stringify({action:'acknowledge',incident_key:incident,evidence_sha256:'a'.repeat(64)})}))
  assert.equal((await ack.json()).acknowledged,false)
  assert.equal(h.a.prepare('SELECT resolved_at FROM recovery_incidents').get().resolved_at,null)
  h.clock.now+=301
  outcome={kind:'rejected',code:'invalidReferenceImagesCount'}
  await tick()
  const reply=await image.reconcileImageOperation(input,{...dependencies,db:h.B})
  await tick()
  assert.equal(reply.body.resolution,'exact_restitution')
  assert.equal(reply.body.refunded,true)
  assert.equal(probes,2)
  const receipt=h.a.prepare('SELECT funding_kind,units,actor FROM recovery_resolutions WHERE operation_id=?').get(id)
  assert.equal(receipt.funding_kind,funding.kind)
  assert.equal(receipt.units,funding.units??1)
  assert.equal(receipt.actor,'system:runware_rejection')
  assert.equal(ledgerBalance(h).purchased_gems,1000)
  assert.equal(ledgerBalance(h).photo_tokens,3)
  if(funding.kind==='inventory')assert.equal(h.a.prepare("SELECT count(*) n FROM user_inventory WHERE user_id='e-local-owner' AND item_key='exact-key'").get().n,1)
  if(funding.kind==='gems')assert.equal(h.a.prepare("SELECT COUNT(*) n FROM gem_transactions WHERE charge_id=? AND amount=15").get('multimedia:v1:'+id+':resolution').n,1)
  assert.notEqual(h.a.prepare('SELECT resolved_at FROM recovery_incidents').get().resolved_at,null)
  assert.throws(()=>h.b.prepare("UPDATE inventory_operation_results SET status='succeeded' WHERE id=?").run(id))
 })
}

for (const interrupted of [false,true]) test('original Runware image is recovered from historical review without regeneration ('+interrupted+')',async t=>{
 const h=fixture(t),p=require('./helpers/multimedia-existing-fixture.cjs'), image=h.load('lib/image-operations.ts')
 const {input,id,ref}=await runwareAttempt(h,{kind:'gems',units:15})
 const manifest={key:p.KEY,previewKey:p.BLUR,sha256:p.sha(p.original),bytes:p.original.length,previewSha256:p.sha(p.preview),previewBytes:p.preview.length,catalog:{id:p.PHOTO}}
 const stored={imageUrl:'/api/photos/content?photo_id='+p.PHOTO+'&variant=original',r2Key:p.KEY,blurR2Key:p.BLUR,manifest}
 let probes=0, writes=0, publications=0, lookupReady, releaseLookup
 const waiting=new Promise(resolve=>{lookupReady=resolve})
 const allowLookup=new Promise(resolve=>{releaseLookup=resolve})
 const dependencies={db:h.A,admitGenerated:()=>assert.fail('must not generate'),
  lookupRunwareResult:async key=>{
   assert.equal(key,ref)
   if(++probes===2){lookupReady();await allowLookup}
   return {kind:'image',imageUrl:'https://im.runware.ai/synthetic.webp'}
  },
  async store(url,plan,before){
   assert.equal(url,'https://im.runware.ai/synthetic.webp');assert.equal(plan.prompt,'original scene')
   writes++;await before(manifest)
   if(interrupted)throw Error('lost storage response')
   return stored
  },
  async recover(saved){assert.equal(saved.sha256,manifest.sha256);return stored},
  async publish(tx,{operation},before){
   assert.equal(operation.id,id)
   const g=await tx.execute({sql:"INSERT INTO generated_images(r2_key,tag_key,gender,archetype,character_key,level_bucket,status,prompt_used) VALUES(?,'test','female','model','female_model',1,'active','fixture') RETURNING id",args:[p.KEY]})
   const m=await tx.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('e-local-owner',1,'assistant','synthetic photo') RETURNING id",args:[]})
   const messageId=m.rows[0].id
   await before({message_id:messageId,image_url:stored.imageUrl})
   await h.ops.publishOperation(tx,{operationId:id,image:{imageId:g.rows[0].id,messageId,offerId:null,locked:false}})
   publications++
  }}
 assert.equal((await image.reconcileImageOperation(input,dependencies)).body.error,'operation_under_review')
 assert.equal(writes,0);assert.equal(ledgerBalance(h).purchased_gems,985)
 const apply=name=>fs.readFileSync(path.join(root,'migrations','045_runware_review_recovery'+name+'.sql'),'utf8')
 h.a.exec('BEGIN IMMEDIATE')
 h.a.exec(apply(''))
 assert.equal(h.a.prepare(apply('.verify')).get().verified_045,1)
 h.a.exec('COMMIT')
 await h.load('lib/operational-recovery-schema.ts').recoverySchema(h.A)
 assert.equal(h.b.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
 h.clock.now+=301
 const primary=image.reconcileImageOperation(input,dependencies)
 await Promise.race([waiting,primary.then(()=>assert.fail('the original provider lookup must enter under its lease'))])
 let competing
 try{competing=await image.reconcileImageOperation(input,{...dependencies,db:h.B})}
 finally{releaseLookup()}
 assert.equal(competing.body.error,'operation_under_review')
 await primary
 if(interrupted)h.clock.now+=301
 const reply=await image.reconcileImageOperation(input,dependencies)
 assert.equal(reply.status,200,JSON.stringify({reply,competing}))
 assert.equal(reply.body.image_url,stored.imageUrl)
 assert.equal(writes,1);assert.equal(publications,1);assert.equal(probes,2)
 assert.equal(h.a.prepare("SELECT COUNT(*) n FROM gem_transactions WHERE charge_id=? AND amount=-15").get('multimedia:v1:'+id+':debit').n,1)
 assert.equal(h.a.prepare("SELECT COUNT(*) n FROM conversation_history WHERE content='synthetic photo'").get().n,1)
 assert.equal(h.a.prepare('SELECT count(*) n FROM recovery_resolutions').get().n,0)
 await assert.rejects(h.lib.previewResolution(h.A,'123',id,'a'.repeat(64)),/resolution_ineligible/)
})

test('045 rejects an altered prerequisite, rolls back, and rejects repeat without mutation',async t=>{
 const h=fixture(t)
 const sql=name=>fs.readFileSync(path.join(root,'migrations','045_runware_review_recovery'+name+'.sql'),'utf8')
 const validate=()=>h.a.prepare(sql('.verify')).get().verified_045
 const schema=()=>h.a.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY name').all()
 const initial=schema()
 h.a.exec('BEGIN IMMEDIATE; DROP TRIGGER recovery_artifact_proof_initial; CREATE TRIGGER recovery_artifact_proof_initial BEFORE INSERT ON recovery_verified_artifacts BEGIN SELECT 1; END;')
 assert.throws(()=>h.a.exec(sql('')),/CHECK constraint failed/)
 h.a.exec('ROLLBACK')
 assert.deepEqual(schema(),initial);assert.equal(validate(),0)
 h.a.exec('BEGIN IMMEDIATE');h.a.exec(sql(''));assert.equal(validate(),1)
 assert.throws(()=>h.a.exec('SELECT * FROM injected_045_abort'))
 h.a.exec('ROLLBACK');assert.deepEqual(schema(),initial)
 h.a.exec('BEGIN IMMEDIATE');h.a.exec(sql(''));h.a.exec('COMMIT')
 const installed=schema()
 h.a.exec('BEGIN IMMEDIATE');assert.throws(()=>h.a.exec(sql('')),/CHECK constraint failed/);h.a.exec('ROLLBACK')
 assert.deepEqual(schema(),installed);assert.equal(validate(),1)
 const proof=h.a.prepare("SELECT sql FROM sqlite_schema WHERE name='recovery_artifact_proof_initial'").get().sql
 h.a.exec('DROP TRIGGER recovery_artifact_proof_initial;')
 h.a.exec(proof.replace('BEFORE INSERT ON','BEFORE   INSERT\n ON'))
 assert.equal(validate(),1)
 await h.load('lib/operational-recovery-schema.ts').recoverySchema(h.A)
 h.a.exec('DROP TRIGGER recovery_artifact_proof_initial; CREATE TRIGGER recovery_artifact_proof_initial BEFORE INSERT ON recovery_verified_artifacts BEGIN SELECT 1; END;')
 assert.equal(validate(),0)
})

test('032 preserves installed data and previous definitions except the explicit narrow guard; exact validators remain strict',async t=>{
 const h=fixture(t);await h.load('lib/operational-recovery-schema.ts').recoverySchema(h.A);
 for(const r of h.before){if(['multimedia_parent_update','chat_state_transition'].includes(r.name))continue;assert.equal(h.a.prepare('SELECT sql FROM sqlite_schema WHERE name=?').get(r.name).sql,r.sql)}
 assert.equal(h.a.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(h.a.prepare('PRAGMA foreign_key_check').all().length,0);
 const gift=await h.load('lib/gift-events.ts').checkGiftSchema(h.A);assert.equal(gift.compatible,true,JSON.stringify(gift));
 h.a.exec("CREATE TRIGGER recovery_unreviewed AFTER INSERT ON gift_events BEGIN SELECT 1; END;");assert.equal((await h.load('lib/gift-events.ts').checkGiftSchema(h.A)).compatible,false);h.a.exec('DROP TRIGGER recovery_unreviewed');
 h.a.exec('DROP TRIGGER recovery_publication_fence;CREATE TRIGGER recovery_publication_fence BEFORE UPDATE ON inventory_operation_results BEGIN SELECT 1;END;');
 await assert.rejects(h.load('lib/operational-recovery-schema.ts').recoverySchema(h.A),/schema_invalid/);
 assert.equal((await h.load('lib/gift-events.ts').checkGiftSchema(h.A)).compatible,false);
});
test('two independent SQLite connections: one job claim, expiry takeover and stale completion cannot overwrite',async t=>{
 const h=fixture(t),first=await h.lib.claimJob(h.A,'chat',1);assert(first);assert.equal(await h.lib.claimJob(h.B,'chat',1),undefined);
 h.a.exec("UPDATE recovery_jobs SET lease_until=0 WHERE name='chat'");
 const second=await h.lib.claimJob(h.B,'chat',60);assert(second.fence>first.fence);
 await assert.rejects(h.lib.finishJob(h.A,first,'stale',true,{}),/finish_unconfirmed/);
 await h.lib.finishJob(h.B,second,'fresh',true,{});assert.equal(h.a.prepare("SELECT cursor FROM recovery_jobs WHERE name='chat'").get().cursor,'fresh');
});
test('certified gem restitution once, original evidence preserved, late publication and late artifact writes rejected',async t=>{
 const h=fixture(t),o=await h.reserve();await h.started(o.id);
 const preview=await h.lib.previewResolution(h.A,'123',o.id,'a'.repeat(64));
 await h.lib.confirmResolution(h.A,'123',preview.token);
 assert.equal(h.a.prepare("SELECT purchased_gems FROM users WHERE telegram_id='e-local-owner'").get().purchased_gems,1000);
 assert.equal((await h.lib.confirmResolution(h.B,'123',preview.token)).replay,true);
 assert.equal(h.a.prepare("SELECT COUNT(*) n FROM gem_transactions WHERE charge_id=?").get('multimedia:v1:'+o.id+':resolution').n,1);
 const row=h.a.prepare('SELECT provider_started_at,status FROM inventory_operation_results WHERE id=?').get(o.id);assert.notEqual(row.provider_started_at,null);
 assert.throws(()=>h.b.prepare("UPDATE inventory_operation_results SET status='succeeded' WHERE id=?").run(o.id));
 assert.throws(()=>h.b.prepare("UPDATE multimedia_operation_details SET artifact_manifest_json='{}' WHERE operation_id=?").run(o.id));
 const reply=await h.lib.resolutionReply(h.B,'e-local-owner','image',o.requestId);assert.equal(reply.body.refunded,true);
 assert.equal(await h.lib.resolutionReply(h.B,'another','image',o.requestId),null);
});
test('two independent connections: contending resolutions cannot duplicate effects and failed commit is replayable',async t=>{
 const h=fixture(t),o=await h.reserve();await h.started(o.id);
 const a=await h.lib.previewResolution(h.A,'123',o.id,'b'.repeat(64)),b=await h.lib.previewResolution(h.B,'123',o.id,'b'.repeat(64));
 const r=await Promise.allSettled([h.lib.confirmResolution(h.A,'123',a.token),h.lib.confirmResolution(h.B,'123',b.token)]);
 assert(r.some(x=>x.status==='fulfilled'));assert.equal(h.a.prepare('SELECT count(*) n FROM recovery_resolutions WHERE operation_id=?').get(o.id).n,1);
 assert.equal(h.a.prepare("SELECT purchased_gems FROM users WHERE telegram_id='e-local-owner'").get().purchased_gems,1000);
 assert.equal((await h.lib.confirmResolution(h.B,'123',b.token)).resolved,true);
});
test('inventory restitution restores exactly its consumed item; duplicate confirmation restores no second item',async t=>{
 const h=fixture(t);h.a.exec("INSERT INTO user_inventory(user_id,item_type,item_key)VALUES('e-local-owner','photo_token','case-key')");
 const o=await h.reserve({kind:'inventory',itemType:'photo_token',itemKey:'case-key'});await h.started(o.id);
 const p=await h.lib.previewResolution(h.A,'123',o.id,'c'.repeat(64));await h.lib.confirmResolution(h.A,'123',p.token);await h.lib.confirmResolution(h.B,'123',p.token);
 assert.equal(h.a.prepare("SELECT count(*) n FROM user_inventory WHERE user_id='e-local-owner' AND item_key='case-key'").get().n,1);
});
test('timeout alone never causes automatic restitution; runner uses supplied recovery callbacks without generation',async t=>{
 const h=fixture(t),o=await h.reserve();await h.started(o.id);h.clock.now+=600;
 let generated=0;
 const services={chat:async()=>{},image:async()=>{},audio:async()=>{},gift:async()=>{},stars:async()=>({processed:0}),ton:async()=>({processed:0}),vip:async()=>({}),discovery:async()=>({}),alerts:async()=>({})};
 const lanes=h.load('lib/operational-recovery-lanes.ts').recoveryLanes(services);
 await lanes.find(l=>l.name==='multimedia').run(h.A,'',Date.now()+3000);
 assert.equal(generated,0);assert.equal(h.a.prepare('SELECT count(*) n FROM recovery_resolutions').get().n,0);
 assert.equal(h.a.prepare("SELECT purchased_gems FROM users WHERE telegram_id='e-local-owner'").get().purchased_gems,985);
});
test('deduplicated incidents and alert ACK: two connections cannot send a second notification',async t=>{
 const h=fixture(t);await h.lib.incident(h.A,'multimedia','42','outcome_uncertain');await h.lib.incident(h.B,'multimedia','42','outcome_uncertain');
 let sends=0;const alerts=h.load('lib/operational-recovery-alerts.ts');await alerts.sendRecoveryAlerts(h.A,async()=>{sends++;return '123'},Date.now()+2000);await alerts.sendRecoveryAlerts(h.B,async()=>{sends++;return '456'},Date.now()+2000);
 assert.equal(sends,1);assert.equal(h.a.prepare('SELECT occurrences FROM recovery_incidents').get().occurrences,1);
});
test('uncertain alert send is not retried blindly and incident remains visible',async t=>{
 const h=fixture(t);await h.lib.incident(h.A,'stars','42','payment_pending');let sends=0;const alerts=h.load('lib/operational-recovery-alerts.ts');
 await alerts.sendRecoveryAlerts(h.A,async()=>{sends++;throw Error('timeout')},Date.now()+2000);await alerts.sendRecoveryAlerts(h.B,async()=>{sends++;return '1'},Date.now()+2000);
 assert.equal(sends,1);assert.equal(h.a.prepare('SELECT alert_state FROM recovery_incidents').get().alert_state,'uncertain');
});
test('job backoff avoids repeated failing work, rotates lanes and records counts',async t=>{
 const h=fixture(t),runner=h.load('lib/operational-recovery-runner.ts');let calls=0;
 const lanes=[{name:'broken',run:async()=>{calls++;throw Error('failure')}},{name:'healthy',run:async()=>({cursor:'next',processed:1})}];
 const first=await runner.runRecovery(h.A,lanes,2000);assert.equal(first.errors,1);assert.equal(first.processed,1);
 h.a.exec("UPDATE recovery_jobs SET next_at=0 WHERE name='coordinator'");
 await runner.runRecovery(h.A,lanes,2000);assert.equal(calls,1);
});
test('used confirmation and wrong actor never mint resources',async t=>{
 const h=fixture(t),o=await h.reserve(),p=await h.lib.previewResolution(h.A,'123',o.id,'d'.repeat(64));
 await assert.rejects(h.lib.confirmResolution(h.A,'999',p.token),/token_invalid/);
 h.a.prepare('UPDATE recovery_admin_confirmations SET used_at=unixepoch() WHERE token=?').run(p.token);
 await assert.rejects(h.lib.confirmResolution(h.A,'123',p.token),/expired/);
 assert.equal(h.a.prepare("SELECT purchased_gems FROM users WHERE telegram_id='e-local-owner'").get().purchased_gems,985);
});
test('unapproved review reopening is denied without stored-byte proof',async t=>{
 const h=fixture(t),o=await h.reserve();await h.started(o.id);
 const lease=await h.m.acquireMultimediaLease(h.A,o.id,60);
 await h.m.withMultimediaLease(h.A,lease,(tx,p)=>p('operation',()=>h.ops.markReview(tx,{operationId:o.id,reason:'provider_outcome_unknown'})));
 await assert.rejects(h.m.withMultimediaLease(h.A,lease,(tx,p)=>p('operation',()=>tx.execute({sql:"UPDATE inventory_operation_results SET status='pending' WHERE id=?",args:[o.id]}))),/terminal|transition/);
});
test('health is independent readable evidence, not self-notification; missing heartbeat is unhealthy',async t=>{
 const h=fixture(t),runner=h.load('lib/operational-recovery-runner.ts');assert.equal((await runner.recoveryHealth(h.A,60)).healthy,false);
 const job=await h.lib.claimJob(h.A,'coordinator');await h.lib.finishJob(h.A,job,'',true,{});
 assert.equal((await runner.recoveryHealth(h.B,60)).healthy,true);
});

test('stored byte proof reopens review and prevents restitution for the recoverable artifact',async t=>{
 const h=fixture(t),o=await h.reserve();await h.started(o.id);
 let lease=await h.m.acquireMultimediaLease(h.A,o.id,60);
 await h.m.withMultimediaLease(h.A,lease,async(tx,p)=>{
  await p('operation',()=>h.ops.markProviderFinished(tx,{operationId:o.id}));
  await p('operation',()=>h.ops.markGenerated(tx,o.id));
  await tx.execute({sql:'UPDATE multimedia_operation_details SET artifact_manifest_json=? WHERE operation_id=?',args:[JSON.stringify({key:'private-photos/v1/original/'+crypto.randomUUID()+'.webp',previewKey:'private-photos/v1/preview/'+crypto.randomUUID()+'.webp',sha256:'a'.repeat(64),bytes:12}),o.id]});
  await p('operation',()=>h.ops.markReview(tx,{operationId:o.id,reason:'storage_unconfirmed'}));
 });
 const manifest=h.a.prepare('SELECT artifact_manifest_json FROM multimedia_operation_details WHERE operation_id=?').get(o.id).artifact_manifest_json;
 const earlier=await h.lib.previewResolution(h.A,'123',o.id,'e'.repeat(64))
 await h.lib.reopenVerifiedArtifact(h.A,lease,manifest);
 assert.equal(h.a.prepare('SELECT status FROM inventory_operation_results WHERE id=?').get(o.id).status,'pending');
 h.clock.now+=61;
 await assert.rejects(h.lib.previewResolution(h.A,'123',o.id,'e'.repeat(64)),/resolution_ineligible/)
 await assert.rejects(h.lib.confirmResolution(h.B,'123',earlier.token),/resolution_ineligible/)
 assert.equal(h.a.prepare('SELECT COUNT(*) n FROM recovery_resolutions').get().n,0)
 await assert.rejects(h.lib.reopenVerifiedArtifact(h.B,lease,manifest));
});
test('certified chat refund is exact, idempotent and rejects a late model response',async t=>{
 const h=fixture(t),id=crypto.randomUUID(),request=crypto.randomUUID(),chat=h.load('lib/chat-operations.ts');
 h.a.exec("UPDATE users SET bonus_gems=10 WHERE telegram_id='e-local-owner'");
 h.a.prepare("INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units)VALUES(?,'e-local-owner',?,1,'hash','hi',0,1,'bonus',1)").run(id,request);
 await chat.beginChatProvider(h.A,await chat.getChatOperation(h.A,'e-local-owner',request));
 await chat.markChatReview(h.A,await chat.getChatOperation(h.A,'e-local-owner',request),'provider_outcome_unknown');
 const p=await h.lib.previewChatResolution(h.A,'123',id,'f'.repeat(64));await h.lib.confirmChatResolution(h.A,'123',p.token);
 assert.equal(h.a.prepare("SELECT bonus_gems FROM users WHERE telegram_id='e-local-owner'").get().bonus_gems,11);
 await h.lib.confirmChatResolution(h.B,'123',p.token);
 assert.equal(h.a.prepare("SELECT bonus_gems FROM users WHERE telegram_id='e-local-owner'").get().bonus_gems,11);
 await assert.rejects(chat.storeChatResponse(h.B,await chat.getChatOperation(h.B,'e-local-owner',request),'late',{}));
 assert.equal(h.a.prepare('SELECT status FROM chat_operations WHERE id=?').get(id).status,'refunded');
});
test('idle recovery performs no lane work and keeps an independent heartbeat',async t=>{
 const h=fixture(t),runner=h.load('lib/operational-recovery-runner.ts');let calls=0;
 const r=await runner.runRecovery(h.A,[{name:'unused',run:async()=>{calls++;return {cursor:'',processed:0}}}],2000,{hasWork:async()=>false});
 assert.equal(r.idle,true);assert.equal(calls,0);assert.equal((await runner.recoveryHealth(h.B,60)).healthy,true);
});
test('query metrics retain only counts and cover transactions without recording SQL or rows',async t=>{
 const h=fixture(t),metrics=h.load('lib/recovery-db-metrics.ts'),observed=metrics.observeRecoveryDB(h.A);
 const r=await metrics.measureRecovery(async()=>{await observed.execute("SELECT 'private-value'");const tx=await observed.transaction('write');await tx.execute("INSERT OR IGNORE INTO recovery_jobs(name)VALUES('metrics')");await tx.commit();});
 assert.equal(r.metrics.queries,2);assert.equal(r.metrics.transactions,1);assert.equal(r.metrics.writeStatements,1);assert(!JSON.stringify(r.metrics).includes('private-value'));
});
test('pending gift recovery never generates; later original delivery uses same event and consumes no second outfit',async t=>{
 const {fixture}=require('./helpers/gift-photo-durable-fixture.cjs'),h=fixture(t),e=await h.create(),i=h.identity(e.event.id);
 const first=await h.api.processGiftPhoto({...h.deps,recoverOnly:true},i);assert.equal(first.kind,'deferred');assert.equal(h.calls.generate,0);
 const result=await h.api.processGiftPhoto(h.deps,i);assert.equal(result.kind,'ready');assert.equal(h.calls.generate,1);
 await h.api.processGiftPhoto({...h.deps,recoverOnly:true},i);assert.equal(h.calls.generate,1);
 assert.equal(h.native.prepare('SELECT count(*) n FROM gift_events').get().n,1);
 assert.equal(h.native.prepare("SELECT count(*) n FROM user_inventory WHERE item_type='outfit'").get().n,0);
});
test('stored gift is recovered with no provider invocation and the original snapshot is preserved',async t=>{
 const {fixture}=require('./helpers/gift-photo-durable-fixture.cjs'),h=fixture(t),e=await h.create(),i=h.identity(e.event.id);
 h.faults.putSql=true;await assert.rejects(h.api.processGiftPhoto(h.deps,i));
 const before=h.native.prepare('SELECT snapshot_json FROM gift_photo_operation_details WHERE event_id=?').get(i.eventId).snapshot_json;
 h.clock.seconds+=1000;
 const result=await h.api.processGiftPhoto({...h.deps,recoverOnly:true},i);assert.equal(result.kind,'ready');assert.equal(h.calls.generate,1);
 assert.equal(h.native.prepare('SELECT snapshot_json FROM gift_photo_operation_details WHERE event_id=?').get(i.eventId).snapshot_json,before);
});
test('ambiguous payment does not enter USDT credit recovery; discovery invokes only the registered verifier',async t=>{
 const h=fixture(t);let discoveries=0,credits=0;
 const lanes=h.load('lib/operational-recovery-lanes.ts').recoveryLanes({chat:async()=>{},image:async()=>{},audio:async()=>{},gift:async()=>{},stars:async()=>({processed:0}),ton:async()=>{credits++;return {processed:0}},vip:async()=>({}),discovery:async()=>{discoveries++;return {body:{review_required:true}}},alerts:async()=>({})});
 // No fabricated invoice: the synthetic fixture's empty queue must not invoke a verifier.
 await lanes.find(l=>l.name==='discovery').run(h.A,'',Date.now()+1000);assert.equal(discoveries,0);assert.equal(credits,0);
});
test('gacha reconciliation only reads the committed prize and never calls the random reward path',async t=>{
 const h=fixture(t),load=loader({'./gacha-rewards':{awardGacha(){assert.fail('new draw forbidden')},GachaRewardError:class extends Error{}}}),gacha=load('lib/gacha-operations.ts');
 const r=await gacha.reconcileSpin(h.A,'e-local-owner',{request_id:crypto.randomUUID(),intent:{protocol:1,kind:'standard',interested_in:'female'}});
 assert.equal(r.status,404);
});

test('administrative route rejects a support agent outside the economic administrator allowlist before database access',async()=>{
 let reads=0
 const route=loader({'@/lib/private-route':{withPrivateRoute:(_k,f)=>f},'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:'123'})},'@/lib/turso':{db:{execute(){reads++;throw Error('must not read')}}},env:{SUPPORT_AGENT_IDS:'123',STARS_REVIEW_ADMIN_IDS:'999'}})('app/api/admin/recovery/route.ts')
 const response=await route.POST(new Request('https://local.invalid/api/admin/recovery',{method:'POST',body:'{}'}))
 assert.equal(response.status,403);assert.equal(reads,0)
});
test('administrative HTTP preview/confirm uses authenticated actor and exact server funding; replay is one restitution',async t=>{
 const h=fixture(t),o=await h.reserve();await h.started(o.id)
 const route=loader({'@/lib/private-route':{withPrivateRoute:(_k,f)=>f},'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:'123'})},'@/lib/turso':{db:h.A},env:{STARS_REVIEW_ADMIN_IDS:'123'},crypto})('app/api/admin/recovery/route.ts')
 const post=body=>route.POST(new Request('https://local.invalid/api/admin/recovery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}))
 assert.equal((await post({action:'preview',operation_id:o.id,evidence_sha256:'a'.repeat(64),certify_definitive_non_delivery:true,units:99999})).status,400)
 const preview=await post({action:'preview',operation_id:o.id,evidence_sha256:'a'.repeat(64),certify_definitive_non_delivery:true})
 assert.equal(preview.status,200);const p=await preview.json()
 assert.equal((await post({action:'confirm',token:p.token})).status,200)
 assert.equal((await post({action:'confirm',token:p.token})).status,200)
 assert.equal(h.a.prepare("SELECT purchased_gems FROM users WHERE telegram_id='e-local-owner'").get().purchased_gems,1000)
});

test('administrative HTTP compensation verifies the 40-gem charge and preserves the uncertain Runware outcome',async t=>{
 const h=fixture(t),owner='900001',actor='123',requestId=crypto.randomUUID()
 h.a.exec("INSERT INTO users(telegram_id,gems,purchased_gems) VALUES('900001',100,100); INSERT INTO user_characters(id,telegram_id,character_name,gender,archetype) VALUES(89,'900001','Fixture','female','model')")
 h.a.exec("INSERT INTO gem_transactions(id,telegram_id,amount,transaction_type,description) VALUES(391,'900001',0,'manual','fixture sequence')")
 const r=await h.m.reserveMultimedia(h.A,{owner,kind:'image',requestId,characterId:89,fingerprint:'fixture',snapshot:{},funding:{kind:'gems',units:40}})
 const id=r.operation.id, lease=await h.m.acquireMultimediaLease(h.A,id,60)
 await h.m.withMultimediaLease(h.A,lease,async(tx,permit)=>{
  await permit('operation',()=>h.ops.markProviderStarted(tx,id))
  await permit('operation',()=>h.ops.markReview(tx,{operationId:id,reason:'provider_outcome_unknown'}))
 })
 h.clock.now+=61
 const route=loader({'@/lib/private-route':{withPrivateRoute:(_k,f)=>f},'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:actor})},'@/lib/turso':{db:h.A},env:{STARS_REVIEW_ADMIN_IDS:actor},crypto})('app/api/admin/recovery/route.ts')
 const body={action:'compensate_undelivered',kind:'multimedia',operation_id:id,owner,debit_ledger_id:392,units:40,evidence_sha256:'d'.repeat(64)}
 const post=payload=>route.POST(new Request('https://local.invalid/api/admin/recovery',{method:'POST',body:JSON.stringify(payload)}))
 for(const change of [{owner:'900002'},{debit_ledger_id:393},{units:39}]){
  const response=await post({...body,...change});assert.equal(response.status,409)
 }
 const applied=await post(body)
 assert.equal(applied.status,200)
 const receipt=await applied.json()
 assert.equal(receipt.units,40);assert.equal(receipt.actor,'compensation:123');assert.equal(receipt.replay,false)
 assert.equal((await (await post(body)).json()).replay,true)
 assert.equal(h.a.prepare("SELECT purchased_gems FROM users WHERE telegram_id='900001'").get().purchased_gems,100)
 assert.deepEqual(h.a.prepare('SELECT amount,description FROM gem_transactions WHERE charge_id=?').all(receipt.effect_reference).map(r=>[r.amount,r.description]),[[40,'Economic compensation for undelivered multimedia']])
 assert.equal(h.a.prepare('SELECT review_reason FROM inventory_operation_results WHERE id=?').get(id).review_reason,'provider_outcome_unknown')
 assert.throws(()=>h.b.prepare("UPDATE inventory_operation_results SET status='succeeded' WHERE id=?").run(id))
})

test('global budget exhaustion does not call a lane, and diagnostics do not expose SQL or owner data',async t=>{
 const h=fixture(t),runner=h.load('lib/operational-recovery-runner.ts');let called=0
 const r=await runner.runRecovery(h.A,[{name:'blocked',run:async()=>{called++;return {cursor:'',processed:0}}}],100)
 assert.equal(called,0);assert(!JSON.stringify(r).includes('e-local-owner'))
});

test('approved non-economic incident closure records actor and evidence once without financial or delivery effects',async t=>{
 const h=fixture(t);await h.lib.incident(h.A,'delivery','case-1','delivery_uncertain');
 const before=h.a.prepare("SELECT gems,purchased_gems FROM users ORDER BY telegram_id").all();
 const route=loader({'@/lib/private-route':{withPrivateRoute:(_k,f)=>f},'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:'123'})},'@/lib/turso':{db:h.A},env:{STARS_REVIEW_ADMIN_IDS:'123'},crypto})('app/api/admin/recovery/route.ts');
 const response=await route.POST(new Request('https://local.invalid/api/admin/recovery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'acknowledge',incident_key:'delivery:case-1',evidence_sha256:'a'.repeat(64)})}));
 assert.equal(response.status,200);assert.equal((await response.json()).economic_effect,false);
 assert.deepEqual(h.a.prepare("SELECT gems,purchased_gems FROM users ORDER BY telegram_id").all(),before);
 const row=h.a.prepare("SELECT resolution_actor,resolution_evidence FROM recovery_incidents WHERE incident_key='delivery:case-1'").get();
 assert.equal(row.resolution_actor,'123');assert.equal(row.resolution_evidence,'a'.repeat(64));
 assert.throws(()=>h.a.exec("UPDATE recovery_incidents SET resolved_at=NULL WHERE incident_key='delivery:case-1'"));
});
test('032 is atomic: injected failure rolls back all DDL/data/sequences; successful installation preserves existing rows',t=>{
 const db=new DatabaseSync(':memory:'),v8=require('node:v8'),source=fs.readFileSync(path.join(root,'migrations/032_operational_recovery.sql'),'utf8').replace(/\r\n/g,'\n');
 try{
  db.exec(JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/visual/approved-e029030.sql.json'),'utf8')).sql);db.exec(fs.readFileSync(path.join(root,'migrations/031_visual_context.sql'),'utf8').replace(/\r\n/g,'\n'));
  const schema=()=>db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY name').all(),before=schema(),tables=before.filter(r=>r.type==='table'&&!r.name.startsWith('sqlite_')).map(r=>r.name);
  const data=()=>Object.fromEntries(tables.map(name=>[name,db.prepare('SELECT * FROM "'+name.replaceAll('"','""')+'"').all().map(row=>v8.serialize(row).toString('hex')).sort()]));
  const rows=data(),seq=db.prepare('SELECT * FROM sqlite_sequence ORDER BY name').all();
  assert.throws(()=>db.exec(source.replace(/COMMIT;\s*$/,'SELECT * FROM phase1_intentional_missing;\nCOMMIT;')),/phase1_intentional_missing/);
  assert.equal(db.isTransaction,true);db.exec('ROLLBACK');assert.deepEqual(schema(),before);assert.deepEqual(data(),rows);assert.deepEqual(db.prepare('SELECT * FROM sqlite_sequence ORDER BY name').all(),seq);
  db.exec(source);assert.equal(db.isTransaction,false);assert.deepEqual(data(),rows);assert.deepEqual(db.prepare('SELECT * FROM sqlite_sequence ORDER BY name').all(),seq);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  t.diagnostic(JSON.stringify({migration032:true,preservedTables:tables.length,finalObjects:db.prepare("SELECT type,count(*) n FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' GROUP BY type").all()}));
  assert.throws(()=>db.exec(source),/overflow/);if(db.isTransaction)db.exec('ROLLBACK');
 }finally{db.close()}
});

test('legacy reservation with incomplete evidence is alerted, never blindly refunded or consumed again',async t=>{
 const h=fixture(t),request=crypto.randomUUID();
 h.a.prepare("INSERT INTO inventory_consumption_reservations(user_id,operation_kind,operation_key,consumed_inventory_id,item_type,item_key)VALUES('e-local-owner','image',?,99999,'photo_token','orphan')").run(request);
 const services={chat:async()=>{},image:async()=>{},audio:async()=>{},gift:async()=>{},stars:async()=>({}),ton:async()=>({}),vip:async()=>({}),discovery:async()=>({}),alerts:async()=>({})};
 const lane=h.load('lib/operational-recovery-lanes.ts').recoveryLanes(services).find(l=>l.name==='inventory_watch');
 await lane.run(h.A,'',Date.now()+1000);
 assert.equal(h.a.prepare("SELECT status FROM inventory_consumption_reservations WHERE operation_key=?").get(request).status,'pending');
 assert.equal(h.a.prepare("SELECT count(*) n FROM recovery_incidents WHERE kind='inventory'").get().n,1);
 assert.equal(h.a.prepare("SELECT count(*) n FROM user_inventory WHERE item_key='orphan'").get().n,0);
});

test('lost restitution commit acknowledgement replays the durable resolution without a second refund',async t=>{
 const h=fixture(t),o=await h.reserve();await h.started(o.id);
 const p=await h.lib.previewResolution(h.A,'123',o.id,'a'.repeat(64));
 const interrupted={execute:h.A.execute,async transaction(mode){
  const tx=await h.A.transaction(mode);let resolves=false;
  return {execute:async q=>{if((typeof q==='string'?q:q.sql).startsWith('INSERT INTO recovery_resolutions'))resolves=true;return tx.execute(q)},
   commit:async()=>{await tx.commit();if(resolves)throw Error('synthetic committed reply lost')},rollback:()=>tx.rollback(),close:()=>tx.close()};
 }};
 await assert.rejects(h.lib.confirmResolution(interrupted,'123',p.token),/commit_uncertain/);
 assert.equal((await h.lib.confirmResolution(h.B,'123',p.token)).replay,true);
 assert.equal(h.a.prepare("SELECT purchased_gems FROM users WHERE telegram_id='e-local-owner'").get().purchased_gems,1000);
 assert.equal(h.a.prepare("SELECT count(*) n FROM gem_transactions WHERE charge_id=?").get('multimedia:v1:'+o.id+':resolution').n,1);
});
