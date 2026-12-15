'use strict'
const assert=require('node:assert/strict')
const {test}=require('node:test')
const {randomUUID}=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {setup,core,OWNER}=require('./helpers/chat-operations-harness.cjs')
const load=loader()
const context=load('lib/chat-mode-context.ts')

test('041 preserves history and old writers, proves openings, and rejects reclassification',async t=>{
 const h=await setup(t,{style:'natural'})
 const file=suffix=>fs.readFileSync(path.join(__dirname,'../migrations/041_chat_opening_provenance'+suffix+'.sql'),'utf8')
 const add=()=>h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('"+OWNER+"',1,'assistant','Archived')")
 await add()
 assert.equal((await h.db.execute(file('.preflight'))).rows[0].ready_041,1)
 assert.equal((await context.getModeChatHistory(h.db,OWNER,1,'natural',10)).length,0)
 await h.db.executeMultiple(file(''))
 assert.equal((await h.db.execute(file('.verify'))).rows[0].verified_041,1)
 await add()
 await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content,chat_opening_style) VALUES('"+OWNER+"',1,'assistant','Phone opening','natural')")
 await assert.rejects(h.db.execute("UPDATE conversation_history SET chat_opening_style='immersive' WHERE id=3"))
 await assert.rejects(h.db.execute("UPDATE conversation_history SET chat_opening_style='natural' WHERE id=1"))
 const phone=await context.getModeChatHistory(h.db,OWNER,1,'natural',10)
 assert.deepEqual(phone.map(x=>x.id),[3])
 assert.equal((await context.getModeChatHistory(h.db,OWNER,1,'immersive',10)).length,0)
 assert.equal((await context.readChatMessageStyles(h.db,OWNER,1,[1,2,3])).get(3),'natural')
 assert.equal((await context.readChatMessageStyles(h.db,'other',1,[3])).size,0)
 assert.equal((await h.db.execute("SELECT count(*) AS n FROM conversation_history WHERE chat_opening_style IS NULL")).rows[0].n,2)
})

test('immersive resumes its persisted turns and replays the casual archive without mixing either history',async t=>{
 const h=await setup(t,{style:'immersive',bonus:12,launch:true})
 await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('"+OWNER+"',1,'assistant','ARCHIVE_ONLY')")
 const r=h.route({realPrompts:true,narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},
  provider:async()=>'*Se sienta junto a la ventana.* Hola.'})
 const send=async(message,request_id=randomUUID())=>{
  const res=await r.post({message,request_id}),body=await res.json()
  assert.equal(res.status,200,JSON.stringify(body))
  return body
 }
 const first=await send('IMMERSIVE_ONLY')
 assert.equal(first.conversation_style,'immersive')
 await h.db.execute("UPDATE users SET conversation_style='natural'")
 const id=randomUUID(),legacy=core()
 const {operation}=await legacy.reserveChat(h.db,{
  owner:OWNER,requestId:id,characterId:1,message:'PHONE_ONLY',penalty:0,isVip:false,vipLimit:200,hookGrant:5,
 })
 assert.equal(operation.conversation_style,'natural')
 await legacy.beginChatProvider(h.db,operation)
 const bubbles=['Si.','Te escribo luego.']
 await legacy.storeChatResponse(h.db,operation,bubbles.join('\n\n'),{display_bubbles:bubbles,display_bubbles_final:true})
 await r.post({message:'PHONE_ONLY',request_id:id})
 const published=await h.chat.getChatOperation(h.db,OWNER,id)
 await h.chat.recoverChatPresentation(h.db,published,true)
 const phone=await send('PHONE_ONLY',id)
 assert.deepEqual(phone.display_bubbles,bubbles)
 assert.deepEqual(await send('PHONE_ONLY',id),phone)
 assert.equal(r.counts.provider,1)
 await send('IMMERSIVE_RESUME')
 const immersive=await context.getModeChatHistory(h.db,OWNER,1,'immersive',12)
 assert.equal(immersive.filter(m=>m.role==='user').length,2)
 assert(immersive.some(m=>m.content==='IMMERSIVE_ONLY'))
 assert(immersive.every(m=>!m.content.includes('PHONE_ONLY')&&!m.content.includes('ARCHIVE_ONLY')))
 assert(r.counts.messages.some(m=>m.content==='IMMERSIVE_ONLY'))
 assert(r.counts.messages.every(m=>!m.content.includes('PHONE_ONLY')&&!m.content.includes('ARCHIVE_ONLY')))
 assert.equal(r.counts.provider,2)
 assert.equal(await h.count('gem_transactions'),3)
})

test('mode-local moment metadata honors evidence, expiry and visual deletion',()=>{
 const reply='Estoy en la biblioteca.'
 const base={id:7,role:'assistant',content:reply,mode_reply:reply,mode_epoch:'example-epoch',created_at:'2026-12-14 15:00:00'}
 const source={turn:1,start:0,end:reply.length}
 const emotion={emotion:'curiosity',intensity:1,confidence:2,...source}
 const layout={v:1,ops:[{slot:'scene',value:{base:'library'},subject:'character',time:'current',negated:false,source}]}
 const cue=context.captureChatMoment(reply,1,'immersive',emotion,layout)
 const row={...base,mode_moment_json:JSON.stringify(cue)}
 const now=Date.parse('2026-12-14T15:10:00Z')
 assert.equal(context.readChatMoments([row],base.mode_epoch,now).scene.scene.base,'library')
 assert.equal(context.readChatMoments([row],base.mode_epoch,now).emotion.emotion,'curiosity')
 assert.equal(context.captureChatMoment(reply,1,'natural',emotion,layout).scene.length,0)
 assert.equal(context.readChatMoments([{...row,content:'Redactado'}],base.mode_epoch,now).emotion,undefined)
 assert.equal(context.readChatMoments([row],'new-consent-generation',now).emotion,undefined)
 assert.equal(context.readChatMoments([row],base.mode_epoch,Date.parse('2026-12-15T00:00:00Z')).emotion,undefined)
 const clearing=context.captureChatMoment(reply,1,'immersive',undefined,{v:1,ops:[{...layout.ops[0],value:null}]})
 assert.equal(context.readChatMoments([row,{...base,mode_moment_json:JSON.stringify(clearing)}],base.mode_epoch,now).scene.scene,null)
 assert.deepEqual({...context.originalChatSpan(source,reply,'*Se sienta.* '+reply)},{turn:1,start:13,end:13+reply.length})
 assert.equal(context.originalChatSpan(source,reply,reply+' '+reply),undefined)
})
