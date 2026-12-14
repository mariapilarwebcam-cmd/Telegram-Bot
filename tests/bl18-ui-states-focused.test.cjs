'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const ROOT=path.resolve(__dirname,'..')
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const profile=id=>({telegram_id:id,gems:500,purchased_gems:500,bonus_gems:0,interested_in:'both'})
function elements(tree,predicate){const result=[];const visit=n=>{if(!n)return;if(Array.isArray(n)){n.forEach(visit);return}if(typeof n==='object'){if(predicate(n))result.push(n);visit(n.props?.children)}};visit(tree);return result}
function text(tree){if(tree==null)return '';if(Array.isArray(tree))return tree.map(text).join('');return typeof tree==='object'?text(tree.props?.children):String(tree)}
function harness(file,options={}){
 let cursor=0,dirty=false,tree,now=0,nextId=0,mounted=true,afterUnmountWrites=0
 const slots=[],effects=new Map(),pending=[],timers=new Map(),frames=new Map(),requests=[],writes=[],routes=[]
 let identity={user:profile('A'),loading:false,lang:'es',refresh:async()=>{},setUser:x=>writes.push(x),...options.context}
 const React={useRef:v=>{const i=cursor++;if(!(i in slots))slots[i]={current:v};return slots[i]},useState:v=>{const i=cursor++;if(!(i in slots))slots[i]=typeof v==='function'?v():v;return [slots[i],x=>{if(!mounted)afterUnmountWrites++;slots[i]=typeof x==='function'?x(slots[i]):x;dirty=true}]},useEffect:(fn,deps)=>{const i=cursor++,old=effects.get(i);if(!old||deps.some((v,j)=>!Object.is(v,old.deps[j]))){effects.set(i,{fn,deps,cleanup:old?.cleanup});pending.push(i)}}}
 const jsx=(type,props)=>({type,props}),BootstrapNotice=()=>null
 const fetch=async(url,init)=>{requests.push({url,init});if(options.fetch)return options.fetch(url,init);if(url==='/api/subscription')return Response.json({active:false});if(url==='/api/characters')return Response.json({characters:[]});return Response.json({chats:[]})}
 const storage=new Map(),port={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}
 const requireModule=id=>{
  if(id==='react')return React
  if(id==='react/jsx-runtime')return {jsx,jsxs:jsx}
  if(id==='react-dom')return {flushSync:fn=>fn()}
  if(id==='next/navigation')return {useRouter:()=>({push:route=>routes.push(route)})}
  if(id==='@/lib/UserContext')return {useUser:()=>identity,BootstrapNotice}
  if(id==='@/lib/telegram-fetch')return {tgFetch:fetch}
  if(id==='@/lib/i18n')return {getTranslations:()=>({noChatsYet:'EMPTY-CONFIRMED',chats:'Chats',viewCharacters:'Characters',levelFriend:'AMIGOS',levelClose:'CERCANOS'})}
  if(id==='@/lib/gacha-request-client')return {
   hasPendingGacha:()=>options.pendingSpin??false,
   requestGacha:async input=>input.recoverOnly
    ? options.recoverSpin?.(input)??Response.json({error:'none'},{status:409})
    : options.spin(input),
  }
  if(id==='@/lib/constants')return {GACHA_ARCHETYPES:[],CHARACTER_NAMES_FEMALE:{},CHARACTER_NAMES_MALE:{},getDisplayName:x=>x.character_name,getCharacterImageUrl:()=>''}
  if(id==='@/lib/levels')return require('./helpers/narrative-memory-harness.cjs').loader()('lib/levels.ts')
  if(id==='@/lib/outfits')return {getItemImageUrl:()=>'',groupOutfitInventory:x=>x,getOutfitName:x=>x}
  if(id==='@/lib/posthog')return {optionalAnalyticsEnabled:()=>false,setOptionalAnalyticsEnabled(){},ANALYTICS_PREFERENCE_EVENT:'none'}
  if(id.startsWith('@/components/'))return new Proxy({},{get:()=>()=>null})
  throw Error('Unexpected dependency '+id)
 }
 const exports={},source=ts.transpileModule(fs.readFileSync(path.join(ROOT,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
 vm.runInNewContext(source+(options.component?'\nexports.ProactiveNotificationSettings=ProactiveNotificationSettings;':''),{exports,require:requireModule,Response,AbortController,AbortSignal,window:{innerWidth:360,innerHeight:700,addEventListener(){},removeEventListener(){}},document:{},localStorage:port,console:{log(){},warn(){},error(){}},process:{env:{}},performance:{now:()=>now},requestAnimationFrame:fn=>{const id=++nextId;frames.set(id,fn);return id},cancelAnimationFrame:id=>frames.delete(id),setTimeout:(fn,ms)=>{const id=++nextId;timers.set(id,{fn,at:now+ms});return id},clearTimeout:id=>timers.delete(id)},{filename:file})
 const target=options.component?exports[options.component]:exports.default
 function render(){cursor=0;dirty=false;tree=target({lang:'es'});return tree}
 function flush(){while(pending.length){const i=pending.shift(),e=effects.get(i);e.cleanup?.();e.cleanup=e.fn()}}
 async function settle(){for(let i=0;i<35;i++){await Promise.resolve();if(dirty){render();flush()}}}
 return {requests,writes,routes,BootstrapNotice,get tree(){return tree},get afterUnmountWrites(){return afterUnmountWrites},get timers(){return timers},async mount(){render();flush();await settle()},settle,async update(context){identity={...identity,...context};render();flush();await settle()},async advance(ms){now+=ms;for(let n=0;n<20;n++){const due=[...timers].filter(([,t])=>t.at<=now);if(!due.length)break;for(const[id,t]of due){timers.delete(id);t.fn()}await settle()}},unmount(){mounted=false;for(const e of effects.values())e.cleanup?.()},buttons(){return elements(tree,n=>n.type==='button')},find(predicate){return elements(tree,predicate)[0]}}
}
const chat=(id,name)=>({id,character_name:name,archetype:'actor',gender:'female',messageCount:1,lastMessage:name})
test('chat list uses the conversation level for Maya at 28 messages',async()=>{
 const {getLevelFromMessages,getNextLevelThreshold}=require('./helpers/narrative-memory-harness.cjs').loader()('lib/levels.ts')
 const h=harness('app/chats/page.tsx',{fetch:async()=>Response.json({chats:[{...chat(1,'Maya'),messageCount:28}]})})
 await h.mount()
 assert.equal(text(h.find(node=>node.props?.className==='level-badge')),'CERCANOS')
 assert.equal(getNextLevelThreshold(getLevelFromMessages(28).level),40)
 h.unmount()
})
test('chat list rejects delayed previous-owner responses and preserves only the current list',async()=>{const a=deferred(),b=deferred();let count=0;const h=harness('app/chats/page.tsx',{fetch:()=>++count===1?a.promise:b.promise});await h.mount();await h.update({user:profile('B')});b.resolve(Response.json({chats:[chat(2,'CURRENT-B')]}));await h.settle();a.resolve(Response.json({chats:[chat(1,'PRIVATE-A')]}));await h.settle();assert(text(h.tree).includes('CURRENT-B'));assert(!text(h.tree).includes('PRIVATE-A'));h.unmount()})
test('chat list differentiates HTTP failures from a durably confirmed empty list',async()=>{let ok=false;const h=harness('app/chats/page.tsx',{fetch:async()=>ok?Response.json({chats:[]}):Response.json({error:'down'},{status:503})});await h.mount();assert(h.find(n=>n.props?.role==='alert'));assert(!text(h.tree).includes('EMPTY-CONFIRMED'));ok=true;h.buttons().find(n=>text(n)==='Reintentar').props.onClick();await h.settle();assert(text(h.tree).includes('EMPTY-CONFIRMED'));h.unmount()})
test('chat list refuses malformed successful responses and exposes a retry',async()=>{const h=harness('app/chats/page.tsx',{fetch:async()=>Response.json({})});await h.mount();assert(h.find(n=>n.props?.role==='alert'));h.unmount()})
test('chat-list unmount prevents late state updates',async()=>{const gate=deferred(),h=harness('app/chats/page.tsx',{fetch:()=>gate.promise});await h.mount();h.unmount();gate.resolve(Response.json({chats:[chat(1,'LATE')]}));await h.settle();assert.equal(h.afterUnmountWrites,0)})
for(const status of ['auth_error','temporary_error','outside_telegram'])test('gacha renders recoverable bootstrap for '+status,async()=>{const h=harness('app/gacha/page.tsx',{context:{user:null,status}});await h.mount();assert.equal(h.tree.type,h.BootstrapNotice);h.unmount()})
const prize=(name='ORIGINAL')=>({request_id:name,reward_type:'bonus_gems',tier:'common',item_key:'15',reward_details:name,remaining_purchased_gems:450,remaining_gems:450,remaining_bonus_gems:15})
async function fast(h){h.find(n=>typeof n.props?.onClick==='function'&&/MODO.*OFF/.test(text(n))).props.onClick();await h.settle()}
const spinButton=h=>h.buttons().find(n=>n.props.className==='spin-btn')
for (const [lang, label] of [['es','Ir a la tienda de gemas'],['en','Go to the gem shop']]) {
 test('gacha with 49 purchased gems offers the shop without initiating a paid spin in '+lang, async () => {
  const h = harness('app/gacha/page.tsx',{
   context:{user:{...profile('A'),purchased_gems:49},lang},
   spin:()=>assert.fail('cannot initiate a paid spin'),
  })
  await h.mount()
  await spinButton(h).props.onClick()
  await h.settle()
  assert.match(text(h.find(node=>node.props.role==='status')), /50/)
  assert.equal(text(spinButton(h)).includes('GIRANDO'),false)
  assert.deepEqual(h.writes,[])
  h.buttons().find(button=>text(button)===label).props.onClick()
  assert.deepEqual(h.routes,['/shop'])
  h.unmount()
 })
}
test('gacha shows a shop action without starting the animation when the server rejects the balance', async () => {
 const reply=deferred()
 const h=harness('app/gacha/page.tsx',{context:{lang:'en'},spin:()=>reply.promise})
 await h.mount()
 const pending=spinButton(h).props.onClick()
 await h.settle()
 assert.match(text(spinButton(h)),/CHECKING/)
 assert.doesNotMatch(text(spinButton(h)),/GIRANDO/)
 assert.equal(spinButton(h).props.disabled,true)
 reply.resolve(Response.json({error:'insufficient_gems',message:'Do not display internal details'},{status:402}))
 await pending
 await h.settle()
 assert.doesNotMatch(text(h.tree),/insufficient_gems|internal details/)
 assert.equal(spinButton(h).props.disabled,false)
 assert.deepEqual(h.writes,[])
 h.buttons().find(button=>text(button)==='Go to the gem shop').props.onClick()
 assert.deepEqual(h.routes,['/shop'])
 h.unmount()
})
test('gacha retains read-only recovery with no paid gems and does not create a new spin', async () => {
 let recoveries=0
 const h=harness('app/gacha/page.tsx',{
  context:{user:{...profile('A'),purchased_gems:0}},
  pendingSpin:true,spin:()=>assert.fail('no new spin'),
  recoverSpin:()=>{recoveries++;return Response.json({error:'gacha_operation_not_found'},{status:404})},
 })
 await h.mount()
 assert.match(text(spinButton(h)),/RECUPERAR GIRO/)
 await spinButton(h).props.onClick()
 await h.settle()
 assert.equal(recoveries,2)
 assert.deepEqual(h.writes,[])
 h.unmount()
})
test('gacha still lets the server decide the weekly VIP free spin when the balance is zero', async () => {
 const h=harness('app/gacha/page.tsx',{
  context:{user:{...profile('A'),purchased_gems:0}},
  fetch:async()=>Response.json({active:true}),
  spin:async input=>{
   assert.equal(input.recoverOnly,false)
   return Response.json({...prize('VIP-FREE'),remaining_purchased_gems:0,remaining_gems:0,is_free_spin:true})
  },
 })
 await h.mount()
 await fast(h)
 await spinButton(h).props.onClick()
 await h.settle()
 await h.advance(600)
 assert.match(text(h.tree),/VIP-FREE/)
 assert.equal(h.writes[0].purchased_gems,0)
 h.unmount()
})
test('gacha keeps one captured prize until presentation and cannot start a second spin during landing',async()=>{let count=0;const h=harness('app/gacha/page.tsx',{spin:async()=>{count++;return Response.json(prize())}});await h.mount();await fast(h);await spinButton(h).props.onClick();await h.settle();assert.equal(spinButton(h).props.disabled,true);await spinButton(h).props.onClick();assert.equal(count,1);await h.advance(600);assert(text(h.tree).includes('ORIGINAL'));assert.equal(spinButton(h).props.disabled,false);h.unmount()})
test('gacha cancels scheduled presentation when unmounted',async()=>{const h=harness('app/gacha/page.tsx',{spin:async()=>Response.json(prize())});await h.mount();await fast(h);await spinButton(h).props.onClick();await h.settle();assert(h.timers.size>0);h.unmount();assert.equal(h.timers.size,0);await h.advance(5000);assert.equal(h.afterUnmountWrites,0)})
test('gacha ignores a spin response from the previous account and never applies its balance',async()=>{const gate=deferred(),h=harness('app/gacha/page.tsx',{spin:()=>gate.promise});await h.mount();const pending=spinButton(h).props.onClick();await h.update({user:profile('B')});gate.resolve(Response.json(prize('PRIVATE-A')));await pending;await h.settle();await h.advance(5000);assert(!text(h.tree).includes('PRIVATE-A'));assert.equal(h.writes.length,0);h.unmount()})
test('notification reads are synchronously serialized even before React renders busy state',async()=>{const gate=deferred(),h=harness('app/settings/page.tsx',{component:'ProactiveNotificationSettings',fetch:()=>gate.promise});await h.mount();const click=h.buttons()[0].props.onClick;click();click();assert.equal(h.requests.length,1);gate.resolve(Response.json({ok:true,preference:{enabled:false,version:1,timezone:null}}));await h.settle();h.unmount()})
test('notification save prevents an overlapping reload and preserves the confirmed version',async()=>{const gate=deferred();let reads=0;const h=harness('app/settings/page.tsx',{component:'ProactiveNotificationSettings',fetch:async(_url,init)=>init?.method==='PUT'?gate.promise:Response.json({ok:true,preference:{enabled:false,version:++reads,timezone:null}})});await h.mount();await h.buttons()[0].props.onClick();await h.settle();const save=h.buttons().find(n=>text(n)==='Guardar avisos').props.onClick;save();h.buttons()[0].props.onClick();assert.equal(h.requests.length,2);gate.resolve(Response.json({ok:true,preference:{enabled:false,version:2,timezone:null}}));await h.settle();assert(!h.find(n=>n.props?.role==='alert'));h.unmount()})
test('notification owner change invalidates an earlier response',async()=>{const gate=deferred(),h=harness('app/settings/page.tsx',{component:'ProactiveNotificationSettings',fetch:()=>gate.promise});await h.mount();h.buttons()[0].props.onClick();await h.update({user:profile('B')});gate.resolve(Response.json({ok:true,preference:{enabled:true,version:12,timezone:'America/Santiago'}}));await h.settle();const inputs=elements(h.tree,n=>n.type==='input');assert.equal(inputs[0].props.checked,false);assert.equal(inputs[1].props.value,'');h.unmount()})
test('notification unmount prevents late state updates',async()=>{const gate=deferred(),h=harness('app/settings/page.tsx',{component:'ProactiveNotificationSettings',fetch:()=>gate.promise});await h.mount();h.buttons()[0].props.onClick();h.unmount();gate.resolve(Response.json({ok:true,preference:{enabled:true,version:2,timezone:'UTC'}}));await h.settle();assert.equal(h.afterUnmountWrites,0)})

test('a previous spin fallback cannot finish a later spin',async()=>{let n=0;const h=harness('app/gacha/page.tsx',{spin:async()=>Response.json(prize('PRIZE-'+(++n)))});await h.mount();await spinButton(h).props.onClick();await h.settle();await h.advance(50);h.buttons().find(n=>n.props.className==='skip-btn visible').props.onClick();await h.settle();await h.advance(600);assert(text(h.tree).includes('PRIZE-1'));await spinButton(h).props.onClick();await h.settle();await h.advance(50);await h.advance(2950);await h.advance(600);assert.equal(spinButton(h).props.disabled,true);assert(!text(h.tree).includes('PRIZE-2'));h.buttons().find(n=>n.props.className==='skip-btn visible').props.onClick();await h.settle();await h.advance(600);assert(text(h.tree).includes('PRIZE-2'));h.unmount()})
test('gacha leaves a durable operation to recovery when its response arrives after unmount',async()=>{const gate=deferred(),h=harness('app/gacha/page.tsx',{spin:()=>gate.promise});await h.mount();const pending=spinButton(h).props.onClick();h.unmount();gate.resolve(Response.json(prize('LATE')));await pending;await h.settle();assert.equal(h.afterUnmountWrites,0);assert.equal(h.writes.length,0)})

test('chat list invalidates a delayed response when the same owner starts another session',async()=>{const old=deferred(),fresh=deferred();let n=0;const h=harness('app/chats/page.tsx',{fetch:()=>++n===1?old.promise:fresh.promise});await h.mount();await h.update({sessionVersion:1});fresh.resolve(Response.json({chats:[chat(2,'FRESH-SESSION')]}));await h.settle();old.resolve(Response.json({chats:[chat(1,'OLD-SESSION')]}));await h.settle();assert(text(h.tree).includes('FRESH-SESSION'));assert(!text(h.tree).includes('OLD-SESSION'));h.unmount()})
test('gacha does not apply an old spin presentation or balance after same-owner session renewal',async()=>{const gate=deferred(),h=harness('app/gacha/page.tsx',{spin:()=>gate.promise});await h.mount();const pending=spinButton(h).props.onClick();await h.update({sessionVersion:1});gate.resolve(Response.json(prize('OLD-SESSION')));await pending;await h.settle();await h.advance(5000);assert(!text(h.tree).includes('OLD-SESSION'));assert.equal(h.writes.length,0);assert.equal(spinButton(h).props.disabled,false);h.unmount()})
test('notification loading rejects obsolete responses from the same owner previous session',async()=>{const gate=deferred(),h=harness('app/settings/page.tsx',{component:'ProactiveNotificationSettings',fetch:()=>gate.promise});await h.mount();h.buttons()[0].props.onClick();await h.update({sessionVersion:1});gate.resolve(Response.json({ok:true,preference:{enabled:true,version:20,timezone:'UTC'}}));await h.settle();const inputs=elements(h.tree,n=>n.type==='input');assert.equal(inputs[0].props.checked,false);assert.equal(inputs[1].props.value,'');h.unmount()})
