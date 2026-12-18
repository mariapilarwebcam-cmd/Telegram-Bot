import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
import narrative from './helpers/narrative-memory-harness.cjs'
import chat from './helpers/chat-operations-harness.cjs'
import rights from './helpers/photo-rights-harness.cjs'
import commerce from './helpers/commercial-opportunities-harness.cjs'

const {loader}=narrative
const {setup}=chat
const {room}=rights
const {moduleFor}=commerce
const load=loader()
const {immersivePhotoIntent,validateCommercialSignal,resolveImmersivePhotoScene,commercialPhotoScene,declinesPhotoDelivery}=load('lib/commercial-signals.ts')
const signal=(turn,start,end,scene=null)=>({v:2,fit:'yes',media:'photo',scene,source:{turn,start,end}})
const user=content=>({role:'user',content})
const assistant=content=>({role:'assistant',content})
const owner='123456789'

test('intent and F agree on bilingual voluntary requests and unrelated uses of photo language',()=>{
 for(const [text,expected] of [
  ['¿Me envías una fotografía?', 'positive'],
  ['Me encantaría ver una foto tuya.', 'positive'],
  ['¿Tienes alguna foto del jardín que me puedas enseñar?', 'positive'],
  ['Estamos en el parque. ¿Me mandas una foto?', 'positive'],
  ['I would love to see a photo of your garden.', 'positive'],
  ['Do you have a picture of the kitchen you could share?', 'positive'],
  ['Would you mind sending me a photo?', 'positive'],
  ['¿Tienes alguna foto del jardín?', 'ambiguous'],
  ['Enséñame cómo sacar una foto.', 'ambiguous'],
  ['Quiero un libro de fotografía.', 'ambiguous'],
  ['Give me a book on photos', 'ambiguous'],
  ['Do you have a picture?', 'ambiguous'],
  ['He said “Send me a photo.”', 'ambiguous'],
  ['If it were Sunday; send me a photo.', 'ambiguous'],
  ['No me envíes fotografías.', 'negative'],
  ["Don't send me photos.", 'negative'],
 ]){
  assert.equal(immersivePhotoIntent(text),expected,text)
  assert.equal(!!validateCommercialSignal(signal(0,0,text.length),[user(text)]),expected==='positive',text)
 }
})

test('F expands only a supported exact photo span, keeping original offsets and the scene scoped to the request',()=>{
 const text='🟣 Ayer fuimos a la playa. ¿Me mandas una fotografía del jardín?'
 const noun=text.indexOf('fotografía'),request=text.indexOf('¿')
 const turn=user(text)
 assert.equal(JSON.stringify(validateCommercialSignal(signal(0,noun,noun+'fotografía'.length,'garden'),[turn])),
  JSON.stringify(signal(0,request,text.length,'garden')))
 for(const invalid of [
  signal(0,noun,noun+4),signal(0,0,3),signal(0,noun,noun+'fotografía'.length,'sunset_beach'),
  signal(0,noun,text.length+1),
 ])assert.equal(validateCommercialSignal(invalid,[turn]),undefined)
 assert.equal(validateCommercialSignal(signal(0,noun,noun+'fotografía'.length),[turn,user('Otra cosa')]),undefined)
})

test('spontaneous evidence is restricted to the current scene and never follows a departure or only a proposal',()=>{
 const act='*Riego las flores en el jardín.*'
 const proposed='Shall we go to the garden?'
 const unrelated='I am at home. I remember the garden.'
 const proof=signal(0,0,act.length,'garden')
 assert.ok(validateCommercialSignal(proof,[assistant(act),user('Qué tranquilo.')]))
 const arrival='*We step into the garden.*'
 assert.ok(validateCommercialSignal(signal(0,0,arrival.length,'garden'),[user(arrival)]))
 assert.equal(validateCommercialSignal(signal(0,0,arrival.length,'garden'),[user(arrival),user('Now we are in the kitchen.')]),undefined)
 assert.equal(validateCommercialSignal(signal(0,0,unrelated.length,'garden'),[assistant(unrelated),user('Nice.')]),undefined)
 assert.equal(validateCommercialSignal(signal(0,0,proposed.length,'garden'),[assistant(proposed),user('Okay.')]),undefined)
 assert.equal(resolveImmersivePhotoScene({signal:proof,requested:false,setting:'garden',boundary:-1,latest:1}).scene,'garden')
 for(const [setting,boundary] of [[null,-1],['kitchen_intimacy',-1],['garden',1]]){
  assert.equal(resolveImmersivePhotoScene({signal:proof,requested:false,setting,boundary,latest:1}),undefined)
 }
 assert.equal(resolveImmersivePhotoScene({signal:proof,requested:true,setting:'kitchen_intimacy',boundary:1,latest:1}).scene,'garden')
 assert.equal(commercialPhotoScene('la cocina'),'kitchen_intimacy')
 assert.equal(declinesPhotoDelivery('No comparto fotos.'),true)
 assert.equal(declinesPhotoDelivery("I don't share pictures."),true)
 assert.equal(declinesPhotoDelivery("I don't have a photo yet."),false)
})

test('route records photo preflight blocks with no F and audio cannot open the spontaneous photo window',async t=>{
 const h=await setup(t,{launch:true,bonus:10})
 let input,offered=0,calls=0
 const route=h.route({
  narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},
  commercialEvents:{commercialPhotoStorageReady:async()=>true},
  fContext:{updateCommercialContext:async()=>{}},
  audioReady:true,
  media:{mediaPreflight:async(_db,_user,_character,_profile,_sequence,explicit)=>{
   assert.equal(explicit,input.explicit)
   return {eligible:input.eligible??true,reason:input.preflight,state:{blocked:input.blocked??[],preferences:[]},
    explicit,spontaneousEligible:false,spontaneousReason:'cooldown'}
  }},
  opportunities:{conversationalPhotoContext:()=>'',prepareCommercialOpportunity:async()=>{offered++;return {enabled:false}}},
  realTransport:async(_url,init)=>{
   calls++
   const {messages}=JSON.parse(init.body)
   const nonce=/<F:([^>]+)>/.exec(messages[0].content)?.[1]
   assert.equal(!!nonce,input.nonce)
   if(input.explicitAudio)assert.match(messages[0].content,/Eligible media: audio\./)
   return Response.json({choices:[{message:{content:'Sigamos.'},finish_reason:'stop'}]})
  },
 })
 for(const row of [
  {text:'I would love to see a photo.',explicit:true,eligible:false,preflight:'pending',nonce:false,reason:'pending'},
  {text:'Quiero una foto.',explicit:true,blocked:['photo','audio'],nonce:false,reason:'preference'},
  {text:'¿Tienes una foto?',explicit:false,blocked:['audio'],nonce:false,reason:'request_ambiguous'},
  {text:'Send me a voice message.',explicit:true,explicitAudio:true,nonce:true},
 ]){
  input=row
  const request_id=randomUUID(),response=await route.post({message:row.text,request_id})
  const body=await response.json()
  assert.equal(response.status,200,JSON.stringify(body))
  assert.equal(body.commercial_diagnostic,undefined)
  const op=await h.chat.getChatOperation(h.db,owner,request_id)
  const diagnostic=JSON.parse(op.presentation_json).commercial_diagnostic
  assert.equal(diagnostic.reason,row.reason)
  assert.equal(diagnostic.code,row.nonce?'f_missing':'preflight_blocked')
  assert.deepEqual(await (await route.post({message:row.text,request_id})).json(),body)
 }
 assert.equal(calls,4)
 assert.equal(offered,0)
})

test('the real chat path sends a contextual card for a verified arrival and ignores a stale scene',async t=>{
 const h=await setup(t,{launch:true,bonus:12})
 let turn=0,offers=0
 const texts=['Estamos en el jardín.','Ahora estamos en la cocina.']
 const route=h.route({
  narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},
  commercialEvents:{commercialPhotoStorageReady:async()=>true},
  fContext:{updateCommercialContext:async()=>{}},
  media:{mediaPreflight:async()=>({eligible:true,state:{blocked:[],preferences:[]},explicit:false,spontaneousEligible:true})},
  opportunities:{prepareCommercialOpportunity:async(_db,input)=>{
   offers++
   assert.equal(input.contextText,'garden')
   assert.equal(input.explicit,false)
   return {enabled:true,opportunity:{id:'fixture-garden',message_id:input.messageId,mode:'pool',invitation:'Aquí tienes una opción para ver una foto en el jardín.'}}
  }},
  realTransport:async(_url,init)=>{
   turn++
   const {messages}=JSON.parse(init.body),nonce=/<F:([^>]+)>/.exec(messages[0].content)?.[1]
   assert.ok(nonce)
   const turnEvidence=turn===1?messages.length-2:messages.slice(1).findIndex(row=>row.content===texts[0])
   assert.ok(turnEvidence>=0)
   const quoted=messages[turnEvidence+1].content
   const proposal={v:3,fit:'yes',media:'photo',scene:'garden',source:{turn:turnEvidence,quote:quoted}}
   return Response.json({choices:[{message:{content:'Está tranquilo.<F:'+nonce+'>'+JSON.stringify(proposal)},finish_reason:'stop'}]})
  },
 })
 for(const [i,text] of texts.entries()){
  const request_id=randomUUID(),res=await route.post({message:text,request_id}),body=await res.json()
  assert.equal(res.status,200,JSON.stringify(body))
  assert.equal(!!body.commercial_offer,i===0)
  if(i===1){
   const row=await h.chat.getChatOperation(h.db,owner,request_id)
   assert.equal(JSON.parse(row.presentation_json).commercial_diagnostic.code,'f_invalid')
  }
 }
 assert.equal(offers,1)
 assert.equal(turn,2)
})

test('explicit photo evidence is current, unambiguous and independent of narrative location',()=>{
 const {explicitPhotoSignal}=load('lib/commercial-signals.ts')
 const {sceneCues,advanceNarrativeScene,emptyNarrativeScene}=load('lib/immersive-scene-state.ts')
 const text='¿Me envías una foto de la cocina?'
 const start=advanceNarrativeScene(emptyNarrativeScene(),sceneCues('Estamos en la biblioteca.','user')).scene
 const evidence=explicitPhotoSignal([user(text)])
 assert.equal(evidence.scene,'kitchen_intimacy')
 assert.equal(text.slice(evidence.source.start,evidence.source.end),text)
 assert.equal(advanceNarrativeScene(start,sceneCues(text,'user')).scene.location,start.location)
 assert.equal(explicitPhotoSignal([user('Could you send me a photo of the garden?')]).scene,'garden')
 for(const veto of ["Don't send a photo.","I want a photo because I feel lonely.",
  '¿Tienes una foto?', 'Send me a picture of the receipt.', 'Send me a photo of my kitchen.', 'Send me a photo of the garden and kitchen.']){
  assert.equal(explicitPhotoSignal([user(veto)]),undefined,veto)
 }
 assert.equal(declinesPhotoDelivery('Prefiero que estés aquí a mandarte una imagen.'),true)
 assert.equal(explicitPhotoSignal([user('¿Me envías una imagen?')]).media,'photo')
})

test('D diagnostics distinguish missing, malformed and unsupported evidence',()=>{
 const {splitChatAuxiliary}=load('lib/chat-auxiliary-protocol.ts')
 const {learningReceipt}=load('lib/narrative-learning.ts')
 const turns=[user('I like coffee.')]
 const frame={nonce:'review-d',epoch:'a'.repeat(32),sources:[{id:0,userId:0,text:turns[0].content}]}
 for(const [suffix,reason] of [
  ['', 'missing'],
  ['<D:review-d>{','format'],
  ['\n{"v":2,"seen":[0],"ops":[]}','format'],
  ['<D:review-d>{"v":2,"seen":[0],"ops":[[0,0,999,"preference"]]}','evidence'],
 ]){
  const result=splitChatAuxiliary('Coffee sounds good.'+suffix,turns,frame.nonce)
  const record=learningReceipt(frame,result.learning,undefined,result.dDiagnostic)
  assert.equal(result.reply,'Coffee sounds good.')
  assert.equal(record.status,'invalid')
  assert.equal(record.reason,reason)
 }
 const valid=splitChatAuxiliary('Okay.<D:review-d>{"v":2,"seen":[0],"ops":[]}',turns,frame.nonce)
 assert.equal(learningReceipt(frame,valid.learning).status,'complete')
})

test('40 and 72 give different conduct within the same ceiling in both languages',()=>{
 const {immersiveProgressInstruction}=load('lib/immersive-progression.ts')
 const {CHARACTER_PERSONALITIES}=load('lib/character-personalities.ts')
 for(const lang of ['es','en']){
  const early=immersiveProgressInstruction(4,40,lang)
  const later=immersiveProgressInstruction(4,72,lang)
  assert.match(early,/0%.*(?:paso pequeño|small next step)/u)
  assert.match(later,/64%.*(?:complicidad concreta|specific shared moment)/u)
  assert.match(later,/techo|ceiling/u)
  assert.doesNotMatch(CHARACTER_PERSONALITIES.female_nurse[lang].stages[3],/cansancio|tiredness/u)
 }
})

test('quoted D resolves exact UTF-16 evidence and keeps the stored v2 contract',()=>{
 const {splitChatAuxiliary}=load('lib/chat-auxiliary-protocol.ts')
 const text='✦ 😀 Me gusta el café sin azúcar.'
 const quote='Me gusta el café sin azúcar.'
 const sources=[{id:0,userId:0,text}]
 const reply='Lo tendré en cuenta.'
 const payload=q=>reply+'<D:dn>'+JSON.stringify({v:3,seen:[0],ops:[[0,q,'preference']]})
 const parse=(q,available=sources)=>splitChatAuxiliary(payload(q),[user(text)],'dn',undefined,undefined,undefined,false,{learningSources:available})
 const found=parse(quote)
 assert.equal(found.reply,reply)
 assert.equal(found.learning.v,2)
 const [,start,end]=found.learning.ops[0]
 assert.equal(start,text.indexOf(quote))
 assert.equal(text.slice(start,end),quote)
 for(const [q,available] of [
  ['Me gusta el cafe sin azucar.',sources],
  ['gusta el café sin', [{...sources[0],text:'disgusta el café sin'}]],
  [quote,[{...sources[0],excluded:true}]],
  [quote,[{...sources[0],redacted:[[start,end]]}]],
  [quote,[{...sources[0],text:quote+' '+quote}]],
 ]){
  const result=parse(q,available)
  assert.equal(result.learning,undefined)
  assert.equal(result.dDiagnostic,'evidence')
 }
})

test('quoted F uses a unique original span and still requires live evidence and consent',()=>{
 const exact='We are in the garden.'
 const parse=(source,citation=exact,original=source)=>validateCommercialSignal({v:3,media:'photo',fit:'yes',scene:'garden',source:{turn:0,quote:citation}},[user(source)],false,[user(original)])
 const result=parse('😀 '+exact,exact) // The narrative arrival syntax must still start the cited phrase.
 assert.equal(result.source.start,3)
 assert.equal(result.v,2)
 assert.equal(parse(exact+' '+exact),undefined)
 assert.equal(parse(exact,exact,exact+' '+exact),undefined)
 assert.equal(parse('We are in the kitchen.',exact),undefined)
 assert.equal(parse('No photos. '+exact),undefined)
 assert.equal(parse('We were in the garden yesterday.','We were in the garden yesterday.'),undefined)
 const request='¿Me envías una foto del jardín?'
 assert.equal(parse(request,'una foto').source.end,request.length)
})

test('route publishes one reply and saves only validated v2 coordinates for quoted D',async t=>{
 const h=await setup(t,{launch:true,bonus:10})
 await h.db.executeMultiple(fs.readFileSync('migrations/029_narrative_memory.sql','utf8'))
 const memory=load('lib/narrative-memory.ts')
 const previous=await memory.createMemory(h.db,'123456789',1)
 const state=await memory.mutateMemory(h.db,previous,{type:'enabled',value:true})
 const message='🌙 Me gusta el café sin azúcar.'
 const quote='Me gusta el café sin azúcar.'
 let calls=0
 const route=h.route({vip:true,realTransport:async(_url,init)=>{
  calls++
  const {messages}=JSON.parse(init.body)
  const nonce=/<D:([^>]+)>/.exec(messages[0].content)?.[1]
  assert.ok(nonce)
  const content='Lo tendré presente.<D:'+nonce+'>'+JSON.stringify({v:3,seen:[0],ops:[[0,quote,'preference']]})
  return Response.json({choices:[{message:{content},finish_reason:'stop'}]})
 }})
 const request_id='m1_'+state.epoch+'_'+randomUUID()
 const res=await route.post({message,request_id})
 assert.equal(res.status,200)
 const body=await res.json()
 assert.equal(body.response,'Lo tendré presente.')
 const op=await h.chat.getChatOperation(h.db,'123456789',request_id)
 const {learning}=JSON.parse(op.metadata_json)
 assert.equal(learning.status,'complete')
 assert.equal(learning.delta.v,2)
 assert.deepEqual(learning.delta.ops,[[0,message.indexOf(quote),message.length,'preference']])
 assert.equal(JSON.stringify(learning).includes(quote),false)
 assert.equal((await (await route.post({message,request_id})).json()).assistant_message_id,body.assistant_message_id)
 assert.equal(calls,1)
})

test('transaction rejects invalid explicit input and replays only the verified card without charging',async t=>{
 const h=room(t)
 for(const migration of ['014_commercial_events_preferences.sql','015_commercial_opportunities.sql','030_commercial_context.sql']){
  h.native.exec(fs.readFileSync('migrations/'+migration,'utf8'))
 }
 const op=moduleFor(h,{f:true}),character={...h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()}
 const messageId=Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','Claro.')").run().lastInsertRowid)
 const input={userId:'u',character,level:1,messageId,sequence:20,contextText:'garden',eligible:true,lang:'es',privateReady:true,
  f:true,signal:signal(0,0,16,'garden'),conversationStyle:'immersive',explicit:true}
 const reasons=[]
 for(const [text,reason] of [['Dime cómo tomar una foto.','request_ambiguous'],['No quiero fotos.','preference']]){
  assert.equal((await op.prepareCommercialOpportunity(h.db,{...input,text,onBlocked:r=>reasons.push(r)})).opportunity,undefined)
  assert.equal(reasons.at(-1),reason)
 }
 const prepare=()=>op.prepareCommercialOpportunity(h.db,{...input,text:'Me encantaría ver una foto del jardín.',onBlocked:r=>reasons.push(r)})
 h.native.exec("INSERT INTO user_inventory(user_id,item_type,item_key) VALUES('u','photo_token','fixture'),('u','fantasy_pass','fixture')")
 assert.equal((await prepare()).opportunity,undefined)
 assert.equal(reasons.at(-1),'fantasy_pass')
 assert.equal(h.native.prepare('SELECT count(*) n FROM user_inventory').get().n,2)
 assert.equal(h.native.prepare('SELECT count(*) n FROM commercial_opportunities').get().n,0)
 h.native.exec("DELETE FROM user_inventory WHERE item_type='fantasy_pass'")
 const first=await prepare(),again=await prepare()
 assert.equal(first.opportunity.mode,'generate')
 assert.equal(h.native.prepare('SELECT count(*) n FROM user_inventory').get().n,1)
 assert.ok(first.opportunity)
 assert.equal(first.opportunity.id,again.opportunity.id)
 assert.equal(first.opportunity.invitation,again.opportunity.invitation)
 assert.equal(h.native.prepare('SELECT count(*) n FROM commercial_opportunities').get().n,1)
 const saved=h.native.prepare('SELECT content FROM conversation_history WHERE id=?').get(messageId).content
 assert.equal(saved,'Claro.\n\n'+first.opportunity.invitation)
 assert.doesNotMatch(saved,/enviada|ya generada|gratuita/u)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
})
