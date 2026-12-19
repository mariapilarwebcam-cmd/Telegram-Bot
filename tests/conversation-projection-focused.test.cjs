'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {test} = require('node:test')
const crypto = require('node:crypto')
const {setup,OWNER,root} = require('./helpers/chat-operations-harness.cjs')
const {loader} = require('./helpers/narrative-memory-harness.cjs')

process.env.TEMP=path.join(root,'.local-test-tmp')
process.env.TMP=process.env.TEMP

async function fixture(t){
  const h=await setup(t,{bonus:40,launch:true})
  for(const suffix of ['001_vip_payment_records','009_stars_payment_inbox','010_stars_invoice_snapshots',
    '017_crypto_invoice_snapshots','029_narrative_memory','042_chat_turn_presentation']){
    await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations',suffix+'.sql'),'utf8'))
  }
  await h.db.executeMultiple(`CREATE TABLE IF NOT EXISTS recovery_jobs(
    name TEXT PRIMARY KEY NOT NULL CHECK(length(name) BETWEEN 1 AND 40),cursor TEXT NOT NULL DEFAULT '',
    next_at INTEGER NOT NULL DEFAULT 0 CHECK(next_at>=0),lease_token TEXT,lease_until INTEGER NOT NULL DEFAULT 0,
    fence INTEGER NOT NULL DEFAULT 0 CHECK(fence>=0),failures INTEGER NOT NULL DEFAULT 0 CHECK(failures>=0),
    last_started INTEGER,last_finished INTEGER,last_code TEXT,
    metrics_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metrics_json)));`)
  await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations/043_conversation_projection.sql'),'utf8'))
  await h.db.execute('ALTER TABLE users ADD COLUMN created_at TEXT')
  await h.db.execute("UPDATE users SET created_at=datetime('now','-30 days'),language='es'")
  const load=loader({
    '@/lib/turso':{db:h.db},
    '@/lib/private-route':require('./helpers/private-route-fixture.cjs'),
  })
  const memory=load('lib/narrative-memory.ts')
  const projection=load('lib/conversation-projection.ts')
  const visual=load('lib/visual-context-state.ts')
  const api=load('app/api/narrative-memory/route.ts')
  const url='https://local.invalid/api/narrative-memory?character_id=1'
  const headers={'x-telegram-id-validated':OWNER}
  const state=()=>memory.readMemory(h.db,OWNER,1)
  const read=async()=>await (await api.GET(new Request(url,{headers}))).json()
  const change=async(type,values={})=>{
    const previous=await state()
    const result=await api.PUT(new Request(url,{method:'PUT',headers,body:JSON.stringify({
      character_id:1,epoch:previous?.epoch,revision:previous?.revision??null,type,...values,
    })}))
    assert.equal(result.status,200,JSON.stringify(await result.clone().json()))
    return state()
  }
  let response='Te escucho.'
  const payloads=[]
  const route=h.route({realTransport:async(_url,init)=>{
    payloads.push(JSON.parse(init.body))
    return Response.json({choices:[{message:{content:response},finish_reason:'stop'}]})
  }})
  const post=async (message,reply)=>{
    if(reply)response=reply
    const result=await route.post({message})
    const body=await result.json()
    assert.equal(result.status,200,JSON.stringify(body))
    return body
  }
  const view=async()=>projection.readConversationProjection(h.db,await state())
  return {...h, memory,projection,visual,state,read,change,post,view,payloads}
}

test('recurring free opt-in learns and replaces preferences and supplies manual sources in the next prompt',async t=>{
 const h=await fixture(t)
 const initial=await h.read()
 assert.equal(initial.basic,true)
 assert.equal(initial.eligible,false)
 assert.equal(initial.state,null)
 await h.post('Me gusta el café con azúcar.')
 assert.equal(await h.state(),null)

 await h.change('enabled',{value:true})
 const first=await h.post('Me gusta el café con azúcar.')
 assert.equal((await h.state()).memory.items[0].source,first.user_message_id)
 await h.post('Ahora prefiero el café sin azúcar.')
 const active=(await h.state()).memory.items
 assert.deepEqual(Array.from(active,fact=>fact.text),['Ahora prefiero el café sin azúcar.'])
 await h.change('add',{text:'Me gusta el jazz.'})
 await h.post('¿Qué recuerdas sobre el café y el jazz?')
 const last=h.payloads.at(-1).messages[0].content
 assert.match(last,/Ahora prefiero el café sin azúcar/)
 assert.match(last,/Me gusta el jazz/)
 assert.doesNotMatch(last,/Me gusta el café con azúcar/)
 assert.equal((await h.read()).state.items.find(fact=>fact.text.includes('jazz')).source,0)
 await h.change('forget',{id:active[0].id})
 await h.post('¿Qué recuerdas sobre el café?')
 assert.doesNotMatch(h.payloads.at(-1).messages[0].content,/café sin azúcar/)
})

test('scene survives reopen and feedback eviction, pairs with visual state, and photo location stays separate',async t=>{
 const h=await fixture(t)
 await h.change('enabled',{value:true})
 const first=await h.post('Ahora estamos en la biblioteca.','Te escucho sin prisa.')
 assert.equal((await h.view()).scene.location,'la biblioteca')
 const {fields}=await h.visual.loadVisualPresentation(h.db,OWNER,1,1,'female')
 assert.equal(fields.scene,'library with bookshelves')
 const photoContext=loader()('lib/turbo-visual-context.ts')
 const photo=await photoContext.loadTurboVisualContext(h.db,OWNER,1,1,'Quiero una foto en la playa.')
 assert.equal(photo.semanticFields.scene,fields.scene)
 assert.deepEqual(Object.keys(photo.semanticFields),['scene'])
 // Match the existing disposable 033 fixture prerequisite without starting recovery jobs.
 await h.db.execute('CREATE TABLE IF NOT EXISTS recovery_jobs(name TEXT PRIMARY KEY)')
 await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations/033_individual_learning.sql'),'utf8'))
 const feedback=loader()('lib/narrative-feedback.ts')
 await feedback.recordIndividualFeedback(h.db,OWNER,first.assistant_message_id,1,0,'recurring_free')
 for(let index=0;index<8;index++){
   const next=await h.post('Cuéntame más '+index+'.')
   await feedback.recordIndividualFeedback(h.db,OWNER,next.assistant_message_id,1,0,'recurring_free')
 }
 assert.equal((await h.state()).memory.feedbackFloor,first.assistant_message_id)
 assert.equal((await h.view()).scene.location,'la biblioteca')
 await h.post('Quiero una foto en la playa.')
 assert.equal((await h.view()).scene.location,'la biblioteca')
 assert.equal((await h.visual.loadVisualPresentation(h.db,OWNER,1,1,'female')).fields.scene,fields.scene)
 await h.post('Ahora estamos en el parque.')
 assert.equal((await h.view()).scene.location,'el parque')
 await h.change('pause',{value:true})
 assert.equal((await h.view()).scene.location,undefined)
 assert.equal((await h.visual.loadVisualPresentation(h.db,OWNER,1,1,'female')).fields.scene,undefined)
 await h.change('pause',{value:false})
 assert.equal((await h.view()).scene.location,undefined)
})

test('accepted proposals can be recalled, completed or cancelled with current evidence',async t=>{
 const h=await fixture(t)
 await h.change('enabled',{value:true})
 await h.post('¿Qué podríamos hacer?','Podemos ir al parque.')
 assert.equal((await h.view()).plan.status,'proposed')
 await h.post('De acuerdo.','Bien.')
 assert.equal((await h.view()).plan.status,'agreed')
 await h.post('Ya cumplimos el acuerdo.','Eso hicimos.')
 assert.equal((await h.view()).plan.status,'fulfilled')
 await h.post('¿Y luego?','Podemos ir al museo.')
 await h.post('Cancela ese plan.','Vale.')
 assert.equal((await h.view()).plan.status,'cancelled')
 await h.post('¿Qué plan quedó?','Te escucho.')
 assert.match(h.payloads.at(-1).messages[0].content,/Status: cancelled/)
})

test('publication order and consent generation fence delayed and duplicated writes',async t=>{
 const h=await fixture(t)
 const state=await h.change('enabled',{value:true})
 const metadata=epoch=>({narrative_epoch:epoch,conversation_projection:{advanced:false},resource_policy:{profile:'recurring_free'}})
 const prepare=async (message,epoch)=>{
  const reserved=await h.reserve({message,validateNew:async()=>({projectionEpoch:epoch})})
  assert.equal(await h.chat.beginChatProvider(h.db,reserved.operation),true)
  await h.chat.storeChatResponse(h.db,reserved.operation,'Claro.',metadata(epoch))
  return reserved.operation
 }
 const earlier=await prepare('Ahora estamos en la biblioteca.',state.epoch)
 const later=await prepare('Ahora estamos en el parque.',state.epoch)
 const newer=await h.chat.publishChat(h.db,later,5)
 await h.chat.publishChat(h.db,earlier,5)
 await h.chat.publishChat(h.db,later,5)
 assert.equal((await h.view()).sourceId,newer.assistant_message_id)
 assert.equal((await h.view()).scene.location,'el parque')

 const pending=await prepare('Ahora estamos en la playa.',state.epoch)
 await h.change('enabled',{value:false})
 await h.change('enabled',{value:true})
 await h.chat.publishChat(h.db,pending,5)
 assert.equal((await h.view()).sourceId,0)
 assert.equal((await h.view()).scene.location,undefined)
})

test('a projection write failure never blocks canonical publication and the durable job retries with the original debit',async t=>{
 const h=await fixture(t)
 const {epoch}=await h.change('enabled',{value:true})
 const reserved=await h.reserve({message:'Ahora estamos en la biblioteca.',validateNew:async()=>({projectionEpoch:epoch})})
 assert.equal(await h.chat.beginChatProvider(h.db,reserved.operation),true)
 await h.chat.storeChatResponse(h.db,reserved.operation,'Te escucho.',{
  narrative_epoch:epoch,conversation_projection:{advanced:false},resource_policy:{profile:'recurring_free'},
 })
 await h.db.executeMultiple("CREATE TRIGGER synthetic_projection_failure BEFORE UPDATE OF conversation_json ON narrative_memories WHEN NEW.conversation_json IS NOT NULL BEGIN SELECT RAISE(ABORT,'synthetic_projection_failure'); END;")
 const published=await h.chat.publishChat(h.db,reserved.operation,5)
 assert.equal(published.status,'published')
 assert.equal((await h.db.execute('SELECT COUNT(*) AS count FROM conversation_history')).rows[0].count,2)
 assert.equal((await h.db.execute("SELECT COUNT(*) AS count FROM gem_transactions WHERE transaction_type='message'")).rows[0].count,1)
 assert.equal((await h.db.execute("SELECT COUNT(*) AS count FROM recovery_jobs WHERE name LIKE 'cu_%' AND failures>=1")).rows[0].count,1)
 assert.equal((await h.view()).scene.location,undefined)
 await h.db.execute('DROP TRIGGER synthetic_projection_failure')
 assert.equal(await h.chat.processPendingConversationUpdate(h.db,published.id,true),'applied')
 assert.equal((await h.view()).scene.location,'la biblioteca')
 assert.equal((await h.db.execute("SELECT COUNT(*) AS count FROM recovery_jobs WHERE name LIKE 'cu_%'")).rows[0].count,0)
 assert.equal((await h.db.execute("SELECT COUNT(*) AS count FROM gem_transactions WHERE transaction_type='message'")).rows[0].count,1)
})

test('basic consent stays valid after the last acquired unit, while the model appendix still requires advanced funding',async t=>{
 const h=await fixture(t)
 await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations/038_acquired_message_entitlements.sql'),'utf8'))
 await loader()('lib/acquired-messages.ts').creditAcquiredMessages(h.db,OWNER,1)
 const {epoch}=await h.change('enabled',{value:true})
 const request=()=>'m1_'+epoch+'_'+crypto.randomUUID()
 const funded=await h.route({realTransport:async(_url,init)=>{
  h.payloads.push(JSON.parse(init.body))
  return Response.json({choices:[{message:{content:'Te escucho.'},finish_reason:'stop'}]})
 }}).post({request_id:request(),message:'Me gusta el jazz.'})
 assert.equal(funded.status,200)
 assert.equal((await h.db.execute('SELECT units FROM acquired_message_debits')).rows[0].units,1)
 assert.equal((await h.read()).eligible,false)
 assert.equal((await h.read()).generation,epoch)
 const paidBody=await funded.json()
 const receipt=async id=>JSON.parse((await h.db.execute({sql:'SELECT metadata_json FROM chat_operations WHERE id=?',args:[id]})).rows[0].metadata_json).learning
 assert.equal((await receipt(paidBody.operation_id)).status,'invalid')
 const basicBody=await h.post('¿Qué recuerdas del jazz?','Te escucho.')
 assert.match(h.payloads.at(-1).messages[0].content,/Me gusta el jazz/)
 assert.equal(await receipt(basicBody.operation_id),undefined)
 assert.equal((await h.db.execute('SELECT COUNT(*) AS count FROM acquired_message_debits')).rows[0].count,1)
})

test('the recurring-free context budget keeps complete pairs and always includes the latest pair',()=>{
 const context=loader()('lib/chat-resource-policy.ts')
 const turns=Array.from({length:12},(_,i)=>({role:i%2===0?'user':'assistant',content:'x'.repeat(60)}))
 const selected=context.selectRecentContext(turns,'recurring_free',true)
 assert.equal(selected.length,8)
 assert.deepEqual(Array.from(selected,turn=>turn.role),['user','assistant','user','assistant','user','assistant','user','assistant'])
 const oversized=turns.concat({role:'user',content:'x'.repeat(700)},{role:'assistant',content:'x'.repeat(220)})
 assert.equal(context.selectRecentContext(oversized,'recurring_free',true).length,2)
})

test('level five alone does not direct intimacy and a refusal still governs a corroborated bond',async t=>{
 const h=await fixture(t)
 await h.change('enabled',{value:true})
 await h.db.execute({sql:`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<89)
     INSERT INTO conversation_history(telegram_id,character_id,role,content,created_at)
     SELECT ?,1,'user','Hola.','2025-01-01 00:00:00' FROM n`,args:[OWNER]})
 const high=await h.post('Hola.','Fuimos al parque.')
 assert.equal(high.level,5)
 assert.doesNotMatch(h.payloads.at(-1).messages[0].content,/Vínculo profundo|Avance en la etapa|Matiz para esta etapa/)
 await h.post('Sí, pasó.','Vimos una película.')
 await h.post('Sí, pasó.','Cocinamos pasta.')
 await h.post('Sí, pasó.','Te escucho.')
 const bond=await h.projection.corroboratedFamiliarity(h.db,await h.state())
 assert.equal(bond.shared,3)
 assert.equal(bond.familiarity,3)
 await h.post('No quiero más fotos.')
 const prompt=h.payloads.at(-1).messages[0].content
 assert.match(prompt,/A refusal or limit always governs/)
 assert.match(prompt,/Atiende el límite o despedida sin añadir otra propuesta/)
 assert.doesNotMatch(prompt,/Vínculo profundo|Avance en la etapa|Matiz para esta etapa/)
})
