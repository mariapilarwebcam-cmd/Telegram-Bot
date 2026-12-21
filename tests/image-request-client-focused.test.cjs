// Synthetic transport/storage; no React runtime, credentials or network.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
function load() {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,
    '../lib/image-request-client.ts'), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText, { exports, Response, Set, Number, JSON, crypto: {
    randomUUID() { assert.fail('Tests inject UUID generation') },
  } })
  return exports
}
const result = (id = 42) => Response.json({ message_id: id, image_url: 'https://images.invalid/x.webp' })

test('independent photo detaches old review, starts one new intent and reconciles the old one only by read',async()=>{
 const {api,input,calls,storage}=setup((body,_count,url)=>{
  if(url.endsWith('/reconcile')){assert.equal(body.request_id,'historical-19');return Response.json({error:'operation_failed',refunded:true},{status:409})}
  assert.equal(body.request_id,'request-1');return result()
 })
 storage.setItem('s32:pending-image:'+input.scope,JSON.stringify({version:1,requestId:'historical-19',body:{character_id:7}}))
 const generated=await api.requestImage({...input,independent:true})
 assert.equal(generated.status,200);assert.equal(calls.length,1)
 const receipts=[]
 const reconcile=()=>api.reconcileArchivedMedia({...input,audio:false,onOutcome:(data,ok)=>receipts.push({ok,refunded:data.refunded})})
 await reconcile();await reconcile()
 assert.deepEqual(receipts,[{ok:false,refunded:true}]);assert.equal(calls.length,2)
 assert.doesNotMatch(api.photoRequestError({error:'operation_under_review'},'es'),/revisi[oó]n|ha devuelto/)
 assert.match(api.photoRequestError({error:'operation_failed',refunded:true},'es'),/ha devuelto/)
})

test('reopening archives only expired media and can read the receipt without a generation POST',async()=>{
 const {api,input,calls,storage}=setup((_body,_count,url)=>{
  assert.match(url,/reconcile$/)
  return Response.json({error:'operation_failed',refunded:true},{status:409})
 })
 const key='s32:pending-image:'+input.scope
 const pending={version:1,requestId:'protected-past',body:{character_id:7},startedAt:Date.now()}
 storage.setItem(key,JSON.stringify(pending))
 api.archiveStaleMedia(input.scope,false,storage)
 assert.equal(storage.getItem(key)!==null,true)
 storage.setItem(key,JSON.stringify({...pending,startedAt:Date.now()-60000}))
 api.archiveStaleMedia(input.scope,false,storage)
 assert.equal(storage.getItem(key),null)
 await api.reconcileArchivedMedia({...input,audio:false,onOutcome:()=>{}})
 assert.equal(calls.length,1)
})

test('archived success remains pending until reconciliation provides a trusted private reference',async()=>{
 const {api,input,calls,storage}=setup((_body,count)=>Response.json({message_id:7,image_url:count===1?'https://untrusted.invalid/x':'/api/photos/content?photo_id=original'}))
 storage.setItem('s32:pending-image:'+input.scope,JSON.stringify({version:1,requestId:'detached',body:{character_id:7}}))
 api.archiveStaleMedia(input.scope,false,storage)
 const outcomes=[]
 const reconcile=()=>api.reconcileArchivedMedia({...input,audio:false,acceptsImageReference:url=>url.startsWith('/api/photos/content'),onOutcome:data=>outcomes.push(data.message_id)})
 await reconcile();assert.deepEqual(outcomes,[])
 await reconcile();assert.deepEqual(outcomes,[7])
 await reconcile();assert.equal(calls.length,2)
})

test('lost connection and repeated presses never resend the original image POST',async()=>{
 let release
 const wait=new Promise(resolve=>{release=resolve})
 const {api,input,calls}=setup(async(_body,count)=>{if(count===1){await wait;throw Error('lost connection')}return result(8)})
 const first=api.requestImage({...input,independent:true})
 assert.equal((await api.requestImage({...input,independent:true})).status,409)
 assert.equal(calls.length,1)
 release();assert.equal((await first).status,409)
 assert.equal((await api.requestImage({...input,independent:true})).status,200)
 assert.deepEqual(calls.map(c=>c.body.request_id),['request-1','request-2'])
})

const makeStore = () => {
  const values = new Map()
  return {
    values, getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
  }
}
const setup = send => {
  const api = load(), storage = makeStore(), calls = []
  let next = 0
  const input = {
    scope: 'user:character', body: { character_id: 7, recent_messages: ['original'] }, storage,
    uuid: () => 'request-' + (++next),
    send: async (url, init) => {
      const body = JSON.parse(init.body)
      calls.push({ url, body })
      return send(body, calls.length, url, init)
    },
  }
  return { api, input, calls, storage }
}

test('S32-05 new confirmed intentions receive distinct IDs and clear only after valid results', async () => {
  const h = setup(async () => result())
  assert.equal((await h.api.requestImage(h.input)).status, 200)
  assert.equal((await h.api.requestImage(h.input)).status, 200)
  assert.deepEqual(h.calls.map(c => c.body.request_id), ['request-1', 'request-2'])
  assert.equal(h.storage.values.size, 0)
})

test('S32-05 lost response reconciles original ID after reload before any different intention', async () => {
  const h = setup(async (body, n) => {
    if (n === 1) throw new Error('lost response')
    assert.equal(body.action, undefined)
    return result()
  })
  assert.equal((await h.api.requestImage(h.input)).status, 409)
  const reloaded = load()
  const response = await reloaded.requestImage({ ...h.input,
    body: { character_id: 7, is_fantasy_pass: true, recent_messages: ['different'] },
  })
  assert.equal(response.status, 200)
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[1].body.request_id, h.calls[0].body.request_id)
  assert.equal(h.calls[1].body.character_id, 7)
  assert.equal(h.calls[1].url, '/api/image-operations/reconcile')
  assert.equal(h.calls[1].body.is_fantasy_pass, undefined)
  assert.equal(h.storage.values.size, 0)
})

for (const error of ['operation_unknown', 'operation_in_progress', 'operation_under_review', 'idempotency_conflict']) {
  test('S32-05 unresolved ' + error + ' prevents a fresh economic POST or ID', async () => {
    const h = setup(async (body, n) => n === 1
      ? Response.json({ error: 'generation_failure' }, { status: 500 })
      : Response.json({ error }, { status: 409 }))
    for (let n = 0; n < 3; n++) assert.equal((await h.api.requestImage(h.input)).status, 409)
    assert.equal(h.calls.filter(c => c.url === '/api/generate-image').length, 1)
    assert.deepEqual(h.calls.map(c => c.body.request_id), ['request-1', 'request-1', 'request-1'])
    assert.equal(h.storage.values.size, 1)
  })
}

test('photo review retains the same intent and only reports the safe review status', async () => {
  const h = setup(async (_body, attempt) => attempt < 3
    ? Response.json({error:'operation_under_review',message:'private detail'}, {status:409})
    : result())
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await h.api.requestImage(h.input)
    const data = await response.json()
    assert.deepEqual(data,{error:'operation_under_review'})
    assert.match(h.api.photoRequestError(data,'es'), /Estamos comprobando el recurso utilizado/)
    assert.equal(h.storage.values.size,1)
  }
  assert.equal((await h.api.requestImage({...h.input,reconcileOnly:true})).status,200)
  assert.equal(h.storage.values.size,0)
  assert.deepEqual(h.calls.map(call=>call.url), [
    '/api/generate-image','/api/image-operations/reconcile','/api/image-operations/reconcile',
  ])
  assert(h.calls.every(call=>call.body.request_id === 'request-1'))
})

test('S32-05 confirmed terminal failure permits a new intent only on a subsequent explicit call', async () => {
  const h = setup(async (_, n) => n === 1
    ? Response.json({}, { status: 500 })
    : n === 2 ? Response.json({ error: 'operation_failed', refunded: true }, { status: 409 }) : result())
  await h.api.requestImage(h.input)
  const failed = await h.api.requestImage(h.input)
  assert.equal((await failed.json()).error, 'operation_failed')
  assert.equal(h.calls.length, 2)
  await h.api.requestImage(h.input)
  assert.equal(h.calls[2].body.request_id, 'request-2')
  assert.equal(h.calls[2].body.action, undefined)
})

test('S32-05 rapid duplicate clicks send only one economic request', async () => {
  let finish
  const h = setup(() => new Promise(resolve => { finish = resolve }))
  const first = h.api.requestImage(h.input)
  assert.equal((await h.api.requestImage(h.input)).status, 409)
  assert.equal(h.calls.length, 1)
  finish(result())
  assert.equal((await first).status, 200)
})

test('S32-05 storage must persist before any request can be sent', async () => {
  const h = setup(async () => assert.fail('No network allowed'))
  h.input.storage.setItem = () => { throw new Error('Storage disabled') }
  assert.equal((await h.api.requestImage(h.input)).status, 409)
  assert.equal(h.calls.length, 0)
})

test('S32-05 malformed or incomplete success remains unresolved', async () => {
  for (const bad of [() => new Response('broken', { status: 200 }),
    () => Response.json({ image_url: 'https://images.invalid/x' })]) {
    const h = setup(async () => bad())
    assert.equal((await h.api.requestImage(h.input)).status, 409)
    assert.equal(h.storage.values.size, 1)
  }
})

test('HTML errors on generation and reconciliation retain the original identity', async () => {
  const html = '<html><title>Gateway detail</title><p>internal failure</p></html>'
  const h = setup(async (_body, attempt) => attempt < 3
    ? new Response(html, {status: attempt === 1 ? 504 : 200, headers: {'Content-Type': 'text/html'}})
    : result())
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await h.api.requestImage(h.input)
    assert.equal(response.status, 409)
    const data = await response.json()
    assert.equal(data.error, 'image_request_unresolved')
    assert.match(h.api.photoRequestError(data, 'es'), /Estamos comprobando el recurso utilizado/)
    assert.doesNotMatch(JSON.stringify(data), /Gateway|<html>/)
  }
  assert.equal((await h.api.requestImage({...h.input, reconcileOnly:true})).status, 200)
  assert.deepEqual(h.calls.map(call => call.url), [
    '/api/generate-image', '/api/image-operations/reconcile', '/api/image-operations/reconcile',
  ])
  assert(h.calls.every(call => call.body.request_id === 'request-1'))
})

test('unrenderable success references do not clear the pending operation', async () => {
  const ref = '/api/photos/content?photo_id=11111111-1111-4111-8111-111111111111&variant=original'
  const h = setup(async (_body, attempt) => Response.json({
    message_id: 42, image_url: attempt === 1 ? '<html>upstream response</html>' : ref,
  }))
  const input = {...h.input, acceptsImageReference: value => value === ref}
  assert.equal((await h.api.requestImage(input)).status, 409)
  assert.equal(h.storage.values.size, 1)
  assert.equal((await h.api.requestImage({...input, reconcileOnly:true})).status, 200)
  assert.equal(h.storage.values.size, 0)
  assert.equal(h.calls[1].url, '/api/image-operations/reconcile')
})

test('a reopen with a missing or concurrently cleared pointer cannot submit generation', async () => {
  const h = setup(async () => assert.fail('unexpected HTTP request'))
  const reply = await h.api.requestImage({...h.input,reconcileOnly:true,uuid:()=>assert.fail('new identity')})
  assert.equal((await reply.json()).error, 'operation_unknown')
  assert.equal(h.calls.length, 0)
  assert.equal(h.storage.values.size, 0)
})

for (const code of ['commercial_photo_services_unavailable','commercial_photos_disabled','photo_private_configuration_required','image_services_unavailable']) {
  test('pre-reservation rejection leaves no pending intent: '+code, async () => {
    const h = setup(async () => Response.json({error:code,message:'<pre>private details</pre>'},{status:503}))
    const response = await h.api.requestImage(h.input)
    assert.equal(response.status, 503)
    assert.equal(h.storage.values.size, 0)
    assert.doesNotMatch(h.api.photoRequestError(await response.json(),'en'), /<pre>|private details|commercial_/)
  })
}

test('confirmed failure displays restitution without forwarding error text', async () => {
  const h = setup(async () => Response.json({error:'operation_failed',refunded:true,message:'<pre>SQL</pre>'},{status:409}))
  const response = await h.api.requestImage(h.input)
  const data = await response.json()
  assert.match(h.api.photoRequestError(data,'es'), /Se ha devuelto/)
  assert.equal(h.storage.values.size, 0)
  assert.equal(h.calls.length, 1)
  assert.doesNotMatch(h.api.photoRequestError({error:'<html>secret</html>'},'es'), /secret|<html>/)
})

test('S32-05 explicit pre-consumption rejection allows next intent without reconciliation', async () => {
  const h = setup(async (_, n) => n === 1
    ? Response.json({ error: 'invalid_inventory_item_key' }, { status: 409 }) : result())
  assert.equal((await h.api.requestImage(h.input)).status, 409)
  assert.equal(h.storage.values.size, 0)
  assert.equal((await h.api.requestImage(h.input)).status, 200)
  assert.equal(h.calls[1].body.request_id, 'request-2')
})

test('S32-05 distinct accounts/characters do not reuse pending intentions', async () => {
  const h = setup(async () => Response.json({}, { status: 500 }))
  await h.api.requestImage(h.input)
  await h.api.requestImage({ ...h.input, scope: 'other:character' })
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[1].body.action, undefined)
  assert.equal(h.storage.values.size, 2)
})

test('S32-05 persisted message_id deduplicates replays and rejects missing IDs', () => {
  const { appendUniqueMessage } = load()
  const original = [{ id: 1, content: 'user' }, { id: 42, content: 'old' }]
  const next = appendUniqueMessage(original, { id: 42, content: 'confirmed' })
  assert.equal(next.length, 2)
  assert.equal(next[1].content, 'confirmed')
  assert.equal(appendUniqueMessage(next, { content: 'ambiguous' }).length, 2)
  assert.equal(appendUniqueMessage(next, { id: 43, content: 'new' }).length, 3)
  assert.equal(original[1].content, 'old')
  assert.equal(appendUniqueMessage([original[1], original[1]], { id: 42, content: 'one' }).length, 1)
})
// Contract observed against main@4d70649: a POST to /api/generate-image ignores
// unknown actions and can consume quota/start a provider. An unknown route is 404.
// This fixture deliberately treats ANY generation POST as economic.
for (const rollback of [false, true]) {
  test('S32 compatibility: ' + (rollback ? 'server rollback' : 'old server') + ' cannot turn reconciliation into generation', async () => {
    let economicPosts = 0, providerCalls = 0, vipDebits = 0
    let old = !rollback
    const h = setup(async (body, n, url, init) => {
      if (url === '/api/generate-image') {
        economicPosts++; providerCalls++; vipDebits++
        // The economic request may complete even though its response is lost.
        throw new Error('response lost after consumption')
      }
      assert.equal(url, '/api/image-operations/reconcile')
      assert.equal(init.redirect, 'error')
      assert.equal(body.action, undefined)
      assert.equal(body.is_direct_request, undefined)
      assert.equal(body.is_fantasy_pass, undefined)
      return old ? new Response('<html>Not Found</html>', { status: 404 })
        : Response.json({ error: 'operation_in_progress' }, { status: 409 })
    })
    assert.equal((await h.api.requestImage(h.input)).status, 409)
    if (rollback) {
      assert.equal((await h.api.requestImage(h.input)).status, 409)
      old = true
    }
    const saved = [...h.storage.values.values()][0]
    const reloaded = load()
    for (const body of [
      h.input.body,
      { character_id: 7, is_fantasy_pass: true },
      { character_id: 7, recent_messages: ['new context'], is_direct_request: true },
    ]) {
      const response = await reloaded.requestImage({ ...h.input, body })
      assert.equal(response.status, 409)
      assert.equal((await response.json()).error, 'image_reconciliation_unavailable')
      assert.equal([...h.storage.values.values()][0], saved)
    }
    assert.equal(economicPosts, 1)
    assert.equal(providerCalls, 1)
    assert.equal(vipDebits, 1)
    assert.equal(h.calls.filter(c => c.url === '/api/generate-image').length, 1)
    assert.equal(h.calls.filter(c => c.url === '/api/generate-image' && c.body.action).length, 0)
    assert(h.calls.every(c => c.body.request_id === 'request-1'))
  })
}

for (const ambiguous of ['network', 'invalid-json', 'missing-message', 'redirect', 'unauthorized', 'unavailable']) {
  test('S32 compatibility preserves pending ID on reconcile ' + ambiguous, async () => {
    const h = setup(async (body, n, url, init) => {
      if (n === 1) throw new Error('lost first response')
      assert.equal(url, '/api/image-operations/reconcile')
      assert.equal(init.redirect, 'error')
      if (ambiguous === 'network' || ambiguous === 'redirect') throw new Error(ambiguous)
      if (ambiguous === 'invalid-json') return new Response('broken')
      if (ambiguous === 'missing-message') return Response.json({ image_url: 'https://images.invalid/x' })
      return Response.json({}, { status: ambiguous === 'unauthorized' ? 401 : 503 })
    })
    await h.api.requestImage(h.input)
    const saved = [...h.storage.values.values()][0]
    await h.api.requestImage(h.input)
    await load().requestImage(h.input)
    assert.equal(h.calls.filter(c => c.url === '/api/generate-image').length, 1)
    assert.equal([...h.storage.values.values()][0], saved)
    assert(h.calls.every(c => c.body.request_id === 'request-1'))
  })
}

test('S32 compatibility can reconcile after server returns, without a replacement economic request', async () => {
  let available = false
  const h = setup(async (body, n, url) => {
    if (n === 1) throw new Error('lost first response')
    assert.equal(url, '/api/image-operations/reconcile')
    return available ? result() : new Response('', { status: 404 })
  })
  await h.api.requestImage(h.input)
  await h.api.requestImage(h.input)
  assert.equal(h.storage.values.size, 1)
  available = true
  const restored = await h.api.requestImage(h.input)
  assert.equal(restored.status, 200)
  assert.equal((await restored.json()).message_id, 42)
  assert.equal(h.storage.values.size, 0)
  assert.equal(h.calls.filter(c => c.url === '/api/generate-image').length, 1)
})

test('S32 compatibility rejects action payloads instead of sending them to generation', async () => {
  const h = setup(async () => assert.fail('Action must never reach economic transport'))
  const response = await h.api.requestImage({ ...h.input, body: {
    character_id: 7, action: 'reconcile_operation',
  } })
  assert.equal(response.status, 409)
  assert.equal(h.calls.length, 0)
})
test('commercial opportunity uses dedicated accept/reconcile across reload, 404 and ambiguous response without economic fallback',async()=>{
 const {requestImage}=load(),storage=makeStore(),calls=[],body={character_id:7,commercial_opportunity_id:'opportunity-one'},scope='commercial-scope'
 const send=async(url,init)=>{calls.push({url,body:JSON.parse(init.body)});return new Response('',{status:404})}
 await requestImage({scope,body,send,storage,uuid:()=> 'stable-request'})
 await requestImage({scope,body:{character_id:7,commercial_opportunity_id:'opportunity-two'},send,storage,uuid:()=>assert.fail('new ID forbidden')})
 assert.deepEqual(calls.map(x=>x.url),['/api/photos/opportunities/accept','/api/photos/opportunities/reconcile']);assert.equal(calls[1].body.commercial_opportunity_id,'opportunity-one');assert.equal(storage.values.size,1)
 const recovered=await requestImage({scope,body,storage,uuid:()=>assert.fail('no new ID'),send:async(url)=>{assert.equal(url,'/api/photos/opportunities/reconcile');return result()}})
 assert.equal(recovered.status,200);assert.equal(storage.values.size,0)
})
