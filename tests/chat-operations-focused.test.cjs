const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {Worker}=require('node:worker_threads')
const {setup,core,OWNER,root}=require('./helpers/chat-operations-harness.cjs')
const {loader}=require('./helpers/crypto-invoice-harness.cjs')
const offline=()=>{throw Error('Network forbidden')}
async function pair(t,h,items){
 let ready=0;const barrier=new SharedArrayBuffer(4),control=new Int32Array(barrier),workers=[]
 t.after(async()=>{await Promise.all(workers.map(w=>w.terminate()))})
 const run=item=>new Promise((resolve,reject)=>{let result;const w=new Worker(path.join(__dirname,'fixtures/chat-operation-race.cjs'),{workerData:{file:h.file,barrier,...item}})
 workers.push(w);w.on('message',m=>{if(m.ready&&++ready===items.length){Atomics.store(control,0,1);Atomics.notify(control,0,items.length)}if(m.result)result=m.result})
 w.on('error',reject);w.on('exit',c=>c?reject(Error('Worker '+c)):result?resolve(result):reject(Error('No result')))})
 return Promise.all(items.map(run))
}
const reserve=async h=>(await h.reserve({})).operation
async function ready(h,op,text='answer'){assert.equal(await h.chat.beginChatProvider(h.db,op),true);await h.chat.storeChatResponse(h.db,op,text,{is_vip:op.mode==='vip_daily',vip_daily_limit:200})}
async function reconcile(h,requestId,extra={},owner=OWNER){
 const r=loader({'node:crypto':require('node:crypto'),'@/lib/chat-operations':h.chat,
 '@/lib/turso':{db:h.db},'@/lib/constants':{HOOK_MODE_MESSAGES:5},
 '@/lib/telegram-auth':{authenticateTelegramRequest:async()=>owner?{ok:true,telegramId:owner}:{ok:false,status:401,error:'denied'}},
 'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}})('app/api/chat/operations/reconcile/route.ts')
 return r.POST(new Request('https://local.invalid/reconcile',{method:'POST',body:JSON.stringify({request_id:requestId,...extra})}))
}
test('own bonus refund cannot return another operation debit and is idempotent',async t=>{
 const h=await setup(t),a=await reserve(h),b=await reserve(h)
 assert.equal((await h.balance()).bonus_gems,8)
 await h.chat.refundChat(h.db,b,'definite')
 assert.equal((await h.balance()).bonus_gems,9)
 await h.chat.refundChat(h.db,b,'again')
 assert.equal((await h.balance()).bonus_gems,9)
 assert.equal((await h.db.execute("SELECT amount FROM gem_transactions WHERE charge_id='chat:"+b.id+":refund'")).rows[0].amount,1)
 assert.equal((await h.chat.getChatOperation(h.db,OWNER,a.request_id)).status,'reserved')
})
test('VIP overflow failed before result returns its own bonus amount',async t=>{
 const h=await setup(t,{bonus:5})
 for(let i=0;i<200;i++)await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('123456789',1,'user','old')")
 const r=h.route({vip:true,failure:'definite'}),res=await r.post({})
 assert.equal(res.status,502);assert.equal((await h.balance()).bonus_gems,5);assert.equal(r.counts.provider,1)
 assert.equal((await h.db.execute("SELECT mode,units,status FROM chat_operations")).rows[0].mode,'vip_bonus')
})
test('last bonus concurrently: one reservation and no unpaid operation',{timeout:20000},async t=>{
 const h=await setup(t,{bonus:1})
 const result=await pair(t,h,[{},{}])
 assert.equal(result.filter(r=>r.operation).length,1,JSON.stringify(result))
 assert.equal(result.filter(r=>r.error==='chat_resource_unavailable').length,1)
 assert.equal((await h.balance()).bonus_gems,0);assert.equal(await h.count('chat_operations'),1)
})
test('pre-provider history failure compensates owned debit and never invokes AI',async t=>{
 const h=await setup(t,{bonus:5}),r=h.route({historyError:true})
 const response=await r.post({})
 assert.equal(response.status,500);assert.equal(r.counts.provider,0);assert.equal((await h.balance()).bonus_gems,5)
 assert.equal((await h.db.execute('SELECT status FROM chat_operations')).rows[0].status,'refunded')
})
test('hook compensation adds only its own units and preserves another consumption',async t=>{
 const h=await setup(t,{bonus:0,hook:3}),a=await reserve(h),b=await reserve(h)
 assert.equal((await h.db.execute('SELECT hook_messages_remaining n FROM users')).rows[0].n,1)
 await h.chat.refundChat(h.db,a,'failed')
 assert.equal((await h.db.execute('SELECT hook_messages_remaining n FROM users')).rows[0].n,2)
 assert.equal((await h.chat.getChatOperation(h.db,OWNER,b.request_id)).status,'reserved')
})
test('initial response free, grants exactly five on publication and only once',async t=>{
 const h=await setup(t,{bonus:0,hookUsed:false}),a=await reserve(h)
 assert.equal(a.mode,'hook_initial');assert.equal(a.units,0)
 await assert.rejects(h.reserve({}),/resource_unavailable/)
 await ready(h,a)
 const published=await h.chat.publishChat(h.db,a,5)
 assert.equal(published.status,'published')
 assert.equal((await h.db.execute('SELECT hook_messages_remaining n FROM users')).rows[0].n,5)
 await h.chat.publishChat(h.db,a,5)
 assert.equal((await h.db.execute('SELECT hook_messages_remaining n FROM users')).rows[0].n,5)
 assert.equal(await h.count('conversation_history'),2)
})
test('failed initial free response releases activation without a balance reset',async t=>{
 const h=await setup(t,{bonus:0,hookUsed:false}),a=await reserve(h)
 await h.chat.refundChat(h.db,a,'not_started')
 const user=(await h.db.execute('SELECT hook_used,hook_messages_remaining FROM users')).rows[0]
 assert.equal(user.hook_used,0);assert.equal(user.hook_messages_remaining,0)
 assert.equal((await reserve(h)).mode,'hook_initial')
})
test('long pass message consumes one but contributes two history slots; expiry not extended',async t=>{
 const h=await setup(t,{bonus:0})
 await h.db.execute("INSERT INTO message_passes(user_id,expires_at,messages_limit) VALUES('123456789',CAST(strftime('%s','now') AS INTEGER)+500,1)")
 await h.db.execute("INSERT OR IGNORE INTO subscriptions(id,telegram_id,status,expires_at) VALUES(999,'123456789','active','2099-01-01 00:00:00')")
 const op=(await h.reserve({message:'a'.repeat(650),penalty:1,isVip:true})).operation
 assert.equal(op.mode,'pass');assert.equal(op.units,1);assert.equal(op.history_slots,2)
 await h.db.execute("UPDATE message_passes SET expires_at=1")
 await h.chat.refundChat(h.db,op,'definite')
 const pass=(await h.db.execute('SELECT * FROM message_passes')).rows[0]
 assert.equal(pass.messages_used,0);assert.equal(pass.expires_at,1)
 await h.db.execute("UPDATE subscriptions SET expires_at='2000-01-01 00:00:00'")
 await assert.rejects(h.reserve({}),/resource_unavailable/)
})
test('last pass reserved conditionally under concurrency',{timeout:20000},async t=>{
 const h=await setup(t,{bonus:0})
 await h.db.execute("INSERT INTO message_passes(user_id,expires_at,messages_limit) VALUES('123456789',CAST(strftime('%s','now') AS INTEGER)+500,1)")
 const result=await pair(t,h,[{},{}])
 assert.equal(result.filter(r=>r.operation?.mode==='pass').length,1)
 assert.equal((await h.db.execute('SELECT messages_used FROM message_passes')).rows[0].messages_used,1)
})
test('last VIP slot cannot be used by two pending operations',{timeout:20000},async t=>{
 const h=await setup(t,{bonus:0})
 for(let i=0;i<199;i++)await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('123456789',1,'user','x')")
 await h.db.execute("INSERT OR IGNORE INTO subscriptions(id,telegram_id,status,expires_at) VALUES(999,'123456789','active','2099-01-01 00:00:00')")
 const result=await pair(t,h,[{input:{isVip:true}},{input:{isVip:true}}])
 assert.equal(result.filter(r=>r.operation?.mode==='vip_daily').length,1,JSON.stringify(result))
 assert.equal(await h.chat.chatVipUsage(h.db,OWNER),200)
})
test('all sources count in VIP rule, including paid/pass, SQLite length and pending',async t=>{
 const h=await setup(t)
 await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('123456789',1,'user','paid'),('123456789',1,'assistant','not counted')")
 const op=(await h.reserve({message:'a'.repeat(650),penalty:1})).operation
 assert.equal(await h.chat.chatVipUsage(h.db,OWNER),3)
 await ready(h,op);await h.chat.publishChat(h.db,op,5)
 assert.equal(await h.chat.chatVipUsage(h.db,OWNER),3)
})
test('quota query errors fail closed without provider or a bonus fallback',async t=>{
 const h=await setup(t),db=new Proxy(h.db,{get(target,key){
  if(key==='transaction')return async(...args)=>{const tx=await target.transaction(...args);return new Proxy(tx,{get(x,k){
   if(k==='execute')return async input=>{if(String(input.sql||input).includes('SELECT COALESCE(SUM(CASE WHEN LENGTH'))throw Error('synthetic quota failure');return x.execute(input)}
   const v=Reflect.get(x,k,x);return typeof v==='function'?v.bind(x):v
  }})}
  const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v
 }})
 await h.db.execute("INSERT OR IGNORE INTO subscriptions(id,telegram_id,status,expires_at) VALUES(999,'123456789','active','2099-01-01 00:00:00')")
 await assert.rejects(h.chat.reserveChat(db,{owner:OWNER,requestId:require('crypto').randomUUID(),characterId:1,message:'hola',penalty:0,isVip:true,vipLimit:200,hookGrant:5}),/quota failure/)
 assert.equal((await h.balance()).bonus_gems,10);assert.equal(await h.count('chat_operations'),0)
})
test('same request replay keeps funding and rejects changed explicit intention',async t=>{
 const h=await setup(t),a=await reserve(h)
 const replay=await h.reserve({requestId:a.request_id})
 assert.equal(replay.replay,true);assert.equal(replay.operation.id,a.id)
 await assert.rejects(h.reserve({requestId:a.request_id,message:'different'}),/intent_conflict/)
 assert.equal((await h.balance()).bonus_gems,9)
})
test('one provider claim under concurrent replay',{timeout:20000},async t=>{
 const h=await setup(t),op=await reserve(h)
 const result=await pair(t,h,[{kind:'start',operation:op},{kind:'start',operation:op}])
 assert.equal(result.filter(r=>r.started).length,1)
})
test('unknown provider error retains reservation and reconciliation never generates or refunds',async t=>{
 const h=await setup(t),r=h.route({failure:'uncertain'}),id=require('crypto').randomUUID()
 const result=await r.post({request_id:id})
 assert.equal(result.status,202);assert.equal((await result.json()).review_required,true)
 assert.equal((await h.balance()).bonus_gems,9)
 const rec=await reconcile(h,id,{refund:true,generate:true})
 assert.equal(rec.status,202);assert.equal((await h.balance()).bonus_gems,9);assert.equal(r.counts.provider,1)
})
test('response saved but publication fails: recovery publishes same answer without another debit/provider',async t=>{
 const h=await setup(t),r=h.route(),id=require('crypto').randomUUID()
 await h.db.executeMultiple("CREATE TRIGGER fail_chat_insert BEFORE INSERT ON conversation_history BEGIN SELECT RAISE(ABORT,'synthetic history insert'); END;")
 assert.equal((await r.post({request_id:id})).status,503)
 const op=await h.chat.getChatOperation(h.db,OWNER,id)
 assert.equal(op.status,'response_ready');assert.equal(op.response_text,'Synthetic response');assert.equal(r.counts.provider,1)
 await h.db.executeMultiple('DROP TRIGGER fail_chat_insert;')
 assert.equal((await reconcile(h,id)).status,202)
 await h.db.execute({sql:"UPDATE chat_operations SET updated_at=datetime('now','-5 minutes') WHERE request_id=?",args:[id]})
 const rec=await reconcile(h,id)
 assert.equal(rec.status,200);const body=await rec.json();assert.equal(body.response,'Synthetic response')
 assert.equal((await h.balance()).bonus_gems,9)
 assert.equal((await r.post({request_id:id})).status,200);assert.equal(r.counts.provider,1);assert.equal(await h.count('conversation_history'),2)
})
test('post-publication optional failure returns durable response without refund',async t=>{
 const h=await setup(t),r=h.route()
 r.queries.getSpendState=async()=>{throw Error('synthetic post-publication failure')}
 const result=await r.post({})
 assert.equal(result.status,200);assert.equal((await h.balance()).bonus_gems,9);assert.equal(r.counts.provider,1)
 assert.equal(await h.count('conversation_history'),2)
})
test('economic ledger failure rolls back reservation before provider',async t=>{
 const h=await setup(t),r=h.route()
 await h.db.executeMultiple("CREATE TRIGGER fail_chat_debit BEFORE INSERT ON gem_transactions BEGIN SELECT RAISE(ABORT,'synthetic ledger'); END;")
 assert.equal((await r.post({})).status,503)
 assert.equal((await h.balance()).bonus_gems,10);assert.equal(r.counts.provider,0);assert.equal(await h.count('chat_operations'),0)
})
test('refund ledger failure rolls back amount and leaves reservation recoverable',async t=>{
 const h=await setup(t),op=await reserve(h)
 await h.db.executeMultiple("CREATE TRIGGER fail_chat_refund BEFORE INSERT ON gem_transactions WHEN NEW.transaction_type='refund' BEGIN SELECT RAISE(ABORT,'synthetic refund'); END;")
 await assert.rejects(h.chat.refundChat(h.db,op,'failed'),/synthetic refund/)
 assert.equal((await h.balance()).bonus_gems,9);assert.equal((await h.chat.getChatOperation(h.db,OWNER,op.request_id)).status,'reserved')
 await h.db.executeMultiple('DROP TRIGGER fail_chat_refund;')
 await h.chat.refundChat(h.db,op,'failed');await h.chat.refundChat(h.db,op,'again')
 assert.equal((await h.balance()).bonus_gems,10)
})
test('reservation commit response lost is replayed, never deducted twice',async t=>{
 const h=await setup(t),id=require('crypto').randomUUID()
 const wrapped=new Proxy(h.db,{get(target,key){
  if(key==='transaction')return async(...args)=>{const tx=await target.transaction(...args);return new Proxy(tx,{get(x,k){
    if(k==='commit')return async()=>{await x.commit();throw Error('synthetic lost commit')}
    const v=Reflect.get(x,k,x);return typeof v==='function'?v.bind(x):v
  }})}
  const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v
 }})
 const input={owner:OWNER,requestId:id,characterId:1,message:'hola',penalty:0,isVip:false,vipLimit:200,hookGrant:5}
 await assert.rejects(h.chat.reserveChat(wrapped,input),/commit_uncertain/)
 assert.equal((await h.reserve({requestId:id})).replay,true)
 assert.equal((await h.balance()).bonus_gems,9);assert.equal(await h.count('chat_operations'),1)
})
test('schema absent, missing request_id, and archived new chat never consume',async t=>{
 const h=await setup(t,{migration:false}),r=h.route()
 assert.equal((await r.post({})).status,503)
 assert.equal((await r.post({request_id:undefined})).status,400)
 assert.equal(r.counts.provider,0);assert.equal((await h.balance()).bonus_gems,10)
})
test('long message consent before reservation; pass still costs one',async t=>{
 const h=await setup(t),r=h.route()
 const preview=await r.post({message:'a'.repeat(650),accept_penalty:false})
 assert.equal((await preview.json()).requires_penalty,true);assert.equal(await h.count('chat_operations'),0)
 await h.db.execute("INSERT INTO message_passes(user_id,expires_at,messages_limit) VALUES('123456789',CAST(strftime('%s','now') AS INTEGER)+500,3)")
 assert.equal((await r.post({message:'a'.repeat(650),accept_penalty:true})).status,200)
 assert.equal((await h.db.execute('SELECT messages_used FROM message_passes')).rows[0].messages_used,1)
})
test('UTC rollover counts old pending once when publishing today and preserves history rule',async t=>{
 const h=await setup(t,{bonus:0})
 for(let i=0;i<199;i++)await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('123456789',1,'user','x')")
 await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content,created_at) VALUES('123456789',1,'user','yesterday',datetime('now','-1 day'))")
 const id=require('crypto').randomUUID(),req=require('crypto').randomUUID()
 await h.db.execute({sql:`INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units,created_at)
 VALUES(?,?,?,1,?,'hola',0,1,'vip_daily',0,datetime('now','-1 day'))`,args:[id,OWNER,req,h.chat.chatIntent(1,'hola',0)]})
 assert.equal(await h.chat.chatVipUsage(h.db,OWNER),200)
 await h.db.execute("INSERT OR IGNORE INTO subscriptions(id,telegram_id,status,expires_at) VALUES(999,'123456789','active','2099-01-01 00:00:00')")
 await assert.rejects(h.reserve({isVip:true}),/resource_unavailable/)
 const op=await h.chat.getChatOperation(h.db,OWNER,req)
 await ready(h,op);await h.chat.publishChat(h.db,op,5)
 assert.equal(await h.chat.chatVipUsage(h.db,OWNER),200)
})
test('expired never-started reservation refunds once; late provider cannot start',async t=>{
 const h=await setup(t),op=await reserve(h)
 await h.db.execute({sql:"UPDATE chat_operations SET updated_at=datetime('now','-5 minutes') WHERE id=?",args:[op.id]})
 assert.equal((await reconcile(h,op.request_id)).status,409)
 assert.equal(await h.chat.beginChatProvider(h.db,op),false)
 await reconcile(h,op.request_id);assert.equal((await h.balance()).bonus_gems,10)
})
test('authenticated reconciliation isolates owner and never starts unknown operations',async t=>{
 const h=await setup(t),op=await reserve(h)
 assert.equal((await reconcile(h,op.request_id,{},null)).status,401)
 assert.equal((await reconcile(h,op.request_id,{},'other')).status,404)
 assert.equal((await reconcile(h,require('crypto').randomUUID())).status,404)
 assert.equal((await h.balance()).bonus_gems,9)
})

test('late original provider response may finish review and publishes exactly once',async t=>{
 const h=await setup(t),op=await reserve(h)
 await h.chat.beginChatProvider(h.db,op);await h.chat.markChatReview(h.db,op,'uncertain')
 await h.chat.storeChatResponse(h.db,op,'late answer',{})
 const published=await h.chat.publishChat(h.db,op,5)
 await h.chat.chatPresentation(h.db,published,JSON.parse(published.result_json))
 await reconcile(h,op.request_id);await reconcile(h,op.request_id)
 assert.equal(await h.count('conversation_history'),2);assert.equal((await h.balance()).bonus_gems,9)
})
test('publication waits for one immutable presentation during replay and stale recovery',async t=>{
 const h=await setup(t),op=await reserve(h)
 await ready(h,op);const published=await h.chat.publishChat(h.db,op,5)
 assert.equal(h.chat.chatOperationStatus(published),202)
 assert.equal((await reconcile(h,op.request_id)).status,202)
 const body={...JSON.parse(published.result_json),response:'answer with invitation'}
 const final=await h.chat.chatPresentation(h.db,published,body)
 assert.equal((await (await reconcile(h,op.request_id)).json()).response,body.response)
 await h.chat.chatPresentation(h.db,published,{...body,response:'late different text'})
 const saved=await h.chat.getChatOperation(h.db,OWNER,op.request_id)
 assert.equal(h.chat.chatOperationBody(saved).response,body.response)
 assert.equal(await h.count('conversation_history'),2)
})
test('commit response lost after publication or refund preserves exactly one financial result',async t=>{
 const h=await setup(t),wrap=new Proxy(h.db,{get(target,key){
  if(key==='transaction')return async(...args)=>{const tx=await target.transaction(...args);return new Proxy(tx,{get(x,k){
   if(k==='commit')return async()=>{await x.commit();throw Error('lost commit')}
   const v=Reflect.get(x,k,x);return typeof v==='function'?v.bind(x):v
  }})}
  const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v
 }})
 const published=await reserve(h);await ready(h,published)
 await assert.rejects(h.chat.publishChat(wrap,published,5),/commit_uncertain/)
 await h.chat.publishChat(h.db,published,5);assert.equal(await h.count('conversation_history'),2)
 const refunded=await reserve(h)
 await assert.rejects(h.chat.refundChat(wrap,refunded,'safe'),/commit_uncertain/)
 await h.chat.refundChat(h.db,refunded,'again')
 assert.equal((await h.balance()).bonus_gems,9)
 assert.equal((await h.db.execute("SELECT COUNT(*) n FROM gem_transactions WHERE transaction_type='refund'")).rows[0].n,1)
})
test('018 adds only its empty ledger and leaves all preexisting rows intact',async t=>{
 const h=await setup(t,{migration:false})
 await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('123456789',1,'user','existing')")
 const names=(await h.db.execute("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")).rows.map(r=>r.name)
 const snapshot=async()=>JSON.stringify(await Promise.all(names.map(async n=>({name:n,rows:(await h.db.execute('SELECT * FROM "'+n+'"')).rows}))))
 const before=await snapshot()
 await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations/018_chat_operations.sql'),'utf8'))
 assert.equal(await snapshot(),before);assert.equal(await h.count('chat_operations'),0)
 assert.equal((await h.db.execute('PRAGMA integrity_check')).rows[0].integrity_check,'ok')
})

test('VIP exhausted without bonus keeps the existing purchase modal and performs no provider call',async t=>{
 const h=await setup(t,{bonus:0})
 for(let i=0;i<200;i++)await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('123456789',1,'user','x')")
 const r=h.route({vip:true}),response=await r.post({}),body=await response.json()
 assert.equal(response.status,200);assert.equal(body.blocked,true);assert.equal(body.vip_limit_reached,true);assert.equal(body.no_bonus_gems,true)
 assert.equal(body.vip_messages_today,200);assert.equal(r.counts.provider,0);assert.equal(await h.count('chat_operations'),0)
})
test('VIP opening retains its existing rule without an extra recorded user slot',async t=>{
 const h=await setup(t,{bonus:3})
 const {loadDbQueries}=require('./ton-gem-integration.test.cjs').economicFixture()
 const real=loadDbQueries(h.db).lib
 const openingLoader=(await import('./helpers/narrative-memory-harness.cjs')).default.loader()
 const endpoint=loader({'@/lib/onboarding':require('./helpers/onboarding-harness.cjs').load(h.db),'@/lib/character-catalog':require('./helpers/character-catalog.cjs'),
  '@/lib/immersive-opening':openingLoader('lib/immersive-opening.ts'),'@/lib/chat-mode-context':openingLoader('lib/chat-mode-context.ts'),
  '@/lib/db-queries':{...real,getActiveSubscription:async()=>({})},'@/lib/turso':{db:h.db},
  '@/lib/constants':require('./helpers/character-catalog.cjs').constants,
  'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}})('app/api/start-chat/route.ts')
 const request=()=>new Request('https://local.invalid/start-chat',{method:'POST',headers:{'x-telegram-id-validated':OWNER},body:JSON.stringify({character_id:1})})
 const a=await endpoint.POST(request())
 assert.equal(a.status,200);assert.equal((await a.json()).payment_mode,'vip_daily')
 assert.equal(await h.chat.chatVipUsage(h.db,OWNER),0);assert.equal((await h.balance()).bonus_gems,3)
 assert.equal((await (await endpoint.POST(request())).json()).already_started,true)
})

test('versioned send authenticates directly and overwrites forged ownership header',async()=>{
 let calls=0
 const deps={'@/lib/telegram-auth':{authenticateTelegramRequest:async r=>r.headers.get('Authorization')==='synthetic'?{ok:true,telegramId:OWNER}:{ok:false,status:401,error:'denied'}},
  '../../route':{POST:async r=>{calls++;assert.equal(r.headers.get('x-telegram-id-validated'),OWNER);return Response.json({ok:true})}},
  'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}}
 const endpoint={},code=require('typescript').transpileModule(fs.readFileSync(path.join(root,'app/api/chat/operations/send/route.ts'),'utf8'),{compilerOptions:{module:require('typescript').ModuleKind.CommonJS}}).outputText
 require('node:vm').runInNewContext(code,{exports:endpoint,Headers,Request,require:id=>{if(id==='@/lib/private-route')return require('./helpers/private-route-fixture.cjs');if(id==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};if(id in deps)return deps[id];throw Error('Unexpected '+id)}})
 const req=auth=>new Request('https://local.invalid/api/chat/operations/send',{method:'POST',headers:{'x-telegram-id-validated':'other',...(auth?{Authorization:'synthetic'}:{})},body:'{}'})
 assert.equal((await endpoint.POST(req(false))).status,401);assert.equal(calls,0)
 assert.equal((await endpoint.POST(req(true))).status,200);assert.equal(calls,1)
})


test('the last proven acquired unit wins under concurrent reservations and refunds once', { timeout: 20000 }, async t => {
 const h=await setup(t,{bonus:3,hook:2})
 await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations/038_acquired_message_entitlements.sql'),'utf8'))
 const acquired=loader()('lib/acquired-messages.ts')
 await acquired.creditAcquiredMessages(h.db,OWNER,1)
 const reservations=await pair(t,h,[{},{}])
 assert.equal(reservations.filter(r=>r.operation).length,2,JSON.stringify(reservations))
 const debits=(await h.db.execute('SELECT operation_id,units FROM acquired_message_debits')).rows
 assert.equal(debits.length,1)
 assert.equal(debits[0].units,1)
 assert.equal(await acquired.acquiredMessageUnits(h.db,OWNER),0)
 assert.equal((await h.balance()).bonus_gems,1)
 const paid=reservations.find(r=>r.operation.id===debits[0].operation_id).operation
 await h.chat.refundChat(h.db,paid,'test')
 await h.chat.refundChat(h.db,paid,'replay')
 assert.equal(await acquired.acquiredMessageUnits(h.db,OWNER),1)
 assert.equal((await h.balance()).bonus_gems,2)
 const next=await h.reserve({})
 assert.equal(next.advancedMemory,true)
 assert.equal(await acquired.acquiredMessageUnits(h.db,OWNER),0)
 const replay=await h.reserve({requestId:next.operation.request_id})
 assert.equal(replay.replay,true)
 assert.equal((await h.reserve({})).advancedMemory,false)
})

test('a long message consumes the last acquired unit before a hook unit and restores both on refund',async t=>{
 const h=await setup(t,{bonus:1,hook:2})
 await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations/038_acquired_message_entitlements.sql'),'utf8'))
 const acquired=loader()('lib/acquired-messages.ts')
 await acquired.creditAcquiredMessages(h.db,OWNER,1)
 const saved=await h.reserve({message:'a'.repeat(650),penalty:1})
 assert.equal(saved.advancedMemory,true)
 assert.equal((await h.balance()).bonus_gems,0)
 assert.equal((await h.db.execute('SELECT hook_messages_remaining n FROM users')).rows[0].n,1)
 await h.chat.refundChat(h.db,saved.operation,'definite')
 assert.equal(await acquired.acquiredMessageUnits(h.db,OWNER),1)
 assert.equal((await h.balance()).bonus_gems,1)
 assert.equal((await h.db.execute('SELECT hook_messages_remaining n FROM users')).rows[0].n,2)
})


test('free pass and long hook fallback cannot use context backed by an untouched acquired balance',async t=>{
 const h=await setup(t,{bonus:1,hook:2})
 await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations/038_acquired_message_entitlements.sql'),'utf8'))
 const acquired=loader()('lib/acquired-messages.ts')
 await acquired.creditAcquiredMessages(h.db,OWNER,1)
 await h.db.execute("INSERT INTO message_passes(user_id,expires_at,messages_limit) VALUES('123456789',unixepoch()+3600,2)")
 const pass=await h.reserve({validateNew:async(_,advanced)=>assert.equal(advanced,false)})
 assert.equal(pass.operation.mode,'pass')
 assert.equal(await acquired.acquiredMessageUnits(h.db,OWNER),1)
 await h.db.execute("UPDATE message_passes SET expires_at=1")
 await h.db.execute("UPDATE users SET hook_messages_remaining=0")
 // When a fresh user's initial response is free, the acquired unit cannot fund a two-unit request.
 await h.db.execute("UPDATE users SET hook_used=0")
 const hook=await h.reserve({message:'a'.repeat(650),penalty:1,validateNew:async(_,advanced)=>assert.equal(advanced,false)})
 assert.equal(hook.operation.mode,'hook_initial')
 assert.equal(await acquired.acquiredMessageUnits(h.db,OWNER),1)
 const paid=await h.reserve({validateNew:async(_,advanced)=>assert.equal(advanced,true)})
 assert.equal(paid.operation.mode,'bonus')
 assert.equal(await acquired.acquiredMessageUnits(h.db,OWNER),0)
})

test('038 preserves pre-existing pending reservations and restores traced units through the published refund code',async t=>{
 const h=await setup(t,{bonus:2,hook:2})
 const old=(await h.reserve({})).operation
 const version=require('node:child_process').execFileSync('git',['show','cae06a30cb4b6ba19106535c0ea37efe5263abeb:lib/chat-operations.ts'],{cwd:root,encoding:'utf8'})
 const ts=require('typescript'),vm=require('node:vm'),exports={}
 const imports={
  './operational-recovery-schema':loader({'node:crypto':require('node:crypto')})('lib/operational-recovery-schema.ts'),
  './onboarding-state':loader()('lib/onboarding-state.ts'),
  './constants':require('./helpers/character-catalog.cjs').constants,
  'node:crypto':require('node:crypto'),
 }
 vm.runInNewContext(ts.transpileModule(version,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
  {exports,require:name=>{assert.ok(Object.hasOwn(imports,name),name);return imports[name]},Error,JSON,Number})
 const migration=fs.readFileSync(path.join(root,'migrations/038_acquired_message_entitlements.sql'),'utf8')
 await h.db.executeMultiple(migration)
 const acquired=loader()('lib/acquired-messages.ts')
 await h.chat.refundChat(h.db,old,'predeployment')
 assert.equal((await h.balance()).bonus_gems,2)
 assert.equal(await acquired.acquiredMessageUnits(h.db,OWNER),0)
 // The published code can still reserve and refund on the expanded schema.
 const legacy=await exports.reserveChat(h.db,{owner:OWNER,requestId:require('node:crypto').randomUUID(),characterId:1,message:'legacy',penalty:0,isVip:false,vipLimit:200,hookGrant:5})
 await exports.refundChat(h.db,legacy.operation,'legacy')
 assert.equal((await h.balance()).bonus_gems,2)
 assert.equal(await acquired.acquiredMessageUnits(h.db,OWNER),0)
 // Simulate a previous version recovering a reservation created by the new version.
 await h.db.execute("UPDATE users SET bonus_gems=1")
 await acquired.creditAcquiredMessages(h.db,OWNER,1)
 const mixed=(await h.reserve({message:'b'.repeat(650),penalty:1})).operation
 await exports.refundChat(h.db,mixed,'fallback')
 await exports.refundChat(h.db,mixed,'replay')
 assert.equal(await acquired.acquiredMessageUnits(h.db,OWNER),1)
 assert.equal((await h.balance()).bonus_gems,1)
 assert.equal((await h.db.execute('SELECT hook_messages_remaining n FROM users')).rows[0].n,2)
})
