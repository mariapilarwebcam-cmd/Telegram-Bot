'use strict'

const assert=require('node:assert/strict')
const fs=require('node:fs')
const {randomUUID}=require('node:crypto')
const {test}=require('node:test')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {setup,OWNER}=require('./helpers/chat-operations-harness.cjs')

const load=loader()
const {buildSystemPrompt,getIntensity}=load('lib/ai.ts')
const {getLevelFromMessages}=load('lib/levels.ts')
const {composeCharacterPersonality}=load('lib/character-personalities.ts')
const {immersivePhotoIntent,validateCommercialSignal,declinesPhotoDelivery}=load('lib/commercial-signals.ts')
const {modeRelationshipContext}=load('lib/chat-mode-context.ts')

test('immersive stages remain distinct in ES and EN even under the maximum SFW ceiling',()=>{
 for(const [lang,fourth,fifth,ceiling] of [
  ['es','Íntimos:','Vínculo profundo:','Mantener SFW'],
  ['en','Intimate:','Deep bond:','Remain SFW'],
 ]){
  const prompts=[]
  for(const [index,count] of [0,5,15,40,90].entries()){
   const level=getLevelFromMessages(count).level
   assert.equal(level,index+1)
   const maya=composeCharacterPersonality({gender:'female',archetype:'nurse',language:lang,level,name:'Maya',channel:'chat'})
   const other=composeCharacterPersonality({gender:'male',archetype:'writer',language:lang,level,name:'Alex',channel:'chat'})
   assert.notEqual(maya.split('\n')[1],other.split('\n')[1])
   const prompt=buildSystemPrompt(lang,getIntensity(count,false,1),level,maya)
   assert.ok(prompt.includes(ceiling))
   assert.ok(prompt.includes(maya))
   prompts.push(prompt.split('\n\n')[1])
  }
  assert.equal(new Set(prompts).size,5)
  assert.ok(prompts[3].startsWith(fourth))
  assert.ok(prompts[4].startsWith(fifth))
 }
})

test('transport gets the selected stage and one budget for both genders, languages and history cases',async()=>{
 const stages=load('lib/immersive-progression.ts').immersiveStage
 const {withResponseBudget}=load('lib/chat-resource-policy.ts')
 let payload
 const ai=loader({fetch:async(_url,init)=>{
  payload=JSON.parse(init.body)
  return Response.json({choices:[{finish_reason:'stop',message:{content:'Test reply.'}}]})
 }})('lib/ai.ts')
 for(const language of ['es','en'])for(const [gender,archetype,name] of [['female','nurse','Maya'],['male','writer','Alex']]){
  for(const [i,count] of [0,5,15,40,90].entries())for(const existing of [false,true]){
   const level=i+1
   const history=existing?[{role:'assistant',content:language==='es'?'Debo volver al hospital.':'I must get back to work.'}]:[]
   const messages=[...history,{role:'user',content:language==='es'?'Sigamos aquí.':'Let us stay here.'}]
   const identity=composeCharacterPersonality({gender,archetype,name,language,level,channel:'chat'})
   const intensity=getIntensity(count)
   await ai.generateChatResponse(messages,withResponseBudget(buildSystemPrompt(language,intensity,level,identity),'recurring_free',level),intensity)
   const [system,...turns]=payload.messages
   assert.equal(system.role,'system')
   assert.ok(system.content.includes(identity))
   assert.ok(system.content.includes(stages(level)[language]))
   assert.ok(system.content.includes(language==='es'?'las respuestas anteriores no fijan tu tono':'previous replies do not set your tone'))
   assert.equal((system.content.match(/(?:Máximo|Maximum) [0-9]+ (?:caracteres|characters)/g)||[]).length,1)
   assert.doesNotMatch(system.content,/Visible reply: at most/)
   assert.deepEqual(turns,messages)
  }
 }
})

test("level four route sends Maya identity and current intent with authorized older work dialogue",async t=>{
 const h=await setup(t,{launch:true,bonus:10})
 await h.db.execute("UPDATE user_characters SET archetype='nurse',character_name='Maya' WHERE id=1")
 await h.db.execute("UPDATE users SET language='es'")
 await h.db.execute(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<46)
  INSERT INTO conversation_history(telegram_id,character_id,role,content)
  SELECT '${OWNER}',1,'user','Un mensaje anterior' FROM n`)
 const turn=(await h.reserve({message:'¿Ya saliste del hospital?'})).operation
 await h.chat.beginChatProvider(h.db,turn)
 await h.chat.storeChatResponse(h.db,turn,'Estoy cansada. Debo irme al hospital.',{})
 await h.chat.publishChat(h.db,turn,5)
 let payload
 const route=h.route({narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:false},
  realTransport:async(_url,init)=>{
   payload=JSON.parse(init.body)
   return Response.json({choices:[{finish_reason:'stop',message:{content:'*Se queda a tu lado.* Quiero seguir contigo.'}}]})
  },
 })
 const message='Ya salimos del hospital. Estamos en el parque. Quedémonos juntos un rato más.'
 const result=await route.post({message})
 assert.equal(result.status,200,JSON.stringify(await result.clone().json()))
 const [system,...history]=payload.messages
 assert.match(system.content,/Maya/)
 assert.match(system.content,/Íntimos:/)
 assert.match(system.content,/las respuestas anteriores no fijan tu tono/)
 assert.ok(history.some(m=>m.role==='assistant'&&m.content.includes('Debo irme al hospital.')))
 assert.deepEqual(history.at(-1),{role:'user',content:message})
 assert.equal((await result.json()).level,4)
})

test('memory failure keeps the immersive level, avoids past turns and maintains the content ceiling',async t=>{
 const h=await setup(t,{launch:true,bonus:10})
 await h.db.execute(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<39)
  INSERT INTO conversation_history(telegram_id,character_id,role,content)
  SELECT '${OWNER}',1,'user','archived context' FROM n`)
 const route=h.route({realPrompts:true,vip:true,narrativePolicy:{NARRATIVE_MEMORY_ENABLED:true},
  narrativeMemory:{readMemory:async()=>{throw Error('fixture memory unavailable')}},
  fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:false}})
 const res=await route.post({message:'Un mensaje actual'})
 assert.equal(res.status,200,JSON.stringify(await res.clone().json()))
 assert.equal(route.counts.provider,1)
 assert.ok(route.counts.personalityLevels.every(level=>level===4))
 assert.match(route.counts.prompt,/Íntimos:|Intimate:/)
 assert.match(route.counts.prompt,/Mantener SFW|Remain SFW/)
 assert.doesNotMatch(route.counts.prompt,/archived context|un cierre natural|a natural ending/)
})

test('immersive familiarity counts distinct same-thread evidence, excluding foreign mood and other modes',async()=>{
 const db={async execute({sql,args}){
  if(sql.includes('pragma_table_info'))return {rows:[{}]}
  assert.deepEqual(Array.from(args.slice(0,2)),['u',1])
  return {rows:[{id:1,style:'immersive'},{id:2,style:'immersive'},{id:3,style:'natural'}]}
 }}
 const snapshot={document:{supports:[],feeling:{source:3}},experiences:[{source:1},{source:1},{source:2},{source:3},{source:4}],
  view:{emotion:'affection',intensity:2,confidence:1,familiarity:3}}
 const immersive=await modeRelationshipContext(db,'u',1,'immersive',snapshot,true)
 assert.equal(immersive.familiarity,2)
 assert.equal(immersive.emotion,'neutral')
 assert.equal((await modeRelationshipContext(db,'u',1,'immersive',{...snapshot,document:{supports:[]}},true)).familiarity,2)
 assert.equal((await modeRelationshipContext(db,'u',1,'immersive',snapshot)).familiarity,0)
 const natural=await modeRelationshipContext(db,'u',1,'natural',snapshot)
 assert.equal(natural.familiarity,0)
 assert.equal(natural.emotion,'affection')
 const {relationshipInstruction}=load('lib/relationship-context-protocol.ts')
 const instruction=relationshipInstruction(immersive,false)
 assert.match(instruction,/R=\[0,0,0,2\]/)
 assert.doesNotMatch(instruction,/V3 optional/)
})

test('the immersive provider receives established familiarity with no visual state',async t=>{
 const h=await setup(t,{launch:true,bonus:10})
 const turn=(await h.reserve({message:'A past shared scene'})).operation
 await h.chat.beginChatProvider(h.db,turn)
 await h.chat.storeChatResponse(h.db,turn,'I enjoyed that scene.',{})
 const published=await h.chat.publishChat(h.db,turn,5)
 const memory={user_id:OWNER,character_id:1,enabled:1,epoch:'a'.repeat(32),salt:'b'.repeat(64),revision:1,
  memory:load('lib/narrative-memory-policy.ts').emptyMemory()}
 const route=h.route({vip:true,realPrompts:true,narrativePolicy:{NARRATIVE_MEMORY_ENABLED:true},
  narrativeMemory:{
   readMemory:async()=>memory,
   admitMemoryProvider:async(db,_memory,start)=>({useMemory:true,current:memory,started:await start(db,memory)}),
  },
  relationship:{
   readRelationship:async()=>({document:{supports:[]},experiences:[{source:published.user_message_id}],view:{familiarity:1}}),
   applyRelationship:async()=>{},
  },
  fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:false}})
 const res=await route.post({message:'Un tema nuevo'})
 assert.equal(res.status,200,JSON.stringify(await res.clone().json()))
 assert.match(route.counts.prompt,/R=\[0,0,0,1\]/)
 assert.doesNotMatch(route.counts.prompt,/V3 optional/)
 assert.equal(route.counts.provider,1)
})

const signal=(text,turn=0)=>({v:2,media:'photo',fit:'yes',scene:null,source:{turn,start:0,end:text.length}})

test('immersive photo evidence distinguishes requests, ambiguity and refusals in ES and EN',()=>{
 for(const [text,expected] of [
  ['¿Me mandas una selfie?','positive'],['Can you send me a picture of your garden?','positive'],
  ['Quiero una foto','positive'],['I want a photo.','positive'],['A photo, please.','positive'],
  ['Fotos','ambiguous'],['Una foto, por favor.','positive'],
  ['Enséñame cómo tomar una foto','ambiguous'],['Give me a book on photos','ambiguous'],
  ['No quiero fotos','negative'],['Do not send photos','negative'],
 ]){
  assert.equal(immersivePhotoIntent(text),expected,text)
  assert.equal(!!validateCommercialSignal(signal(text),[{role:'user',content:text}]),expected==='positive',text)
 }
 const spanish='¿Me mandas una selfie?'
 assert.equal(validateCommercialSignal({...signal(spanish),source:{turn:0,start:15,end:21}},[{role:'user',content:spanish}]),undefined)
 const vulnerable='Send me a photo because I feel lonely.'
 assert.equal(validateCommercialSignal(signal(vulnerable),[{role:'user',content:vulnerable}]),undefined)
 const activity='I am at the garden.'
 assert.ok(validateCommercialSignal({...signal(activity),scene:'garden'},[{role:'assistant',content:activity}]))
 assert.equal(declinesPhotoDelivery('No te puedo mandar fotos en esta escena.'),true)
 assert.equal(declinesPhotoDelivery("I won't send photos right now."),true)
 assert.equal(declinesPhotoDelivery('No voy a compartir fotos ahora.'),true)
 assert.equal(declinesPhotoDelivery('Prefiero no enviarte fotos todavía.'),true)
 assert.equal(declinesPhotoDelivery("I'd rather not send pictures."),true)
 assert.equal(declinesPhotoDelivery('No tengo prisa por enviarte fotos.'),false)
})

test('ambiguous immersive conversation cannot clear a stored photo veto',async t=>{
 const db=new (require('node:sqlite').DatabaseSync)(':memory:')
 t.after(()=>db.close())
 db.exec(`CREATE TABLE commercial_controls(user_id TEXT,character_id INTEGER,blocked INTEGER DEFAULT 0,PRIMARY KEY(user_id,character_id));
  CREATE TABLE user_characters(id INTEGER PRIMARY KEY,telegram_id TEXT);
  CREATE TABLE conversation_history(id INTEGER PRIMARY KEY,telegram_id TEXT,character_id INTEGER,role TEXT,content TEXT);
  INSERT INTO user_characters VALUES(1,'u')`)
 db.exec(fs.readFileSync('migrations/030_commercial_context.sql','utf8'))
 const tx={async execute(q){if(typeof q==='string')q={sql:q};return {rows:db.prepare(q.sql).all(...(q.args??[]))}}}
 const context=load('lib/commercial-context.ts')
 async function send(text){
  const id=Number(db.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'user',?)").run(text).lastInsertRowid)
  return context.updateCommercialContext(tx,'u',1,id,text,true)
 }
 assert.equal((await send('No quiero fotos')).blocked,1)
 assert.equal((await send('I want to discuss photos')).blocked,1)
 assert.equal((await send('Quiero saber cómo tomar fotos')).blocked,1)
 assert.equal((await send('Quiero volver a recibir fotos')).blocked,0)
})

test('immersive route publishes eligible offers once and keeps reasons private through replay',async t=>{
 const h=await setup(t,{launch:true,bonus:14})
 const rows=[
  {text:'¿Me mandas una selfie?',f:'valid',reply:'Te escucho.',explicit:true,code:'offer_created'},
  {text:'Can you send me a photo?',f:'valid',reply:"I won't send photos right now.",explicit:true,code:'offer_unavailable',reason:'policy'},
  {text:'Enséñame cómo tomar una foto',f:'valid',reply:'Podemos hablar de luz.',explicit:false,code:'f_invalid'},
  {text:'Let us talk about photos',f:'missing',reply:'All right.',explicit:false,code:'f_missing'},
  {text:'No quiero fotos',f:'missing',reply:'Hablemos de otra cosa.',explicit:false,code:'preflight_blocked',reason:'preference'},
  {text:'Send me a photo',f:'none',reply:'Sí, entiendo.',explicit:true,code:'preflight_blocked',reason:'pending'},
 ]
 let current,offers=0,calls=0
 const route=h.route({
  narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},
  commercialEvents:{commercialPhotoStorageReady:async()=>true},
  fContext:{updateCommercialContext:async()=>{}},
  media:{mediaPreflight:async(_db,_owner,_character,_profile,_sequence,explicit)=>{
   assert.equal(explicit,current.explicit)
   return {eligible:current.f!=='none',reason:current.reason,state:{blocked:[],preferences:[]},explicit}
  }},
  opportunities:{conversationalPhotoContext:()=>'',prepareCommercialOpportunity:async(_db,input)=>{
   offers++;assert.equal(input.explicit,true)
   return {enabled:true,opportunity:{id:'fixture-photo',mode:'generate',invitation:'Hay una opción de foto.'}}
  }},
  realTransport:async(_url,init)=>{
   calls++
   const {messages}=JSON.parse(init.body),nonce=/<F:([^>]+)>/.exec(messages[0].content)?.[1]
   assert.equal(!!nonce,current.f!=='none'&&current.text!=='No quiero fotos')
   const content=current.reply+(nonce&&current.f==='valid'?'<F:'+nonce+'>'+JSON.stringify(signal(current.text,messages.length-2)):'')
   return Response.json({choices:[{message:{content},finish_reason:'stop'}]})
  },
 })
 for(const row of rows){
  current=row
  const request_id=randomUUID()
  const res=await route.post({message:row.text,request_id})
  const body=await res.json()
  assert.equal(res.status,200,JSON.stringify(body))
  assert.equal(body.commercial_diagnostic,undefined)
  assert.equal(!!body.commercial_offer,row.code==='offer_created')
  const op=await h.chat.getChatOperation(h.db,OWNER,request_id)
  assert.deepEqual(JSON.parse(op.presentation_json).commercial_diagnostic,{code:row.code,...(row.reason?{reason:row.reason}:{})})
  assert.deepEqual(await (await route.post({message:row.text,request_id})).json(),body)
 }
 assert.equal(offers,1)
 assert.equal(calls,rows.length)
 assert.equal(await h.count('gem_transactions'),rows.length)
})

test('verified gifts acknowledge only owned assignments and completed photos, with one delivery',async t=>{
 const h=require('./helpers/gift-photo-durable-fixture.cjs').fixture(t)
 const context=(userId,characterId,text,lang)=>h.core.confirmedOutfitGiftContext(h.db,{userId,characterId},text,lang)
 assert.equal(await context('u',1,'El regalo','es'),'')
 const {event}=await h.create()
 assert.match(await context('u',1,'El regalo','es'),/Todavía no consta/)
 assert.equal(await context('u',1,'The weather','en'),'')
 assert.equal(await context('other',1,'El regalo','es'),'')
 assert.equal(await context('u',2,'The gift','en'),'')
 const identity=h.identity(event.id)
 assert.equal((await h.api.processGiftPhoto(h.deps,identity)).kind,'ready')
 assert.match(await context('u',1,'The gift','en'),/gift photo is already published/)
 assert.equal((await h.api.processGiftPhoto(h.deps,identity)).kind,'ready')
 assert.equal(h.calls.generate,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM photo_access_grants').get().n,1)
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM gift_events').get().n,1)
 const page=fs.readFileSync('app/chat/[id]/page.tsx','utf8')
 assert.doesNotMatch(page,/Ver sorpresa|See surprise|handleLevelUpCTA/)
})

test('voluntary photos use the server funding rules even under commercial rest',async t=>{
 const h=require('./helpers/image-operation-adapter-fixture.cjs').fixture(t)
 h.native.exec(`INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'before','legacy',1);
  INSERT INTO spend_state(user_id,level,last_updated,rest_until) VALUES('u','rest',unixepoch(),unixepoch()+3600)`)
 const input=h.input()
 const eligible=await h.api.dispatchProtectedImage(input)
 assert.equal(eligible.status,200,JSON.stringify(eligible.body))
 assert.equal(eligible.body.cost,getLevelFromMessages(0).imageCost)
 assert.equal(eligible.body.free,false)
 assert.equal((await h.api.dispatchProtectedImage(input)).body.message_id,eligible.body.message_id)
 assert.equal(h.calls.generate,1)
 const unsolicited=await h.api.dispatchProtectedImage(h.input({body:{photo_protocol:1,is_direct_request:false}}))
 assert.equal(unsolicited.body.error,'spending_rest')
 h.native.exec("UPDATE users SET purchased_gems=0,gems=0 WHERE telegram_id='u'")
 const insufficient=await h.api.dispatchProtectedImage(h.input())
 assert.equal(insufficient.body.error,'insufficient_gems')
 assert.equal(h.calls.generate,1)
 const page=fs.readFileSync('app/chat/[id]/page.tsx','utf8')
 assert.doesNotMatch(page.slice(page.indexOf('const generateImage ='),page.indexOf('const canUseFantasyPass =')).split('const useFantasyPass')[0],/!isPremium/)
})

test('all 72 identities keep their voice while shared intimate stages differ in chat, audio and photos',()=>{
 const {CHARACTER_PERSONALITIES}=load('lib/character-personalities.ts')
 const {immersiveStage}=load('lib/immersive-progression.ts')
 const {buildGenderRules}=load('lib/gender.ts')
 const {audioCharacterPrompt}=load('lib/multimedia-personality.ts')
 const {resolveVisualPresentation}=load('lib/turbo-visual-context.ts')
 const {resolveContentPolicy,assertPolicyOutfit}=load('lib/content-policy.ts')
 assert.equal(Object.keys(CHARACTER_PERSONALITIES).length,72)
 for(const [key,record] of Object.entries(CHARACTER_PERSONALITIES)){
  const [gender,...parts]=key.split('_'),archetype=parts.join('_')
  for(const language of ['es','en'])for(const userGender of ['female','male']){
   const input={gender,archetype,language,name:'Fixture',userGender}
   for(let level=1;level<=5;level++){
    const identity=composeCharacterPersonality({...input,level,channel:'chat'})
    const rules=buildGenderRules(userGender,gender,language)
    const stage=immersiveStage(level),audio=audioCharacterPrompt({...input,level,immersiveLevel:level})
    const policy=resolveContentPolicy(level,{latestText:language==='es'?'Solo amistad':'Just friends'})
    const prompt=buildSystemPrompt(language,policy.intensity,level,identity+'\n'+rules)
    assert.ok(prompt.includes(record[language].identity)&&prompt.includes(stage[language])&&prompt.includes(rules))
    assert.match(prompt,/Mantener SFW|Remain SFW/)
    assert.ok(audio.includes(stage.audio[language==='es'?0:1])&&audio.includes(rules))
   }
  }
  for(const hint of ['sensual','']){
   const visual={characterKey:key,photoStyle:'immersive',gender,hint}
   const four=resolveVisualPresentation({...visual,level:4}).fields
   const five=resolveVisualPresentation({...visual,level:5}).fields
   for(const [level,fields] of [[4,four],[5,five]])assert.doesNotThrow(()=>assertPolicyOutfit(level,fields.clothing))
   if(hint)assert.notEqual(four.clothing,five.clothing)
   else for(const fields of [four,five])assert.doesNotMatch(fields.clothing,/lingerie|briefs/)
  }
 }
 for(const language of ['es','en']){
  assert.match(immersiveStage(4)[language],/beso|kiss/)
  assert.match(immersiveStage(5)[language],/franqueza|candor/)
 }
})
