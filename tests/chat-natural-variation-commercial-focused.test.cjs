'use strict'

const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {test}=require('node:test')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {setupQualitativeAccount,OWNER}=require('./helpers/chat-qualitative-fixture.cjs')
const load=loader()
const {phoneRhythmPreference,phoneRhythmInstruction,remoteChatBubbles,recentPhoneRhythm}=load('lib/chat-phone-presentation.ts')
const {naturalPhotoIntent,validateCommercialSignal}=load('lib/commercial-signals.ts')
const {splitChatAuxiliary}=load('lib/chat-auxiliary-protocol.ts')
const {buildNaturalSystemPrompt,buildSystemPrompt}=load('lib/ai.ts')
const {readDisplayBubbles}=load('lib/natural-chat.ts')

test('independent per-operation draws implement the agreed weights without forcing output',()=>{
 const histogram=Array.from({length:3},()=>[0,0,0])
 for(let i=0;i<10000;i++){
  const id='fixture-operation-'+i, plan=phoneRhythmPreference(id)
  assert.deepEqual(plan,phoneRhythmPreference(id))
  histogram[plan.emoji][plan.bubbles-1]++
 }
 const e=[.75,.23,.02], b=[.45,.40,.15]
 for(let i=0;i<3;i++)for(let j=0;j<3;j++)
  assert.ok(Math.abs(histogram[i][j]/10000-e[i]*b[j])<.018)
 const format=(line,lang,emoji,bubbles)=>Array.from(remoteChatBubbles(line,180,lang,undefined,false,{emoji,bubbles}))
 assert.deepEqual(format('Jajaja 😂😂','es',0,3),['Jajaja'])
 assert.deepEqual(format('Me alegra 😊','es',1,1),['Me alegra 😊'])
 assert.deepEqual(format('I am glad 😊','en',0,1),['I am glad'])
 for(const line of ['Solo 😏','Pulsa 1️⃣1️⃣','👩🏽‍💻','¡Me alegra! (dijo ella) 😊','She wrote “lol 😂”.'])
  assert.deepEqual(format(line,'es',0,3),[line])
 const independent='I read it.\n\nI found your keys.\n\nThe train is delayed.'
 assert.deepEqual(format(independent,'en',0,1),[independent])
 assert.deepEqual(format(independent,'en',0,2),['I read it.','I found your keys.\n\nThe train is delayed.'])
 assert.deepEqual(format(independent,'en',0,3),independent.split('\n\n'))
 assert.deepEqual(format('Ready. [[bubble]] Go.','en',0,1),['Ready.','Go.'])
 assert.match(phoneRhythmInstruction({emoji:0,bubbles:2},'en'),/unless an emoji adds meaning.*only for separate thoughts/)
})

test('natural stages vary in both languages and the thematic cue respects the current topic',()=>{
 const stagesES=[/calidez y curiosidad/,/detalle cotidiano/,/toma iniciativa/,/decir directamente/,/ternura y abrirte más/]
 const stagesEN=[/warmth and curiosity/,/everyday detail/,/take the lead/,/say what you enjoy/,/show tenderness and open up/]
 const intensities=['NORMAL','HIGH','VERY_HIGH','MAXIMUM','ULTRA']
 for(let i=0;i<5;i++)for(const [lang,pattern] of [['es',stagesES[i]],['en',stagesEN[i]]]){
  const prompt=buildNaturalSystemPrompt(lang,intensities[i],i+1,'A distinct profile')
  assert.match(prompt,pattern)
  assert.match(prompt,lang==='es'?/No prometas encuentros físicos reales/:/Never promise real-life meetings/)
  assert.doesNotMatch(buildSystemPrompt(lang,intensities[i],i+1,'A distinct profile'),pattern)
 }
 const rows=['Salgo de guardia.','Todavía llevo uniforme.'].map(content=>({role:'assistant',content}))
 assert.match(recentPhoneRhythm([], 'es','¿Qué música escuchas?',rows),/trabajo ya salió/)
 assert.equal(recentPhoneRhythm([], 'es','¿Cómo va el turno?',rows),'')
 const translated=['My shift ended.','I’m still in uniform.'].map(content=>({role:'assistant',content}))
 assert.match(recentPhoneRhythm([], 'en','How was the movie?',translated),/Work came up/)
 assert.equal(recentPhoneRhythm([], 'en','How was the movie?',translated.map(turn=>({...turn,role:'user'}))),'')
})

const photoSignal=(text,start=0,end=text.length)=>({v:2,fit:'yes',media:'photo',scene:null,source:{turn:0,start,end}})

test('natural photo requests and F share the same bilingual positive span, with vetoes intact',()=>{
 for(const text of ['¿Me mandas una selfie?','¿Podrías enviarme una fotografía?','Can you send me a selfie?','Please show me a picture.']){
  assert.equal(naturalPhotoIntent(text),'positive',text)
  const rows=[{role:'user',content:text}]
  assert.deepEqual(validateCommercialSignal(photoSignal(text),rows,true),photoSignal(text))
  assert.equal(validateCommercialSignal(photoSignal(text,0,3),rows,true),undefined)
 }
 for(const [text,intent] of [
  ['Me pregunto cómo te queda el uniforme','none'],['Muéstrame cómo funciona','none'],['Show me how it works','none'],
  ['I wonder what your selfie looks like','ambiguous'],['Si te mando una foto','ambiguous'],
  ['No me mandes fotos','negative'],["Don't send me photos",'negative']]){
  assert.equal(naturalPhotoIntent(text),intent,text)
  assert.equal(validateCommercialSignal(photoSignal(text),[{role:'user',content:text}],true),undefined)
 }
 const selfie='Send me a selfie.'
 assert.deepEqual(validateCommercialSignal(photoSignal(selfie),[{role:'user',content:selfie}]),photoSignal(selfie))
 const note='Show me a photo. I feel sad.'
 assert.equal(validateCommercialSignal(photoSignal(note,0,16),[{role:'user',content:note}],true),undefined)
 assert.equal(splitChatAuxiliary('Hello.',[] ,undefined,'proof',undefined,undefined,true).fDiagnostic,'f_missing')
 assert.equal(splitChatAuxiliary('Hello.<F:other>{}',[],undefined,'proof',undefined,undefined,true).fDiagnostic,'f_invalid')
})

test('variation preserves validated output offsets and does not change input F evidence',async()=>{
 const request='Can you send me a selfie?'
 const visible='Of course. Hahaha 😂'
 const raw=visible+'<D:d>{"v":2,"seen":[0],"ops":[]}<F:f>'+JSON.stringify(photoSignal(request))+
  '<V:v>'+JSON.stringify({v:1,ops:[{slot:'scene',value:{base:'gym interior'},subject:'character',time:'current',negated:false,source:{turn:1,start:11,end:visible.length}}]})
 const ai=loader({fetch:async()=>Response.json({choices:[{finish_reason:'stop',message:{content:raw}}]})})('lib/ai.ts')
 const result=await ai.generateNaturalChatResponse([{role:'user',content:request}],'prompt','NORMAL','d','f','v',{
  phoneBubbles:text=>remoteChatBubbles(text,180,'en'),
  phoneVariation:text=>remoteChatBubbles(text,180,'en',undefined,false,{emoji:0,bubbles:1}),
 })
 assert.equal(result.reply,visible)
 assert.equal(result.visual.ops.length,1)
 assert.deepEqual(Array.from(result.learning.seen),[0])
 assert.deepEqual(JSON.parse(JSON.stringify(result.commercial)),photoSignal(request))
})

test('natural route uses explicit photo intent, keeps diagnostics private and replays persisted bubbles',async t=>{
 const h=await setupQualitativeAccount(t,{name:'Maya',archetype:'nurse'})
 const cases=[
  {text:'¿Me mandas una selfie?',kind:'yes',explicit:true,code:'offer_created'},
  {text:'Can you send me a selfie?',kind:'yes',explicit:true,code:'offer_unavailable',reason:'cooldown'},
  {text:'Me pregunto cómo te queda el uniforme',kind:'missing',explicit:false,code:'f_missing'},
  {text:'Do not send any photos',kind:'none',explicit:false,code:'preflight_blocked',reason:'preference'},
  {text:'Enséñame cómo se hace',kind:'invalid',explicit:false,code:'f_invalid'},
 ]
 const preflights=[], offers=[]
 let current, calls=0, lastBody
 const route=h.route({
  commercialEvents:{commercialPhotoStorageReady:async()=>true},
  fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:true,updateCommercialContext:async()=>{}},
  media:{mediaPreflight:async(_db,_owner,_character,_profile,_sequence,explicit)=>{
   preflights.push(explicit)
   return {eligible:true,state:{blocked:[],preferences:[]},explicit}
  }},
  opportunities:{conversationalPhotoContext:()=>'',prepareCommercialOpportunity:async(_db,input)=>{
   offers.push(input.explicit)
   if(current.reason){input.onBlocked(current.reason);return {enabled:true}}
   return {enabled:true,opportunity:{id:'fixture-photo',mode:'generate',invitation:'¿Te apetece verla?'}}
  }},
  realTransport:async(_url,init)=>{
   calls++
   const payload=JSON.parse(init.body)
   const nonce=/<F:([^>]+)>/.exec(payload.messages[0].content)?.[1]
   assert.equal(!!nonce,current.kind!=='none')
   let content='Jajaja 😂\n\nLeí tu mensaje.'
   if(current.kind==='yes'||current.kind==='invalid'){
    const signal=photoSignal(current.text)
    signal.source.turn=payload.messages.length-2
    content+='<F:'+nonce+'>'+JSON.stringify(signal)
   }
   return Response.json({choices:[{message:{content},finish_reason:'stop'}]})
  },
 })
 for(const entry of cases){
  current=entry
  const request_id=randomUUID()
  const response=await route.post({message:entry.text,request_id})
  lastBody=await response.json()
  assert.equal(response.status,200,JSON.stringify(lastBody))
  assert.equal(lastBody.commercial_diagnostic,undefined)
  const op=await h.chat.getChatOperation(h.db,OWNER,request_id)
  const saved=JSON.parse(op.presentation_json)
  assert.equal(saved.commercial_diagnostic.code,entry.code)
  assert.equal(saved.commercial_diagnostic.reason,entry.reason)
  assert.equal(op.response_text,lastBody.display_bubbles.join('\n\n'))
  const stored=(await h.db.execute({sql:'SELECT content,display_bubbles_json FROM conversation_history WHERE id=?',args:[lastBody.assistant_message_id]})).rows[0]
  assert.deepEqual(Array.from(readDisplayBubbles(stored.display_bubbles_json,stored.content)),lastBody.display_bubbles)
  assert.deepEqual(await (await route.post({message:entry.text,request_id})).json(),lastBody)
 }
 assert.deepEqual(preflights,cases.map(entry=>entry.explicit))
 assert.deepEqual(offers,[true,true])
 assert.equal(calls,cases.length)
 assert.equal(await h.count('gem_transactions'),cases.length)
})

test('interrupted commercial presentation recovers frozen bubbles and finishes its private diagnostic',async t=>{
 const h=await setupQualitativeAccount(t,{name:'Maya',archetype:'nurse'})
 const {operation}=await h.reserve({message:'¿Me mandas una selfie?'})
 const bubbles=['Me alegra leerte.','Luego me cuentas.']
 const response=bubbles.join('\n\n')
 await h.chat.beginChatProvider(h.db,operation)
 await h.chat.storeChatResponse(h.db,operation,response,{
  display_bubbles:bubbles,display_bubbles_final:true,commercial_diagnostic:{code:'pending'},
 })
 const published=await h.chat.publishChat(h.db,operation,5)
 const recovered=await h.chat.recoverChatPresentation(h.db,published,true)
 assert.equal(JSON.parse(recovered.presentation_json).commercial_diagnostic.code,'offer_not_finalized')
 const body=h.chat.chatOperationBody(recovered)
 assert.equal(body.response,response)
 assert.deepEqual(Array.from(body.display_bubbles),bubbles)
 assert.equal(body.commercial_diagnostic,undefined)
 assert.equal(await h.count('gem_transactions'),1)
 assert.equal(await h.count('conversation_history'),2)
})

function photoOpportunityFixture(t,learningOverride={}){
 const fs=require('node:fs')
 const {room}=require('./helpers/photo-rights-harness.cjs')
 const h=room(t)
 for(const file of ['014_commercial_events_preferences.sql','015_commercial_opportunities.sql','030_commercial_context.sql'])
  h.native.exec(fs.readFileSync('migrations/'+file,'utf8'))
 const op=loader({
  './conversation-style':{...load('lib/conversation-style.ts'),NATURAL_CONVERSATION_ENABLED:true},
  './commercial-context':{...load('lib/commercial-context.ts'),commercialAcceptanceReady:async()=>true},
  './commercial-audio':{},
  './image-presentation-selection':{},
  '@/lib/commercial-events':h.commerce,
  '@/lib/commercial-learning':{...loader({'@/lib/commercial-events':h.commerce})('lib/commercial-learning.ts'),...learningOverride},
  '@/lib/photo-pool-delivery':{listReusablePhotos:async()=>[]},
  '@/lib/image-generation-profile':{resolveImageGenerationProfile:()=>({mode:'legacy'})},
  '@/lib/runware-turbo-compositor':{},
  '@/lib/runware-turbo-pool':{},
 })('lib/commercial-opportunities.ts')
 const character={...h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()}
 const messageId=()=>Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','reply')").run().lastInsertRowid)
 const prepare=(text,explicit,conversationStyle,onBlocked,extra={})=>op.prepareCommercialOpportunity(h.db,{
  userId:'u',character,level:1,presentationLevel:1,faceLevel:1,f:true,signal:photoSignal(text),
  messageId:messageId(),sequence:20,text,contextText:'',eligible:true,lang:'es',privateReady:true,explicit,conversationStyle,onBlocked,...extra,
 })
 return {h,prepare}
}

test('a fresh natural selfie request is recognized after an old rejection without clearing a durable veto',async t=>{
 const {h,prepare}=photoOpportunityFixture(t)
 h.native.exec("INSERT INTO commercial_events(event_key,user_id,character_id,kind) VALUES('prior-rejection','u',1,'explicit_rejection')")
 const reasons=[]
 assert.equal((await prepare('Me pregunto cómo te queda el uniforme',false,'natural',reason=>reasons.push(reason))).opportunity,undefined)
 assert.equal((await prepare('¿Me mandas una selfie?',true,'immersive',reason=>reasons.push(reason))).opportunity,undefined)
 assert.deepEqual(reasons,['cooldown','cooldown'])
 const requested=await prepare('¿Me mandas una selfie?',true,'natural',reason=>reasons.push(reason))
 assert.equal(requested.opportunity?.mode,'generate')
 h.native.exec("UPDATE commercial_controls SET blocked=1 WHERE user_id='u' AND character_id=1")
 assert.equal((await prepare('¿Me mandas una selfie?',true,'natural',reason=>reasons.push(reason))).opportunity,undefined)
 assert.deepEqual(reasons,['cooldown','cooldown','preference'])
 assert.equal(h.native.prepare("SELECT blocked FROM commercial_controls WHERE user_id='u' AND character_id=1").get().blocked,1)
 assert.equal(h.native.prepare('SELECT count(*) n FROM gem_ledger').get().n,0)
})

test('explicit photo intent requires a requested photo object in either language',()=>{
 const cases=[
  ['¿Me mandas una selfie tuya, por favor?','positive'],
  ['Could you show me your latest photo?','positive'],
  ['Envíame una foto del jardín.','positive'],
  ['Send me a candid picture of you.','positive'],
  ['No me mandes una foto.','negative'],
  ["Don't send me a photo.",'negative'],
  ['Muéstrame cómo hacerme una selfie.','ambiguous'],
  ['Show me how to take a selfie.','ambiguous'],
  ['Show me the menu and talk about selfies.','ambiguous'],
  ['Muéstrame el menú y hablemos de fotos.','ambiguous'],
  ['Hablemos de tus fotos.','ambiguous'],
  ["Let's talk about your photos.",'ambiguous'],
  ['Send me a photo tutorial.','ambiguous'],
  ['Muéstrame una foto...', 'positive'],
  ['No veo el menú. ¿Me mandas una foto?','negative'],
 ]
 for(const [message,intent] of cases){
  assert.equal(naturalPhotoIntent(message),intent,message)
  assert.equal(!!validateCommercialSignal(photoSignal(message),[{role:'user',content:message}],true),intent==='positive',message)
 }
})

test('natural preflight traces cooldown and policy for indirect turns with no photo noun or F',async t=>{
 const h=await setupQualitativeAccount(t,{name:'Maya',archetype:'nurse'})
 let blocked, calls=0
 const route=h.route({
  commercialEvents:{commercialPhotoStorageReady:async()=>true},
  fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:true,updateCommercialContext:async()=>{}},
  media:{mediaPreflight:async(_db,_owner,_character,_profile,_sequence,explicit)=>{
   assert.equal(explicit,false)
   return {eligible:!blocked,reason:blocked,state:{blocked:[],preferences:[]},explicit}
  }},
  provider:async prompt=>{
   calls++
   assert.doesNotMatch(prompt,/<F:/)
   return 'Te leo.'
  },
 })
 for(const [message,reason] of [
  ['Me pregunto cómo te queda el uniforme','cooldown'],
  ['I’m curious how your uniform looks','preference'],
  ['Estoy triste hoy','policy'],
 ]){
  blocked=reason==='policy'?undefined:reason
  const request_id=randomUUID()
  const response=await route.post({message,request_id})
  const publicBody=await response.json()
  assert.equal(response.status,200,JSON.stringify(publicBody))
  assert.equal(publicBody.commercial_diagnostic,undefined)
  const op=await h.chat.getChatOperation(h.db,OWNER,request_id)
  const diagnostic={code:'preflight_blocked',reason}
  assert.deepEqual(JSON.parse(op.presentation_json).commercial_diagnostic,diagnostic)
  assert.deepEqual(JSON.parse(op.metadata_json).commercial_diagnostic,diagnostic)
 }
 assert.equal(calls,3)
})

test('opportunity diagnostics distinguish preferences, affinity, scene conflicts and policy',async t=>{
 let affinityVeto=false
 const {h,prepare}=photoOpportunityFixture(t,{loadCommercialLearning:async()=>affinityVeto?
  {tags:new Map([['scene:garden',{lastRejection:1,lastInterest:0}]])}:null})
 const text='Mándame una foto del jardín.'
 const signal={...photoSignal(text),scene:'garden'}
 const reasons=[]
 const run=extra=>prepare(text,true,'natural',reason=>reasons.push(reason),extra)
 assert.equal((await run({signal:{...signal,fit:'no'}})).opportunity,undefined)
 assert.equal((await run({signal,contextText:'playa'})).opportunity,undefined)
 const context=h.native.prepare("SELECT context_json FROM commercial_controls WHERE user_id='u' AND character_id=1").get()
 const state=JSON.parse(context.context_json)
 const save=h.native.prepare("UPDATE commercial_controls SET context_json=?,context_revision=context_revision+1 WHERE user_id='u' AND character_id=1")
 save.run(JSON.stringify({...state,preferences:[{tag:'scene:garden',choice:'avoid',source:1}]}))
 assert.equal((await run({signal,contextText:'jardín'})).opportunity,undefined)
 save.run(JSON.stringify(state))
 affinityVeto=true
 assert.equal((await run({signal,contextText:'jardín'})).opportunity,undefined)
 assert.deepEqual(reasons,['policy','scene','preference','affinity'])
 assert.equal(h.native.prepare('SELECT count(*) n FROM commercial_opportunities').get().n,0)
 assert.equal(h.native.prepare('SELECT count(*) n FROM gem_ledger').get().n,0)
})
