'use strict'
const assert = require('node:assert/strict')
const {test} = require('node:test')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const {fixture} = require('./helpers/image-operation-adapter-fixture.cjs')
const {namespace} = require('./helpers/multimedia-existing-fixture.cjs')
const {loader} = require('./helpers/bl23-r2-cost-fixture.cjs')

function definition(file, name, effect = false) {
  const ast = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  let match
  function visit(node) {
    if (!effect && ts.isVariableDeclaration(node) && node.name.getText(ast) === name) match = node.initializer
    if (!effect && ts.isFunctionDeclaration(node) && node.name?.text === name) match = node
    if (effect && ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect'
        && node.arguments[0]?.getText(ast).includes(name)) match = node.arguments[0]
    ts.forEachChild(node, visit)
  }
  visit(ast)
  assert(match, name)
  return match.getText(ast)
}

const page = 'app/chat/[id]/page.tsx'
function extract(name, globals, effect = false, file = page) {
  const source = 'exports.run = ' + definition(file, name, effect).replace(/^export /,'')
  const code = ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText
  const exports = {}
  vm.runInNewContext(code, {...globals, exports}, {filename: file + ':' + name})
  return exports.run
}

function renderPhoto(content, {blobs = {}, offers = {}, lang = 'es'} = {}) {
  const load = loader()
  const globals = {
    lang, photoBlobs:blobs, offerMetadata:offers, recentlyUnlocked:null, commercialEnabled:false,
    ...load('lib/photo-contracts.ts'), ...load('lib/trusted-image-reference.ts'),
  }
  globals.photoRecoveryButton = extract('photoRecoveryButton', globals)
  return extract('formatMessage', globals)(content)
}

function view(storage, send, id, history = []) {
  const load = loader()
  const api = load('lib/image-request-client.ts')
  const imageScope = JSON.stringify(['u',1])
  let messages = history
  const alerts = []
  const globals = {
    ...api, requestImage: input => api.requestImage({...input, uuid:() => id}),
    ...load('lib/trusted-image-reference.ts'), ...load('lib/multimedia-pointer-store.ts'),
    viewScope:{current:{capture:() => () => true}}, imageScope, imageScopeRef:{current:imageScope},
    localStorage:storage, sessionStorage:{getItem:()=>null,removeItem(){}}, tgFetch:send,
    user:{telegram_id:'u',purchased_gems:0}, character:{id:1}, characterId:1, historyLoaded:true,
    generatingImage:false, usingFantasyPass:false, seenImageCount:0, hasPhotoToken:false, isPremium:false, isVip:false,
    currentImageCost:15, currentLevel:{level:1}, messages, lang:'es',
    photoPending:() => storage.getItem('s32:pending-image:' + imageScope) !== null,
    alert: text => alerts.push(text), getDisplayName:() => 'Luna', setGeneratingImage(){}, setGems(){},
    setPhotoOfferActive(){}, setRecentlyUnlocked(){}, clearRecentlyUnlocked(){}, refresh:async()=>{},
    Analytics:{imageGenerated(){}}, setMessages:update => {messages = update(messages)},
  }
  globals.requestPhoto = extract('requestPhoto', globals)
  const generate = extract('generateImage', globals)
  return {generate, alerts, messages:() => messages, reopen() {
    let request
    const effect = extract("'silent'", {...globals, generateImage:(...args) => {request = generate(...args)}}, true)
    effect()
    return request
  }}
}

const sampleRef = '/api/photos/content?photo_id=11111111-1111-4111-8111-111111111111&variant=original'
test('pending private photo and unlocked private offer render a real recovery control', () => {
  for (const lang of ['es','en']) {
    const content = '<b>chat text</b>\n![Selfie]('+sampleRef+')'
    const waiting = renderPhoto(content,{lang})
    assert(waiting.includes('&lt;b&gt;chat text&lt;/b&gt;'))
    assert.match(waiting, /<button type="button" data-photo-retry="1"/)
    assert(waiting.includes(encodeURIComponent(sampleRef)))
    assert.doesNotMatch(waiting, /&lt;button|@@IMG/)
    const unlocked = renderPhoto('![Selfie](locked:42@'+sampleRef.replace('original','preview')+')',
      {lang,offers:{42:{state:'unlocked',image_url:sampleRef}}})
    assert.match(unlocked, /<button type="button" data-photo-retry="1"/)
    assert.doesNotMatch(unlocked, /&lt;button|@@IMG/)
    const invalid = renderPhoto('![Selfie](<html>)',{lang})
    assert.equal(invalid, lang === 'es' ? 'Foto no disponible' : 'Photo unavailable')
  }
})

test('first free photo survives lost HTML response, history limit and failed private download', async t => {
  const h = fixture(t)
  h.native.exec("UPDATE users SET gems=0,purchased_gems=0 WHERE telegram_id='u'")
  const message = h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content,created_at) VALUES('u',1,'assistant',?,'2026-01-01')")
  for (let index = 0; index < 55; index++) message.run('Previous message '+index)
  const operation = h.input()
  const pointers = new Map()
  const storage = {getItem:key => pointers.get(key)??null,setItem:(key,value)=>pointers.set(key,value),removeItem:key=>pointers.delete(key)}
  const requests = []
  let published
  const send = async (url, init) => {
    const body = JSON.parse(init.body)
    requests.push({url, id:body.request_id})
    assert.equal(body.request_id,operation.requestId)
    if (url === '/api/generate-image') {
      published = await h.api.dispatchProtectedImage({...operation,body})
      assert.equal(published.status,200,JSON.stringify(h.diagnostic()))
      return new Response('<html>Private gateway error</html>',{status:504,headers:{'Content-Type':'text/html'}})
    }
    assert.equal(url,'/api/image-operations/reconcile')
    const result = await h.api.reconcileProtectedImage(operation)
    return Response.json(result.body, {status:result.status})
  }

  const first = view(storage,send,operation.requestId)
  await first.generate()
  assert.equal(published.body.free,true)
  assert.equal(published.body.cost,0)
  assert.match(first.alerts[0], /misma solicitud/)
  assert.doesNotMatch(first.alerts[0], /Private gateway|html/)
  assert.equal(pointers.size,1)

  const getHistory = extract('getAllMessages',{query:async (sql,args)=>(await h.db.execute({sql,args})).rows},false,'lib/db-queries.ts')
  const history = await getHistory('u',1,50)
  const persisted = history.find(row => row.id === published.body.message_id)
  assert.equal(history.length,51)
  assert.deepEqual(history.slice(0,50).map(row=>row.content),Array.from({length:50},(_,i)=>'Previous message '+i))
  assert(persisted.content.includes(published.body.image_url))
  assert.equal((await getHistory('other',1,50)).length,0)
  assert.equal((await getHistory('u',1,100)).filter(row=>row.id===persisted.id).length,1)

  const reopened = view(storage,send,operation.requestId,history)
  await reopened.reopen()
  assert.equal(pointers.size,0)
  assert.equal(reopened.messages(),history)
  assert.equal(reopened.alerts.length,0)
  assert.deepEqual(requests.map(request=>request.url),['/api/generate-image','/api/image-operations/reconcile'])
  assert.equal(h.calls.generate,1)
  assert.equal(h.calls.store,1)
  assert.equal(h.native.prepare('SELECT COUNT(*) AS n FROM gem_transactions').get().n,0)

  const load = loader({
    '@/lib/turso':{db:h.db},
    '@/lib/telegram-auth':{authenticateTelegramRequest:async request=>({ok:true,telegramId:request.headers.get('Authorization')})},
    '@/lib/photo-r2':{
      privatePhotoStorageReady:()=>true, privatePhotoNamespace:()=>namespace,
      getPrivatePhoto:async key=>h.objects.get(key)??null,
    },
  },h.env)
  const delivery = load('app/api/photos/delivery/route.ts').POST
  const content = load('app/api/photos/content/route.ts').GET
  const ref = published.body.image_url
  let badDownload = true
  const sendPrivate = (owner, url, init) => {
    const request = new Request('https://local.invalid'+url,{...init,headers:{...init.headers,Authorization:owner}})
    if (url === '/api/photos/delivery') return delivery(request)
    assert.equal(url,ref)
    if (badDownload) return Promise.resolve(new Response('<html>R2 transport error</html>',{headers:{'Content-Type':'text/html'}}))
    return content(request)
  }
  const cache = load('lib/photo-memory-cache.ts').createPhotoMemoryCache({send:(url,init)=>sendPrivate('u',url,init)})
  t.after(()=>cache.dispose())
  let blobs
  const consumer = cache.consumer(next=>{blobs=next})
  await consumer.reconcile([ref])
  const fallback = renderPhoto(persisted.content,{blobs})
  assert.match(fallback, /<button type="button" data-photo-retry="1"/)
  assert.doesNotMatch(fallback,/&lt;button|R2 transport error/)
  badDownload = false
  await consumer.reconcile([ref])
  assert.match(renderPhoto(persisted.content,{blobs}), /data-image-url="blob:/)
  assert.equal((await sendPrivate('other',ref,{method:'GET'})).status,404)
  assert.equal(h.calls.generate,1)
  assert.equal(h.calls.store,1)
})
