'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),crypto=require('node:crypto')
const root=path.resolve(__dirname,'..'),sources=new Map()
const envBase={CRON_MONITORING_ENABLED:'true',VERCEL_ENV:'production',HEALTHCHECKS_PING_KEY:'synthetic_ping_key_0001',CRON_SECRET:'synthetic-secret'}
const paths={'payment-reconciliation':'/api/cron/payment-reconciliation','gift-delivery':'/api/cron/gift-delivery','vip-payments':'/api/cron/vip-payments',proactive:'/api/cron/proactive',maintenance:'/api/cron/maintenance','recovery-health':'/api/cron/recovery-health'}
function request(slug='payment-reconciliation',extra={}){
 return new Request('https://app.invalid'+(extra.path??paths[slug]),{method:extra.method??'GET',headers:{Authorization:'Bearer synthetic-secret','User-Agent':'vercel-cron/1.0',...extra.headers}})
}
function runtime({env={},fetch:send,deps={}}={}){
 const settings={...envBase,...env},cache=new Map(),pings=[],logs=[]
 const transport=send??(async(url,options)=>{pings.push({url,options});return new Response('OK')})
 function load(file){
  if(cache.has(file))return cache.get(file)
  const exports={};cache.set(file,exports)
  if(!sources.has(file))sources.set(file,ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText)
  vm.runInNewContext(sources.get(file),{exports,process:{env:settings},Buffer,Request,Response,URL,AbortController,AbortSignal,TextDecoder,TextEncoder,setTimeout,clearTimeout,Date,console:Object.fromEntries(['log','warn','error','info'].map(k=>[k,(...args)=>logs.push(args)])),fetch:transport,require(id){
   if(id==='node:crypto')return crypto
   if(id in deps)return deps[id]
   if(id==='@/lib/cron-monitor')return load('lib/cron-monitor.ts')
   if(id==='next/server')return {NextResponse:{json:(...args)=>Response.json(...args)}}
   throw Error('Unexpected test dependency '+id)
  }},{filename:file})
  return exports
 }
 return {load,settings,pings,logs}
}
for(const [label,patch]of [
 ['off',{CRON_MONITORING_ENABLED:'false'}],['unset',{CRON_MONITORING_ENABLED:undefined}],['nonliteral',{CRON_MONITORING_ENABLED:'1'}],
 ['key missing',{HEALTHCHECKS_PING_KEY:undefined}],['bad key',{HEALTHCHECKS_PING_KEY:'bad/key?secret'}],['preview',{VERCEL_ENV:'preview'}],['development',{VERCEL_ENV:'development'}],['no Vercel environment',{VERCEL_ENV:undefined}],
])test('monitor gate: '+label,async()=>{
 const h=runtime({env:patch});let work=0
 const GET=h.load('lib/cron-monitor.ts').withCronMonitoring('payment-reconciliation',async(_r,report)=>{work++;report(true);return Response.json({ok:true})})
 assert.equal((await GET(request())).status,200);assert.equal(work,1);assert.equal(h.pings.length,0)
})
for(const [label,extra]of [
 ['ordinary manual request',{headers:{'User-Agent':'Mozilla/5.0'}}],['missing scheduler UA',{headers:{'User-Agent':''}}],['wrong authorization',{headers:{Authorization:'Bearer wrong'}}],
 ['empty authorization',{headers:{Authorization:''}}],['POST',{method:'POST'}],['manual query',{path:'/api/cron/payment-reconciliation?manual=1'}],['different route',{path:'/api/cron/gift-delivery'}],
])test('no heartbeat from '+label,async()=>{
 const h=runtime();let work=0
 const GET=h.load('lib/cron-monitor.ts').withCronMonitoring('payment-reconciliation',async(_r,report)=>{work++;report(true);return Response.json({ok:true})})
 await GET(request('payment-reconciliation',extra));assert.equal(work,1);assert.equal(h.pings.length,0)
})
test('one terminal signal after work closes, even with repeated reports',async()=>{
 let open=false,work=0,calls=0
 const h=runtime({fetch:async(url,o)=>{calls++;assert.equal(open,false);assert.equal(work,1);assert.equal(o.method,'POST');assert.equal(o.redirect,'error');assert.equal(o.body,undefined);assert.equal(o.credentials,'omit');assert(o.signal instanceof AbortSignal);return new Response('OK')}})
 const GET=h.load('lib/cron-monitor.ts').withCronMonitoring('payment-reconciliation',async(_r,report)=>{open=true;work++;report(true);report(true);open=false;return Response.json({balance:17})})
 assert.deepEqual(await (await GET(request())).json(),{balance:17});assert.equal(calls,1);assert.equal(h.logs.length,0)
})
test('a logical failure is sticky and is not masked by HTTP200 or a later true',async()=>{
 const h=runtime(),GET=h.load('lib/cron-monitor.ts').withCronMonitoring('payment-reconciliation',async(_r,report)=>{report(false);report(true);return Response.json({ok:true})})
 assert.equal((await GET(request())).status,200);assert.equal(h.pings.length,1);assert(h.pings[0].url.endsWith('/fail'))
})
test('a handler that never reports completion cannot appear healthy',async()=>{
 const h=runtime(),GET=h.load('lib/cron-monitor.ts').withCronMonitoring('payment-reconciliation',async()=>Response.json({ok:true}))
 await GET(request());assert(h.pings[0].url.endsWith('/fail'))
})
test('business exception is preserved and still reports failure once',async()=>{
 const error=Error('business original'),h=runtime(),GET=h.load('lib/cron-monitor.ts').withCronMonitoring('payment-reconciliation',async(_r,report)=>{report(true);throw error})
 await assert.rejects(GET(request()),e=>e===error);assert.equal(h.pings.length,1);assert(h.pings[0].url.endsWith('/fail'))
})
for(const mode of ['HTTP500','HTTP429','redirect','throw secret','not found200','rate limited200','oversize'])test('monitor '+mode+' cannot change response or repeat economic work',async()=>{
 let work=0,calls=0
 const h=runtime({fetch:async()=>{calls++;if(mode==='throw secret')throw Error(envBase.HEALTHCHECKS_PING_KEY);if(mode==='redirect')throw TypeError('redirect '+envBase.HEALTHCHECKS_PING_KEY);return new Response(mode==='oversize'?'x'.repeat(100):mode==='not found200'?'OK (not found)':mode==='rate limited200'?'OK (rate limited)':'OK',{status:mode==='HTTP500'?500:mode==='HTTP429'?429:200})}})
 const GET=h.load('lib/cron-monitor.ts').withCronMonitoring('payment-reconciliation',async(_r,report)=>{work++;report(true);return Response.json({operation:'persisted',balance:41})})
 assert.deepEqual(await(await GET(request())).json(),{operation:'persisted',balance:41});assert.equal(work,1);assert.equal(calls,1);assert.equal(h.logs.length,0)
})
for(const phase of ['fetch','body'])test('one second total timeout includes '+phase+' and leaves economic result intact',async()=>{
 let calls=0,signal,work=0,cancelled=0
 const h=runtime({fetch:async(_url,options)=>{calls++;signal=options.signal;if(phase==='fetch')return new Promise(()=>{});return {status:200,body:{getReader:()=>({read:()=>new Promise(()=>{}),cancel:async()=>{cancelled++}})}}}})
 const GET=h.load('lib/cron-monitor.ts').withCronMonitoring('payment-reconciliation',async(_r,report)=>{work++;report(true);return Response.json({committed:true})})
 const start=Date.now();assert.deepEqual(await(await GET(request())).json(),{committed:true});const elapsed=Date.now()-start
 assert(elapsed>=900&&elapsed<2200,'deadline elapsed '+elapsed);assert.equal(work,1);assert.equal(calls,1);assert.equal(signal.aborted,true)
})
test('unknown slug and unconfigured CRON_SECRET cannot produce a request',async()=>{
 for(const settings of [{slug:'unapproved'}, {env:{CRON_SECRET:undefined}},{env:{CRON_SECRET:''}}]){
  const h=runtime(settings),GET=h.load('lib/cron-monitor.ts').withCronMonitoring(settings.slug??'payment-reconciliation',async(_r,report)=>{report(true);return Response.json({ok:true})})
  await GET(request());assert.equal(h.pings.length,0)
 }
})

function route(slug,degraded=false,{transportFailure=false}={}){
 const state={work:0,closed:false,decays:0},deps={
  '@/lib/vip-inbox':{authorizedVipWorker:(h,s)=>h==='Bearer '+s,processVipInbox:async()=>{state.work++;state.closed=true;return {applied:1,already_applied:0,retry:degraded?1:0,review_required:0}}},
  '@/lib/turso':{db:{execute:async()=>({rowsAffected:0})}},
  '@/lib/operational-recovery-runner':{runRecovery:async()=>{state.work++;state.closed=true;return {processed:1,errors:degraded?1:0}},inventoryActivation:async()=>({active:false}),recoveryHealth:async()=>{if(slug==='recovery-health'){state.work++;state.closed=true}return {healthy:!degraded,age_seconds:0}}},
  '@/lib/operational-recovery-services':{defaultRecoveryLanes:()=>[{name:'alerts',run:async()=>{}}]},
  '@/lib/operational-recovery-lanes':{recoveryWorkLanes:()=>[]},
  '@/lib/recovery-db-metrics':{measureRecovery:async work=>({value:await work(),metrics:{queries:0}})},
  '@/lib/gift-delivery-dispatch':{dispatchOriginalGiftDeliveries:async()=>{state.work++;state.closed=true;return {processed:1,errors:degraded?1:0}}},
  '@/lib/gift-photo-adapter':{giftPhotoOperationsEnabled:()=>true,createDurableGiftPhotoWorker:()=>({process:async()=>{}})},
  '@/lib/proactive-notifications':{runProactiveNotifications:async(_db,config)=>{state.work++;state.closed=true;config.onMonitorResult(!degraded);return {processed:1,sent:degraded?0:1,uncertain:degraded?1:0,deferred:0,errors:0}}},
  '@/lib/photo-offer-validity':{EXPIRE_PHOTO_OFFERS_SQL:'expire photos'},
  '@/lib/maintenance-operations':{EXPIRE_SUBSCRIPTIONS_SQL:'expire subscriptions',runDecay:async()=>{state.decays++;state.work++;state.closed=state.decays===2;return {processed:1,claimed:true,completed:true}}},
  '@/lib/operational-recovery-schema':{recoveryInstalled:async()=>true},
  '@/lib/operational-recovery':{incident:async()=>{}},
 }
 const pings=[]
 const h=runtime({deps,env:{TELEGRAM_BOT_TOKEN:'123:synthetic',MINI_APP_URL:'https://app.invalid',PROACTIVE_NOTIFICATIONS_ENABLED:'true',MAINTENANCE_DECAY_ENABLED:'true',RECOVERY_EXPECTED_INTERVAL_SECONDS:'300'},fetch:async(url,o)=>{assert(state.closed,'monitor ran before business finished');pings.push({url,o});if(transportFailure)throw Error('secret URL '+url);return new Response('OK')}})
 return {...h,state,pings,deps,GET:h.load('app/api/cron/'+slug+'/route.ts').GET}
}
for(const slug of Object.keys(paths))for(const degraded of [false,true])test('real '+slug+' reports '+(degraded?'logical failure':'success'),async()=>{
 const h=route(slug,degraded),response=await h.GET(request(slug))
 assert(h.state.work>0);assert.equal(h.pings.length,1);assert.equal(h.pings[0].url.endsWith('/fail'),degraded)
 if(['vip-payments','proactive','maintenance'].includes(slug))assert.equal(response.status,200,'degraded HTTP200 still needs /fail')
})
for(const slug of Object.keys(paths))test(slug+' preserves economic result if monitor fails',async()=>{
 const a=route(slug),b=route(slug,false,{transportFailure:true})
 const ra=await a.GET(request(slug)),rb=await b.GET(request(slug))
 assert.equal(ra.status,rb.status);assert.deepEqual(await ra.json(),await rb.json());assert.equal(a.state.work,b.state.work);assert.equal(b.pings.length,1)
 assert(!JSON.stringify(b.logs).includes(envBase.HEALTHCHECKS_PING_KEY))
})
test('eight route schedules and server Sentry config are unchanged from official candidate',()=>{
 const cp=require('node:child_process')
 for(const file of ['vercel.json','sentry.server.config.ts','package.json','package-lock.json']){
  const original=cp.execFileSync('git',['show','c825ed16aa038d9cb45222f6aa78074edfb6d59c:'+file],{cwd:root})
  assert.equal(fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n'),original.toString('utf8').replace(/\r\n/g,'\n'))
 }
})

for(const uncertain of [false,true])test('real proactive observer runs after commit and cannot change delivery or gems: '+uncertain,async t=>{
 const h=require('./helpers/bl16-automation-fixture.cjs').setup(t)
 await h.consent()
 let active=0,observed=[],sends=0
 const transaction=h.db.transaction
 h.db.transaction=async(...args)=>{
  const tx=await transaction(...args);active++
  let closed=false
  const done=()=>{if(!closed){closed=true;active--}}
  return {...tx,commit:async()=>{try{return await tx.commit()}finally{done()}},rollback:async()=>{try{return await tx.rollback()}finally{done()}}}
 }
 const before=h.native.prepare("SELECT telegram_id,gems FROM users ORDER BY telegram_id").all()
 const result=await h.proactive.runProactiveNotifications(h.db,{...h.config,
  send:async()=>{sends++;if(uncertain)throw Error('synthetic lost reply');return Response.json({ok:true,result:{message_id:7,chat:{id:123}}})},
  onMonitorResult:ok=>{assert.equal(active,0);observed.push(ok);throw Error('synthetic monitoring failure')}})
 assert.equal(active,0);assert.equal(sends,1);assert.deepEqual(observed,[!uncertain]);assert.equal(result.uncertain,uncertain?1:0)
 assert.deepEqual(h.native.prepare("SELECT telegram_id,gems FROM users ORDER BY telegram_id").all(),before)
 assert.equal(h.native.prepare('SELECT state FROM proactive_deliveries').get().state,uncertain?'uncertain':'sent')
 assert.equal(h.native.prepare("SELECT proactive_count FROM users WHERE telegram_id='123'").get().proactive_count,uncertain?0:1)
})

for(const state of ['completed','running','query failure'])test('maintenance no-claim is confirmed by existing receipt only: '+state,async()=>{
 const h=route('maintenance');let reads=0
 h.deps['@/lib/maintenance-operations'].runDecay=async()=>{h.state.work++;h.state.closed=true;return {processed:0,claimed:false,completed:false}}
 h.deps['@/lib/turso'].db.execute=async input=>{
  if(typeof input==='object'&&input.sql.includes('SELECT job,status FROM maintenance_runs')){
   reads++;if(state==='query failure')throw Error('synthetic observation failure')
   return {rows:[{job:'tags',status:state},{job:'triggers',status:state}]}
  }
  return {rowsAffected:0}
 }
 const response=await h.GET(request('maintenance'));assert.equal(response.status,200);assert.equal(reads,1);assert.equal(h.pings.length,1)
 assert.equal(h.pings[0].url.endsWith('/fail'),state!=='completed')
})
test('disabled monitoring adds no maintenance receipt reads',async()=>{
 const h=route('maintenance');h.settings.CRON_MONITORING_ENABLED='false';let reads=0
 h.deps['@/lib/maintenance-operations'].runDecay=async()=>{h.state.closed=true;return {processed:0,claimed:false,completed:false}}
 h.deps['@/lib/turso'].db.execute=async input=>{if(typeof input==='object'&&input.sql.includes('SELECT job,status'))reads++;return {rowsAffected:0}}
 assert.equal((await h.GET(request('maintenance'))).status,200);assert.equal(reads,0);assert.equal(h.pings.length,0)
})
