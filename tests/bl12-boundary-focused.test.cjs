'use strict'
// Real HTTP security boundary and Telegram HMAC; no middleware, credentials or services.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const {createHash,createHmac,webcrypto}=require('node:crypto'),cp=require('node:child_process')
const ROOT=path.resolve(__dirname,'..'),TOKEN='synthetic-bl12-telegram-token',USER=123456789
function signed({id=USER,age=0}={}){const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)-age),user:JSON.stringify({id,first_name:'Synthetic'})});const text=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');const secret=createHmac('sha256','WebAppData').update(TOKEN).digest();params.set('hash',createHmac('sha256',secret).update(text).digest('hex'));return 'tma '+params.toString()}
function harness(options={}){
 const effects={handler:0,limited:[],recovery:[],db:[],network:0,accountChecks:0,ensureUser:0,referralIntent:0,referralAttribution:0,referralRecovery:0},cache=new Map()
 const profile={telegram_id:String(USER),age_verified:1,gender:'female',interested_in:'both',onboarding_complete:1,...options.profile}
 const override={
  '@/lib/linguistic-preferences':{readLinguisticPreferences:async(_db,owner)=>{effects.db.push(owner);return {installed:true,preferences:{language:'es',es_female:'es_female_03',es_male:'es_male_03',en_female:'en_female_02',en_male:'en_male_02',revision:0}}},saveLinguisticPreferences:async(_db,owner,input)=>{effects.db.push(owner);return {...input,revision:input.revision+1}}},
  '@/lib/notification-preferences':{readNotificationPreference:async(_db,owner)=>{effects.db.push(owner);return {enabled:false,timezone:null,version:0}},saveNotificationPreference:async(_db,owner,input)=>{effects.db.push(owner);return {enabled:input.enabled,timezone:input.timezone,version:input.version+1}}},
  '@/lib/request-limits':{limitPrivateRequest:async(owner,kind)=>{effects.limited.push({owner,kind});if(options.limit)return options.limit(owner,kind);return {ok:true}}},
  '@/lib/request-recovery':{recoveryRequest:async(owner,kind,body)=>{effects.recovery.push({owner,kind,body});return options.recovery===true}},
  '@/lib/turso':{db:{execute:async input=>{
   if(input.sql.startsWith('UPDATE users SET pending_referral_code=')){
    assert.equal(input.args[1],String(USER));effects.referralIntent++
    if(profile.pending_referral_code)return {rows:[]}
    profile.pending_referral_code=input.args[0];return {rows:[{pending_referral_code:profile.pending_referral_code}]}
   }
   effects.accountChecks++;if(options.userReadError)throw Error('synthetic SQL unavailable')
   assert.ok(['SELECT telegram_id FROM users WHERE telegram_id=?','SELECT age_verified,gender,interested_in,onboarding_complete FROM users WHERE telegram_id=?'].includes(input.sql))
   assert.equal(input.args[0],String(USER));return {rows:options.existing===false?[]:[profile]}
  }}},
  '@/lib/db-queries':{getUser:async owner=>options.existing===false?null:{...profile,telegram_id:owner,language:'es'},getUserByUsernameOrCode:async code=>code==='MISSING'?null:{telegram_id:'100'},ensureUser:async owner=>{effects.ensureUser++;return {telegram_id:owner}},getActiveCharacter:async owner=>{effects.db.push(owner);return {id:1,telegram_id:owner}},getAllUserCharacters:async owner=>{effects.db.push(owner);return [{id:1,telegram_id:owner}]},getChatListData:async owner=>{effects.db.push(owner);return []}},
  '@/lib/registration-referrals':{attributeReferral:async()=>{effects.referralAttribution++;return {status:'created',paid:false}},recoverReferralBenefits:async()=>{effects.referralRecovery++;return {status:'not_eligible'}}},
  'next/server':{NextResponse:{json:(body,init)=>Response.json(body,init)}},
 }
 for(const [name,value]of Object.entries({...override}))if(name.startsWith('@/lib/'))override['./'+name.slice('@/lib/'.length)]=value
 function load(file){if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);const source=ts.transpileModule(fs.readFileSync(path.join(ROOT,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;vm.runInNewContext(source,{exports,Buffer,URL,URLSearchParams,Request,Response,Headers,Blob,TextEncoder,TextDecoder,ReadableStream,Uint8Array,ArrayBuffer,AbortController,AbortSignal,Date,crypto:webcrypto,process:{env:{TELEGRAM_BOT_TOKEN:TOKEN,NODE_ENV:'production'}},console:{log(){},warn(){},error(){}},setTimeout,clearTimeout,fetch(){effects.network++;throw Error('Network forbidden')},require(id){if(id in override)return override[id];if(id.startsWith('@/'))return load(id.slice(2)+'.ts');if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(file),id+'.ts')));throw Error('Unexpected dependency '+id)}},{filename:file});return exports}
 const boundary=load('lib/private-route.ts')
 function handler(kind='write'){return boundary.withPrivateRoute(kind,async request=>{effects.handler++;return Response.json({owner:request.headers.get('x-telegram-id-validated'),body:request.method==='GET'?null:await request.json()})})}
 return {effects,load,boundary,handler}
}
function request({auth=signed(),headers={},body={request_id:'11111111-1111-4111-8111-111111111111'},method='POST',url='https://local.invalid/api/gacha/v2/spin'}={}){return new Request(url,{method,headers:{...(auth?{Authorization:auth}:{}),...headers},...(method==='GET'?{}:{body:JSON.stringify(body)})})}
for(const [name,auth]of [['missing',null],['invalid','tma invalid'],['expired',signed({age:86402})]])test('private boundary rejects '+name+' initData with middleware omitted before handler, DB or limiter',async()=>{const h=harness(),r=await h.handler()(request({auth,headers:{'x-middleware-subrequest':'middleware','x-telegram-id-validated':String(USER)}}));assert.equal(r.status,401);assert.equal(h.effects.handler,0);assert.equal(h.effects.db.length,0);assert.equal(h.effects.limited.length,0);assert.equal(h.effects.network,0)})
test('signed identity discordant with forged internal identity is rejected',async()=>{const h=harness(),r=await h.handler()(request({headers:{'x-telegram-id-validated':'999999999'}}));assert.equal(r.status,401);assert.equal(h.effects.handler,0)})
test('valid signed identity is forwarded and initData remains reusable',async()=>{const h=harness(),auth=signed();for(let i=0;i<2;i++){const r=await h.handler()(request({auth}));assert.equal(r.status,200);assert.equal((await r.json()).owner,String(USER))}assert.equal(h.effects.handler,2);assert(h.effects.limited.every(x=>x.owner===String(USER)))})
test('characters route does not accept a forged identity when middleware is bypassed',async()=>{const h=harness(),endpoint=h.load('app/api/characters/route.ts'),r=await endpoint.GET(request({auth:null,method:'GET',url:'https://local.invalid/api/characters',headers:{'x-middleware-subrequest':'middleware','x-telegram-id-validated':'999999999'}}));assert.equal(r.status,401);assert.equal(h.effects.db.length,0)})
test('characters route queries the signed owner, never an identity from URL',async()=>{const h=harness(),endpoint=h.load('app/api/characters/route.ts'),r=await endpoint.GET(request({method:'GET',url:'https://local.invalid/api/characters?user_id=999999999'}));assert.equal(r.status,200);assert.deepEqual(h.effects.db,[String(USER)]);assert.equal((await r.json()).characters[0].telegram_id,String(USER))})
test('chat rejects missing signed authentication before any economic or provider import is used',async()=>{const h=harness(),r=await h.handler('chat')(request({auth:null,url:'https://local.invalid/api/chat',headers:{'x-telegram-id-validated':String(USER)}}));assert.equal(r.status,401);assert.equal(h.effects.handler,0);assert.equal(h.effects.network,0)})
test('429 supplies Retry-After and never runs handler or consumes resources',async()=>{const h=harness({limit:async()=>({ok:false,status:429,code:'rate_limited',retryAfter:7})}),r=await h.handler()(request());assert.equal(r.status,429);assert.equal(r.headers.get('Retry-After'),'7');assert.equal(h.effects.handler,0);assert.equal(h.effects.network,0)})
test('mandatory limiter unavailable rejects a new operation without reservation',async()=>{const h=harness({limit:async()=>({ok:false,status:503,code:'request_limit_unavailable',retryAfter:5})}),r=await h.handler()(request());assert.equal(r.status,503);assert.equal(h.effects.handler,0);assert.equal(h.effects.network,0)})
test('proven existing operation uses recovery budget under degraded limiting',async()=>{const h=harness({recovery:true,limit:async(_owner,kind)=>kind==='recovery'?{ok:true,degraded:true}:{ok:false,status:503,code:'request_limit_unavailable',retryAfter:5}}),r=await h.handler('chat')(request({url:'https://local.invalid/api/chat/operations/send'}));assert.equal(r.status,200);assert.equal(h.effects.handler,1);assert.equal(h.effects.limited.at(-1).kind,'recovery')})
for(const headers of [{},{'Content-Length':'1'},{'Content-Length':'0'}])test('actual body bytes are bounded independent of Content-Length '+JSON.stringify(headers),async()=>{const h=harness(),r=await h.handler()(request({headers,body:{padding:'x'.repeat(20000)}}));assert.equal(r.status,413);assert.equal(h.effects.handler,0);assert.equal(h.effects.network,0)})
test('body byte limit counts UTF-8 bytes rather than characters',async()=>{const h=harness(),r=await h.handler()(request({body:{padding:String.fromCharCode(233).repeat(9000)}}));assert.equal(r.status,413);assert.equal(h.effects.handler,0)})
test('bounded valid chat payload preserves content and intent',async()=>{const h=harness(),message='hello '.repeat(100),r=await h.handler('chat')(request({body:{message,request_id:'11111111-1111-4111-8111-111111111111'}}));assert.equal(r.status,200);const value=await r.json();assert.equal(value.body.message,message);assert.equal(value.body.request_id,'11111111-1111-4111-8111-111111111111')})
test('nested versioned forwarding carries server-only context and does not debit rate budget twice',async()=>{const h=harness(),inner=h.handler('chat'),outer=h.boundary.withPrivateRoute('chat',req=>inner(h.boundary.forwardPrivateRequest(req)));const r=await outer(request({url:'https://local.invalid/api/chat/operations/send'}));assert.equal(r.status,200);assert.equal(h.effects.handler,1);assert.equal(h.effects.limited.length,1)})
function apiRouteInventory(){
 const routes=[]
 for(const relative of ['app','app/api']){
  const stat=fs.lstatSync(path.join(ROOT,relative))
  assert(!stat.isSymbolicLink()&&stat.isDirectory(),'Invalid API directory '+relative)
 }
 function walk(relative){
  for(const entry of fs.readdirSync(path.join(ROOT,relative),{withFileTypes:true})){
   const file=path.posix.join(relative,entry.name)
   assert(!entry.isSymbolicLink(),'Linked API entry '+file)
   if(entry.isDirectory())walk(file)
   else{
    assert(entry.isFile(),'Non-regular API entry '+file)
    if(entry.name==='route.ts')routes.push(file)
   }
  }
 }
 walk('app/api')
 routes.sort()
 assert(routes.length>0,'Empty API route inventory')
 let expected,reference
 if(fs.existsSync(path.join(ROOT,'.git'))){
  expected=cp.execFileSync('git',['ls-files','-z','--','app/api/**/route.ts'],{
   cwd:ROOT,encoding:'utf8',
  }).split('\0').filter(Boolean).sort()
 }else{
  const evidence=path.resolve(ROOT,'../Evidence')
  const evidenceStat=fs.lstatSync(evidence)
  assert(!evidenceStat.isSymbolicLink()&&evidenceStat.isDirectory(),'Invalid evidence directory')
  const manifestPath=path.join(evidence,'release-manifest.json')
  const manifestStat=fs.lstatSync(manifestPath)
  assert(!manifestStat.isSymbolicLink()&&manifestStat.isFile(),'Invalid release manifest')
  const bytes=fs.readFileSync(manifestPath)
  assert.equal(
   createHash('sha256').update(bytes).digest('hex'),
   '952a265b83ad39d1a55e7eadf8890ae8b8cd4e738a84fe02e96aafb4f669a962',
   'Unapproved release inventory'
  )
  const manifest=JSON.parse(bytes.toString('utf8'))
  assert.equal(manifest.schemaVersion,1)
  assert.equal(manifest.projectFileCount,630)
  assert(Array.isArray(manifest.files),'Missing release file inventory')
  assert.equal(manifest.files.length,manifest.projectFileCount)
  for(const entry of manifest.files)assert.equal(typeof entry.path,'string')
  assert.equal(new Set(manifest.files.map(entry=>entry.path)).size,manifest.files.length)
  reference=manifest.files.filter(entry=>/^app\/api\/(?:.*\/)?route\.ts$/.test(entry.path))
  expected=reference.map(entry=>entry.path).sort()
 }
 assert(expected.length>0,'Empty reference API route inventory')
 assert.equal(new Set(expected).size,expected.length,'Duplicate reference API routes')
 assert.deepEqual(routes,expected,'Missing or unexpected API routes')
 if(reference){
  for(const entry of reference){
   let expectedHash=entry.sha256
   if(entry.path==='app/api/character/[id]/route.ts'){
    assert.equal(expectedHash,'ec218145fb03d34a2d3e8d215ce1cca913f06a94a551d0104e6cdfad26a22a6d')
    expectedHash='c913ef61c57095e10f028bfaa800c76b43fd88b872fb059c77ba2c12dce59f72'
   }
   const bytes=fs.readFileSync(path.join(ROOT,entry.path))
   assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    expectedHash,
    'Unexpected API content '+entry.path
   )
  }
 }
 return routes
}

test('every private HTTP export and alias retains its own guarded entry',()=>{
 const methods=new Set(['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS']),skip=['/bot/','/cron/','/health/','/debug/','/tonconnect-manifest/','/runware/upload-lora/']
 function exportsOf(file,seen=new Set()){
  assert(!seen.has(file),'Cyclic API alias '+file);seen.add(file)
  const source=fs.readFileSync(path.join(ROOT,file),'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS),found=[]
  for(const stmt of ast.statements){
   if(ts.isFunctionDeclaration(stmt)&&stmt.modifiers?.some(x=>x.kind===ts.SyntaxKind.ExportKeyword)&&methods.has(stmt.name?.text))found.push({method:stmt.name.text,guarded:false})
   if(ts.isVariableStatement(stmt)&&stmt.modifiers?.some(x=>x.kind===ts.SyntaxKind.ExportKeyword))for(const d of stmt.declarationList.declarations)if(methods.has(d.name.getText(ast))){
    const call=d.initializer
    const guarded=!!call&&ts.isCallExpression(call)&&call.expression.getText(ast)==='withPrivateRoute'
    found.push({method:d.name.getText(ast),guarded,onboarding:guarded&&call.arguments.length>2?call.arguments[2].text:'complete'})
   }
   if(ts.isExportDeclaration(stmt)&&stmt.moduleSpecifier&&stmt.exportClause&&ts.isNamedExports(stmt.exportClause))for(const e of stmt.exportClause.elements)if(methods.has(e.name.text)){const target=path.posix.normalize(path.posix.join(path.posix.dirname(file),stmt.moduleSpecifier.text+'.ts')),underlying=exportsOf(target,new Set(seen)).find(x=>x.method===(e.propertyName?.text??e.name.text));found.push({method:e.name.text,guarded:underlying?.guarded===true,onboarding:underlying?.onboarding})}
  }return found
 }
 const exceptions=new Map([['app/api/me/route.ts','registration'],['app/api/onboarding/route.ts','registration'],['app/api/referral/route.ts','registration'],['app/api/admin/recovery/route.ts','operator']])
 for(const file of apiRouteInventory())if(!skip.some(x=>file.includes(x))){
  const entries=exportsOf(file);assert(entries.length,'No HTTP entry identified '+file)
  for(const e of entries){assert(e.guarded,'Unguarded private '+e.method+' '+file);assert.equal(e.onboarding,exceptions.get(file)??'complete',e.method+' '+file)}
 }
})

function limiterFixture(options={}){
 const shared=new Map(),constructed=[],env=options.absent?{}:{UPSTASH_REDIS_REST_URL:'https://redis.invalid',UPSTASH_REDIS_REST_TOKEN:'synthetic-rest-token'}
 class Redis{constructor(config){assert.equal(config.retry.retries,0)}}
 class Ratelimit{static slidingWindow(max,window){return {max,window}}constructor(config){this.config=config;constructed.push(config)}async limit(identity){if(options.down)throw Error('synthetic Redis error with secret');if(options.timeout)return {success:true,reason:'timeout',reset:Date.now()+60000};const key=this.config.prefix+':'+identity,count=(shared.get(key)||0)+1;shared.set(key,count);return {success:count<=this.config.limiter.max,reset:Date.now()+60000}}}
 function instance(){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(ROOT,'lib/request-limits.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports,process:{env},Date,require(id){if(id==='@upstash/ratelimit')return {Ratelimit};if(id==='@upstash/redis/cloudflare')return {Redis};throw Error(id)}});return exports}
 return {instance,shared,constructed}
}
for(const mode of ['absent','down','timeout'])test('Redis '+mode+' fails closed for new work and degrades safely for reads/recovery',async()=>{const h=limiterFixture({[mode]:true}),m=h.instance();for(const kind of ['chat','image','audio','gift','spin','purchase','write','auth','unlock']){const result=await m.limitPrivateRequest(String(USER),kind);assert.equal(result.ok,false,kind);assert.equal(result.status,503,kind);assert(result.retryAfter>0);assert(!JSON.stringify(result).includes('synthetic'))}for(const kind of ['read','recovery']){const result=await m.limitPrivateRequest(String(USER),kind);assert.equal(result.ok,true);assert.equal(result.degraded,true)}})
test('two server instances consume one shared identity/class budget without a process-local loophole',async()=>{const h=limiterFixture(),a=h.instance(),b=h.instance();for(let i=0;i<a.REQUEST_BUDGETS.image;i++)assert.equal((await(i%2?a:b).limitPrivateRequest(String(USER),'image')).ok,true);const denied=await a.limitPrivateRequest(String(USER),'image');assert.equal(denied.status,429);assert(denied.retryAfter>=1&&denied.retryAfter<=60);assert.equal((await b.limitPrivateRequest('987654321','image')).ok,true);assert.equal((await a.limitPrivateRequest(String(USER),'recovery')).ok,true);assert(h.constructed.every(x=>x.ephemeralCache===false&&x.timeout===1500&&x.analytics===false))})
test('read budget still enforces confirmed 429 rather than treating rejection as a Redis outage',async()=>{const h=limiterFixture(),m=h.instance();for(let i=0;i<m.REQUEST_BUDGETS.read;i++)assert.equal((await m.limitPrivateRequest(String(USER),'read')).ok,true);assert.equal((await m.limitPrivateRequest(String(USER),'read')).status,429)})

test('aborted request body is rejected before provider or economy',async()=>{const h=harness(),controller=new AbortController();controller.abort();const r=await h.handler()(new Request('https://local.invalid/api/gacha/v2/spin',{method:'POST',headers:{Authorization:signed()},body:'{}',signal:controller.signal}));assert.equal(r.status,408);assert.equal(h.effects.handler,0)})
test('stalled request body has a deadline and is cancelled without handler work',{timeout:9000},async()=>{const h=harness();let cancelled=false;const body=new ReadableStream({cancel(){cancelled=true}}),started=Date.now();const r=await h.handler()(new Request('https://local.invalid/api/gacha/v2/spin',{method:'POST',headers:{Authorization:signed()},body,duplex:'half'}));assert.equal(r.status,408);assert(Date.now()-started<8000);assert.equal(cancelled,true);assert.equal(h.effects.handler,0)})

function recoveryFixture(settings={}){
 const calls=[],exports={},owner=String(USER),requestId='11111111-1111-4111-8111-111111111111'
 const db={async execute(input){calls.push(input);const {sql,args}=input;if(sql.includes('sqlite_schema'))return {rows:[{name:args[0]}]};if(sql.includes('gift_photo_operation_details'))return {rows:settings.started?[{event_id:7}]:[]};if(sql.includes('gift_events')&&sql.includes('photo_status'))return {rows:args[0]===owner&&args[1]===7?[{id:7,photo_status:settings.ready?'ready':'pending'}]:[]};if(sql.includes('crypto_invoices'))return {rows:args[0]===owner&&args[1]==='paid-reference'?[{reference:args[1]}]:[]};if(sql.includes('inventory_operation_results'))return {rows:args[0]===owner&&args[1]==='image'&&args[2]===requestId?[{id:8}]:[]};if(sql.includes('chat_operations')||sql.includes('gacha_spin_operations'))return {rows:args[0]===owner&&args[1]===requestId?[{id:8}]:[]};if(sql.includes('gift_events'))return {rows:args[0]===owner&&args[1]==='gift-key'?[{id:7}]:[]};throw Error('Unexpected read '+sql)}}
 const source=ts.transpileModule(fs.readFileSync(path.join(ROOT,'lib/request-recovery.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
 vm.runInNewContext(source,{exports,require(id){if(id==='./turso')return {db};if(id==='./crypto-invoices')return {parseCryptoReference:()=>settings.legacy?{legacy:true,telegramId:owner,type:'gems'}:null};if(id==='./db-queries')return {proveLegacyCryptoReplay:async(user,reference)=>user===owner&&reference==='legacy-applied'?'applied':'not_applied'};if(id==='./vip-subscription')return {findCreditedVip:async(_db,reference,user)=>reference==='paid-vip'&&user===owner?{reference}:null};throw Error('Forbidden dependency '+id)}})
 return {...exports,calls,owner,requestId}
}
test('recovery hint cannot be smuggled into another write or invoice route',async()=>{const h=recoveryFixture();for(const [kind,path,body]of [['write','/api/rename-character',{idempotency_key:'gift-key'}],['purchase','/api/create-crypto-invoice',{reference:'paid-reference'}],['gift','/api/report',{event_id:7}],['chat','/api/referral',{request_id:h.requestId}]])assert.equal(await h.recoveryRequest(h.owner,kind,body,path),false,path);assert.equal(h.calls.length,0)})
test('existing chat/image/spin recovery hint is owner and operation scoped',async()=>{const h=recoveryFixture();for(const [kind,path]of [['chat','/api/chat/operations/send'],['image','/api/generate-image'],['spin','/api/gacha/v2/spin']]){assert.equal(await h.recoveryRequest(h.owner,kind,{request_id:h.requestId},path),true);assert.equal(await h.recoveryRequest('999999999',kind,{request_id:h.requestId},path),false);assert.equal(await h.recoveryRequest(h.owner,kind,{request_id:'different-id'},path),false)}assert.equal(await h.recoveryRequest(h.owner,'audio',{request_id:h.requestId},'/api/generate-audio'),false)})
test('purchase recovery requires durable consumed evidence and never authorizes invoice creation',async()=>{const h=recoveryFixture();assert.equal(await h.recoveryRequest(h.owner,'purchase',{reference:'paid-reference'},'/api/check-crypto-payment'),true);assert.equal(await h.recoveryRequest('999999999','purchase',{reference:'paid-reference'},'/api/check-crypto-payment'),false);assert.equal(await h.recoveryRequest(h.owner,'purchase',{action:'confirm',reference:'paid-vip'},'/api/subscription'),true);assert.equal(await h.recoveryRequest(h.owner,'purchase',{action:'create',reference:'paid-vip'},'/api/subscription'),false);assert.equal(await h.recoveryRequest(h.owner,'purchase',{action:'confirm',reference:'unknown'},'/api/subscription'),false)})
test('gift recovery does not classify unstarted provider work as an exempt new generation',async()=>{const fresh=recoveryFixture();assert.equal(await fresh.recoveryRequest(fresh.owner,'gift',{event_id:7},'/api/gifts/process'),false);const started=recoveryFixture({started:true});assert.equal(await started.recoveryRequest(started.owner,'gift',{event_id:7},'/api/gifts/v2/process'),true);assert.equal(await started.recoveryRequest('999999999','gift',{event_id:7},'/api/gifts/v2/process'),false);const ready=recoveryFixture({ready:true});assert.equal(await ready.recoveryRequest(ready.owner,'gift',{event_id:7},'/api/gifts/process'),true)})

test('aliases representing the same operation share a request budget class',()=>{
 const groups=[['chat','app/api/chat/route.ts','app/api/chat/operations/send/route.ts'],['audio','app/api/generate-audio/route.ts','app/api/audio-operations/generate/route.ts','app/api/audio-operations/v2/generate/route.ts'],['image','app/api/generate-image/route.ts','app/api/photos/opportunities/accept/route.ts'],['spin','app/api/gacha/spin/route.ts','app/api/gacha/v2/spin/route.ts']]
 for(const [kind,...files]of groups)for(const p of files){const source=fs.readFileSync(path.join(ROOT,p),'utf8'),ast=ts.createSourceFile(p,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);let found=false;function visit(n){if(ts.isCallExpression(n)&&n.expression.getText(ast)==='withPrivateRoute'&&n.arguments[0]?.text===kind)found=true;ts.forEachChild(n,visit)}visit(ast);assert(found,p+' must share '+kind)}
})

test('legacy already credited crypto replay uses durable proof, not catalog or provider',async()=>{const h=recoveryFixture({legacy:true});assert.equal(await h.recoveryRequest(h.owner,'purchase',{reference:'legacy-applied'},'/api/check-crypto-payment'),true);assert.equal(await h.recoveryRequest(h.owner,'purchase',{reference:'legacy-review'},'/api/check-crypto-payment'),false);assert.equal(await h.recoveryRequest('999999999','purchase',{reference:'legacy-applied'},'/api/check-crypto-payment'),false)})

const degraded=async(_owner,kind)=>['read','recovery'].includes(kind)?{ok:true,degraded:true}:{ok:false,status:503,code:'request_control_unavailable',retryAfter:5}
test('GET me cannot bootstrap initial credit through degraded read budget',async()=>{const h=harness({existing:false,limit:degraded}),route=h.load('app/api/me/route.ts'),r=await route.GET(request({method:'GET',url:'https://local.invalid/api/me'}));assert.equal(r.status,503);assert.equal(h.effects.ensureUser,0);assert.equal(h.effects.limited.at(-1).kind,'auth');assert.equal(h.effects.accountChecks,1)})
test('GET me for an existing account remains available during Redis degradation',async()=>{const h=harness({existing:true,limit:degraded}),route=h.load('app/api/me/route.ts'),r=await route.GET(request({method:'GET',url:'https://local.invalid/api/me'}));assert.equal(r.status,200);assert.equal((await r.json()).user.telegram_id,String(USER));assert.equal(h.effects.limited.at(-1).kind,'read');assert.equal(r.headers.get('X-Request-Control'),'degraded')})
test('new account cannot use a cancellation path before onboarding during Redis outage',async()=>{const h=harness({existing:false,recovery:true,limit:degraded}),r=await h.handler('purchase')(request({body:{action:'cancel'},url:'https://local.invalid/api/subscription'}));assert.equal(r.status,403);assert.equal((await r.json()).error,'onboarding_required');assert.equal(h.effects.handler,0);assert.equal(h.effects.ensureUser,0);assert.equal(h.effects.recovery.length,0)})
test('existing account cancellation can retain its safe recovery budget',async()=>{const h=harness({existing:true,recovery:true,limit:degraded}),r=await h.handler('purchase')(request({body:{action:'cancel'},url:'https://local.invalid/api/subscription'}));assert.equal(r.status,200);assert.equal(h.effects.limited.at(-1).kind,'recovery');assert.equal(h.effects.handler,1)})
test('account lookup error is never evidence of absence or permission to bootstrap',async()=>{const h=harness({userReadError:true,limit:degraded}),r=await h.handler('read')(request({method:'GET',url:'https://local.invalid/api/me'}));assert.equal(r.status,503);assert.equal(h.effects.handler,0);assert.equal(h.effects.limited.length,0)})

test('direct chat-list requests require the complete persisted profile',async()=>{
 for(const [options,next] of [
  [{existing:false},'age'],
  [{profile:{age_verified:0}},'age'],
  [{profile:{gender:null}},'gender'],
  [{profile:{interested_in:'invalid'}},'interest'],
  [{profile:{onboarding_complete:0}},'interest'],
 ]){
  const h=harness(options),route=h.load('app/api/chat-list/route.ts')
  const r=await route.GET(request({method:'GET',url:'https://local.invalid/api/chat-list'}))
  assert.equal(r.status,403)
  assert.deepEqual(await r.json(),{error:'onboarding_required',onboarding:{complete:false,next}})
  assert.equal(h.effects.db.length,0)
  assert.equal(h.effects.ensureUser,0)
 }
 const h=harness({profile:{age_verified:'1',onboarding_complete:'1'}})
 const r=await h.load('app/api/chat-list/route.ts').GET(request({method:'GET',url:'https://local.invalid/api/chat-list'}))
 assert.equal(r.status,200)
 assert.deepEqual(h.effects.db,[String(USER)])
})

test('registration context cannot authorize a forwarded request to an app handler',async()=>{
 const h=harness({profile:{age_verified:0}}),inner=h.handler('write')
 const outer=h.boundary.withPrivateRoute('write',req=>inner(h.boundary.forwardPrivateRequest(req)),'registration')
 const r=await outer(request({url:'https://local.invalid/api/onboarding'}))
 assert.equal(r.status,403)
 assert.equal(h.effects.handler,0)
})

test('referral intent is retained once during onboarding without attribution or rewards',async()=>{
 const h=harness({profile:{age_verified:0}}),post=h.load('app/api/referral/route.ts').POST
 const send=code=>post(request({url:'https://local.invalid/api/referral',body:{referral_code:code}}))
 assert.equal((await send('MISSING')).status,404)
 for(let i=0;i<2;i++)assert.deepEqual(await (await send('FIRST')).json(),{ok:true,durable:true,pending:true})
 assert.equal((await send('OTHER')).status,409)
 assert.equal(h.effects.referralIntent,1)
 assert.equal(h.effects.referralAttribution,0)
 assert.equal(h.effects.referralRecovery,0)
 assert.equal(h.effects.ensureUser,0)
})
test('legacy spin cannot borrow a protected UUID to bypass mandatory new-operation limiting',async()=>{const h=recoveryFixture();assert.equal(await h.recoveryRequest(h.owner,'spin',{request_id:h.requestId},'/api/gacha/spin'),false);assert.equal(h.calls.length,0);assert.equal(await h.recoveryRequest(h.owner,'spin',{request_id:h.requestId},'/api/gacha/v2/spin'),true)})

test('BL16 preferences reject forged middleware identity without Telegram authentication',async()=>{const h=harness();const r=await h.load('app/api/notification-preferences/route.ts').GET(request({auth:null,method:'GET',url:'https://local.invalid/api/notification-preferences',headers:{'x-telegram-id-validated':String(USER)}}));assert.equal(r.status,401);assert.equal(h.effects.db.length,0)})
test('BL16 preference ownership comes from Telegram, never URL identity',async()=>{const h=harness();const r=await h.load('app/api/notification-preferences/route.ts').GET(request({method:'GET',url:'https://local.invalid/api/notification-preferences?user_id=999'}));assert.equal(r.status,200);assert.deepEqual(h.effects.db,[String(USER)])})
test('BL16 preference writes retain direct auth, byte limits and authenticated write budget',async()=>{const h=harness();const r=await h.load('app/api/notification-preferences/route.ts').PUT(request({method:'PUT',url:'https://local.invalid/api/notification-preferences',body:{enabled:true,timezone:'UTC',version:0}}));assert.equal(r.status,200);assert.deepEqual(h.effects.db,[String(USER)]);assert.equal((await r.json()).preference.version,1);assert(h.effects.limited.some(x=>x.kind==='write'))})

test('B37 preferences reject unsigned and forged identities with the real private wrapper',async()=>{
 const h=harness(),route=h.load('app/api/linguistic-preferences/route.ts')
 for(const opts of [{auth:null,headers:{'x-telegram-id-validated':String(USER)}},{headers:{'x-telegram-id-validated':'999'}}]){
  const r=await route.GET(request({method:'GET',url:'https://local.invalid/api/linguistic-preferences',...opts}));assert.equal(r.status,401)
 }
 assert.equal(h.effects.db.length,0);assert.equal(h.effects.network,0)
})
test('B37 preferences ownership comes only from signed Telegram and public options omit provider IDs',async()=>{
 const h=harness(),r=await h.load('app/api/linguistic-preferences/route.ts').GET(request({method:'GET',url:'https://local.invalid/api/linguistic-preferences?user_id=999'}))
 assert.equal(r.status,200);assert.deepEqual(h.effects.db,[String(USER)])
 const data=await r.json();assert.equal(data.options.length,10);assert(!JSON.stringify(data).includes('01yk7gp5zag9l7otgrbn'));assert(r.headers.get('Cache-Control').includes('no-store'))
})
test('B37 writes use authenticated write budget and reject oversized requests before persistence',async()=>{
 const h=harness(),route=h.load('app/api/linguistic-preferences/route.ts'),body={language:'en',es_female:'es_female_03',es_male:'es_male_03',en_female:'en_female_02',en_male:'en_male_02',revision:0}
 const r=await route.PUT(request({method:'PUT',url:'https://local.invalid/api/linguistic-preferences',body}));assert.equal(r.status,200);assert.equal((await r.json()).preferences.revision,1);assert(h.effects.limited.some(x=>x.kind==='write'))
 const count=h.effects.db.length,tooLarge=await route.PUT(request({method:'PUT',url:'https://local.invalid/api/linguistic-preferences',body:{text:'x'.repeat(17000)}}));assert.equal(tooLarge.status,413);assert.equal(h.effects.db.length,count);assert.equal(h.effects.network,0)
})
