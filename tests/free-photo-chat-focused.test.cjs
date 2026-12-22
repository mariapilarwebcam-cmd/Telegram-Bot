'use strict'
const assert = require('node:assert/strict')
const {test} = require('node:test')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const path = require('node:path')
const React = require('react')
const {createRoot} = require('react-dom/client')
const {renderToStaticMarkup} = require('react-dom/server')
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
  const code = ts.transpileModule(source, {fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText
  const exports = {}
  vm.runInNewContext(code, {require,...globals, exports}, {filename: file + ':' + name})
  return exports.run
}

const component = {exports:{}}
const componentFile = 'components/PrivateChatPhoto.tsx'
vm.runInNewContext(ts.transpileModule(fs.readFileSync(componentFile,'utf8'), {
  fileName:componentFile,
  compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText,{exports:component.exports,require})

function photoBubble(content, {blobs = {}, issues = {}, offers = {}, lang = 'es', retry = () => {},
  imageFailed = () => {}} = {}) {
  const load = loader()
  const globals = {
    lang, photoBlobs:blobs, offerMetadata:offers, recentlyUnlocked:null, commercialEnabled:false,
    PrivateChatPhoto:component.exports.default,photoIssue:ref=>issues[ref],retryPrivatePhoto:retry,
    photoCache:{current:{key:'view',consumer:{imageFailed}}},photoContextKey:'view',
    ...load('lib/photo-contracts.ts'), ...load('lib/trusted-image-reference.ts'),
  }
  globals.formatMessage = extract('formatMessage', globals)
  return React.createElement('div',extract('renderChatMessage', globals)(content))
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
    photoRequestInFlight:{current:null}, generatingImage:false, usingFantasyPass:false, seenImageCount:0, hasPhotoToken:false, isPremium:false, isVip:false,
    currentImageCost:15, currentLevel:{level:1}, messages, lang:'es',
    photoPending:() => storage.getItem('s32:pending-image:' + imageScope) !== null,
    setPhotoNotice: notice => {if(notice)alerts.push(notice.error)}, getDisplayName:() => 'Luna', setGeneratingImage(){}, setGems(){},
    setPhotoOfferActive(){}, setRecentlyUnlocked(){}, clearRecentlyUnlocked(){}, refresh:async()=>{},
    Analytics:{imageGenerated(){}}, setMessages:update => {messages = update(messages)},
  }
  globals.requestPhoto = extract('requestPhoto', globals)
  const generate = extract('generateImage', globals)
  return {generate, alerts, messages:() => messages, reopen() {
    return api.reconcileArchivedMedia({scope:imageScope,audio:false,storage,send,onOutcome:data=>{
      assert(messages.some(message=>message.id===data.message_id),'server history already contains the acquired result')
    }})
  }}
}

const sampleRef = '/api/photos/content?photo_id=11111111-1111-4111-8111-111111111111&variant=original'
function webViewTransport(fetch) {
  const exports={}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/telegram-fetch.ts','utf8'),{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
  }).outputText,{
    exports,fetch,Headers,AbortController,AbortSignal:{},
    setTimeout:callback=>setTimeout(callback,45000).unref(),clearTimeout,
  })
  exports.setInitDataRaw('synthetic_init_data')
  return exports.tgFetch
}

test('Telegram WebView without AbortSignal.any or timeout sends authorization and preserves cancellation', async () => {
  const parent=new AbortController()
  let signal
  const send=webViewTransport(async(url,init)=>{
    assert.equal(url,sampleRef)
    assert.equal(init.headers.get('Authorization'),'tma synthetic_init_data')
    signal=init.signal
    return new Response(null,{status:204})
  })
  await send(sampleRef,{signal:parent.signal})
  assert.equal(signal.aborted,false)
  parent.abort()
  assert.equal(signal.aborted,true)
})

test('signed R2 transport blocked by WebView falls back to the authorized same-origin photo', async () => {
  const playback=loader()('lib/photo-playback.ts')
  const calls=[]
  const signedUrl='https://'+'a'.repeat(32)+'.r2.cloudflarestorage.com/private-photos/private-photos/v1/original/11111111-1111-4111-8111-111111111111.webp?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=120&X-Amz-Signature='+'a'.repeat(64)
  const webp=Buffer.from('RIFF1234WEBPpayload')
  const send=webViewTransport(async(url,init)=>{
    calls.push([url,init.method])
    assert.equal(init.headers.get('Authorization'),'tma synthetic_init_data')
    if(url==='/api/photos/delivery')return Response.json({kind:'signed',url:signedUrl,expires_at:1})
    assert.equal(url,sampleRef)
    assert.equal(init.redirect,'error')
    return {ok:true,body:null,headers:new Headers({'Content-Type':'image/webp','Content-Length':String(webp.length)}),
      arrayBuffer:async()=>Uint8Array.from(webp).buffer}
  })
  const direct=async(url,init)=>{
    calls.push(['signed',init.method])
    assert.equal(url,signedUrl)
    assert.equal(init.headers,undefined)
    assert.equal(init.credentials,'omit')
    throw new TypeError('CORS')
  }
  const controller=new AbortController()
  const blob=await playback.loadAuthorizedPhoto(sampleRef,send,controller.signal,direct)
  controller.abort()
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),webp)
  assert.deepEqual(calls,[['/api/photos/delivery','POST'],['signed','GET'],
    ['/api/photos/delivery','POST'],['signed','GET'],[sampleRef,'GET']])
})

test('first download is a loading status, and only failed private photos show the localized retry', () => {
  for (const lang of ['es','en']) {
    const content = '<b>chat text</b>\n![Selfie]('+sampleRef+')'
    const waiting = renderToStaticMarkup(photoBubble(content,{lang}))
    assert(waiting.includes('&lt;b&gt;chat text&lt;/b&gt;'))
    assert.match(waiting, /role="status"/)
    assert.doesNotMatch(waiting, /<button|@@IMG|libera/)
    const unlocked = renderToStaticMarkup(photoBubble('![Selfie](locked:42@'+sampleRef.replace('original','preview')+')',
      {lang,issues:{[sampleRef]:'download'},offers:{42:{state:'unlocked',image_url:sampleRef}}}))
    assert.match(unlocked, /<button type="button"/)
    assert(unlocked.includes(lang === 'es' ? 'Volver a cargar foto' : 'Reload photo'))
    assert.doesNotMatch(unlocked, /&lt;button|@@IMG|libera/)
    const invalid = renderToStaticMarkup(photoBubble('![Selfie](<html>)',{lang}))
    assert.equal(invalid, '<div>'+(lang === 'es' ? 'Foto no disponible' : 'Photo unavailable')+'</div>')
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
  assert.equal(first.alerts[0],'image_request_unresolved')
  assert.doesNotMatch(first.alerts[0], /Private gateway|html/)
  assert.equal(pointers.size,1)

  const getHistory = extract('getAllMessages',{query:async (sql,args)=>(await h.db.execute({sql,args})).rows},false,'lib/db-queries.ts')
  const history = await getHistory('u',1,50)
  const persisted = history.find(row => row.id === published.body.message_id)
  assert.equal(history.length,50)
  assert.deepEqual(history.slice(0,49).map(row=>row.content),Array.from({length:49},(_,i)=>'Previous message '+(i+6)))
  assert(persisted.content.includes(published.body.image_url))
  assert.equal((await getHistory('other',1,50)).length,0)
  assert.equal((await getHistory('u',1,100)).filter(row=>row.id===persisted.id).length,1)

  const reopened = view(storage,send,operation.requestId,history)
  await reopened.reopen()
  assert.deepEqual(JSON.parse(storage.getItem('s32:pending-image:'+JSON.stringify(['u',1])+':previous')),[])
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
  const reads=[]
  const sendPrivate = (owner, url, init) => {
    const headers=new Headers(init.headers)
    headers.set('Authorization',owner)
    const request = new Request('https://local.invalid'+url,{...init,headers})
    if (url === '/api/photos/delivery') return delivery(request)
    assert.equal(url,ref)
    assert.equal(init.method,'GET')
    reads.push(owner)
    if (badDownload) return Promise.resolve(new Response('<html>R2 transport error</html>',{headers:{'Content-Type':'text/html'}}))
    return content(request)
  }
  const sendOwner=webViewTransport((url,init)=>{
    assert.equal(init.headers.get('Authorization'),'tma synthetic_init_data')
    return sendPrivate('u',url,init)
  })
  const cache = load('lib/photo-memory-cache.ts').createPhotoMemoryCache({send:sendOwner})
  const {JSDOM}=require(require.resolve('jsdom',{paths:[path.join(__dirname,'tooling')]}))
  const dom=new JSDOM('<div id="root"></div>',{url:'https://local.invalid',pretendToBeVisual:true})
  const globals={window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true}
  const previous=Object.fromEntries(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]))
  for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{value,configurable:true})
  const container=dom.window.document.getElementById('root'),root=createRoot(container)
  t.after(async()=>{
    await React.act(async()=>{cache.dispose();root.unmount()})
    dom.window.close()
    for(const [key,descriptor] of Object.entries(previous)){
      if(descriptor)Object.defineProperty(globalThis,key,descriptor)
      else delete globalThis[key]
    }
  })
  let retry, intercepted=0
  const render=(blobs,issues,consumer)=>root.render(React.createElement('div',{
    onPointerDown:()=>{intercepted++},onClick:()=>{intercepted++},
  },photoBubble(persisted.content,{
    blobs,issues,retry:reference=>{retry=consumer.retry(reference)},
    imageFailed:(reference,url)=>consumer.imageFailed(reference,url),
  })))
  const consumer=cache.consumer((blobs,issues)=>render(blobs,issues,consumer))
  await React.act(async()=>consumer.reconcile([ref]))
  const button=container.querySelector('button')
  assert.equal(button.textContent,'Volver a cargar foto')
  assert.doesNotMatch(container.textContent,/&lt;button|R2 transport error|libera/)
  await React.act(async()=>{
    badDownload=false
    button.dispatchEvent(new dom.window.MouseEvent('pointerdown',{bubbles:true}))
    button.click()
    await retry
  })
  assert.equal(intercepted,0)
  assert.match(container.querySelector('img').src,/^blob:/)
  assert.equal(container.querySelector('img').dataset.imageUrl,container.querySelector('img').src)
  assert.deepEqual(reads,['u','u'])
  await React.act(async()=>{
    container.querySelector('img').dispatchEvent(new dom.window.Event('error'))
  })
  assert.equal(container.querySelector('img'),null)
  assert.equal(container.querySelector('button').textContent,'Volver a cargar foto')
  await React.act(async()=>{
    consumer.close()
    const reopened=cache.consumer((blobs,issues)=>render(blobs,issues,reopened))
    await reopened.reconcile([ref])
  })
  assert.match(container.querySelector('img').src,/^blob:/)
  assert.equal(container.querySelector('button'),null)
  assert.deepEqual(reads,['u','u','u'])
  assert.equal((await sendPrivate('other',ref,{method:'GET'})).status,404)
  assert.equal(h.calls.generate,1)
  assert.equal(h.calls.store,1)
})
