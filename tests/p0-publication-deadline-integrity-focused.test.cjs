'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {randomUUID,createHash}=require('node:crypto')
const {fixture,loader}=require('./helpers/phase2-integrated-fixture.cjs')
const {fixture:imageFixture}=require('./helpers/image-operation-adapter-fixture.cjs')

const audioKey=id=>'private-audio/v1/operations/'+id+'.wav'
const audioBytes=Buffer.from('RIFF0000WAVEisolated-review-test')
test('audio deadline expiring inside publication rolls back the message, refunds exactly once and replays the resolution',async t=>{
 const h=fixture(t),owner='e-local-owner',requestId=randomUUID()
 h.a.prepare('UPDATE users SET gems=1000,purchased_gems=1000 WHERE telegram_id=?').run(owner)
 const load=loader({env:{AUDIO_LEGACY_OPERATIONS_ENABLED:'true',MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true'},'./audio-r2':{privateAudioStorageReady:()=>false},'./ai':{assertDurableAudioProvidersReady(){}}})
 const audio=load('lib/audio-legacy-operations.ts')
 let now=Date.now()
 t.mock.method(Date,'now',()=>now)
 const deadlineAt=now+45_000
 let publishedAfterDeadline=false,phrases=0,ttsCalls=0
 const dependencies={
  db:h.A,ready:()=>true,settleFailures:true,deadlineAt,
  async prepare(_tx,s){return {audioSnapshot:{messages:[{role:'user',content:'Synthetic context.'}],prompt:'Synthetic prompt',level:s.level,lang:'en',gender:s.character.gender},providerConfig:{version:3},storageNamespace:'test/audio'}},
  async generatePhrase(){phrases++;return {text:'A complete spoken sentence.',emotion:'neutral',exaggeration:0.5}},
  async tts(){ttsCalls++;return audioBytes.toString('base64')},
  async store(id,_data,_plan,prepare){const key=audioKey(id);await prepare({key,sha256:createHash('sha256').update(audioBytes).digest('hex'),bytes:audioBytes.length,namespace:'test/audio'});return {key}},
  async recover(){assert.fail('unexpected recovery')},
  async publish(tx,{operation,detail},before){
   now=deadlineAt+1
   const mid=Number((await tx.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES(?,?,'assistant',?) RETURNING id",args:[owner,1,detail.phrase_text]})).rows[0].id)
   await before({message_id:mid,audio_url:'/api/audio-operations/content?operation_id='+operation.id})
   await h.ops.publishOperation(tx,{operationId:operation.id,audio:{audioMessageId:mid,audioR2Key:operation.audio_r2_key}})
   publishedAfterDeadline=Date.now()>deadlineAt
  },
 }
 const input={owner,characterId:1,requestId,fingerprint:'audit-publication-deadline'}
 const historyBefore=h.a.prepare('SELECT count(*) n FROM conversation_history').get().n
 const result=await audio.handleLegacyAudioOperation(input,dependencies)
 const operation=h.a.prepare('SELECT status,refunded,published_at FROM inventory_operation_results').get()
 const receipts=h.a.prepare('SELECT count(*) n FROM recovery_resolutions').get().n
 const balance=h.a.prepare('SELECT purchased_gems FROM users WHERE telegram_id=?').get(owner).purchased_gems
 const history=h.a.prepare('SELECT count(*) n FROM conversation_history').get().n
 const ledger=h.a.prepare('SELECT amount FROM gem_transactions ORDER BY id').all().map(row=>row.amount)
 assert.equal(result.status,409);assert.equal(result.body.error,'operation_failed');assert.equal(result.body.status,'resolved');assert.equal(result.body.refunded,true)
 assert.equal(publishedAfterDeadline,false)
 assert.equal(operation.published_at,null);assert.equal(operation.refunded,0)
 assert.equal(receipts,1);assert.equal(balance,1000);assert.equal(history,historyBefore);assert.deepEqual(ledger,[-10,10])
 const retry=await audio.handleLegacyAudioOperation(input,dependencies)
 assert.equal(retry.status,409);assert.equal(retry.body.error,'operation_failed');assert.equal(retry.body.status,'resolved');assert.equal(retry.body.refunded,true)
 assert.equal(phrases,1);assert.equal(ttsCalls,1)
 assert.equal(h.a.prepare('SELECT count(*) n FROM recovery_resolutions').get().n,1)
 assert.equal(h.a.prepare('SELECT count(*) n FROM conversation_history').get().n,historyBefore)
 assert.equal(h.a.prepare('SELECT purchased_gems FROM users WHERE telegram_id=?').get(owner).purchased_gems,1000)
})

test('image interruption at the final publication update rolls back, refunds once, blocks replay publication and allows a fresh paid operation',async t=>{
 const {DatabaseSync}=require('node:sqlite')
 const h=imageFixture(t)
 h.native.exec('CREATE TABLE IF NOT EXISTS crypto_invoices(reference TEXT,consuming_payment_id INTEGER);CREATE TABLE IF NOT EXISTS gift_events(id INTEGER PRIMARY KEY,photo_status TEXT);CREATE TABLE IF NOT EXISTS vip_ton_intents(reference TEXT,wallet_dispatched INTEGER DEFAULT 0)')
 h.native.exec(require('node:fs').readFileSync(require('node:path').join(__dirname,'..','migrations','032_operational_recovery.sql'),'utf8').replaceAll('abs(-9223372036854775808)','1'))
 // Establish paid admission with the normal first-free policy already consumed by the fixture state.
 h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'prior','fixture',1)")
 const historyBefore=h.native.prepare('SELECT count(*) n FROM conversation_history').get().n
 const i=h.input()
 const controller=new AbortController()
 i.signal=controller.signal;i.deadlineAt=Date.now()+60_000
 let expired=false
 const originalPrepare=DatabaseSync.prototype.prepare
 let armed=true
 DatabaseSync.prototype.prepare=function(sql){
  const statement=originalPrepare.call(this,sql)
  if(!armed||!/INSERT\s+INTO\s+conversation_history\b/i.test(sql))return statement
  return new Proxy(statement,{get(target,property){
   const value=Reflect.get(target,property,target)
   return typeof value==='function'?(...args)=>{expired=true;controller.abort();return value.apply(target,args)}:value
  }})
 }
 t.after(()=>{DatabaseSync.prototype.prepare=originalPrepare})
 const result=await h.api.dispatchProtectedImage(i)
 const operation=h.native.prepare('SELECT status,refunded,published_at,image_id,message_id FROM inventory_operation_results ORDER BY id DESC LIMIT 1').get()
 assert.equal(result.status,409,JSON.stringify({result,calls:h.calls,operation}))
 assert.equal(result.body.error,'operation_failed',JSON.stringify({result,operation,detail:h.native.prepare('SELECT * FROM multimedia_operation_details ORDER BY operation_id DESC LIMIT 1').get(),receipts:h.native.prepare('SELECT * FROM recovery_resolutions').all(),ledger:h.native.prepare('SELECT * FROM gem_transactions').all(),calls:h.calls}));assert.equal(result.body.status,'resolved');assert.equal(result.body.refunded,true)
 assert.equal(expired,true)
 assert.equal(operation.published_at,null);assert.equal(operation.image_id,null);assert.equal(operation.message_id,null)
 assert.equal(h.native.prepare('SELECT count(*) n FROM conversation_history').get().n,historyBefore)
 assert.equal(h.native.prepare('SELECT count(*) n FROM recovery_resolutions').get().n,1)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
 assert.deepEqual(h.native.prepare('SELECT amount FROM gem_transactions ORDER BY id').all().map(row=>row.amount),[-15,15])
 assert.equal(h.calls.generate,1);assert.equal(h.calls.store,1)
 const replay=await h.api.reconcileProtectedImage(i)
 assert.equal(replay.status,409);assert.equal(replay.body.error,'operation_failed');assert.equal(replay.body.status,'resolved')
 assert.equal(h.calls.generate,1);assert.equal(h.native.prepare('SELECT count(*) n FROM conversation_history').get().n,historyBefore)
 const fresh=await h.api.dispatchProtectedImage(h.input())
 assert.equal(fresh.status,200,JSON.stringify({fresh,calls:h.calls}))
 assert.equal(fresh.body.cost,15)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,85)
 assert.equal(h.native.prepare('SELECT count(*) n FROM conversation_history').get().n,historyBefore+1)
 assert.equal(h.calls.generate,2)
})

test('concurrent image requests with one identity produce one paid message and replay it without another debit',async t=>{
 const h=imageFixture(t)
 h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'prior','fixture',1)")
 const before=h.native.prepare('SELECT count(*) n FROM conversation_history').get().n
 const i=h.input()
 const [a,b]=await Promise.all([h.api.dispatchProtectedImage(i),h.api.dispatchProtectedImage(i)])
 assert.equal(h.calls.generate,1,JSON.stringify({a,b,calls:h.calls}))
 assert.equal(h.native.prepare('SELECT count(*) n FROM conversation_history').get().n,before+1)
 assert.deepEqual(h.native.prepare('SELECT amount FROM gem_transactions ORDER BY id').all().map(row=>row.amount),[-15])
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,85)
 const replay=await h.api.dispatchProtectedImage(i)
 assert.equal(replay.status,200);assert.equal(h.calls.generate,1)
 assert.equal(h.native.prepare('SELECT count(*) n FROM conversation_history').get().n,before+1)
 assert.deepEqual(h.native.prepare('SELECT amount FROM gem_transactions ORDER BY id').all().map(row=>row.amount),[-15])
})
