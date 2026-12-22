'use strict'
const assert=require('node:assert/strict')
const {test}=require('node:test')
const fs=require('node:fs')
const {DatabaseSync}=require('node:sqlite')
const {loader}=require('./helpers/narrative-memory-harness.cjs')

test('P0 initial history restores durable photo and audio without previous browser state and pages older media by ID',async t=>{
 const native=new DatabaseSync(':memory:')
 t.after(()=>native.close())
 native.exec("CREATE TABLE conversation_history(id INTEGER PRIMARY KEY,telegram_id TEXT,character_id INTEGER,role TEXT,content TEXT,created_at TEXT DEFAULT '2026-12-21',chat_opening_style TEXT); CREATE TABLE photo_access_grants(user_id TEXT,photo_id TEXT,source_ref TEXT); CREATE TABLE chat_operations(user_id TEXT,character_id INTEGER,conversation_style TEXT);")
 const photo=id=>'![Selfie](/api/photos/content?photo_id='+id+'&variant=original)'
 const audio=id=>'[[audio:/api/audio-operations/content?operation_id='+id+']]'
 const photoId='a1234567-1234-4234-8234-123456789012',first=photo(photoId)
 const insert=native.prepare('INSERT INTO conversation_history(id,telegram_id,character_id,role,content) VALUES(?,?,?,?,?)')
 for(let id=1;id<=105;id++){
  const media=new Map([[2,first],[12,audio(12)],[104,photo('b1234567-1234-4234-8234-123456789012')],[105,audio(27)]])
  insert.run(id,'owner',1,media.has(id)||id%2===0?'assistant':'user',media.get(id)??'Fixture '+id)
 }
 native.prepare("INSERT INTO photo_access_grants VALUES('owner',?,'message:2')").run(photoId)
 insert.run(106,'owner',2,'assistant',audio(106))
 insert.run(107,'another',1,'assistant',audio(107))
 native.exec("UPDATE conversation_history SET role='assistant',content='Original opening',chat_opening_style='immersive' WHERE id=1")
 const shared={async execute({sql,args=[]}){assert.match(sql,/^\s*(WITH|SELECT|PRAGMA)\b/i);return {rows:native.prepare(sql).all(...args)}}}
 const noop=async()=>null, query=async(sql,args)=>(await shared.execute({sql,args})).rows
 const photoAndAudio=messages=>messages.filter(m=>m.content.includes('/api/')).map(m=>m.id)
 const read=()=>loader({
  '@/lib/private-route':{withPrivateRoute:(_kind,handler)=>handler},
  'next/server':{NextResponse:Response},
  '@/lib/turso':{db:shared,query,queryOne:async(sql,args)=>sql.startsWith('SELECT content')?(await query(sql,args))[0]:null},
  '@/lib/db-queries':{
   getCharacter:async(id,owner)=>owner==='owner'&&[1,2].includes(id)?{id,gender:'female',archetype:'nurse'}:null,
   getAllMessages:(...args)=>dbQueries.getAllMessages(...args),
   countUserMessages:async()=>52,getLastPurchase:noop,getSeenImageCount:noop,getActivePass:noop,getActiveSubscription:noop,countVipMessagesToday:noop,
  },
  '@/lib/chat-mode-context':{getModeChatHistory:async()=>[],hasChatOpeningStyle:async()=>true,readChatMessageStyles:async()=>new Map()},
  '@/lib/chat-turn-presentation':{readCommercialPresentationText:async()=>new Map()},
  '@/lib/conversation-language':{resolveConversationLanguage:async()=>({language:'es'})},
  '@/lib/immersive-opening':{immersiveOpening:()=>''},
  '@/lib/commercial-events':{commercialPhotosEnabled:()=>false},
  '@/lib/commercial-opportunities':{activeCommercialState:async()=>({})},
 })('app/api/character/[id]/route.ts')
 const ts=require('typescript'),vm=require('node:vm'),source=fs.readFileSync('lib/db-queries.ts','utf8')
 const module=ts.createSourceFile('db-queries.ts',source,ts.ScriptTarget.Latest,true)
 const history=module.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='getAllMessages')
 const dbQueries={}
 vm.runInNewContext(ts.transpileModule(history.getText(module),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:dbQueries,query})
 const call=(route,id=1,owner='owner',cursor='')=>route.GET(
  new Request('https://local.invalid/api/character/'+id+cursor,{headers:{'x-telegram-id-validated':owner}}),{params:Promise.resolve({id:String(id)})})
 const start=await (await call(read())).json()
 assert.deepEqual(photoAndAudio(start.messages),[2,104,105])
 assert.equal(start.style_intro,'Original opening')
 assert.deepEqual(start.messages.slice(-2).map(m=>m.id),[104,105])
 const fresh=await Promise.all([call(read()),call(read()),call(read(),2),call(read(),1,'another')])
 for(const r of fresh.slice(0,2))assert.deepEqual((await r.json()).messages,start.messages)
 assert.deepEqual(photoAndAudio((await fresh[2].json()).messages),[106])
 assert.equal(fresh[3].status,404)
 const page1=await (await call(read(),1,'owner','?history_before=latest')).json()
 assert.deepEqual(photoAndAudio(page1.messages),[105,104])
 const page2=await (await call(read(),1,'owner','?history_before='+page1.history_before)).json()
 assert.deepEqual(photoAndAudio(page2.messages),[12])
 const page3=await (await call(read(),1,'owner','?history_before='+page2.history_before)).json()
 assert.deepEqual(photoAndAudio(page3.messages),[2])
 const client=loader()('lib/chat-opening-client.ts')
 const merged=client.mergeOpeningMessages(start.messages,[...page1.messages,...page2.messages,...page3.messages])
 assert.deepEqual(Array.from(merged,m=>m.id),Array.from({length:105},(_,i)=>i+1))
 assert.equal(native.prepare('SELECT count(*) n FROM conversation_history').get().n,107)
})
