'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript')
const root=path.resolve(__dirname,'..')
const profile=(extra={})=>({telegram_id:'123',first_name:'Synthetic',username:null,gems:10,language:'es',hook_messages_remaining:0,referral_code:'ABC',total_referrals:0,streak_count:0,longest_streak:0,last_daily_claim:null,age_verified:false,gender:null,interested_in:null,onboarding_complete:false,...extra})
function harness(options={}){
 let now=1800000000000,nextTimer=0,cursor=0,currentPath=options.path||'/',context,dirty=false,lastTree,target=null
 const slots=[],effects=new Map(),pending=[],timers=new Map(),events=new Map(),requests=[],redirects=[],storage=new Map(),modules=new Map()
 const Clock=class extends Date{static now(){return now}}
 const window={Telegram:options.sdk===false?undefined:{WebApp:{initData:'synthetic-raw-123',initDataUnsafe:{user:{id:123,language_code:'es'},...(options.referral?{start_param:options.referral}:{})},ready(){},expand(){}}},addEventListener:(n,f)=>{if(!events.has(n))events.set(n,new Set());events.get(n).add(f)},removeEventListener:(n,f)=>events.get(n)?.delete(f)}
 const document={visibilityState:'visible',addEventListener:window.addEventListener,removeEventListener:window.removeEventListener}
 const React={createContext:value=>{context={value};context.Provider={provider:context};return context},useContext:c=>c.value,useRef:value=>{const i=cursor++;if(!(i in slots))slots[i]={current:value};return slots[i]},useState:value=>{const i=cursor++;if(!(i in slots))slots[i]=typeof value==='function'?value():value;return[slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v;dirty=true}]},useEffect:(create,deps)=>{const i=cursor++,old=effects.get(i),changed=!old||deps.length!==old.deps.length||deps.some((x,j)=>!Object.is(x,old.deps[j]));if(changed){effects.set(i,{create,deps,cleanup:old?.cleanup});pending.push(i)}}}
 const jsx=(_type,props)=>{if(_type?.provider)_type.provider.value=props.value;return {type:_type,props}}
 const sessionStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}
 const navigation={useRouter:()=>router,usePathname:()=>currentPath},router={replace:p=>redirects.push(p),push:p=>redirects.push(p)}
 const timer=(fn,ms)=>{const id=++nextTimer;timers.set(id,{at:now+ms,fn});return id}
 const transport=async(url,init)=>{requests.push({url,init});return options.fetch?options.fetch(url,init,requests):Response.json({user:profile(options.user)})}
 function load(file){if(modules.has(file))return modules.get(file);const exports={};modules.set(file,exports);const source=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;vm.runInNewContext(source,{exports,Date:Clock,URL,URLSearchParams,Headers,Request,Response,AbortSignal,AbortController,Uint8Array,Buffer,Promise,window,document,sessionStorage,setTimeout:timer,clearTimeout:id=>timers.delete(id),fetch:transport,console:{log(){},warn(){},error(){}},require(id){if(id==='react')return React;if(id==='react/jsx-runtime')return {jsx,jsxs:jsx};if(id==='next/navigation')return navigation;if(id==='@/lib/i18n')return {getLanguage:x=>x==='en'?'en':'es',getTranslations:()=>({})};if(id==='@/lib/posthog')return {identifyUser(){},optionalAnalyticsEnabled:()=>false,setOptionalAnalyticsEnabled:()=>false,ANALYTICS_PREFERENCE_EVENT:'test:analytics',Analytics:{onboardingCompleted(){}}};if(id==='@/lib/UserContext')return load('lib/UserContext.tsx');if(id.startsWith('@/')){const base=id.slice(2);return load(base+(fs.existsSync(path.join(root,base+'.tsx'))?'.tsx':'.ts'))};throw Error('Forbidden import '+id)}},{filename:file});return exports}
 const api=load('lib/UserContext.tsx')
 const chrome=()=>null
 modules.set('app/TonProviderClient.tsx',{TonProviderClient:chrome})
 modules.set('components/BottomNav.tsx',{default:()=>null})
 modules.set('components/SwipeBack.tsx',{default:()=>null})
 modules.set('components/LanguageVoicePreferences.tsx',{default:()=>null})
 modules.set('components/ConversationStylePreference.tsx',{default:()=>null})
 const {AppAccess}=load('app/AppAccess.tsx')
 function render(){
  cursor=0;dirty=false
  if(target)lastTree=target()
  else{api.UserProvider({children:null});lastTree=AppAccess({children:{type:'private-page',props:{}}})}
  return context.value
 }
 function flushEffects(){while(pending.length){const i=pending.shift(),e=effects.get(i);e.cleanup?.();e.cleanup=e.create()}}
 async function settle(){for(let i=0;i<35;i++){await Promise.resolve();if(dirty){render();flushEffects()}}}
 async function mount(){render();flushEffects();await settle()}
 async function advance(ms){now+=ms;for(let i=0;i<50;i++){const due=[...timers.entries()].filter(([,t])=>t.at<=now);if(!due.length)break;for(const[id,t]of due){timers.delete(id);t.fn()}await settle()}}
 function event(name){for(const f of [...events.get(name)||[]])f()}
 function replayEffects(){for(const e of effects.values()){e.cleanup?.();e.cleanup=e.create()}}
 function cleanup(){for(const e of effects.values())e.cleanup?.()}
 return {api,load,window,document,storage,requests,redirects,mount,advance,settle,event,replayEffects,cleanup,chrome,get value(){return context.value},get tree(){return lastTree},async page(file,value){slots.length=0;effects.clear();pending.length=0;context.value={...context.value,...value};target=()=>load(file).default();render();flushEffects();await settle()},setPath(p){currentPath=p;render();flushEffects()}}
}
test('initial bootstrap uses one verified GET and never falls back to an init-user write',async()=>{const h=harness();await h.mount();assert.equal(h.value.status,'ready');assert.equal(h.value.isTelegram,true);assert.equal(h.value.loading,false);assert.equal(h.value.user.telegram_id,'123');assert.deepEqual(h.requests.map(x=>x.url),['/api/me']);h.cleanup()})
test('401 differs from outside Telegram and does not trigger init-user fallback',async()=>{const h=harness({fetch:async()=>Response.json({error:'No autorizado'},{status:401})});await h.mount();assert.equal(h.value.status,'auth_error');assert.equal(h.value.isTelegram,true);assert.equal(h.value.loading,false);assert.deepEqual(h.requests.map(x=>x.url),['/api/me']);h.cleanup()})
test('503 respects Retry-After and focus later recovers ready state',async()=>{let available=false;const h=harness({fetch:async()=>available?Response.json({user:profile()}):Response.json({error:'unavailable'},{status:503,headers:{'Retry-After':'2'}})});await h.mount();assert.equal(h.value.status,'temporary_error');assert.equal(h.value.isTelegram,true);h.event('focus');await h.settle();assert.equal(h.requests.length,1);await h.advance(2000);available=true;h.event('focus');await h.settle();assert.equal(h.value.status,'ready');assert.equal(h.value.loading,false);assert.equal(h.requests.length,2);h.cleanup()})
test('429 is temporary, preserves Retry-After, and never becomes an account creation attempt',async()=>{const h=harness({fetch:async()=>Response.json({error:'limited'},{status:429,headers:{'Retry-After':'5'}})});await h.mount();assert.equal(h.value.status,'temporary_error');assert.equal(h.value.retryAfter,5);assert.equal(h.requests.length,1);h.cleanup()})
test('malformed HTTP200 cannot authenticate or install a partial user snapshot',async()=>{for(const value of [{},{user:{telegram_id:'123'}},{user:profile({telegram_id:'999'})}]){const h=harness({fetch:async()=>Response.json(value)});await h.mount();assert.equal(h.value.status,'temporary_error');assert.equal(h.value.user,null);assert.equal(h.value.loading,false);h.cleanup()}})
test('SDK absent reaches an explicit finite state and a later focus can recover',async()=>{const h=harness({sdk:false});await h.mount();for(let i=0;i<40;i++)await h.advance(250);assert.equal(h.value.status,'sdk_unavailable');assert.equal(h.value.loading,false);assert.equal(h.requests.length,0);h.window.Telegram={WebApp:{initData:'synthetic-raw-123',initDataUnsafe:{user:{id:123}}}};h.event('focus');await h.settle();assert.equal(h.value.status,'ready');h.cleanup()})
test('StrictMode setup-cleanup-setup does not strand bootstrap loading',async()=>{const h=harness({sdk:false});await h.mount();h.replayEffects();h.window.Telegram={WebApp:{initData:'synthetic-raw-123',initDataUnsafe:{user:{id:123}}}};await h.advance(250);assert.equal(h.value.status,'ready');assert.equal(h.value.loading,false);assert.equal(h.value.isTelegram,true);h.cleanup()})
test('focus and refresh during one active load share the existing flight',async()=>{let release;const gate=new Promise(r=>{release=r});const h=harness({fetch:async()=>{await gate;return Response.json({user:profile()})}});await h.mount();h.event('focus');h.event('online');const refresh=h.value.refresh();await h.settle();assert.equal(h.requests.length,1);release();await refresh;await h.settle();assert.equal(h.value.status,'ready');h.cleanup()})
test('path gate withholds the app shell for new and partially registered direct entries',async()=>{
 for(const user of [{},{age_verified:true},{age_verified:true,gender:'female'}]){
  for(const url of ['/','/chat/7','/shop']){
   const h=harness({path:url,user});await h.mount()
   assert.equal(h.tree.props.className,'spinner-full')
   assert.deepEqual(h.redirects,['/onboarding'])
   assert.deepEqual(h.requests.map(r=>r.url),['/api/me'])
   h.cleanup()
  }
 }
})
test('verified older and newly completed accounts can mount a private URL',async()=>{
 const complete={age_verified:true,gender:'female',interested_in:'both',onboarding_complete:true}
 const old=harness({path:'/chat/7',user:complete});await old.mount()
 assert.equal(old.tree.type,old.chrome);assert.deepEqual(old.redirects,[]);old.cleanup()
 const fresh=harness({path:'/onboarding',user:{age_verified:true,gender:'female'}});await fresh.mount()
 assert.equal(fresh.tree.props.className,'app-shell')
 fresh.value.setUser(profile(complete));await fresh.settle()
 fresh.setPath('/chat/7');await fresh.settle()
 assert.equal(fresh.tree.type,fresh.chrome);assert.deepEqual(fresh.redirects,[]);fresh.cleanup()
})
test('complete marker alone never presents incomplete historical profile as finished',async()=>{const h=harness({user:{onboarding_complete:true},path:'/'});await h.mount();assert(h.redirects.includes('/onboarding'));h.cleanup()})
test('snapshots require durable acknowledgement, signed owner and internally consistent state',async()=>{const h=harness(),state=h.load('lib/onboarding-state.ts'),user=profile(),onboarding=state.onboardingState(user),valid={ok:true,user,onboarding,next:onboarding.next};assert.equal(h.api.validatedOnboardingUser(valid,'123').telegram_id,'123');for(const bad of [{...valid,ok:false},{...valid,user:{...user,telegram_id:'999'}},{...valid,onboarding:{complete:true,next:'done'}},{...valid,next:'done'},{ok:true,user:{telegram_id:'123'}}])assert.throws(()=>h.api.validatedOnboardingUser(bad,'123'),/invalid_onboarding_snapshot/);assert.equal(h.api.validatedOnboardingUser({...valid,ok:false,error:'onboarding_out_of_order'},'123',true).telegram_id,'123')})
test('transport combines caller cancellation with a bounded deadline and never retries',async()=>{const h=harness(),api=h.load('lib/telegram-fetch.ts'),controller=new AbortController();api.setInitDataRaw('synthetic-signature');await api.tgFetch('/api/me',{signal:controller.signal});assert.equal(h.requests.length,1);assert.equal(h.requests[0].init.headers.get('Authorization'),'tma synthetic-signature');assert.notEqual(h.requests[0].init.signal,controller.signal);controller.abort();assert.equal(h.requests[0].init.signal.aborted,true)})
test('pending referral survives a transient response and retries the same code after its deadline',async()=>{let tries=0;const h=harness({referral:'CODE',fetch:async url=>url==='/api/me'?Response.json({user:profile()}):++tries===1?Response.json({error:'unavailable'},{status:503,headers:{'Retry-After':'2'}}):Response.json({ok:true,durable:true})});h.storage.set('taboo_ref_123_CODE','confirmed:v2');h.storage.set('taboo_ref_pending:123','CODE');await h.mount();assert.equal(tries,1);assert.equal(h.storage.get('taboo_ref_pending:123'),'CODE');await h.advance(2000);assert.equal(tries,2);assert.equal(h.storage.has('taboo_ref_pending:123'),false);h.event('focus');await h.settle();assert.equal(tries,2);h.cleanup()})

function buttons(tree){const result=[];function visit(n){if(!n)return;if(Array.isArray(n)){for(const x of n)visit(x);return}if(typeof n==='object'){if(n.type==='button'&&typeof n.props?.onClick==='function')result.push(n);visit(n.props?.children)}}visit(tree);return result}
const ack=(h,user,extra={})=>{const onboarding=h.load('lib/onboarding-state.ts').onboardingState(user);return {ok:true,user,onboarding,next:onboarding.next,...extra}}
test('declining age closes the app without granting access or sending an age confirmation',async()=>{
 const h=harness();let closes=0;h.window.Telegram.WebApp.close=()=>{closes++}
 await h.page('app/onboarding/page.tsx',{user:profile(),loading:false,lang:'es'})
 await buttons(h.tree)[1].props.onClick();await h.settle()
 assert.equal(closes,1);assert.equal(buttons(h.tree).length,0)
 assert.equal(h.requests.length,0);assert.equal(h.value.user.age_verified,false)
})
test('onboarding page rejects malformed HTTP200 without optimistic age completion',async()=>{let updates=0,refresh=0;const h=harness({fetch:async()=>Response.json({ok:true})});await h.page('app/onboarding/page.tsx',{user:profile(),loading:false,lang:'es',setUser(){updates++},refresh:async()=>{refresh++}});await buttons(h.tree)[0].props.onClick();await h.settle();assert.equal(updates,0);assert.equal(refresh,1);assert.equal(h.value.user.age_verified,false);assert.equal(h.requests.length,1)})
test('onboarding page applies exact committed snapshot and uses its persisted next step',async()=>{const next=profile({age_verified:true});let installed;const h=harness({fetch:async()=>Response.json(ack(h,next))});await h.page('app/onboarding/page.tsx',{user:profile(),loading:false,lang:'es',setUser(value){installed=value;h.value.user=value},refresh:async()=>{}});await buttons(h.tree)[0].props.onClick();await h.settle();assert.deepEqual(JSON.parse(JSON.stringify(installed)),next);assert.equal(h.value.user.gender,null);assert.equal(h.requests.length,1)})
test('onboarding response lost after commit recovers by reading state without resending the mutation',async()=>{let refresh=0;const next=profile({age_verified:true});const h=harness({fetch:async()=>{throw Error('synthetic response lost')}});await h.page('app/onboarding/page.tsx',{user:profile(),loading:false,lang:'es',setUser(value){h.value.user=value},refresh:async()=>{refresh++;h.value.user=next}});await buttons(h.tree)[0].props.onClick();await h.settle();assert.equal(refresh,1);assert.equal(h.value.user.age_verified,true);assert.equal(h.requests.length,1)})
test('onboarding respects 429 Retry-After without silently retrying the save',async()=>{const h=harness({fetch:async()=>Response.json({error:'request_rate_limited'},{status:429,headers:{'Retry-After':'2'}})});await h.page('app/onboarding/page.tsx',{user:profile(),loading:false,lang:'es',setUser(){assert.fail('no ack')},refresh:async()=>{}});await buttons(h.tree)[0].props.onClick();await h.settle();assert.equal(buttons(h.tree)[0].props.disabled,true);await buttons(h.tree)[0].props.onClick();assert.equal(h.requests.length,1);await h.advance(1000);await h.advance(1000);assert.equal(buttons(h.tree)[0].props.disabled,false)})
test('settings never fabricates completed onboarding after a malformed preference response',async()=>{let updates=0,refresh=0;const h=harness({fetch:async()=>Response.json({ok:true})});await h.page('app/settings/page.tsx',{user:profile({age_verified:true,gender:'male',interested_in:'both',onboarding_complete:true}),loading:false,lang:'es',setUser(){updates++},refresh:async()=>{refresh++}});await buttons(h.tree).find(x=>x.props.disabled===false).props.onClick();await h.settle();assert.equal(updates,0);assert.equal(refresh,1)})

test('finishing onboarding retries an existing pending referral without replacing its code',async()=>{let attempts=0;const codes=[];const h=harness({referral:'NEW',fetch:async(url,init)=>{if(url==='/api/me')return Response.json({user:profile()});codes.push(JSON.parse(init.body).referral_code);if(++attempts===1)throw Error('synthetic connection loss');return Response.json({ok:true,durable:true})}});h.storage.set('taboo_ref_pending:123','ORIGINAL');await h.mount();assert.equal(attempts,1);h.value.setUser(profile({age_verified:true,gender:'male',interested_in:'both',onboarding_complete:true}));await h.settle();assert.equal(attempts,2);assert.deepEqual(codes,['ORIGINAL','ORIGINAL']);h.event('focus');await h.settle();assert.equal(attempts,2);h.cleanup()})

test('039 invalid local invitation yields once to the new Telegram code',async()=>{
 const codes=[]
 const h=harness({referral:'NEW',fetch:async(url,init)=>{
  if(url==='/api/me')return Response.json({user:profile()})
  const {referral_code:code}=JSON.parse(init.body)
  codes.push(code)
  return code==='STALE'
   ? Response.json({code:'referral_code_invalid'},{status:404})
   : Response.json({ok:true,durable:true,pending:true})
 }})
 h.storage.set('taboo_ref_pending:123','STALE')
 await h.mount()
 await new Promise(resolve=>setImmediate(resolve))
 await h.settle()
 assert.deepEqual(codes,['STALE','NEW'])
 assert.equal(h.storage.get('taboo_ref_123_NEW'),'confirmed:v2')
 h.event('focus');await h.settle()
 assert.deepEqual(codes,['STALE','NEW'])
 h.cleanup()
})
