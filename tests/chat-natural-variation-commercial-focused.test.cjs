'use strict'

const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {test}=require('node:test')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {setupQualitativeAccount,OWNER}=require('./helpers/chat-qualitative-fixture.cjs')
const load=loader()
const {naturalPhotoIntent,validateCommercialSignal}=load('lib/commercial-signals.ts')
const {splitChatAuxiliary}=load('lib/chat-auxiliary-protocol.ts')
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

test('an explicit immersive photo request can pass cooldown but cannot clear a durable veto',async t=>{
 const {h,prepare}=photoOpportunityFixture(t)
 h.native.exec("INSERT INTO commercial_events(event_key,user_id,character_id,kind) VALUES('prior-rejection','u',1,'explicit_rejection')")
 const reasons=[]
 assert.equal((await prepare('Me pregunto como te queda el uniforme',false,'immersive',reason=>reasons.push(reason))).opportunity,undefined)
 assert.deepEqual(reasons,['cooldown'])
 const requested=await prepare('Puedes enviarme una foto?',true,'immersive',reason=>reasons.push(reason))
 assert.equal(requested.opportunity?.mode,'generate')
 h.native.exec("UPDATE commercial_controls SET blocked=1 WHERE user_id='u' AND character_id=1")
 assert.equal((await prepare('Puedes enviarme una foto?',true,'immersive',reason=>reasons.push(reason))).opportunity,undefined)
 assert.deepEqual(reasons,['cooldown','preference'])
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
