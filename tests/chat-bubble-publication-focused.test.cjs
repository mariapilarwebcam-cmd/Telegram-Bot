'use strict'

const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { setup, OWNER } = require('./helpers/chat-operations-harness.cjs')
const { loader } = require('./helpers/narrative-memory-harness.cjs')

const load = loader()
const { remoteChatBubbles } = load('lib/chat-phone-presentation.ts')
const { validatedBubbles } = load('lib/natural-chat.ts')
const { RESOURCE_PROFILES, visibleCharacterBudget } = load('lib/chat-resource-policy.ts')

const rolandReply = 'Claro. La de un cartero que aún reparte cartas sin destinatario; los vivos le responden por costumbre. Al final, resulta que buscaba entregarse a sí mismo una disculpa.\n\n¿Te la cuento entera mientras horneas el próximo pan?'
const visibleRoland = rolandReply.split('\n\n')[0]
const question = '¿Hay alguna historia de fantasmas que no dé miedo?'

test('the original Roland reply publishes after clipping and a replay never calls the provider', async t => {
  const h = await setup(t, { style: 'natural', bonus: 8 })
  await h.db.execute("UPDATE users SET language='es' WHERE telegram_id='"+OWNER+"'")
  await h.db.executeMultiple(`
    WITH RECURSIVE seed(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seed WHERE i<15)
    INSERT INTO conversation_history(telegram_id,character_id,role,content,created_at)
    SELECT '${OWNER}',1,'user','ARCHIVE_ONLY_SEED',datetime('now','-2 days') FROM seed;
  `)
  const request = { message:question, request_id:randomUUID() }
  let simulatedCalls = 0
  const route = h.route({ vip:true, realTransport:async () => {
    simulatedCalls++
    return Response.json({ choices:[{ message:{content:rolandReply}, finish_reason:'stop' }] })
  } })
  const first = await route.post(request)
  const body = await first.json()
  assert.equal(first.status,200,JSON.stringify(body))
  assert.equal(body.response,visibleRoland)
  assert.deepEqual(body.display_bubbles,[visibleRoland])
  const second = await route.post(request)
  const replay = await second.json()
  assert.equal(second.status,200)
  assert.equal(replay.assistant_message_id,body.assistant_message_id)
  assert.equal(replay.user_message_id,body.user_message_id)
  assert.equal(simulatedCalls,1)
  assert.equal(await h.count('conversation_history'),17)
  assert.equal(await h.count('gem_transactions'),0)
  assert.equal(await h.chat.chatVipUsage(h.db,OWNER),1)
})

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

test('all current profile and level budgets yield nonempty, validated and grapheme-safe bubbles', () => {
  const emoji = '👩🏽‍🍳'
  for (const profile of Object.keys(RESOURCE_PROFILES)) for (let level=1;level<=5;level++) {
    const cap=visibleCharacterBudget(profile,level)
    const first='A'.repeat(cap-3)+'.'
    for (const [text,reference] of [
      [first+'\n\n¿Continuamos con otro tema?',first],
      ['Bien. [[bubble]]    [[bubble]] '+first+'\n\n¿Continuamos con otro tema?'],
      ['Hola.\n\nQué bien.\n\nDescansa.'],
      [emoji.repeat(cap),emoji.repeat(Math.floor(cap/emoji.length))],
    ]) {
      const bubbles=remoteChatBubbles(text,cap,'es')
      const visible=bubbles.join('\n\n')
      const label=profile+' level '+level
      assert.ok(bubbles.length>=1&&bubbles.length<=3,label)
      assert.ok(bubbles.every(b=>b&&b===b.trim()),label)
      assert.ok(visible.length<=cap,label)
      assert.ok(validatedBubbles(bubbles),label)
      if(reference) assert.equal(visible,reference,label)
    }
  }
})
