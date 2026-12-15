'use strict'

const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { loader } = require('./helpers/narrative-memory-harness.cjs')
const { setupQualitativeAccount, OWNER } = require('./helpers/chat-qualitative-fixture.cjs')
const load = loader()
const { readDisplayBubbles } = load('lib/chat-history-presentation.ts')

test('a saved natural reply recovers its final bubbles unchanged and history retains their provenance', async t => {
  const h = await setupQualitativeAccount(t, {name:'Maya',archetype:'nurse'})
  const reply = 'Claro. Te envío el título 👩🏽‍💻.'
  const id = randomUUID()
  const route = h.route({provider:async()=>assert.fail('Historical recovery must not infer')})
  const {operation}=await h.reserve({requestId:id})
  assert.equal(operation.conversation_style,'natural')
  await h.chat.beginChatProvider(h.db,operation)
  await h.chat.storeChatResponse(h.db,operation,reply,{display_bubbles:[reply],display_bubbles_final:true})
  await h.db.executeMultiple("CREATE TRIGGER fail_history BEFORE INSERT ON conversation_history BEGIN SELECT RAISE(ABORT,'fixture'); END;")
  assert.equal((await route.post({request_id:id})).status,503)
  assert.equal((await h.chat.getChatOperation(h.db,OWNER,id)).status,'response_ready')
  await h.db.executeMultiple('DROP TRIGGER fail_history;')
  await route.post({request_id:id})
  await h.db.execute({sql:"UPDATE chat_operations SET updated_at=datetime('now','-5 minutes') WHERE request_id=?",args:[id]})
  const result = await route.post({request_id:id})
  assert.equal(result.status,200)
  const body=await result.json()
  assert.deepEqual(body.display_bubbles,[reply])
  assert.equal(body.display_bubbles_final,true)
  assert.equal(body.response,reply)
  assert.deepEqual(await (await route.post({request_id:id})).json(),body)
  const row=(await h.db.execute({sql:'SELECT content,display_bubbles_json FROM conversation_history WHERE id=?',args:[body.assistant_message_id]})).rows[0]
  assert.equal(row.content,reply)
  assert.deepEqual(Array.from(readDisplayBubbles(row.display_bubbles_json,row.content)),[reply])
  const ids=new Set()
  const context=load('lib/chat-mode-context.ts')
  const styles=await context.readChatMessageStyles(h.db,OWNER,1,[body.user_message_id,body.assistant_message_id],ids)
  assert.equal(styles.get(body.assistant_message_id),'natural')
  assert.deepEqual([...ids],[body.assistant_message_id])
  const foreign=new Set()
  await context.readChatMessageStyles(h.db,'other',1,[body.assistant_message_id],foreign)
  assert.equal(foreign.size,0)
  const history=loader({
    'next/server':{NextResponse:Response},
    '@/lib/private-route':{withPrivateRoute:(_kind,handler)=>handler},
    '@/lib/turso':{db:h.db},
    '@/lib/db-queries':{getCharacter:route.queries.getCharacter},
  })('app/api/character/[id]/route.ts')
  const archived=await history.GET(new Request('https://local.invalid/api/character/1?history_before=latest',{
    headers:{'x-telegram-id-validated':OWNER},
  }),{params:Promise.resolve({id:'1'})})
  assert.equal(archived.status,200)
  const stored=(await archived.json()).messages.find(message=>message.id===body.assistant_message_id)
  assert.equal(stored.content,reply)
  assert.deepEqual(stored.display_bubbles,[reply])
  assert.equal(stored.display_bubbles_final,true)
  assert.equal(route.counts.provider,0)
  assert.equal(await h.count('gem_transactions'),1)
})
