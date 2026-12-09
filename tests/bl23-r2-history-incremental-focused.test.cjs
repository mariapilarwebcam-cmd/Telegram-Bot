'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),cp=require('node:child_process'),ts=require('typescript')
const {memoryRoom,barrier,hash,record}=require('./helpers/bl23-r2-cost-fixture.cjs')
const baseline=require('./helpers/bl23-b1-photo-effect-baseline.cjs')
function historyView(t,h,{strict=false,offerReference}={}){
 const {JSDOM}=require(require.resolve('jsdom',{paths:[path.join(__dirname,'tooling')]})),dom=new JSDOM('<div id="root"></div>',{url:'https://local.invalid',pretendToBeVisual:true})
 const globals=['window','document','navigator','HTMLElement','IS_REACT_ACT_ENVIRONMENT'],saved=new Map(globals.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]))
 for(const [k,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,k,{value,writable:true,configurable:true})
 const React=require('react'),{createRoot}=require('react-dom/client'),{act}=React
 assert.equal(React.version,'19.3.1')
 const source=fs.readFileSync('app/chat/[id]/page.tsx','utf8').replace(/\r\n/g,'\n'),start=source.indexOf('const [photoState,'),end=source.indexOf('  useEffect(()=>{\n    if(!commercialEnabled',start)
 assert(start>=0&&end>start,'Exact production photo hook fragment must be present')
 const fragment=source.slice(start,end),jobs=new Set(),managers=[],resources=new Set(),exposed={}
 const native=h.load('lib/photo-memory-cache.ts').createPhotoMemoryCache
 const createPhotoMemoryCache=options=>{
  const manager=native({...options,createURL:blob=>{h.r2.counters.clientBytes+=blob.size;const url=URL.createObjectURL(blob);resources.add(url);return url},revokeURL:url=>{URL.revokeObjectURL(url);resources.delete(url)}});managers.push(manager)
  const original=manager.consumer.bind(manager)
  manager.consumer=notify=>{const c=original(notify),reconcile=c.reconcile.bind(c);c.reconcile=refs=>{const p=reconcile(refs);jobs.add(p);p.then(()=>jobs.delete(p),()=>jobs.delete(p));return p};return c}
  return manager
 }
 const code='exports.View=function View({owner,character,session=0,status="ready",messages}){const lang="es",user=owner?{telegram_id:owner}:null,characterId=character,sessionVersion=session,userLoading=false,userStatus=status;const commercialReminders={},commercialReminderExpires={},commercialOffer=null;const setCommercialReminders=()=>{},setCommercialReminderExpires=()=>{},setCommercialOffer=()=>{},setPhotoOfferActive=()=>{};const tgFetch=(url,init)=>send(owner,url,init);'+fragment+';expose.current={photoBlobs,offerMetadata,reload:()=>setPhotoReload(n=>n+1),recover:requestPhotoRecovery,retry:retryPrivatePhoto,recoveryButton:photoRecoveryButton,recoveryReference:photoRecoveryReference,photoIssue};return React.createElement("div",null,...Object.entries(photoBlobs).map(([ref,url])=>React.createElement("img",{key:ref,"data-ref":ref,src:url})));}'
 const context={exports:{},React,useState:React.useState,useRef:React.useRef,useEffect:React.useEffect,document:dom.window.document,AbortController,Map,Set,Promise,setTimeout,clearTimeout,createPhotoMemoryCache,parsePhotoReference:h.contracts.parsePhotoReference,expose:exposed,send:(owner,url,init)=>url.startsWith('/api/photos/offers')?Promise.resolve(Response.json({price_gems:3,state:'locked',image_url:offerReference})):h.send(owner,url,init)}
 vm.runInNewContext(ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context,{filename:'chat-production-photo-hooks.tsx'})
 const root=createRoot(dom.window.document.getElementById('root'));let mounted=true
 async function render(props){await act(async()=>{const view=React.createElement(context.exports.View,props);root.render(strict?React.createElement(React.StrictMode,null,view):view)})}
 async function settle(){await act(async()=>{while(jobs.size)await Promise.allSettled([...jobs]);await Promise.resolve()})}
 async function unmount(){if(mounted){await act(async()=>root.unmount());mounted=false}}
 t.after(async()=>{await unmount();for(const m of managers)m.dispose();assert.equal(resources.size,0,'BLOCKING: leaked object URL');dom.window.close();for(const k of globals){const old=saved.get(k);if(old)Object.defineProperty(globalThis,k,old);else delete globalThis[k]}})
 return {render,settle,unmount,exposed,resources,managers,dom,act,photos:()=>[...dom.window.document.querySelectorAll('img')].map(i=>i.getAttribute('data-ref'))}
}
const messages=refs=>refs.map(ref=>({content:'![synthetic]('+ref+')'}))
test('historical B1 snapshot matches exact approved commit, source and AST hash',()=>{
 const root=process.cwd(),source=cp.execFileSync('git',['-c','safe.directory='+root,'show',baseline.commit+':'+baseline.file],{encoding:'utf8',env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}})
 assert.equal(hash(Buffer.from(source)),baseline.fileSHA256);assert.equal(hash(Buffer.from(baseline.signature+'\n'+baseline.effect)),'69ec722a6e099b50f4ef9a1b1e9ca337ea3f5e117a72533e8913e13aed9a638e');assert(source.includes(baseline.signature));assert(source.includes(baseline.effect))
})
test('real React19 production photo hooks reconcile history incrementally: 5 -> 3 GET',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=[1,2,3].map(n=>h.seed('u','female_model',n)),view=historyView(t,h),economy=h.economy()
 await view.render({owner:'u',character:1,messages:messages(p.slice(0,2).map(p=>p.ref))});await view.settle();assert.equal(h.r2.counters.GET,2);const urls=[...view.resources]
 await view.render({owner:'u',character:1,messages:messages(p.map(p=>p.ref))});await view.settle();assert.equal(h.r2.counters.GET,3);assert.equal(h.r2.counters.clientBytes,69);assert.equal(view.photos().length,3);assert(urls.every(u=>view.resources.has(u)));assert.equal(h.economy(),economy)
 record(t,'B2-REACT-INCREMENTAL',{counts:h.r2.snapshot(),react:require('react').version,productionHookFragment:true})
})
test('history and offer pointing to same photo authorize once in one reconciliation',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed(),view=historyView(t,h,{offerReference:p.ref})
 await view.render({owner:'u',character:1,messages:[...messages([p.ref,p.ref]),{content:'locked:1@'}]});await view.settle()
 assert.equal(h.r2.counters.GET,1);assert.equal(h.r2.counters.descriptorPOST,1);assert.equal(h.r2.counters.authorizationQueries,2);assert.deepEqual(view.photos(),[p.ref])
})
test('React context changes and explicit reload hide old URLs and require fresh authorization',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed(),view=historyView(t,h),props={owner:'u',character:1,session:1,messages:messages([p.ref])}
 await view.render(props);await view.settle();const first=view.exposed.current.photoBlobs[p.ref];assert(first)
 await view.render({...props,session:2});await view.settle();assert.equal(h.r2.counters.GET,2);assert(!view.resources.has(first))
 await view.act(async()=>view.exposed.current.reload());await view.settle();assert.equal(h.r2.counters.GET,3)
 await view.render({...props,session:2,status:'auth_error'});assert.deepEqual(view.photos(),[]);assert.equal(view.resources.size,0)
})
test('late response cannot cross user or character; no unauthorized R2 GET',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed(),q=h.seed('other','male_actor',2),gate=barrier(1);let held=false
 h.r2.controls.beforeGet=key=>{if(key===p.key&&!held){held=true;return gate.arrive()}}
 const view=historyView(t,h);await view.render({owner:'u',character:1,messages:messages([p.ref])});await gate.entered
 await view.render({owner:'other',character:2,messages:messages([q.ref])});gate.release();await view.settle();assert.deepEqual(view.photos(),[q.ref],'BLOCKING: cross-user late result');assert.equal(view.resources.size,1)
 const before=h.r2.counters.GET;await view.render({owner:'other',character:2,messages:messages([p.ref])});await view.settle();assert.deepEqual(view.photos(),[]);assert.equal(h.r2.counters.GET,before)
})
test('actual React StrictMode cleanup/remount and visibility invalidation leave no leaked URLs',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=h.seed(),view=historyView(t,h,{strict:true});await view.render({owner:'u',character:1,messages:messages([p.ref])});await view.settle()
 assert.deepEqual(view.photos(),[p.ref]);assert.equal(view.resources.size,1);assert(view.managers.length>=2,'StrictMode must exercise setup/cleanup/setup')
 await view.act(async()=>{Object.defineProperty(view.dom.window.document,'visibilityState',{value:'hidden',configurable:true});view.dom.window.document.dispatchEvent(new view.dom.window.Event('visibilitychange'))})
 assert.deepEqual(view.photos(),[]);assert.equal(view.resources.size,0)
 await view.act(async()=>{Object.defineProperty(view.dom.window.document,'visibilityState',{value:'visible',configurable:true});view.dom.window.document.dispatchEvent(new view.dom.window.Event('visibilitychange'))});await view.settle();assert.deepEqual(view.photos(),[p.ref]);assert.equal(view.resources.size,1)
 await view.unmount();assert.equal(view.resources.size,0);assert(view.managers.every(m=>m.stats().retainedBytes===0&&m.stats().reservedBytes===0))
})

test('explicit UI action recovers photo33 after the object limit, and returning to history requires another action',{timeout:30000},async t=>{
 const h=memoryRoom(t),p=Array.from({length:33},(_,i)=>h.seed('u','female_model',i+1)),view=historyView(t,h),props={owner:'u',character:1,messages:messages(p.map(x=>x.ref))},economy=h.economy()
 await view.render(props);await view.settle();assert.equal(view.photos().length,32);assert.equal(h.r2.counters.GET,32);assert.equal(view.exposed.current.photoIssue(p[32].ref),'limit');assert(!view.photos().includes(p[32].ref));const old=[...view.resources]
 const button=view.dom.window.document.createElement('div');button.innerHTML=view.exposed.current.recoveryButton(p[32].ref);const target=button.querySelector('button');assert.equal(target.textContent,'Volver a cargar foto');assert.equal(decodeURIComponent(target.getAttribute('data-photo-retry-ref')),p[32].ref)
 const source=fs.readFileSync('app/chat/[id]/page.tsx','utf8'),start=source.indexOf("const photoRetry=target.closest('[data-photo-retry]')"),end=source.indexOf('          if (longPressFired.current)',start);assert(start>=0&&end>start)
 const ctx={exports:{},retryPrivatePhoto:reference=>view.exposed.current.retry(reference),requestPhotoRecovery:()=>view.exposed.current.recover()};vm.runInNewContext('exports.retry=(target)=>{'+source.slice(start,end)+'}',ctx)
 await view.act(async()=>ctx.exports.retry(target));await view.settle();assert.deepEqual(view.photos(),[p[32].ref]);assert.equal(h.r2.counters.GET,33);assert.equal(view.exposed.current.recoveryReference,p[32].ref);assert.equal(view.resources.size,1);assert(old.every(u=>!view.resources.has(u)));await view.settle();assert.equal(h.r2.counters.GET,33,'No automatic return/refetch loop')
 await view.act(async()=>view.exposed.current.recover());await view.settle();assert.equal(view.exposed.current.recoveryReference,null);assert.equal(view.photos().length,32);assert.equal(h.r2.counters.GET,65);assert.equal(h.economy(),economy)
 record(t,'B2-C2-UI',{explicitSingleRecoveryGET:1,automaticRetries:0,counts:h.r2.snapshot()})
})
