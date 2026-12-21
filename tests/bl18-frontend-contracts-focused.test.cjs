const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const root=path.resolve(__dirname,'..')
function load(file,extra={},overrides={}){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{fileName:file,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,process:{env:{}},URL,Response,Request,Headers,AbortSignal,console,setTimeout,clearTimeout,...extra,require:id=>{if(id in overrides)return overrides[id];if(id.startsWith('.'))return load(path.posix.join(path.posix.dirname(file),id+'.ts'),extra,overrides);throw Error('Unexpected '+id)}});return exports}
const store=()=>{const data=new Map();return {data,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}}
test('view generation rejects A to B to A and unmounted responses',()=>{const s=load('lib/frontend-operation-scope.ts').createViewScope();s.enter('A');const a=s.capture();assert(a());s.enter('B');assert(!a());s.enter('A');assert(!a());const current=s.capture();s.leave();assert(!current())})
test('persistent multimedia contains pointers only and migrates old session without copying private content',()=>{const local=store(),session=store(),key='s32:pending-image:["123",7]';session.setItem(key,JSON.stringify({version:1,requestId:'original',body:{character_id:7,prompt:'SECRET',recent_messages:['PRIVATE'],commercial_opportunity_id:'op-1'}}));const p=load('lib/multimedia-pointer-store.ts').multimediaPointerStore(local,session);assert.equal(JSON.parse(p.getItem(key)).requestId,'original');assert(!local.getItem(key).includes('SECRET'));assert(!local.getItem(key).includes('PRIVATE'));assert.equal(session.getItem(key),null);const reopened=load('lib/multimedia-pointer-store.ts').multimediaPointerStore(local,store());assert.equal(JSON.parse(reopened.getItem(key)).body.character_id,7)})
test('P0 Maya: real pointer store archives historical review and sends a fresh photo once',async()=>{
 const local=store(),session=store(),scope='["123",7]',key='s32:pending-image:'+scope
 session.setItem(key,JSON.stringify({version:1,requestId:'historical',body:{character_id:7,recent_messages:['PRIVATE']}}))
 const pointer=load('lib/multimedia-pointer-store.ts').multimediaPointerStore(local,session)
 const api=load('lib/image-request-client.ts')
 const calls=[]
 const result=await api.requestImage({scope,body:{character_id:7},storage:pointer,independent:true,uuid:()=>vipId,send:async(url,init)=>{
  calls.push([url,JSON.parse(init.body).request_id])
  return Response.json({error:'operation_failed',refunded:true},{status:409})
 }})
 assert.deepEqual(calls,[['/api/generate-image',vipId]])
 assert.equal((await result.json()).refunded,true)
 assert.equal(pointer.getItem(key),null)
 assert.deepEqual(JSON.parse(pointer.getItem(key+':previous')).map(x=>x.requestId),['historical'])
 assert(!JSON.stringify([...local.data]).includes('PRIVATE'))
})
test('P0 Maya: a late historical status read cannot block or clear a fresh photo',async()=>{
 let now=1_000_000
 const local=store(),scope='u:7',key='s32:pending-image:'+scope
 const storage=load('lib/multimedia-pointer-store.ts').multimediaPointerStore(local,store())
 const api=load('lib/image-request-client.ts',{Date:{now:()=>now}})
 storage.setItem(key,JSON.stringify({version:1,requestId:'historical',startedAt:now-1,body:{character_id:7}}))
 let finishRead,finishImage
 const oldResponse=new Promise(resolve=>{finishRead=resolve})
 const newResponse=new Promise(resolve=>{finishImage=resolve})
 const common={scope,body:{character_id:7},storage,independent:true}
 const sent=[]
 const reconcile=api.requestImage({...common,reconcileOnly:true,send:async(url,init)=>{
  sent.push([url,JSON.parse(init.body).request_id]);return oldResponse
 }})
 const blocked=await api.requestImage({...common,send:()=>assert.fail('live intent must stay exclusive')})
 assert.equal(blocked.status,409)
 now+=api.mediaUserWaitMs.image
 const photo=api.requestImage({...common,uuid:()=>vipId,send:async(url,init)=>{
  sent.push([url,JSON.parse(init.body).request_id]);return newResponse
 }})
 assert.deepEqual(sent,[['/api/image-operations/reconcile','historical'],['/api/generate-image',vipId]])
 finishRead(Response.json({error:'operation_failed',refunded:true},{status:409}))
 assert.equal((await (await reconcile).json()).refunded,true)
 assert.equal(JSON.parse(storage.getItem(key)).requestId,vipId)
 finishImage(Response.json({error:'operation_failed',refunded:true},{status:409}))
 assert.equal((await (await photo).json()).refunded,true)
 assert.equal(storage.getItem(key),null)
})
test('P0 corrupt historical pointers cannot suppress new media; a missing-character identity reconciles and recoverable archive identities stay archived',async()=>{
 const {multimediaPointerStore}=load('lib/multimedia-pointer-store.ts')
 for(const audio of [false,true]){
  const scope='["fixture-owner",7]',key=(audio?'a33:pending-audio:':'s32:pending-image:')+scope
  const api=load('lib/image-request-client.ts')
  for(const [oldPointer,archive,expected,reconciles] of [
   ['{broken','{broken',[],false],
   [JSON.stringify({version:1,requestId:'historic',body:{prompt:'PRIVATE'}}),'{}',[],true],
   [JSON.stringify({version:1,requestId:'historic',body:{character_id:7}}),
    JSON.stringify([{requestId:'recoverable',characterId:7,note:'PRIVATE'},{requestId:'broken'}]),['recoverable','historic'],false],
  ]){
   const local=store(),session=store(),storage=multimediaPointerStore(local,session)
   local.setItem(key,oldPointer)
   local.setItem(key+':previous',archive)
   if(expected.includes('recoverable'))session.setItem(key+':previous',JSON.stringify([{requestId:'session-history',characterId:7}]))
   const sent=[]
   const response=await (audio?api.requestAudio:api.requestImage)({
    scope,storage,body:{character_id:7},independent:true,newIntent:true,uuid:()=>vipId,send:async(url,init)=>{
     sent.push([url,JSON.parse(init.body).request_id])
     return Response.json({error:'operation_failed',refunded:true},{status:409})
    }
   })
   assert.deepEqual(sent,[[audio
    ?(reconciles?'/api/audio-operations/v2/reconcile':'/api/audio-operations/v2/generate')
    :(reconciles?'/api/image-operations/reconcile':'/api/generate-image'),reconciles?'historic':vipId]])
   assert.equal((await response.json()).refunded,true)
   const identities=expected.includes('recoverable')?['session-history',...expected]:expected
   assert.deepEqual(JSON.parse(storage.getItem(key+':previous')??'[]').map(entry=>entry.requestId),identities)
   assert.equal(session.getItem(key+':previous'),null)
   assert.equal(storage.getItem(key),null)
   assert(!JSON.stringify([...local.data]).includes('PRIVATE'))
  }
 }
})
test('P0 reopening keeps live photo and audio clocks without storing private context or resending',async()=>{
 const now=Date.now(),scope='u:7',local=store(),session=store()
 const storage=load('lib/multimedia-pointer-store.ts').multimediaPointerStore(local,session)
 const api=load('lib/image-request-client.ts')
 for(const audio of [false,true]){
  const key=(audio?'a33:pending-audio:':'s32:pending-image:')+scope
  storage.setItem(key,JSON.stringify({version:1,requestId:vipId,startedAt:now-10,body:{character_id:7,prompt:'PRIVATE',audio:'BYTES'}}))
  assert.equal(api.hasActiveMediaPointer(scope,audio,storage,now),true)
  assert.equal(api.hasActiveMediaPointer(scope,audio,storage,now+api.mediaUserWaitMs[audio?'audio':'image']),false)
  assert.equal(api.hasActiveMediaPointer(scope,audio,storage,now-20),false)
  const reconcile=await api.requestImage({scope,body:{character_id:7},storage,media:audio?'audio':undefined,reconcileOnly:true,independent:true,uuid:()=>assert.fail('reopen does not create an ID'),
   send:async url=>{assert.match(url,/\/reconcile$/);return Response.json({error:'operation_failed',refunded:true},{status:409})}})
  assert.equal((await reconcile.json()).refunded,true)
  assert.equal(api.hasActiveMediaPointer(scope,audio,storage,now),false)
 }
 assert(!JSON.stringify([...local.data]).match(/PRIVATE|BYTES/))
})
test('audio durable pointer contains no text, bytes, prompt or signed URL',()=>{const local=store(),p=load('lib/multimedia-pointer-store.ts').multimediaPointerStore(local,store()),key='a33:last-audio:owner';p.setItem(key,JSON.stringify({message_id:8,audio_url:'/api/audio-operations/content?message_id=8',audio_text:'SECRET',audio:'BYTES',prompt:'PRIVATE'}));assert.deepEqual(JSON.parse(local.getItem(key)),{message_id:8,audio_url:'/api/audio-operations/content?message_id=8'});assert.throws(()=>p.setItem(key,JSON.stringify({message_id:8,audio_url:'https://evil.test/?signature=SECRET'})))})
test('legacy base64 audio is session-only and cannot enter persistent storage',()=>{const local=store(),session=store(),p=load('lib/multimedia-pointer-store.ts').multimediaPointerStore(local,session);session.setItem('a33:last-audio:x',JSON.stringify({audio:'legacy-bytes'}));assert.equal(JSON.parse(p.getItem('a33:last-audio:x')).audio,'legacy-bytes');assert.equal(local.data.size,0);assert.throws(()=>p.setItem('a33:last-audio:y',JSON.stringify({audio:'new-bytes'})));assert.equal(session.getItem('a33:last-audio:y'),null)})
test('only exact trusted origins and reviewed paths load; private canonical references survive',()=>{const {trustedImageReference:f}=load('lib/trusted-image-reference.ts');const legacy='https://legacy.test/root',assets='https://app.test';assert.equal(f('https://evil.test/pixel',legacy,assets),null);assert.equal(f('http://legacy.test/root/orig/abcd.webp',legacy,assets),null);assert.equal(f('https://legacy.test.evil/root/female_actor.jpg',legacy,assets),null);assert.equal(f('https://app.test/female_actor.jpg',legacy,assets),'https://app.test/female_actor.jpg');assert.equal(f('https://legacy.test/root/orig/12345678-1234-4234-8234-123456789abc.webp',legacy,assets),'https://legacy.test/root/orig/12345678-1234-4234-8234-123456789abc.webp');assert.equal(f('https://legacy.test/root/private-photos/v1/original/a.webp',legacy,assets),null);assert.equal(f('https://app.test/female_actor.jpg?signature=secret',legacy,assets),null);const canonical='/api/photos/content?photo_id=12345678-1234-4234-8234-123456789abc&variant=original';assert.equal(f(canonical,legacy,assets),canonical)})
function sendHarness({first=true,level=true,telemetryThrow=false}={}){
 const source=fs.readFileSync(path.join(root,'app/chat/[id]/page.tsx'),'utf8'),ast=ts.createSourceFile('chat.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let initializer
 function find(n){if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='send')initializer=n.initializer;ts.forEachChild(n,find)}find(ast);assert(initializer)
 const scope=load('lib/frontend-operation-scope.ts').createViewScope();scope.enter('123:7');const state={messages:[],alerts:[],events:[],gems:null,hook:null,level:null},request='stable-request-123456'
 let resolve;const waiting=new Promise(r=>resolve=r)
 const setters=new Proxy({}, {get:(_,name)=>value=>{if(name==='setMessages')state.messages=typeof value==='function'?value(state.messages):value;if(name==='setGems')state.gems=value;if(name==='setHookRemaining')state.hook=value;if(name==='setLevelUpModal')state.level=value}})
 const names=[...source.matchAll(/\b(set[A-Z][A-Za-z]+)\b/g)].map(x=>x[1]),context={exports:{},Response,window:{localStorage:store(),confirm:()=>false},user:{telegram_id:'123'},characterId:7,character:{archetype:'actor'},input:'hi',loading:false,sendingRef:{current:false},viewScope:{current:scope},totalUserMessages:first?0:1,messages:[],activePass:null,lang:'es',chatRecovery:false,narrativeGeneration:null,tgFetch:()=>{throw Error('No actual transport')},prepareChatIntent:()=>({requestId:request}),pendingChat:()=>null,requestChat:()=>waiting,refresh:async()=>{},alert:x=>state.alerts.push(x),console:{error(){}},Analytics:{firstMessageSent:e=>{state.events.push(e);if(telemetryThrow)throw Error('SDK')},levelUp:e=>{state.events.push(e);if(telemetryThrow)throw Error('SDK')}}}
 for(const n of names)context[n]=setters[n]
 vm.runInNewContext(ts.transpileModule('const send='+initializer.getText(ast)+';exports.send=send',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context)
 const body={response:'confirmed',request_id:request,user_message_id:11,assistant_message_id:12,remaining_gems:4,remaining_bonus_gems:2,hook_messages_remaining:5,total_user_messages:2,level_up:level,new_level:2,new_level_badge:'test'}
 return {state,scope,send:context.exports.send,resolve:()=>resolve(Response.json(body))}
}
for(const throwing of [false,true])test('first chat and level use assistant_message_id without reply and survive optional SDK '+throwing,async()=>{const h=sendHarness({telemetryThrow:throwing}),p=h.send();h.resolve();await p;assert.equal(h.state.messages.length,2);assert.equal(h.state.gems,4);assert.equal(h.state.hook,5);assert.equal(h.state.level.level,2);assert.equal(h.state.alerts.length,0);assert.equal(h.state.events[0].event_id,'message:12');assert.equal(h.state.events[1].event_id,'level:12')})
for(const action of ['switch','unmount'])test('late confirmed chat discarded from presentation after '+action+'; no compensation called',async()=>{const h=sendHarness(),p=h.send();if(action==='switch')h.scope.enter('other');else h.scope.leave();h.resolve();await p;assert(!h.state.messages.some(m=>m.id===12));assert.equal(h.state.gems,null);assert.equal(h.state.level,null)})
test('payment polling is sequential, respects Retry-After, cancels and accepts only durable status',async()=>{const timers=new Map();let seq=0,checks=0,confirmed=0,resolve;const {startPaymentPoll}=load('lib/payment-poll-client.ts',{setTimeout:(f,ms)=>{timers.set(++seq,{f,ms});return seq},clearTimeout:id=>timers.delete(id)});const stop=startPaymentPoll({current:()=>true,check:()=>{checks++;return new Promise(r=>resolve=r)},confirmed:()=>confirmed++});assert.equal(checks,1);assert.equal(timers.size,0);resolve(Response.json({status:'pending'},{status:429,headers:{'Retry-After':'9'}}));for(let i=0;i<15;i++)await Promise.resolve();assert.equal(confirmed,0);assert.equal([...timers.values()][0].ms,9000);const next=[...timers.values()][0];timers.clear();next.f();assert.equal(checks,2);stop();resolve(Response.json({status:'paid'}));for(let i=0;i<15;i++)await Promise.resolve();assert.equal(confirmed,0);assert.equal(timers.size,0)})
test('poll callback failure never retries payment; stop cancels future reads',async()=>{const timers=[];let calls=0;const {startPaymentPoll}=load('lib/payment-poll-client.ts',{setTimeout:(f,ms)=>{timers.push(f);return timers.length},clearTimeout(){}});const stop=startPaymentPoll({current:()=>true,check:async()=>{calls++;return Response.json({status:'paid'})},confirmed:()=>{throw Error('optional-ui')}});for(let i=0;i<20;i++)await Promise.resolve();assert.equal(calls,1);stop();if(timers[0])await timers[0]();assert.equal(calls,1)})

test('reviewed historical variants including archived Ruby remain locatable only on exact legacy origin',()=>{const {trustedImageReference:f}=load('lib/trusted-image-reference.ts');assert.equal(f('https://legacy.test/female_demon_girl_1.jpg?v=8','https://legacy.test'),'https://legacy.test/female_demon_girl_1.jpg?v=8');assert.equal(f('https://legacy.test/female_actor_4.jpg','https://legacy.test'),'https://legacy.test/female_actor_4.jpg');assert.equal(f('https://evil.test/female_actor_4.jpg?v=8','https://legacy.test'),null);assert.equal(f('https://legacy.test/female_actor_5.jpg?v=8','https://legacy.test'),null);assert.equal(f('https://legacy.test/female_actor_4.jpg?v=9','https://legacy.test'),null);assert.equal(f('https://legacy.test/female_actor_4.jpg?v=8&token=private','https://legacy.test'),null)})
function shopAction(name,sdk){const source=fs.readFileSync(path.join(root,'app/shop/page.tsx'),'utf8'),ast=ts.createSourceFile('shop.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let init;const walk=n=>{if(ts.isVariableDeclaration(n)&&n.name.getText(ast)===name)init=n.initializer;ts.forEachChild(n,walk)};walk(ast);assert(init);const local=store(),view=load('lib/frontend-operation-scope.ts').createViewScope();view.enter('123');let loading=null,tracks=0,alerts=0;const reference='stars_v1_'+'a'.repeat(32),ctx={exports:{},Promise,Response,localStorage:local,user:{telegram_id:'123'},lang:'es',premiumCategory:'gems',paymentBusy:{current:false},view:{current:view},tgFetch:async()=>Response.json({reference,invoice_link:'https://t.me/synthetic-invoice'}),setPurchasing:x=>loading=x,setVipPurchasing:x=>loading=x,trackStars:()=>tracks++,alert:()=>alerts++,require:id=>{if(id==='@twa-dev/sdk')return sdk();throw Error('Unexpected '+id)}};vm.runInNewContext(ts.transpileModule('const action='+init.getText(ast)+';exports.action=action',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,ctx);return {run:()=>ctx.exports.action(name==='buyWithStars'?1:'weekly'),invalidate:()=>view.leave(),local,reference,get loading(){return loading},get tracks(){return tracks},get alerts(){return alerts}}}
for(const action of ['buyWithStars','buyVipWithStars']){
 test(action+' SDK import failure releases only a proven pre-open pointer',async()=>{const h=shopAction(action,()=>{throw Error('SDK absent')});await h.run();assert.equal(h.loading,null);assert.equal(h.local.data.size,0);assert.equal(h.alerts,1)})
 test(action+' openInvoice async rejection stays recoverable without a second invoice',async()=>{let opens=0;const h=shopAction(action,()=>({default:{openInvoice(){opens++;return Promise.reject(Error('uncertain SDK'))}}}));await h.run();assert.equal(h.loading,null);assert.equal(h.local.data.size,1);await h.run();assert.equal(opens,1);assert.equal(h.tracks,1)})
 test(action+' paid callback only starts exact invoice recovery',async()=>{const h=shopAction(action,()=>({default:{openInvoice(_url,callback){callback('paid')}}}));await h.run();assert.equal(h.loading,null);assert.equal(h.tracks,1);assert.equal(h.local.data.size,1)})
}
test('cross-tab multimedia response cannot delete a newer identity',async()=>{const m=store(),api=load('lib/image-request-client.ts');let resolve;const h={scope:'account:7',body:{character_id:7},storage:m,uuid:()=> 'original',send:()=>new Promise(r=>resolve=r)};const p=api.requestImage(h);m.setItem('s32:pending-image:account:7',JSON.stringify({version:1,requestId:'newer',body:{character_id:7}}));resolve(Response.json({message_id:3,image_url:'/safe-reference'}));await p;assert.equal(JSON.parse(m.getItem('s32:pending-image:account:7')).requestId,'newer')})

const vipId='12345678-1234-4234-8234-123456789abc'
function vipClientHarness(extra={}){const storage=store(),calls=[],wallet={connect:async()=> 'sender',send:async()=>{calls.push('wallet')}},run=load('lib/vip-ton-client.ts').requestVipTon;return {storage,calls,wallet,run,options:{owner:'123',plan:'weekly',storage,current:()=>true,uuid:()=>vipId,wallet,send:async(url,init)=>{calls.push(url);const p=JSON.parse(init.body);assert.equal(p.request_id,vipId);return Response.json({protocol:'vip_ton_v2',request_id:vipId,reference:'VIP_weekly_123_reference',wallet_dispatched:false,address:'jetton',amount:'gas',payload:'synthetic'})},...extra}}}
test('VIP TON stores only technical identity before dispatch and lost wallet answer never sends twice',async()=>{const h=vipClientHarness();h.wallet.send=async()=>{h.calls.push('wallet');throw Error('accepted but response lost')};await h.run(h.options);assert.equal(JSON.parse(h.storage.getItem('taboo:vip-ton:v2:123')).attempted,true);await h.run(h.options);assert.equal(h.calls.filter(x=>x==='wallet').length,1);assert(!h.storage.getItem('taboo:vip-ton:v2:123').includes('payload'))})
test('VIP TON closing/reopening with dispatched BOOLEAN reconciles without opening wallet',async()=>{const h=vipClientHarness();h.storage.setItem('taboo:vip-ton:v2:123',JSON.stringify({version:2,request_id:vipId,plan:'weekly',attempted:false}));const p={...h.options,send:async()=>Response.json({protocol:'vip_ton_v2',request_id:vipId,wallet_dispatched:true})};await h.run(p);assert.equal(h.calls.length,0);assert.equal(JSON.parse(h.storage.getItem('taboo:vip-ton:v2:123')).request_id,vipId)})
test('VIP TON wrong protocol prevents wallet call and preserves original identity',async()=>{const h=vipClientHarness({send:async()=>Response.json({request_id:vipId})});await assert.rejects(h.run(h.options));assert.equal(h.calls.length,0);assert.equal(JSON.parse(h.storage.getItem('taboo:vip-ton:v2:123')).request_id,vipId)})
test('VIP TON credited replay cannot erase a newer cross-tab intent',async()=>{const h=vipClientHarness(),newer='22345678-1234-4234-8234-123456789abc';h.options.send=async()=>{h.storage.setItem('taboo:vip-ton:v2:123',JSON.stringify({version:2,request_id:newer,plan:'monthly',attempted:false}));return Response.json({protocol:'vip_ton_v2',request_id:vipId,status:'paid'})};await h.run(h.options);assert.equal(JSON.parse(h.storage.getItem('taboo:vip-ton:v2:123')).request_id,newer)})
test('gem exchange completed in another tab preserves the next pending conversion',async()=>{const {requestGemExchange}=load('lib/gem-exchange-client.ts'),storage=store(),newer='22345678-1234-4234-8234-123456789abc';await requestGemExchange({owner:'123',gems:4,storage,uuid:()=>vipId,send:async()=>{storage.setItem('taboo:exchange:v2:123',JSON.stringify({version:1,request_id:newer,gems:8}));return Response.json({success:true,protocol:'exchange_v2',request_id:vipId,remaining_gems:10,remaining_bonus_gems:6,exchanged:{gems:4,messages:6}})}});assert.equal(JSON.parse(storage.getItem('taboo:exchange:v2:123')).request_id,newer)})
for(const [token,pending,premium,gems,expected]of [[true,false,false,0,true],[false,true,false,0,true],[false,false,false,0,false],[false,false,true,100,true]])test(`camera admission token=${token},pending=${pending} preserves server economic authority`,()=>{const source=fs.readFileSync(path.join(root,'app/chat/[id]/page.tsx'),'utf8'),ast=ts.createSourceFile('chat.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let init;const walk=n=>{if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='handleCameraTap')init=n.initializer;ts.forEachChild(n,walk)};walk(ast);let requested=0;const ctx={exports:{},seenImageCount:1,user:{purchased_gems:gems},isPremium:premium,isVip:false,currentImageCost:10,hasPhotoToken:token,photoPending:()=>pending,setPremiumModalReason(){},setShowPremiumModal(){},router:{push(){}},generateImage:()=>requested++};vm.runInNewContext(ts.transpileModule('exports.tap='+init.getText(ast),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,ctx);ctx.exports.tap();assert.equal(requested>0,expected)})
test('image pending 404 after simulated reopen preserves same identity and never generates',async()=>{const local=store(),session=store(),{multimediaPointerStore}=load('lib/multimedia-pointer-store.ts');let calls=0;const a=load('lib/image-request-client.ts'),i={scope:'123:7',body:{character_id:7,prompt:'NEVER PERSIST'},storage:multimediaPointerStore(local,session),uuid:()=>vipId,send:async()=>{calls++;throw Error('lost')}};await a.requestImage(i);assert(!JSON.stringify([...local.data]).includes('NEVER PERSIST'));const reopened=load('lib/image-request-client.ts');await reopened.requestImage({...i,storage:multimediaPointerStore(local,store()),uuid:()=>assert.fail('no new UUID'),send:async url=>{assert.equal(url,'/api/image-operations/reconcile');calls++;return Response.json({error:'not_found'},{status:404})}});assert.equal(calls,2);assert(local.getItem('s32:pending-image:123:7'))})
for(const status of ['pending','uncertain','review_required'])test('Stars '+status+' cannot be confirmed by balances or another invoice',async()=>{const reference='stars_v1_'+'a'.repeat(32),plan=JSON.stringify({credit_gems:10}),invoice={invoice_payload:reference,telegram_id:'123',bot_id:'bot',currency:'XTR',total_amount:20,plan_json:plan,consuming_charge_id:'charge'},receipt={status,identity_conflict:0,telegram_charge_id:'charge',currency:'XTR',total_amount:20,plan_json:plan,applied_at:'now'};let proofs=0;const api=load('lib/stars-credit-status.ts',{}, {'./db-queries':{proveAppliedPurchase:async()=>{proofs++;return {state:'applied'}}}}),db={execute:async q=>({rows:q.sql.includes('FROM stars_invoices')?[invoice]:[receipt]})};const r=await api.starsCreditStatus(db,'123',reference);assert.notEqual(r.body.status,'paid');assert.equal(proofs,0)})
test('Stars only exact owner invoice plus bound applied receipt and permanent proof yields paid',async()=>{const reference='stars_v1_'+'a'.repeat(32),plan=JSON.stringify({credit_gems:10}),invoice={invoice_payload:reference,telegram_id:'123',bot_id:'bot',currency:'XTR',total_amount:20,plan_json:plan,consuming_charge_id:'charge'},receipt={status:'applied',identity_conflict:0,telegram_charge_id:'charge',currency:'XTR',total_amount:20,plan_json:plan,applied_at:'now'};let prove=true;const api=load('lib/stars-credit-status.ts',{}, {'./db-queries':{proveAppliedPurchase:async facts=>{assert.equal(facts.telegram_charge_id,'charge');return {state:prove?'applied':'conflict'}}}}),db={execute:async q=>({rows:q.sql.includes('FROM stars_invoices')?q.args[1]==='123'?[invoice]:[]:[receipt]})};assert.equal((await api.starsCreditStatus(db,'other',reference)).status,404);assert.equal((await api.starsCreditStatus(db,'123',reference)).body.status,'paid');receipt.telegram_charge_id='other-charge';assert.notEqual((await api.starsCreditStatus(db,'123',reference)).body.status,'paid');receipt.telegram_charge_id='charge';prove=false;assert.notEqual((await api.starsCreditStatus(db,'123',reference)).body.status,'paid')})

test('historical base64 result stores only a request pointer and replays by authenticated reconciliation',async()=>{const local=store(),session=store(),pointer=load('lib/multimedia-pointer-store.ts').multimediaPointerStore(local,session),api=load('lib/image-request-client.ts');let calls=[];const input={scope:'123:7',body:{character_id:7},storage:pointer,uuid:()=>vipId,send:async(url)=>{calls.push(url);return Response.json({audio:'SECRET-BYTES',audio_text:'PRIVATE'})}};assert.equal((await api.requestAudio(input)).status,200);assert(!JSON.stringify([...local.data]).includes('SECRET'));assert(!JSON.stringify([...local.data]).includes('PRIVATE'));assert.equal((await api.requestAudio(input)).status,200);assert.deepEqual(calls,['/api/audio-operations/v2/generate','/api/audio-operations/v2/reconcile'])})

test('028 migration rolls back entirely on a disposable representative SQLite schema preserving old balances and ledger',t=>{const {room}=require('./helpers/photo-rights-harness.cjs'),h=room(t);h.native.exec(fs.readFileSync(path.join(root,'migrations/001_vip_payment_records.sql'),'utf8'));h.native.exec("INSERT INTO users(telegram_id,gems)VALUES('migration-owner',37);INSERT INTO gem_transactions(telegram_id,amount,transaction_type,description)VALUES('migration-owner',37,'purchase','historical fixture')");const before=h.native.prepare("SELECT gems FROM users WHERE telegram_id='migration-owner'").get().gems;h.native.exec('BEGIN IMMEDIATE');h.native.exec(fs.readFileSync(path.join(root,'migrations/028_frontend_operation_contracts.sql'),'utf8'));assert.equal(h.native.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE type='table' AND name IN ('vip_ton_intents','gem_exchange_operations')").get().n,2);h.native.exec('ROLLBACK');assert.equal(h.native.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name IN ('vip_ton_intents','gem_exchange_operations')").get().n,0);assert.equal(h.native.prepare("SELECT gems FROM users WHERE telegram_id='migration-owner'").get().gems,before);assert.equal(h.native.prepare("SELECT COUNT(*) n FROM gem_transactions WHERE telegram_id='migration-owner'").get().n,1)})

for(const action of ['buyWithStars','buyVipWithStars'])test(action+' session change during SDK loading releases only the invoice never opened',async()=>{let resolve,started,opens=0;const loading=new Promise(r=>resolve=r),ready=new Promise(r=>started=r),h=shopAction(action,()=>{started();return loading}),p=h.run();await ready;h.invalidate();resolve({default:{openInvoice(){opens++}}});await p;assert.equal(opens,0);assert.equal(h.local.data.size,0)})
test('malformed 429 still respects Retry-After and cannot confirm payment',async()=>{let next;const {startPaymentPoll}=load('lib/payment-poll-client.ts',{setTimeout:(f,ms)=>{next={f,ms};return 1},clearTimeout(){}});const stop=startPaymentPoll({current:()=>true,check:async()=>new Response('not-json',{status:429,headers:{'Retry-After':'30'}}),confirmed:()=>assert.fail('no credit')});for(let i=0;i<20;i++)await Promise.resolve();assert.equal(next.ms,30000);stop()})
test('VIP confirmation receives recovery allowance only for the exact already credited owner and identity',async()=>{let credited=false;const db={execute:async q=>{if(typeof q==='string')throw Error('unexpected raw SQL');if(q.sql.includes('sqlite_schema'))return {rows:[{name:q.args[0]}]};assert(q.sql.includes('JOIN vip_processed_payments'));assert.deepEqual([...q.args],['123',vipId]);return {rows:credited?[{request_id:vipId}]:[]}}};const api=load('lib/request-recovery.ts',{}, {'./turso':{db}});assert.equal(await api.recoveryRequest('123','purchase',{request_id:vipId},'/api/vip-ton/v2/confirm'),false);credited=true;assert.equal(await api.recoveryRequest('123','purchase',{request_id:vipId},'/api/vip-ton/v2/confirm'),true)})
function exchangeModal(storage, props) {
  let input
  const jsx=(type, props)=>({type,props})
  const {default:Modal}=load('components/GemExchangeModal.tsx',{localStorage:storage},{
    react:{useState:initial=>[input??initial,value=>{input=value}]},
    'react/jsx-runtime':{jsx,jsxs:jsx},
    '@/lib/gem-exchange-client':load('lib/gem-exchange-client.ts'),
    '@/lib/gem-exchange-amount':load('lib/gem-exchange-amount.ts'),
  })
  return ()=>Modal(props)
}
function modalElement(tree, predicate) {
  if(Array.isArray(tree))return tree.map(child=>modalElement(child,predicate)).find(Boolean)
  if(!tree || typeof tree!=='object')return undefined
  if(predicate(tree))return tree
  return modalElement(tree.props.children,predicate)
}
const exchangeConfirm=tree=>modalElement(tree,node=>node.props.className==='modal-btn primary')
const exchangeInput=tree=>modalElement(tree,node=>node.type==='input')
const exchangePreview=tree=>modalElement(tree,node=>node.props['aria-live']==='polite').props.children

for(const lang of ['es','en'])test('custom exchange validates input and previews exact messages in '+lang,()=>{
  const sent=[]
  const render=exchangeModal(store(),{owner:'123',gems:100,lang,exchanging:false,onExchange:amount=>sent.push(amount)})
  for(const preset of [2,10,50,100]){
    const button=modalElement(render(),node=>node.type==='button'&&node.props.children[0]===preset)
    assert.equal(button.props.disabled,false)
    button.props.onClick()
    assert.equal(exchangeInput(render()).props.value,String(preset))
    assert.equal(exchangePreview(render())[1],preset/2*3)
  }
  for(const invalid of ['','0','3','2.5','2.0','-2','+2',' 2','2\n','2e0','102','6004799503160662','9007199254740992']){
    exchangeInput(render()).props.onChange({target:{value:invalid}})
    assert.equal(exchangeInput(render()).props.value,invalid)
    assert.equal(exchangeConfirm(render()).props.disabled,true)
    assert.equal(exchangePreview(render())[1],'—')
    exchangeConfirm(render()).props.onClick()
  }
  assert.deepEqual(sent,[])
  for(const [gems,messages] of [[2,3],[4,6],[6,9],[8,12],[10,15]]){
    exchangeInput(render()).props.onChange({target:{value:String(gems)}})
    assert.equal(exchangeConfirm(render()).props.disabled,false)
    assert.equal(exchangePreview(render())[1],messages)
    exchangeConfirm(render()).props.onClick()
  }
  assert.deepEqual(sent,[2,4,6,8,10])
})

for(const file of ['app/chat/[id]/page.tsx','app/shop/page.tsx'])test(file+' reconciles the same custom amount with zero current gems',async()=>{
  const source=fs.readFileSync(path.join(root,file),'utf8')
  const ast=ts.createSourceFile('page.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
  let handler,modal
  function walk(node){
    if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='handleExchange')handler=node.initializer
    if(ts.isJsxSelfClosingElement(node)&&node.tagName.getText(ast)==='GemExchangeModal')modal=node
    ts.forEachChild(node,walk)
  }
  walk(ast)
  assert.match(modal.getText(ast),/onExchange=\{handleExchange\}/)
  const storage=store(),key='taboo:exchange:v2:123'
  storage.setItem(key,JSON.stringify({version:1,request_id:vipId,gems:6}))
  const view=load('lib/frontend-operation-scope.ts').createViewScope()
  view.enter('123:7')
  let calls=0,closed=0
  const context={
    exports:{},localStorage:storage,user:{telegram_id:'123',gems:0},exchanging:false,lang:'es',
    ...load('lib/gem-exchange-client.ts'),view:{current:view},viewScope:{current:view},
    tgFetch:async(url,options)=>{
      calls++
      assert.match(url,/\/reconcile$/)
      assert.deepEqual(JSON.parse(options.body),{request_id:vipId,gems:6})
      return Response.json({success:true,protocol:'exchange_v2',request_id:vipId,
        remaining_gems:0,remaining_bonus_gems:9,exchanged:{gems:6,messages:9}})
    },
    setExchanging(){},refresh:async()=>{},setShowExchangeModal:value=>{if(!value)closed++},
    setBlocked(){},alert(){},
  }
  const action=ts.transpileModule('exports.action='+handler.getText(ast),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText
  vm.runInNewContext(action,context)
  let pending
  const render=exchangeModal(storage,{
    owner:'123',gems:0,lang:'es',exchanging:false,onExchange:gems=>{pending=context.exports.action(gems)},
  })
  assert.equal(exchangeInput(render()).props.disabled,true)
  assert.equal(exchangePreview(render())[1],9)
  assert.equal(exchangeConfirm(render()).props.disabled,false)
  exchangeConfirm(render()).props.onClick()
  await pending
  assert.equal(calls,1)
  assert.equal(closed,1)
  assert.equal(storage.getItem(key),null)
})

test('VIP prepared weekly cannot open a wallet when the user selects monthly',async()=>{const h=vipClientHarness();h.storage.setItem('taboo:vip-ton:v2:123',JSON.stringify({version:2,request_id:vipId,plan:'weekly',attempted:false}));await assert.rejects(h.run({...h.options,plan:'monthly'}),/vip_other_intent_pending/);assert.equal(h.calls.length,0);assert.equal(JSON.parse(h.storage.getItem('taboo:vip-ton:v2:123')).plan,'weekly')})
test('VIP connect resolving after another tab replaced the pointer never overwrites or dispatches it',async()=>{const h=vipClientHarness(),newer='22345678-1234-4234-8234-123456789abc';h.wallet.connect=async()=>{h.storage.setItem('taboo:vip-ton:v2:123',JSON.stringify({version:2,request_id:newer,plan:'monthly',attempted:false}));return 'sender'};await assert.rejects(h.run(h.options),/vip_pending_changed/);assert.equal(JSON.parse(h.storage.getItem('taboo:vip-ton:v2:123')).request_id,newer);assert(!h.calls.some(x=>x==='wallet'||String(x).endsWith('/transfer')))})
for(const state of ['prepared','dispatched','credited','not_found'])test('VIP reopen '+state+' performs only a status read until dispatch or credit is demonstrated',async()=>{const source=fs.readFileSync(path.join(root,'app/shop/page.tsx'),'utf8'),ast=ts.createSourceFile('shop.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let init;function walk(n){if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='recoverVipTon')init=n.initializer;ts.forEachChild(n,walk)}walk(ast);assert(init);const local=store(),key='taboo:vip-ton:v2:123',view=load('lib/frontend-operation-scope.ts').createViewScope();view.enter('123');local.setItem(key,JSON.stringify({version:2,request_id:vipId,plan:'weekly',attempted:false}));const calls=[],polls=[],flags=[];const ctx={exports:{},user:{telegram_id:'123'},lang:'es',localStorage:local,view:{current:view},vipTonKey:o=>'taboo:vip-ton:v2:'+o,setVipPendingRef:v=>flags.push(v),setVipPollActive(){},setVipPendingStatus(){},startVipPolling:(...x)=>polls.push(x),tgFetch:async(url)=>{calls.push(url);return Response.json({protocol:'vip_ton_v2',request_id:vipId,wallet_dispatched:state==='dispatched',status:state==='credited'?'paid':'pending'},{status:state==='not_found'?404:200})}};vm.runInNewContext(ts.transpileModule('exports.run='+init.getText(ast),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,ctx);await ctx.exports.run();assert.deepEqual(calls,['/api/vip-ton/v2/status']);assert.equal(polls.length,['dispatched','credited'].includes(state)?1:0);assert.equal(flags[0],null);assert(local.getItem(key))})

test('same-owner session renewal reloads VIP status after its loading state is reset',()=>{const source=fs.readFileSync(path.join(root,'app/shop/page.tsx'),'utf8'),ast=ts.createSourceFile('shop.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let effect;function walk(n){if(ts.isCallExpression(n)&&n.expression.getText(ast)==='useEffect'&&n.arguments[0]?.getText(ast).includes('loadVipStatus()')&&!effect)effect=n;ts.forEachChild(n,walk)}walk(ast);assert(effect);let reads=0;const ctx={exports:{},user:{telegram_id:'123'},userLoading:false,sessionVersion:1,setVipLoading(){},loadVipStatus:()=>reads++};const output=ts.transpileModule('exports.run='+effect.arguments[0].getText(ast)+';exports.deps='+effect.arguments[1].getText(ast),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;vm.runInNewContext(output,ctx);const first=ctx.exports.deps;ctx.exports.run();ctx.sessionVersion=2;vm.runInNewContext(output,ctx);if(ctx.exports.deps.some((x,i)=>!Object.is(x,first[i])))ctx.exports.run();assert.equal(reads,2)})
