'use strict'

const assert=require('node:assert/strict')
const fs=require('node:fs')
const {randomUUID}=require('node:crypto')
const {test}=require('node:test')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {setup,core,OWNER}=require('./helpers/chat-operations-harness.cjs')
const load=loader()
const styles=load('lib/conversation-style.ts')
const {getModeChatHistory,memoryItemsForMode}=load('lib/chat-mode-context.ts')

test('launch hides both selectors and resolves saved or absent natural preferences to immersive',()=>{
 assert.equal(styles.NATURAL_CONVERSATION_ENABLED,false)
 for(const value of ['natural','immersive',null,undefined])assert.equal(styles.effectiveConversationStyle(value),'immersive')
 assert.equal(styles.isConversationStyle('natural'),true)
 assert.doesNotMatch(fs.readFileSync('app/settings/page.tsx','utf8'),/ConversationStylePreference/)
 assert.doesNotMatch(fs.readFileSync('components/LanguageVoicePreferences.tsx','utf8'),/ConversationStyleField/)
 assert.match(fs.readFileSync('app/chat/[id]/page.tsx','utf8'),/visibleMessages=archiveOpen\?messages:activeTranscript/)
})

test('stale onboarding clients can finish without writing the disabled style preference',async t=>{
 const h=require('./helpers/onboarding-harness.cjs').fixture(t,true)
 const voice=load('lib/linguistic-preferences.ts')
 h.native.exec("UPDATE users SET age_verified=1, gender='female', interested_in='both', conversation_style='natural' WHERE telegram_id='u'")
 const endpoint=loader({
  'next/server':{NextResponse:Response},
  '@/lib/private-route':{withPrivateRoute:(_permission,handler)=>handler},
  '@/lib/turso':{db:h.db},
  '@/lib/onboarding':h,
  '@/lib/db-queries':{getUser:async()=>h.native.prepare("SELECT * FROM users WHERE telegram_id='u'").get()},
  '@/lib/registration-referrals':{recoverReferralBenefits:async()=>{}},
 })('app/api/onboarding/route.ts')
 const request=(method,body)=>new Request('https://local.invalid/api/onboarding',{
  method,headers:{'x-telegram-id-validated':'u'},...(body?{body:JSON.stringify(body)}:{}),
 })
 const result=await endpoint.POST(request('POST',{step:'preferences',value:{style:'immersive',linguistic:voice.defaultLinguisticPreferences('en')}}))
 assert.equal(result.status,200)
 assert.equal((await result.json()).onboarding.complete,true)
 assert.equal((await endpoint.PUT(request('PUT',{style:'natural'}))).status,409)
 assert.equal((await endpoint.PUT(request('PUT',{style:'immersive'}))).status,200)
 assert.equal((await (await endpoint.GET(request('GET'))).json()).style,'immersive')
 assert.equal(h.native.prepare("SELECT conversation_style FROM users WHERE telegram_id='u'").get().conversation_style,'natural')
 assert.equal((await voice.readLinguisticPreferences(h.db,'u','es')).preferences.language,'en')
 h.native.exec("UPDATE users SET bonus_gems=3 WHERE telegram_id='u'")
 const open=loader({
  'next/server':{NextResponse:Response},
  '@/lib/private-route':{withPrivateRoute:(_permission,handler)=>handler},
  '@/lib/turso':{db:h.db},
  '@/lib/onboarding':h,
  '@/lib/constants':require('./helpers/character-catalog.cjs').constants,
  '@/lib/db-queries':{
   ensureUser:async()=>h.native.prepare("SELECT * FROM users WHERE telegram_id='u'").get(),
   getCharacter:async()=>h.native.prepare('SELECT * FROM user_characters WHERE id=1').get(),
   getActiveSubscription:async()=>null,getActivePass:async()=>null,
  },
 })('app/api/start-chat/route.ts').POST
 const opened=await open(request('POST',{character_id:1}))
 const opening=await opened.json()
 assert.equal(opened.status,200,JSON.stringify(opening))
 assert.equal(opening.conversation_style,'immersive')
})

test('new direct requests use immersive while an admitted natural turn still publishes and replays unchanged',async t=>{
 const h=await setup(t,{style:'natural',launch:true,bonus:10})
 const oldApp=core(),oldRequest=randomUUID()
 const {operation}=await oldApp.reserveChat(h.db,{
  owner:OWNER,requestId:oldRequest,characterId:1,message:'CASUAL USER',penalty:0,isVip:false,vipLimit:200,hookGrant:5,
 })
 assert.equal(operation.conversation_style,'natural')
 await oldApp.beginChatProvider(h.db,operation)
 const archived=['CASUAL ANSWER','😊']
 await oldApp.storeChatResponse(h.db,operation,archived.join('\n\n'),{display_bubbles:archived,display_bubbles_final:true})
 const route=h.route({realPrompts:true,narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},provider:async()=>'*Se sienta.* Hola.'})
 const oldPost=()=>route.post({message:'CASUAL USER',request_id:oldRequest,style:'natural'})
 await oldPost()
 const published=await h.chat.getChatOperation(h.db,OWNER,oldRequest)
 await h.chat.recoverChatPresentation(h.db,published,true)
 const archivedReply=await (await oldPost()).json()
 assert.deepEqual(archivedReply.display_bubbles,archived)
 assert.equal(archivedReply.conversation_style,'natural')
 assert.equal(route.counts.provider,0)
 const latest=await (await route.post({message:'IMMERSIVE USER',style:'natural',conversation_style:'natural'})).json()
 assert.equal(latest.conversation_style,'immersive',JSON.stringify(latest))
 assert.doesNotMatch(route.counts.prompt,/\[\[bubble\]\]|CASUAL USER/)
 assert.equal(route.counts.messages.some(row=>row.content.includes('CASUAL')),false)
 assert.equal((await h.db.execute("SELECT conversation_style FROM users WHERE telegram_id='"+OWNER+"'")).rows[0].conversation_style,'natural')
 assert.equal(route.counts.provider,1)
 assert.equal(await h.count('gem_transactions'),2)
 assert.equal((await getModeChatHistory(h.db,OWNER,1,'natural',8)).some(row=>row.content===archived.join('\n\n')),true)
 assert.equal((await getModeChatHistory(h.db,OWNER,1,'immersive',8)).some(row=>row.content.includes('CASUAL')),false)
 const items=await memoryItemsForMode(h.db,OWNER,1,'immersive',{items:[
  {kind:'event',source:archivedReply.assistant_message_id,text:'CASUAL MEMORY'},
  {kind:'preference',source:latest.assistant_message_id,support:[archivedReply.assistant_message_id,latest.assistant_message_id],text:'MIXED MEMORY'},
  {kind:'limit',source:archivedReply.assistant_message_id,text:'Global limit'},
  {kind:'event',source:latest.assistant_message_id,text:'IMMERSIVE MEMORY'},
 ]})
 assert.deepEqual(Array.from(items,item=>item.text),['Global limit','IMMERSIVE MEMORY'])
 const media=loader({
  './narrative-memory-policy':{...load('lib/narrative-memory-policy.ts'),NARRATIVE_MEMORY_ENABLED:false},
  '@/lib/narrative-memory-policy':{...load('lib/narrative-memory-policy.ts'),NARRATIVE_MEMORY_ENABLED:false},
 })
 const audioContext=await media('lib/multimedia-context.ts').loadMultimediaConversation(h.db,OWNER,1,1)
 const visualContext=await media('lib/turbo-visual-context.ts').loadTurboVisualContext(h.db,OWNER,1,1)
 for(const {messages} of [audioContext,visualContext]){
  assert.equal(messages.some(row=>row.content.includes('CASUAL')),false)
  assert.equal(messages.some(row=>row.content==='IMMERSIVE USER'),true)
 }
})

test('the archive reads stored bubbles and tails without changing content',()=>{
 const {displayDialogue,readDisplayBubbles}=load('lib/chat-history-presentation.ts')
 const bubbles=['S\u00ed.','Una cita: \u201cClaro\u201d.','Hasta ma\u00f1ana \u{1F642}']
 const original=bubbles.join('\n\n')
 const tail='Contenido de una entrega anterior'
 const json=JSON.stringify(bubbles)
 assert.equal(JSON.stringify(readDisplayBubbles(json,original)),json)
 const decoded=displayDialogue(bubbles,original+'\n\n'+tail)
 assert.equal(decoded.tail,tail)
 assert.equal(decoded.bubbles,bubbles)
 assert.equal(readDisplayBubbles(json,'Texto diferente'),undefined)
})

test('pending historical chat is neither restarted nor charged again after immersive launch',async t=>{
 const h=await setup(t,{style:'natural',launch:true,bonus:10})
 const legacy=core(),requestId=randomUUID(),message='A prior casual request'
 const {operation}=await legacy.reserveChat(h.db,{
  owner:OWNER,requestId,characterId:1,message,penalty:0,isVip:false,vipLimit:200,hookGrant:5,
 })
 assert.equal(operation.conversation_style,'natural')
 const route=h.route({realPrompts:true,narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},provider:async()=>{throw Error('unexpected provider')}})
 const retry=()=>route.post({message,request_id:requestId})
 const debits=await h.count('gem_transactions')
 assert.equal((await retry()).status,202)
 assert.equal((await h.chat.getChatOperation(h.db,OWNER,requestId)).status,'reserved')
 await legacy.beginChatProvider(h.db,operation)
 assert.equal((await retry()).status,202)
 assert.equal((await h.chat.getChatOperation(h.db,OWNER,requestId)).status,'provider_started')
 assert.equal(route.counts.provider,0)
 assert.equal(await h.count('gem_transactions'),debits)
})

test('ready natural photos cannot be claimed while published results and started recovery remain visible',async t=>{
 const {room}=require('./helpers/photo-rights-harness.cjs')
 const h=room(t)
 for(const file of ['014_commercial_events_preferences.sql','015_commercial_opportunities.sql','030_commercial_context.sql'])
  h.native.exec(fs.readFileSync('migrations/'+file,'utf8'))
 const op=loader({
  './commercial-audio':{},'./image-presentation-selection':{},
  '@/lib/commercial-events':h.commerce,
  '@/lib/commercial-learning':loader({'@/lib/commercial-events':h.commerce})('lib/commercial-learning.ts'),
  '@/lib/photo-pool-delivery':{listReusablePhotos:async()=>[]},
  '@/lib/image-generation-profile':{resolveImageGenerationProfile:()=>({mode:'legacy'})},
  '@/lib/runware-turbo-compositor':{},'@/lib/runware-turbo-pool':{},
 })('lib/commercial-opportunities.ts')
 h.native.exec("INSERT INTO commercial_controls(user_id,character_id) VALUES('u',1)")
 const add=(id,mode,status)=>{
  const row=h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant',?)").run(id)
  h.native.prepare("INSERT INTO commercial_opportunities(id,user_id,character_id,message_id,mode,image_id,context_json,invitation,status,request_id,result_json,expires_at) VALUES(?,'u',1,?,?,NULL,?,'fixture',?,?,?,unixepoch()+10000)")
   .run(id,Number(row.lastInsertRowid),mode,JSON.stringify({photoStyle:'natural'}),status,status==='ready'?null:randomUUID(),status==='published'?'{"preserved":true}':null)
 }
 const c={...h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()}
 add('natural-ready','generate','ready')
 assert.equal((await op.activeCommercialState(h.db,'u',1,c)).commercial_offer,null)
 await assert.rejects(op.claimGenerationOpportunity(h.db,'u',c,1,'natural-ready',randomUUID()),/commercial_opportunity_context_changed/)
 await assert.rejects(op.validatePoolOpportunity(h.db,'u',c,1,'natural-ready'),/commercial_opportunity_context_changed/)
 assert.equal((await op.readOpportunity(h.db,'u',1,'natural-ready')).status,'ready')
 add('natural-complete','generate','published')
 assert.deepEqual(JSON.parse((await op.readOpportunity(h.db,'u',1,'natural-complete')).result_json),{preserved:true})
 add('natural-started','generate','started')
 assert.equal((await op.activeCommercialState(h.db,'u',1,c)).commercial_offer.id,'natural-started')
 assert.equal(h.native.prepare('SELECT count(*) n FROM gem_ledger').get().n,0)
})

test('the active source tree has no production import of a retired casual producer',()=>{
 const path=require('node:path')
 const retired=['natural-chat','natural-chat-openings','chat-phone-presentation','chat-digital-profiles','natural-photo-composition']
 for(const name of retired)assert.equal(fs.existsSync(path.join('lib',name+'.ts')),false,name)
 let scanned=0
 for(const root of ['app','lib','components']){
  for(const entry of fs.readdirSync(root,{recursive:true,withFileTypes:true})){
   if(!entry.isFile()||!(/\.tsx?$/).test(entry.name))continue
   scanned++
   const file=path.join(entry.parentPath,entry.name)
   const source=fs.readFileSync(file,'utf8')
   for(const name of retired)assert.doesNotMatch(source,new RegExp('/'+name+"(?:[.]ts)?['\"]"),file)
  }
 }
 assert.ok(scanned>0,'No TypeScript sources were checked')
})
