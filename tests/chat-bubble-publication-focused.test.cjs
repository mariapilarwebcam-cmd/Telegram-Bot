'use strict'

const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { setup, OWNER } = require('./helpers/chat-operations-harness.cjs')
const { loader } = require('./helpers/narrative-memory-harness.cjs')

const load = loader()
const { validatedBubbles } = load('lib/chat-history-presentation.ts')

const rolandReply = 'Claro. La de un cartero que aún reparte cartas sin destinatario; los vivos le responden por costumbre. Al final, resulta que buscaba entregarse a sí mismo una disculpa.\n\n¿Te la cuento entera mientras horneas el próximo pan?'
const visibleRoland = rolandReply.split('\n\n')[0]
const question = '¿Hay alguna historia de fantasmas que no dé miedo?'

test('recovery publishes an already charged legacy operation exactly once', async t => {
  const h = await setup(t, { style:'natural', bonus:8 })
  const request = { message:question, request_id:randomUUID() }
  const { operation } = await h.reserve({ message:question, requestId:request.request_id })
  const oldBubbles = [visibleRoland+'\n']
  assert.equal(validatedBubbles(oldBubbles),undefined)
  await h.chat.beginChatProvider(h.db,operation)
  await h.chat.storeChatResponse(h.db,operation,oldBubbles[0],{ display_bubbles:oldBubbles })
  const route = h.route({ realTransport:async()=>{ throw Error('Unexpected provider call') } })
  const savedReply = await h.chat.getChatOperation(h.db,OWNER,request.request_id)
  const published = await h.chat.publishChat(h.db,savedReply,5)
  const presentation = await h.chat.recoverChatPresentation(h.db,published,true)
  const recovered = h.chat.chatOperationBody(presentation)
  const againResponse = await route.post(request)
  const again = await againResponse.json()
  assert.equal(againResponse.status,200)
  assert.deepEqual(Array.from(recovered.display_bubbles),[visibleRoland])
  assert.equal(recovered.response,visibleRoland)
  assert.equal(again.assistant_message_id,recovered.assistant_message_id)
  assert.equal(again.user_message_id,recovered.user_message_id)
  const saved = await h.chat.getChatOperation(h.db,OWNER,request.request_id)
  assert.equal(saved.response_text,oldBubbles[0])
  assert.equal(await h.count('chat_operations'),1)
  assert.equal(await h.count('conversation_history'),2)
  assert.equal(await h.count('gem_transactions'),1)
  assert.equal((await h.balance()).bonus_gems,7)
})
