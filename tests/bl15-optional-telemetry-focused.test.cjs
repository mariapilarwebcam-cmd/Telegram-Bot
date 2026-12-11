'use strict'
// Actual modules with synthetic SDK/HTTP boundaries only. Never contact analytics or payment services.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const root=path.resolve(__dirname,'..'),uuid='11111111-1111-4111-8111-111111111111'
function compile(file,deps={},env={},globals={}) {
 const exports={}
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,{exports,process:{env},URL,ArrayBuffer,Uint8Array,atob,Event,Response,Request,AbortSignal,Promise,console:{warn(){},log(){assert.fail('no logging')},error(){assert.fail('no logging')}},require(id){if(id in deps)return deps[id];if(id==='@/components/LanguageVoicePreferences')return compile('components/LanguageVoicePreferences.tsx',deps,env,globals);throw Error('Unexpected import '+id)},...globals})
 return exports
}
function fixture({enabled=true,configured=true,missing=false,throws, rejects,store}={}) {
 const storage=store||new Map(enabled?[['taboo:optional-analytics:v1','enabled']]:[])
 const calls=[],events=[],listeners=new Map();let config
 const window={localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},addEventListener(n,f){if(!listeners.has(n))listeners.set(n,new Set());listeners.get(n).add(f)},removeEventListener:(n,f)=>listeners.get(n)?.delete(f),dispatchEvent(e){for(const f of listeners.get(e.type)||[])f(e)}}
 const sdk={}
 for(const method of ['init','capture','identify','reset','opt_in_capturing','opt_out_capturing','stopSessionRecording'])sdk[method]=(...args)=>{
  calls.push(method)
  if(throws===method)throw Error('SYNTHETIC SDK failure')
  if(rejects===method)return Promise.reject(Error('SYNTHETIC SDK rejection'))
  if(method==='init'){config=args[1];config.loaded(sdk)}
  if(method==='capture'){const event=config.before_send({event:args[0],properties:{...args[1],distinct_id:uuid,telegram_id:'PRIVATE_OWNER',prompt:'PRIVATE_TEXT',url:'https://app.invalid/?initData=PRIVATE_TOKEN'}});if(event)events.push(event)}
 }
 const sanitizer=compile('lib/photo-telemetry.ts')
 const api=compile('lib/posthog.ts',{'posthog-js':missing?undefined:sdk,'./photo-telemetry':sanitizer},configured?{NEXT_PUBLIC_POSTHOG_KEY:'synthetic',NEXT_PUBLIC_POSTHOG_HOST:'https://analytics.invalid'}:{},{window})
 return {api,sdk,calls,events,window,listeners,storage,config:()=>config}
}
const media=(h,id='image:1')=>h.api.Analytics.imageGenerated({character_id:8,source:'generated',image_index:1,cost:20,free:false,level:2,event_id:id})
test('optional analytics defaults OFF and does not initialize, identify or capture',()=>{const h=fixture({enabled:false});h.api.initPostHog();h.api.identifyUser('PRIVATE_OWNER');media(h);h.api.capturePageView('/');assert.deepEqual(h.calls,[])})
test('missing provider configuration is a no-op',()=>{const h=fixture({configured:false});media(h);h.api.initPostHog();assert.deepEqual(h.calls,[])})
test('missing SDK does not escape the optional boundary',()=>{const h=fixture({missing:true});assert.doesNotThrow(()=>{media(h);h.api.identifyUser('123');h.api.resetUser()})})
for(const method of ['init','capture','reset','stopSessionRecording','opt_in_capturing','opt_out_capturing'])test('synchronous SDK '+method+' failure cannot escape',()=>{const h=fixture({throws:method});assert.doesNotThrow(()=>{h.api.initPostHog();media(h);h.api.resetUser();h.api.setOptionalAnalyticsEnabled(false);h.api.setOptionalAnalyticsEnabled(true)})})
for(const method of ['init','capture','reset','stopSessionRecording','opt_in_capturing','opt_out_capturing'])test('rejected SDK '+method+' promise is handled without delaying application',async()=>{const h=fixture({rejects:method});h.api.initPostHog();media(h);h.api.resetUser();h.api.setOptionalAnalyticsEnabled(false);h.api.setOptionalAnalyticsEnabled(true);await new Promise(r=>setImmediate(r))})
test('disable applies immediately to outgoing hooks and future captures; preference persists',()=>{const h=fixture();media(h);assert.equal(h.events.length,1);assert.equal(h.api.setOptionalAnalyticsEnabled(false),true);media(h,'image:2');assert.equal(h.events.length,1);assert.equal(h.config().before_send({event:'image_generated',properties:{cost:2}}),null);const reloaded=fixture({store:h.storage});media(reloaded);assert.deepEqual(reloaded.calls,[])})
test('storage denial fails closed and cannot prevent disabling this WebView',()=>{const h=fixture();h.api.initPostHog();h.window.localStorage.setItem=()=>{throw Error('storage unavailable')};assert.equal(h.api.setOptionalAnalyticsEnabled(false),false);assert.equal(h.api.optionalAnalyticsEnabled(),false);media(h);assert.equal(h.events.length,0)})
test('StrictMode effect setup/cleanup/setup initializes once, deduplicates pageviews and cleans listeners',()=>{const h=fixture();let effect
 const provider=compile('app/providers.tsx',{'react':{useEffect:f=>{effect=f}},'react/jsx-runtime':{jsx:(_type,props)=>props,Fragment:'fragment'},'next/navigation':{usePathname:()=>'/shop'},'@/lib/posthog':h.api},{},{window:h.window}).PostHogProvider
 provider({children:null});const cleanup=effect();cleanup();const cleanup2=effect();assert.equal(h.calls.filter(x=>x==='init').length,1);assert.equal(h.events.filter(x=>x.event==='$pageview').length,1);cleanup2();assert([...h.listeners.values()].every(s=>s.size===0))
})
test('no user identification or personal properties survive allowed events, including SDK additions',()=>{const h=fixture();h.api.identifyUser('123456789',{gender:'female',interested_in:'both'});media(h);const packet=JSON.stringify(h.events);for(const value of ['PRIVATE_OWNER','PRIVATE_TEXT','PRIVATE_TOKEN','123456789','gender','character_id','image_index','url','prompt'])assert(!packet.includes(value),value);assert.equal(h.events[0].properties.cost,20);assert(!h.calls.includes('identify'));assert.equal(h.config().autocapture,false);assert.equal(h.config().persistence,'memory')})
test('same durable result is emitted at most once locally, including after reload; replay never emits',()=>{const h=fixture();media(h);media(h);h.api.Analytics.imageGenerated({event_id:'image:2',replay:true});assert.equal(h.events.length,1);const next=fixture({store:h.storage});media(next);assert.equal(next.events.length,0);media(next,'image:3');assert.equal(next.events.length,1)})
test('invalid or missing durable identities cannot produce purchase/media facts',()=>{const h=fixture();h.api.Analytics.vipPurchased({plan:'weekly',method:'crypto'});h.api.Analytics.imageGenerated({event_id:'image:PRIVATE_OWNER'});assert.equal(h.events.length,0)})
test('bounded local receipts retain at most 256 opaque identities and no monetary records',()=>{const h=fixture();for(let i=1;i<=270;i++)media(h,'image:'+i);const receipts=JSON.parse(h.storage.get('taboo:optional-analytics-receipts:v1'));assert.equal(receipts.length,256);assert(receipts.every(x=>/^image:[0-9]+$/.test(x)))})
test('purchase callbacks, pending, already and incomplete responses never imply durable credit',()=>{const h=fixture(),reference='VIP_weekly_123_'+uuid;for(const data of [{status:'pending'},{status:'paid',already:true,subscription:{plan:'weekly',expires_at:'2027-01-01'}},{status:'paid'}])h.api.recordConfirmedVipCredit(data,reference,'weekly');h.api.recordConfirmedGemCredit({status:'paid',already:true,gems_added:100,usdt_amount:1,package_index:0},'TABOO_123_gems_0_'+'a'.repeat(32));assert.equal(h.events.length,0)})
test('confirmed durable credits use opaque invoice identities, exact server amounts, currency and local deduplication',()=>{const h=fixture(),reference='VIP_weekly_123_'+uuid,vip={status:'paid',subscription:{plan:'weekly',expires_at:'2027-01-01'}};h.api.recordConfirmedVipCredit(vip,reference,'weekly');h.api.recordConfirmedVipCredit(vip,reference,'weekly');h.api.recordConfirmedGemCredit({status:'paid',gems_added:123,usdt_amount:2.99,package_index:0},'TABOO_123_gems_0_'+'b'.repeat(32));assert.equal(h.events.length,2);assert.equal(h.events[0].properties.$insert_id,'vip:'+uuid);assert.equal(h.events[0].properties.price_usd,undefined);assert.equal(h.events[1].properties.amount,2.99);assert.equal(h.events[1].properties.currency,'USDT');assert(!JSON.stringify(h.events).includes('TABOO_123'))})
test('failed optional event dispatch is not retried as another purchase, generation or application error',()=>{const h=fixture({throws:'capture'});let business=0;media(h);business++;media(h);assert.equal(business,1);assert.equal(h.calls.filter(x=>x==='capture').length,1)})
test('real Home selection reaches confirmed navigation even when SDK capture throws',async()=>{
 const h=fixture({throws:'capture'});let requests=0,navigated=false,creating=null
 const source=fs.readFileSync(path.join(root,'app/page.tsx'),'utf8');const start=source.indexOf('  const pick = async');const end=source.indexOf('\n  }',start)+4
 const exports={};vm.runInNewContext(ts.transpileModule(source.slice(start,end)+'\nexports.pick=pick',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports,user:{},creating:null,isVipArchetype:()=>false,GACHA_ARCHETYPES:[],ownedGacha:[],isVip:false,Analytics:h.api.Analytics,setCreating:v=>{creating=v},tgFetch:async()=>{requests++;return Response.json({character_id:8})},router:{push:()=>{navigated=true}},alert:()=>assert.fail('analytics must not produce user error')})
 await exports.pick({archetype:'model',gender:'female',name:'Synthetic'});assert.equal(requests,1);assert(navigated);assert.equal(creating,'female_model')
})
function sentry(){return compile('lib/sentry-privacy.ts',{'./photo-telemetry':compile('lib/photo-telemetry.ts')})}
test('Sentry strips private bodies, user, nested contexts, prompts, exception text and breadcrumb payloads',()=>{const h=sentry(),secret='PRIVATE_SENTINEL',input={event_id:'a'.repeat(32),level:'error',request:{data:{message:secret},headers:{authorization:'Bearer '+secret}},message:secret,user:{id:secret,email:secret},contexts:{private:{prompt:secret},trace:{trace_id:'a'.repeat(32),op:'db',data:{prompt:secret}}},exception:{values:[{type:'TypeError',value:secret,stacktrace:{frames:[{filename:'/users/'+secret+'/route.ts',lineno:42,colno:1,vars:{prompt:secret},pre_context:[secret]}]}}]},breadcrumbs:[{category:'console',message:secret,data:{prompt:secret,status_code:503}}],spans:[{description:secret,op:'http.client',data:{'http.url':secret}}],extra:{cost:3,prompt:secret,nested:{message:secret}}};const out=h.minimizeSentryEvent(input);assert(!JSON.stringify(out).includes(secret));assert.equal(out.exception.values[0].type,'TypeError');assert.equal(out.exception.values[0].stacktrace.frames[0].lineno,42);assert.equal(out.exception.values[0].stacktrace.frames[0].filename,'route.ts');assert.equal(out.extra.cost,3);assert.equal(input.message,secret)})
test('Sentry allowlists reject arbitrary labels, URLs, credentials and user-looking filenames',()=>{const h=sentry();for(const hook of ['minimizeSentryEvent','minimizeSentrySpan','minimizeSentryBreadcrumb']){const out=h[hook]({category:'http',message:'SECRET',request:{url:'https://r2.cloudflarestorage.com/?X-Amz-Signature=SECRET'},data:{authorization:'Bearer SECRET',prompt:'SECRET'},op:'SECRET',exception:{values:[{type:'SECRET',value:'SECRET',stacktrace:{frames:[{filename:'SECRET.js'}]}}]}});assert(!JSON.stringify(out).includes('SECRET'))}})
test('Sentry does not invoke getters or forward source context',()=>{let read=0;const value={};Object.defineProperty(value,'message',{enumerable:true,get(){read++;throw Error('private')}});assert.doesNotThrow(()=>sentry().minimizeSentryEvent(value));assert.equal(read,0)})
test('private bytes are delivered without awaiting optional observation writes',async()=>{let fetched=0;const route=compile('app/api/photos/content/route.ts',{'@/lib/private-route':{withPrivateRoute:(_c,f)=>f},'@/lib/telegram-auth':{authenticateTelegramRequest:async()=>({ok:true,telegramId:'123'})},'@/lib/photo-catalog':{authorizedPhotoKey:async()=> 'private-object'},'@/lib/photo-r2':{privatePhotoStorageReady:()=>true,getPrivatePhoto:async()=>{fetched++;return new Uint8Array([1,2,3])}},'@/lib/photo-contracts':{parsePhotoReference:()=>({photoId:'photo',variant:'original'})}});const response=await route.GET(new Request('https://app.invalid/api/photos/content?photo_id=photo'));assert.equal(response.status,200);assert.deepEqual([...new Uint8Array(await response.arrayBuffer())],[1,2,3]);assert.equal(fetched,1)})

test('malformed technical metadata cannot make Sentry hooks throw',()=>{const h=sentry();assert.doesNotThrow(()=>h.minimizeSentryEvent({event_id:{message:'PRIVATE'},release:{value:'PRIVATE'},exception:{values:[null,42]}}))})
test('cross-tab changes disable and re-enable capture without repeated initialization',()=>{const h=fixture();let effect;compile('app/providers.tsx',{'react':{useEffect:f=>{effect=f}},'react/jsx-runtime':{jsx:()=>null,Fragment:'fragment'},'next/navigation':{usePathname:()=>'/shop'},'@/lib/posthog':h.api},{},{window:h.window}).PostHogProvider({children:null});const cleanup=effect();const storage=[...h.listeners.get('storage')][0];h.storage.set('taboo:optional-analytics:v1','disabled');storage({key:'taboo:optional-analytics:v1',newValue:'disabled'});media(h);assert(!h.api.optionalAnalyticsEnabled());h.storage.set('taboo:optional-analytics:v1','enabled');storage({key:'taboo:optional-analytics:v1',newValue:'enabled'});media(h);assert(h.api.optionalAnalyticsEnabled());assert.equal(h.events.filter(x=>x.event==='image_generated').length,1);assert.equal(h.calls.filter(x=>x==='init').length,1);cleanup()})

test('a never-settling SDK promise is not awaited and does not hold application work',()=>{const h=fixture();h.api.initPostHog();h.sdk.capture=()=>new Promise(()=>{});let business=false;assert.equal(media(h),undefined);business=true;assert(business)})
test('unknown media cost is omitted, not manufactured as zero',()=>{const h=fixture();h.api.Analytics.audioGenerated({event_id:'audio:41',character_id:8,level:1});assert.equal(h.events.length,1);assert(!Object.hasOwn(h.events[0].properties,'cost'))})
test('hostile telemetry property getters do not escape into business code',()=>{const h=fixture(),props={};Object.defineProperty(props,'replay',{enumerable:true,get(){throw Error('private getter')}});assert.doesNotThrow(()=>h.api.capture('image_generated',props))})

for(const lang of ['es','en'])test('Settings Privacy switch keeps device consent and ordering in '+lang,()=>{
 const h=fixture({store:new Map([['taboo:optional-analytics:v1','disabled']])})
 const jsx=(type,props)=>({type,props}),voices=()=>null,style=()=>null
 const Settings=compile('app/settings/page.tsx',{
  react:{useState:v=>[v,()=>{}],useEffect(){}},'react/jsx-runtime':{jsx,jsxs:jsx},'next/navigation':{useRouter:()=>({})},
  '@/components/CommercialPreferences':()=>null,'@/components/LanguageVoicePreferences':voices,'@/components/ConversationStylePreference':style,
  '@/lib/telegram-fetch':{tgFetch(){assert.fail('privacy preference must not mutate account')}},
  '@/lib/UserContext':{useUser:()=>({user:{telegram_id:'123'},loading:false,lang}),BootstrapNotice:()=>null},
  '@/lib/i18n':{getTranslations:()=>({})},'@/lib/posthog':h.api,
 },{},{window:h.window}).default
 const descendants=node=>Array.isArray(node)?node.flatMap(descendants):node?.props?[node,...descendants(node.props.children)]:[]
 const tree=Settings(),all=descendants(tree)
 const voiceIndex=all.findIndex(node=>node.type===voices),styleIndex=all.findIndex(node=>node.type===style)
 assert(voiceIndex>=0&&styleIndex===voiceIndex+1)
 const privacy=all.find(node=>node.type==='section'&&node.props['aria-labelledby']==='settings-privacy-heading')
 assert(all.indexOf(privacy)>styleIndex)
 const switches=all.filter(node=>node.props.role==='switch')
 assert.equal(switches.length,1)
 const [checkbox]=switches
 assert(descendants(privacy).includes(checkbox))
 const description=descendants(privacy).find(node=>node.props.id===checkbox.props['aria-describedby'])
 assert.match(description.props.children,lang==='es'?/Telegram y tus conversaciones/:/Telegram identity and conversations/)
 assert.equal(checkbox.props.checked,false)
 media(h);assert.deepEqual(h.calls,[])
 checkbox.props.onChange({target:{checked:true}});assert(h.api.optionalAnalyticsEnabled())
 media(h);assert.equal(h.events.length,1)
 checkbox.props.onChange({target:{checked:false}});assert(!h.api.optionalAnalyticsEnabled())
 assert.equal(h.storage.get('taboo:optional-analytics:v1'),'disabled')
 media(h,'image:2');assert.equal(h.events.length,1)
})

test('PostHog ingestion keeps its configured public project key and SDK envelope without trusting supplied tokens',()=>{const h=fixture();h.api.initPostHog();const timestamp=vm.runInNewContext('new Date(1800000000000)');const event=h.config().before_send({event:'image_generated',uuid,timestamp,properties:{event_id:'image:1',distinct_id:uuid,token:'PRIVATE_TOKEN'}});assert.equal(event.properties.token,'synthetic');assert.equal(event.uuid,uuid);assert(!JSON.stringify(event).includes('PRIVATE_TOKEN'));assert(event.timestamp);assert.equal(event.timestamp.getTime(),1800000000000)})
