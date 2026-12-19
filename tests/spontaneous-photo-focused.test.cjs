'use strict'

const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {test}=require('node:test')
const {Worker}=require('node:worker_threads')
const {commercialTurnFixture}=require('./helpers/chat-commercial-turn-fixture.cjs')
const {migration,recoveryJobsSql}=require('./helpers/phase2-unified-fixture.cjs')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {moduleFor}=require('./helpers/commercial-opportunities-harness.cjs')
const {route}=require('./helpers/chat-operations-harness.cjs')

const user='u', text='Estamos en el jardín.', reply='Qué tranquilo está todo.'
const env={COMMERCIAL_SPONTANEOUS_PHOTOS_ENABLED:'true'}
const load=loader({env})
const window=()=>Math.floor(Date.now()/1000)+30
const {spontaneousPhotoScene}=load('lib/spontaneous-photo.ts')
const readPresentation=load('lib/chat-turn-presentation.ts').readCommercialPresentationText

async function setup(t,{stock=true,on=true,faceLevel=1}={}){
 const h=commercialTurnFixture(t,{canonical:true})
 for(const file of ['020_multimedia_operation_details.sql','029_narrative_memory.sql','030_commercial_context.sql','031_visual_context.sql']){
  h.native.exec(migration(file))
 }
 h.native.exec(recoveryJobsSql)
 for(const file of ['033_individual_learning.sql','034_relationship_context.sql','035_commercial_multimedia.sql','043_conversation_projection.sql']){
  h.native.exec(migration(file))
 }
 h.native.exec("DELETE FROM user_inventory WHERE user_id='u' AND item_type='photo_token'")
 if(stock){
  h.image(1)
  const tx=await h.db.transaction('write')
  const asset=await h.rights.resolveCanonicalPhoto(tx,1)
  const epoch=h.native.prepare('SELECT token FROM commercial_epoch').get().token
  await tx.execute({sql:"UPDATE photo_assets SET category='reusable',classification_reason='verified',metadata_json=? WHERE id=?",
   args:[JSON.stringify({scene:'garden',outfit:null,commercial_epoch:epoch,faceLevel}),asset.id]})
  await tx.execute('UPDATE generated_images SET max_level=1 WHERE id=1')
  await tx.commit()
 }
 const opportunities=moduleFor(h,{f:true,env:on?env:{}})
 const input=(op,extra={})=>({userId:user,character:h.character,level:1,messageId:op.assistant_message_id,sequence:20,
  text,contextText:'garden',eligible:true,lang:'es',privateReady:true,f:true,profile:'recurring_free',conversationStyle:'immersive',
  signal:{media:'photo',fit:'yes',v:2,scene:'garden',source:{turn:0,start:0,end:text.length}},spontaneousUntil:window(),...extra})
 const blocks=[]
 const prepare=(op,extra)=>opportunities.prepareCommercialOpportunity(h.db,input(op,{onBlocked:reason=>blocks.push(reason),...extra}))
 const body=async op=>h.chat.chatOperationResponse(h.db,await h.chat.getChatOperation(h.db,user,op.request_id),
  async({offer})=>(await opportunities.activeCommercialState(h.db,user,1,h.character,offer.id)).commercial_offer?.id===offer.id)
 const count=(table)=>h.native.prepare('SELECT COUNT(*) AS n FROM '+table).get().n
 function compete(op){
  return new Promise((resolve,reject)=>{
   const source=`const {parentPort,workerData}=require('node:worker_threads')
   const h=require(workerData.rights).modules(workerData.file)
   const op=require(workerData.commercial).moduleFor(h,{f:true,env:workerData.env})
   op.prepareCommercialOpportunity(h.db,workerData.input).then(result=>parentPort.postMessage(result.opportunity?.id??null)).catch(error=>{
     parentPort.postMessage({error:error.message})
   })`
   const worker=new Worker(source,{eval:true,workerData:{rights:require.resolve('./helpers/photo-rights-harness.cjs'),
    commercial:require.resolve('./helpers/commercial-opportunities-harness.cjs'),file:h.file,env,input:input(op)}})
   worker.once('error',reject)
   worker.once('message',value=>typeof value==='object'&&value?.error?reject(Error(value.error)):resolve(value))
  })
 }
 return {...h,opportunities,prepare,body,count,blocks,compete}
}

test('spontaneous context needs a supported present arrival and no contradictory response',()=>{
 assert.equal(spontaneousPhotoScene(text,reply),'garden')
 assert.equal(spontaneousPhotoScene('We just arrived at the beach.','The air is still.'),'sunset_beach')
 for(const [user,assistant] of [
  ['Ayer estábamos en el jardín.',reply],['Shall we go to the garden?',reply],
  ['Estamos en el jardín. No quiero fotos.',reply],[text,'We are in the bedroom.'],
  [text,'Aquí tienes una foto.'],
 ])assert.equal(spontaneousPhotoScene(user,assistant),null,user+' / '+assistant)
})

test('R0-11: spontaneous reservation and copy publish once or both disappear when expired, revoked, or superseded',async t=>{
 const h=await setup(t)
 const expired=await h.publish(randomUUID(),text,reply)
 assert.equal((await h.prepare(expired,{spontaneousUntil:window()-60})).opportunity,undefined)
 const older=await h.publish(randomUUID(),text,reply)
 const current=await h.publish(randomUUID(),text,reply)
 assert.equal((await h.prepare(older)).opportunity,undefined)
 h.native.exec("INSERT OR IGNORE INTO commercial_controls(user_id,character_id,blocked) VALUES('u',1,1)")
 assert.equal((await h.prepare(current)).opportunity,undefined)
 h.native.exec("UPDATE commercial_controls SET blocked=0 WHERE user_id='u'")
 assert.equal(h.count('commercial_opportunities'),0)
 assert.equal(h.native.prepare('SELECT count(*) AS n FROM chat_turn_presentations WHERE commercial_json IS NOT NULL').get().n,0)
 await h.chat.chatPresentation(h.db,older,JSON.parse(older.result_json))
 const debitCount=h.count('gem_transactions')
 const competing=await Promise.all([h.compete(current),h.compete(current)])
 assert.ok(competing[0]);assert.equal(competing[1],competing[0])
 const first=await h.prepare(current)
 assert.ok(first.opportunity,JSON.stringify(h.blocks))
 assert.equal(first.opportunity.mode,'pool')
 assert.equal((await h.prepare(current)).opportunity.id,first.opportunity.id)
 assert.equal(h.count('commercial_opportunities'),1)
 assert.equal(h.count('gem_transactions'),debitCount)
 const stored=await h.chat.chatPresentation(h.db,current,JSON.parse(current.result_json))
 let visible=await h.body(stored)
 assert.equal(visible.response,reply)
 assert.equal(visible.commercial_offer.id,first.opportunity.id)
 assert.equal(visible.commercial_presentation_text,first.opportunity.invitation)
 h.native.exec("UPDATE commercial_opportunities SET expires_at=unixepoch()-1")
 visible=await h.body(stored)
 assert.equal(visible.response,reply)
 assert.equal(visible.commercial_offer,undefined)
 assert.equal(visible.commercial_presentation_text,undefined)
 assert.equal((await readPresentation(h.db,user,1,[current.assistant_message_id])).size,0)
 assert.equal(h.native.prepare("SELECT bonus_gems FROM users WHERE telegram_id='u'").get().bonus_gems,17)
 const closed=await h.publish(randomUUID(),text,reply)
 await h.chat.recoverChatPresentation(h.db,closed,true)
 assert.equal((await h.prepare(closed)).opportunity,undefined)
 assert.equal(h.count('commercial_opportunities'),1)
})

test('spontaneous mode starts off and missing stock never turns into a generation proposal',async t=>{
 for(const config of [{on:false},{stock:false}]){
  const h=await setup(t,config)
  const op=await h.publish(randomUUID(),text,reply)
  assert.equal((await h.prepare(op)).opportunity,undefined)
  assert.equal(h.count('commercial_opportunities'),0)
  assert.equal(h.count('image_generations'),0)
 }
})

test('the integrated HTTP route publishes one photo separately, learns from the canonical source, and replays once',async t=>{
 const h=await setup(t,{faceLevel:3})
 h.native.exec("UPDATE users SET created_at=datetime('now','-30 days');")
 for(let n=0;n<15;n++)h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'user','Hola.')").run()
 h.native.exec(migration('044_conversation_learning.sql'))
 const activeEnv={...env,CONVERSATION_SEMANTIC_LEARNING:'active'}
 const active=loader({env:activeEnv})
 const memory=active('lib/narrative-memory.ts')
 const initial=await memory.createMemory(h.db,user,1)
 await memory.mutateMemory(h.db,initial,{type:'enabled',value:true})
 const context=load('lib/commercial-context.ts')
 const message=text+' Siempre pido té.'
 let calls=0
 const endpoint=route(h.db,{launch:true,owner:user,env:activeEnv,opportunities:h.opportunities,profile:'recurring_free',
  commercialEvents:{commercialPhotoStorageReady:async()=>true},
  fContext:{...context,COMMERCIAL_INTELLIGENCE_ENABLED:true},
  realTransport:async(_url,init)=>{
   calls++
   const payload=JSON.parse(init.body)
   assert.doesNotMatch(payload.messages[0].content,/<F:/)
   return Response.json({choices:[{message:{content:reply},finish_reason:'stop'}]})
  }})
 const request_id=randomUUID()
 const response=await endpoint.post({request_id,message})
 const body=await response.json()
 assert.equal(response.status,200,JSON.stringify(body))
 assert.equal(body.response,reply)
 assert.equal(body.commercial_offer?.mode,'pool',JSON.stringify(body))
 assert.match(body.commercial_presentation_text,/foto/i)
 const learning=active('lib/conversation-learning-jobs.ts')
 const drained=await learning.runConversationLearning(h.db,async candidates=>{
  assert.equal(candidates[0].quote,'Siempre pido té.')
  return [0]
 },Date.now()+10000)
 assert.equal(drained.processed,1)
 const remembered=(await memory.readMemory(h.db,user,1)).memory.items.find(item=>item.text==='Siempre pido té.')
 assert.equal(remembered.source,body.user_message_id)
 assert.equal(remembered.confirmed,true)
 const replay=await (await endpoint.post({request_id,message})).json()
 assert.equal(replay.commercial_offer?.id,body.commercial_offer.id)
 assert.equal(h.count('commercial_opportunities'),1)
 assert.equal(h.count('gem_transactions'),1)
 assert.equal(calls,1)
})
