const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const {loader}=require('./helpers/crypto-invoice-harness.cjs')
const client=loader()('lib/chat-request-client.ts')
function memory(){const map=new Map();return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}}
const body={character_id:1,message:'hola',accept_penalty:false},scope='owner:1'
const published=p=>({response:'answer',operation_id:'operation',request_id:p.requestId,user_message_id:1,assistant_message_id:2,total_user_messages:1,remaining_gems:0,remaining_bonus_gems:9,hook_messages_remaining:0,is_vip:false})
test('response lost: next attempt reconciles same id and never sends a second generation',async()=>{
 const storage=memory(),calls=[];let id
 const send=async(url,init)=>{calls.push(url);assert.equal(init.redirect,'error');const b=JSON.parse(init.body);id=id||b.request_id
  if(url.endsWith('/send'))throw Error('lost answer')
  return Response.json(published({requestId:id}))
 }
 await assert.rejects(client.requestChat({scope,body,storage,send}),/lost answer/)
 const r=await client.requestChat({scope,body,storage,send});assert.equal((await r.json()).request_id,id)
 assert.deepEqual(calls,['/api/chat/operations/send','/api/chat/operations/reconcile'])
 assert.equal(client.pendingChat(storage,scope),null)
})
test('old server404 never falls back to legacy or resends a pending operation',async()=>{
 const storage=memory(),calls=[],send=async url=>{calls.push(url);return new Response('missing',{status:404})}
 await client.requestChat({scope,body,storage,send});await client.requestChat({scope,body,storage,send})
 assert.deepEqual(calls,['/api/chat/operations/send','/api/chat/operations/reconcile'])
 assert.ok(client.pendingChat(storage,scope))
})
test('explicit not-found from new authenticated protocol can retry same id, not another operation',async()=>{
 const storage=memory(),ids=[]
 const p=client.prepareChatIntent(storage,scope,body);p.stage='sent';storage.setItem('chat:v1:pending:'+scope,JSON.stringify(p))
 const send=async(url,init)=>{const b=JSON.parse(init.body);ids.push(b.request_id)
  return url.endsWith('/reconcile')?Response.json({error:'chat_operation_not_found',protocol:'chat_v1'},{status:404}):Response.json(published(p))}
 await client.requestChat({scope,body,storage,send})
 assert.deepEqual(ids,[p.requestId,p.requestId])
})
test('reconcileOnly never creates, charges or generates when operation is not found',async()=>{
 const storage=memory(),p=client.prepareChatIntent(storage,scope,body),calls=[]
 await client.requestChat({scope,body,storage,reconcileOnly:true,send:async url=>{calls.push(url);return Response.json({error:'chat_operation_not_found',protocol:'chat_v1'},{status:404})}})
 assert.deepEqual(calls,['/api/chat/operations/reconcile']);assert.equal(client.pendingChat(storage,scope).requestId,p.requestId)
})
test('partial published response does not erase pending identity',async()=>{
 const storage=memory()
 await client.requestChat({scope,body,storage,send:async()=>Response.json({response:'answer',operation_id:'op'})})
 assert.ok(client.pendingChat(storage,scope))
})
test('late result for old intent cannot erase a different pending request',async()=>{
 const storage=memory();let release
 const wait=new Promise(r=>{release=r})
 const first=client.requestChat({scope,body,storage,send:async()=>{await wait;return Response.json(published(old))}})
 const old=client.pendingChat(storage,scope)
 client.abandonChat(storage,scope)
 const next=client.prepareChatIntent(storage,scope,{...body,message:'another'})
 release();await first
 assert.equal(client.pendingChat(storage,scope).requestId,next.requestId)
})
test('penalty consent retains request id and is not mistaken for another debit',async()=>{
 const storage=memory(),ids=[]
 const send=async(_url,init)=>{const b=JSON.parse(init.body);ids.push(b.request_id)
  return b.accept_penalty?Response.json(published({requestId:b.request_id})):Response.json({requires_penalty:true})}
 await client.requestChat({scope,body:{...body,message:'a'.repeat(650)},storage,send})
 await client.requestChat({scope,body:{...body,message:'a'.repeat(650),accept_penalty:true},storage,send})
 assert.equal(ids.length,2);assert.equal(ids[0],ids[1])
})
test('storage failure stops before any send; pending other intention is not silently replaced',async()=>{
 const storage=memory();storage.setItem=()=>{throw Error('storage unavailable')}
 let calls=0;await assert.rejects(client.requestChat({scope,body,storage,send:async()=>{calls++}}),/storage unavailable/);assert.equal(calls,0)
 const s=memory();await client.requestChat({scope,body,storage:s,send:async()=>Response.json({status:'pending'},{status:202})})
 await assert.rejects(client.requestChat({scope,body:{...body,message:'different'},storage:s,send:async()=>{calls++}}),/other_intent_pending/)
})
function ui(status){
 const storage=memory(),source=fs.readFileSync(path.join(__dirname,'../app/chat/[id]/page.tsx'),'utf8')
 const start=source.indexOf('  const send ='),end=source.indexOf('  useEffect(()=>{',start)
 assert.ok(start>=0&&end>start)
 const scopeGuard=loader()('lib/frontend-operation-scope.ts').createViewScope();scopeGuard.enter('owner:1')
 const setters={},exports={},sandbox={exports,narrativeGeneration:null,...client,window:{localStorage:storage,confirm:()=>true},user:{telegram_id:'owner'},input:'hola',loading:false,
  viewScope:{current:scopeGuard},sendingRef:{current:false},characterId:1,totalUserMessages:10,chatRecovery:false,isVip:false,activePass:null,lang:'es',
  messages:[],alert(){},Analytics:{},tgFetch:async(_url,init)=>{
   const p={requestId:JSON.parse(init.body).request_id}
   return status==='published'?Response.json(published(p)):Response.json({status,operation_id:'op',request_id:p.requestId},{status:status==='refunded'?409:202})
  }}
 for(const name of new Set(source.slice(start,end).match(/\bset[A-Z][a-zA-Z]+/g)||[]))sandbox[name]=v=>{(setters[name]??=[]).push(v)}
 sandbox.setMessages=value=>{sandbox.messages=typeof value==='function'?value(sandbox.messages):value}
 sandbox.setInput=value=>{sandbox.input=value}
 const code=ts.transpileModule(source.slice(start,end)+'\nexports.send=send;',{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS}}).outputText
 vm.runInNewContext(code,sandbox)
 return {storage,sandbox,setters,send:exports.send}
}
test('real UI202 and reconciliation do not append assistants or change displayed balances',async()=>{
 const h=ui('pending')
 await h.send(false,'hola')
 assert.equal(h.sandbox.messages.length,1);assert.equal(h.sandbox.messages[0].role,'user')
 await h.send(false,'hola',true)
 assert.equal(h.sandbox.messages.length,1)
 assert.equal(h.setters.setGems,undefined);assert.equal(h.setters.setTotalUserMessages,undefined)
})
test('real UI refunded removes only its optimistic message and does not fake a publication',async()=>{
 const h=ui('refunded')
 h.sandbox.messages=[{id:50,role:'assistant',content:'history'}]
 await h.send(false,'hola')
 assert.equal(h.sandbox.messages.length,1);assert.equal(h.sandbox.messages[0].id,50)
 assert.equal(h.setters.setGems,undefined)
})

test('late not-found reconciliation cannot overwrite or resend a newer pending intent',async()=>{
 const storage=memory(),old=client.prepareChatIntent(storage,scope,body)
 old.stage='sent';storage.setItem('chat:v1:pending:'+scope,JSON.stringify(old))
 let release;const wait=new Promise(r=>{release=r}),calls=[]
 const work=client.requestChat({scope,body,storage,send:async url=>{calls.push(url);await wait;return Response.json({error:'chat_operation_not_found',protocol:'chat_v1'},{status:404})}})
 client.abandonChat(storage,scope)
 const next=client.prepareChatIntent(storage,scope,{...body,message:'another'})
 release();await assert.rejects(work,/pending_changed/)
 assert.equal(client.pendingChat(storage,scope).requestId,next.requestId)
 assert.deepEqual(calls,['/api/chat/operations/reconcile'])
})
test('real UI replay deduplicates history and uses canonical total instead of adding one',async()=>{
 const h=ui('published')
 Object.assign(h.sandbox,{refresh:async()=>{},Analytics:{},setTimeout:()=>{},getLevelFromMessages:()=>({level:1}),playNotification:()=>{}})
 h.sandbox.messages=[{id:1,role:'user',content:'hola'},{id:2,role:'assistant',content:'answer'}]
 const p=client.prepareChatIntent(h.storage,JSON.stringify(['owner',1]),body);p.stage='sent'
 h.storage.setItem('chat:v1:pending:'+JSON.stringify(['owner',1]),JSON.stringify(p))
 await h.send(false,'hola',true)
 assert.equal(h.sandbox.messages.length,2)
 assert.equal(h.setters.setTotalUserMessages.length,1)
 assert.equal(h.setters.setTotalUserMessages[0](0),1)
 assert.equal(h.setters.setTotalUserMessages[0](2),2)
 const newer={current:2,next:10}
 assert.equal(h.setters.setLevelProgress[0](newer),newer)
})

test('proved pre-reservation block clears pending even when it includes display text',async()=>{
 const storage=memory()
 await client.requestChat({scope,body,storage,send:async()=>Response.json({blocked:true,response:'No resources'})})
 assert.equal(client.pendingChat(storage,scope),null)
})

test('BL13 proved onboarding rejection preserves UUID and body for one explicit retry after completion',async()=>{
 const storage=memory(),calls=[];let original
 const first=await client.requestChat({scope,body,storage,send:async(url,init)=>{calls.push(url);const sent=JSON.parse(init.body);original=sent.request_id;return Response.json({error:'onboarding_required',request_id:original,retry_safe:true},{status:409})}})
 assert.equal(first.status,409);const pending=client.pendingChat(storage,scope);assert.equal(pending.stage,'prepared');assert.equal(pending.requestId,original);assert.equal(pending.body.message,body.message);assert.equal(calls.length,1)
 await client.requestChat({scope,body,storage,send:async(url,init)=>{calls.push(url);const sent=JSON.parse(init.body);assert.equal(sent.request_id,original);return Response.json(published({requestId:original}))}})
 assert.deepEqual(calls,['/api/chat/operations/send','/api/chat/operations/send']);assert.equal(client.pendingChat(storage,scope),null)
})
for(const bad of ['mismatched','missing-proof'])test('BL13 '+bad+' rejection stays ambiguous and never authorizes an automatic economic retry',async()=>{
 const storage=memory(),calls=[];let original
 await client.requestChat({scope,body,storage,send:async(url,init)=>{calls.push(url);original=JSON.parse(init.body).request_id;return Response.json({error:'onboarding_required',request_id:bad==='mismatched'?'another-request':original,retry_safe:bad!=='missing-proof'},{status:409})}})
 assert.equal(client.pendingChat(storage,scope).stage,'sent')
 await client.requestChat({scope,body,storage,reconcileOnly:true,send:async url=>{calls.push(url);return Response.json({error:'chat_operation_not_found',protocol:'chat_v1'},{status:404})}})
 assert.deepEqual(calls,['/api/chat/operations/send','/api/chat/operations/reconcile']);assert.equal(client.pendingChat(storage,scope).requestId,original)
})

test('real UI explicitly replaces only a proved rejected intent, never during reconcileOnly',async()=>{
 const h=ui('pending');h.sandbox.narrativeGeneration='a'.repeat(32);let calls=0,oldId
 h.sandbox.tgFetch=async(_url,init)=>{calls++;oldId=JSON.parse(init.body).request_id;return Response.json({error:'memory_generation_stale',protocol:'chat_generation_v1',pre_reservation_rejected:true,retry_safe:true,request_id:oldId,generation:'b'.repeat(32)},{status:409})}
 await h.send(false,'hola');const scope=JSON.stringify(['owner',1]);assert.equal(client.pendingChat(h.storage,scope).stage,'rejected');assert.equal(calls,1)
 await h.send(false,'hola',true);assert.equal(calls,1);assert.equal(client.pendingChat(h.storage,scope).requestId,oldId)
 h.sandbox.tgFetch=async(_url,init)=>{calls++;const id=JSON.parse(init.body).request_id;assert.notEqual(id,oldId);assert(id.startsWith('m1_'+'b'.repeat(32)));return Response.json({status:'pending',request_id:id,operation_id:'op'},{status:202})}
 await h.send(false,'hola');assert.equal(calls,2);assert.equal(client.pendingChat(h.storage,scope).stage,'sent')
})
