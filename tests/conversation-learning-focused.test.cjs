'use strict'

const assert=require('node:assert/strict')
const {test}=require('node:test')
const {unifiedFixture,migration}=require('./helpers/phase2-unified-fixture.cjs')
const {loader}=require('./helpers/narrative-memory-harness.cjs')

test('a later preference and its correction fence an older job under competing workers',async t=>{
 const h=await setup(t,'active')
 await h.post('Siempre pido café con leche.')
 let release
 const gate=new Promise(resolve=>{release=resolve})
 let claimed
 const started=new Promise(resolve=>{claimed=resolve})
 const old=h.run(async()=>{
  claimed()
  await gate
  return [0]
 })
 await started
 try{
  await h.post('Ahora prefiero café sin leche.')
  assert.equal((await h.run(async()=>{throw Error('duplicate claim')})).processed,0)
 }finally{release()}
 await old
 const items=(await h.state()).memory.items.filter(item=>item.key==='likes:coffee:milk')
 assert.equal(items.length,1)
 assert.equal(items[0].text,'Ahora prefiero café sin leche.')
 assert.equal(Number((await h.jobs())[0].promoted),0)
})


async function setup(t,mode){
 const env={CONVERSATION_SEMANTIC_LEARNING:mode}
 const h=await unifiedFixture(t,{env})
 await h.db.executeMultiple(migration('044_conversation_learning.sql'))
 await h.change('enabled',{value:true})
 const load=loader({env})
 const worker=load('lib/conversation-learning-jobs.ts')
 const lanes=load('lib/operational-recovery-lanes.ts')
 const jobs=async()=>(await h.db.execute('SELECT source_id,mode,status,verified,promoted,attempts FROM conversation_learning_jobs ORDER BY source_id')).rows
 const run=extract=>worker.runConversationLearning(h.db,extract,Date.now()+10000)
 return {...h,worker,lanes,jobs,run}
}

test('044 refuses missing projection, verifies its exact schema and stays disabled by default',async t=>{
 const h=await unifiedFixture(t,{withProjection:false})
 await assert.rejects(h.db.executeMultiple(migration('044_conversation_learning.sql')))
 try{await h.db.execute('ROLLBACK')}catch{}
 await h.installProjection()
 await h.db.executeMultiple(migration('044_conversation_learning.sql'))
 const active=loader({env:{CONVERSATION_SEMANTIC_LEARNING:'active'}})('lib/conversation-learning-jobs.ts')
 assert.equal(await active.conversationLearningMode(h.db),'active')
 assert.equal(await h.load('lib/conversation-learning-jobs.ts').conversationLearningMode(h.db),undefined)
 await h.db.execute('DROP INDEX conversation_learning_due')
 assert.equal(await active.conversationLearningMode(h.db),undefined)
})

test('comparison analyses an undecided source without changing memory or sending other turns',async t=>{
 const h=await setup(t,'compare')
 await h.post('Siempre pido café con leche.')
 await h.post('Me gusta el jazz.')
 await h.post('Tal vez siempre pido limonada.')
 await h.post('Mi contraseña es terrible.')
 let calls=0
 await h.run(async spans=>{
  calls++
  assert.equal(JSON.stringify(spans),JSON.stringify([{kind:'preference',quote:'Siempre pido café con leche.'}]))
  return [0]
 })
 assert.equal(calls,1)
 assert.deepEqual((await h.jobs()).map(row=>row.status),['compared'])
 const items=(await h.state()).memory.items
 assert.equal(items.some(item=>item.text.includes('leche')),false)
 assert.equal(items.some(item=>item.text.includes('jazz')),true)
 const health=await h.worker.conversationLearningHealth(h.db)
 assert.equal(Number(health.verified),1)
 assert.equal(Number(health.promoted),0)
 assert.equal(health.age_alert,false)
})

test('R0-04: failed auxiliary evidence does not block later valid canonical evidence or repeat the chat inference',async t=>{
 const h=await setup(t,'active')
 await h.post('I always order tea.',undefined,{vip:true})
 const later=await h.post('Siempre pido café con leche.',undefined,{vip:true})
 assert.equal(h.payloads.length,2)
 for(const call of h.payloads)assert.doesNotMatch(call.messages[0].content,/append compact D/)
 let calls=0
 const lane=h.lanes.recoveryLanes({learning:(db,deadline)=>h.worker.runConversationLearning(db,async spans=>{
  calls++
  if(spans[0].quote.startsWith('I always'))throw Error('synthetic auxiliary timeout')
  return [0]
 },deadline)}).find(item=>item.name==='conversation_learning')
 assert.equal(lane.afterCore,true)
 const outcome=await lane.run(h.db,'',Date.now()+10000)
 assert.equal(outcome.processed,2)
 assert.equal(calls,2)
 assert.deepEqual((await h.jobs()).map(row=>row.status),['pending','applied'])
 const saved=(await h.state()).memory.items.find(item=>item.text.includes('leche'))
 assert.equal(saved.confirmed,true)
 assert.equal(saved.source,later.assistant_message_id-1)
 assert.equal((await h.read()).state.items.find(item=>item.id===saved.id).source_excerpt,saved.text)
 assert.equal(h.payloads.length,2)
 await h.db.execute("UPDATE subscriptions SET status='cancelled' WHERE id=999")
 await h.post('¿Qué recuerdas de mi café?')
 assert.equal(h.payloads.length,3)
 assert.match(h.payloads[2].messages[0].content,/Siempre pido café con leche/)
 assert.equal((await h.run(async()=>{throw Error('duplicate inference')})).processed,0)
 await h.db.execute("UPDATE conversation_learning_jobs SET next_at=0 WHERE status='pending'")
 await h.run(async()=>[0])
 assert.deepEqual((await h.jobs()).map(row=>row.status),['applied','applied'])
})

test('revocation during extraction and invalid indices cannot write remembered data',async t=>{
 const h=await setup(t,'active')
 await h.post('Siempre pido limonada.')
 await h.run(async()=>[0,1])
 assert.deepEqual((await h.jobs()).map(row=>row.status),['rejected'])
 await h.post('Siempre pido chocolate.')
 await h.run(async()=>{
  await h.change('enabled',{value:false})
  await h.change('enabled',{value:true})
  return [0]
 })
 assert.deepEqual((await h.jobs()).map(row=>row.status),['rejected','stale'])
 assert.equal((await h.state()).memory.items.length,0)
})
