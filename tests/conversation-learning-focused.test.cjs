'use strict'

const assert=require('node:assert/strict')
const {test}=require('node:test')
const {unifiedFixture,migration}=require('./helpers/phase2-unified-fixture.cjs')
const {loader}=require('./helpers/narrative-memory-harness.cjs')

test('a later preference and its correction fence an older job under competing workers',async t=>{
 const h=await setup(t,'active')
 await h.post('Ahora prefiero café sin leche.')
 await h.post('Siempre pido café con leche.')
 let latest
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
  latest=await h.post('Ahora prefiero café sin leche.')
  assert.equal((await h.run(async()=>{throw Error('duplicate claim')})).processed,0)
 }finally{release()}
 await old
 const items=(await h.state()).memory.items.filter(item=>item.key==='likes:coffee:milk')
 assert.equal(items.length,1)
 assert.equal(items[0].text,'Ahora prefiero café sin leche.')
 assert.equal(items[0].source,latest.user_message_id)
 assert.equal(Number((await h.jobs())[0].promoted),0)
})

test('semantic selections are applied in canonical order and a later correction always wins',async t=>{
 const h=await setup(t,'active')
 const message='Siempre pido café con leche. Ahora siempre pido café sin leche.'
 await h.post(message)
 let quotes
 const outcome=await h.run(async spans=>{
  quotes=Array.from(spans,span=>span.quote)
  return [1,0]
 })
 assert.equal(outcome.processed,1)
 assert.deepEqual(quotes,[
  'Siempre pido café con leche.',
  'Ahora siempre pido café sin leche.',
 ])
 const items=(await h.state()).memory.items.filter(item=>item.key==='likes:coffee:milk')
 assert.equal(items.length,1)
 assert.equal(items[0].text,'Ahora siempre pido café sin leche.')
 assert.equal(items[0].source,1)
 assert.equal(items[0].confirmed,true)
 assert.deepEqual((await h.jobs()).map(row=>[row.status,Number(row.verified),Number(row.promoted)]),[['applied',2,2]])
})

test('exhausted semantic candidates are reported and can be safely requeued through revalidation',async t=>{
 const h=await setup(t,'active')
 await h.post('Siempre pido café con leche.')
 for(let attempt=0;attempt<4;attempt++){
  await h.db.execute("UPDATE conversation_learning_jobs SET next_at=0 WHERE status='pending'")
  const outcome=await h.run(async()=>{throw Error('synthetic auxiliary outage')})
  assert.equal(outcome.processed,1)
 }
 const exhausted=(await h.db.execute('SELECT operation_id,status,attempts FROM conversation_learning_jobs')).rows[0]
 assert.equal(exhausted.status,'exhausted')
 assert.equal(Number(exhausted.attempts),4)
 assert.equal(Number((await h.worker.conversationLearningHealth(h.db)).exhausted),1)
 assert.equal(await h.worker.requeueExhaustedConversationLearning(h.db,exhausted.operation_id),true)
 assert.equal((await h.jobs())[0].status,'pending')
 const applied=await h.run(async()=>[0])
 assert.equal(applied.processed,1)
 assert.equal((await h.jobs())[0].status,'applied')
 assert.equal((await h.state()).memory.items.some(item=>item.text==='Siempre pido café con leche.'),true)
 await h.post('Siempre pido té.')
 for(let attempt=0;attempt<4;attempt++){
  await h.db.execute("UPDATE conversation_learning_jobs SET next_at=0 WHERE status='pending'")
  await h.run(async()=>{throw Error('synthetic auxiliary outage')})
 }
 const stale=(await h.db.execute("SELECT operation_id FROM conversation_learning_jobs WHERE status='exhausted'")).rows[0]
 await h.change('enabled',{value:false})
 await h.change('enabled',{value:true})
 assert.deepEqual(await Promise.all([h.worker.requeueExhaustedConversationLearning(h.db,stale.operation_id),
  h.worker.requeueExhaustedConversationLearning(h.db,stale.operation_id)]),[true,false])
 let transmissions=0
 await h.run(async()=>{transmissions++;return [0]})
 assert.equal(transmissions,0)
 assert.equal((await h.jobs()).at(-1).status,'stale')
 assert.equal((await h.state()).memory.items.some(item=>item.text==='Siempre pido té.'),false)
})


async function setup(t,mode){
 const env=mode==='off'?{}:{CONVERSATION_SEMANTIC_LEARNING:mode}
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

test('R0-04: an absent D receipt does not block later valid evidence in off, compare and active modes',async t=>{
 const evidence='The telescope was a gift from my grandfather.'
 for(const mode of ['off','compare']){
  await t.test(mode,async t=>{
   const h=await setup(t,mode)
   const start=(await h.state()).cursor
   const oldEvidence='The telescope case came from a market.'
   let first
   for(let n=0;n<12;n++){
    const message=n===0?oldEvidence:n===5?evidence:`Neutral synthetic message ${n+1}.`
    const endpoint=h.routeFor({vip:true,realTransport:async(_url,init)=>{
     const payload=JSON.parse(init.body)
     const nonce=/<D:([^>]+)>/.exec(payload.messages[0].content)?.[1]
     if(n===5||n===6)assert.ok(nonce)
     const ops=n===5?[[0,evidence,'fact']]:n===6?[[1,oldEvidence,'fact']]:[]
     const appendix=n>=5&&nonce?'<D:'+nonce+'>'+JSON.stringify({v:3,seen:n===6?[0,1]:[0],ops}):''
     return Response.json({choices:[{message:{content:'Neutral synthetic reply.'+appendix},finish_reason:'stop'}]})
    }})
    const response=await endpoint.post({message})
    const body=await response.json()
    assert.equal(response.status,200,JSON.stringify(body))
    if(n===0)first=body
    if(n===5){
     const saved=await h.state()
     assert.equal(saved.memory.items.some(item=>item.text===evidence),true)
     assert.equal(saved.cursor,start,'the first pending receipt remains the durable recovery boundary')
    }
   }
   const saved=await h.state()
   assert.equal(saved.cursor,first.assistant_message_id)
   assert.deepEqual(Array.from(saved.memory.items.filter(item=>item.text===oldEvidence),item=>item.source),[first.user_message_id])
   assert.equal(saved.memory.items.filter(item=>item.text===evidence).length,1)
   const invalid=(await h.db.execute("SELECT COUNT(*) AS n FROM chat_operations WHERE json_extract(metadata_json,'$.learning.status')='invalid'")).rows[0].n
   assert.ok(Number(invalid)>=5)
  })
 }
 await t.test('active',async t=>{
  const h=await setup(t,'active')
  await h.post('Siempre pido té.')
  const failed=await h.run(async()=>{throw Error('synthetic auxiliary timeout')})
  assert.equal(failed.processed,1)
  await h.post('Siempre pido café con leche.')
  const later=await h.run(async spans=>{
   assert.equal(spans[0].quote,'Siempre pido café con leche.')
   return [0]
  })
  assert.equal(later.processed,1)
  assert.deepEqual((await h.jobs()).map(row=>row.status),['pending','applied'])
  assert.equal((await h.state()).memory.items.some(item=>item.text==='Siempre pido café con leche.'),true)
 })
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
