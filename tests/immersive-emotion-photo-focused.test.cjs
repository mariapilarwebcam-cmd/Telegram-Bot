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
   prompts.push(prompt.split('\n\n')[3])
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
   await ai.generateChatResponse(messages,withResponseBudget(buildSystemPrompt(language,intensity,level,identity),'recurring_free',language),intensity)
   const [system,...turns]=payload.messages
   assert.equal(system.role,'system')
   assert.ok(system.content.includes(identity))
   assert.ok(system.content.includes(stages(level)[language]))
   assert.ok(system.content.includes(language==='es'?'las respuestas anteriores no fijan tu tono':'previous replies do not set your tone'))
   assert.equal((system.content.match(/(?:Máximo|Maximum) [0-9]+ (?:caracteres visibles|visible characters)/g)||[]).length,1)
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
 await h.chat.storeChatResponse(h.db,turn,'Me gusta el jazz. Debo irme al hospital.',{})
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
 assert.ok(history.some(m=>m.role==='assistant'&&m.content.includes('Me gusta el jazz.')))
 assert.ok(history.every(m=>m.role!=='assistant'||!m.content.includes('Debo irme al hospital.')))
 assert.match(String((await h.db.execute('SELECT content FROM conversation_history WHERE id=?',[Number((await h.db.execute('SELECT assistant_message_id FROM chat_operations WHERE id=?',[turn.id])).rows[0].assistant_message_id)])).rows[0].content),/Debo irme al hospital/)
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
 assert.equal(validateCommercialSignal({...signal(spanish),source:{turn:0,start:15,end:19}},[{role:'user',content:spanish}]),undefined)
 assert.deepEqual(JSON.parse(JSON.stringify(validateCommercialSignal({...signal(spanish),source:{turn:0,start:15,end:21}},[{role:'user',content:spanish}]))),signal(spanish))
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

test('immersive route resolves explicit offers without model F, honors refusals and keeps reasons private through replay',async t=>{
 const h=await setup(t,{launch:true,bonus:14})
 const rows=[
  {text:'¿Me mandas una selfie?',f:'valid',reply:'Te escucho.',explicit:true,code:'offer_created'},
  {text:'Can you send me a photo?',f:'valid',reply:"I won't send photos right now.",explicit:true,code:'offer_unavailable',reason:'policy'},
  {text:'¿Me envías una foto de la cocina?',f:'valid',reply:'No tengo fotos de la cocina preparadas, y no me gusta improvisar imágenes así.',explicit:true,code:'offer_unavailable',reason:'policy'},
  {text:'Enséñame cómo tomar una foto',f:'disabled',reply:'Podemos hablar de luz.',explicit:false,code:'preflight_blocked',reason:'request_ambiguous'},
  {text:'Let us talk about photos',f:'disabled',reply:'All right.',explicit:false,code:'preflight_blocked',reason:'request_ambiguous'},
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
   assert.equal(nonce,undefined) // An eligible, unequivocal photo request is certified locally.
   return Response.json({choices:[{message:{content:current.reply},finish_reason:'stop'}]})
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
 const {immersiveStage,immersiveDialogueStage}=load('lib/immersive-progression.ts')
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
    assert.ok(prompt.includes(record[language].identity)&&prompt.includes(immersiveDialogueStage(level,policy.effectiveLevel,language))&&prompt.includes(rules))
    if(policy.reduced)assert.ok(!prompt.includes(stage[language]),'Unrestricted stage must not override the requested tone')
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

const {projectImmersiveContext}=load('lib/immersive-scene.ts')
const {originalChatSpan}=load('lib/chat-mode-context.ts')
const {preference,resolveContentPolicy}=load('lib/content-policy.ts')
const {validateVisualDelta}=load('lib/visual-context-protocol.ts')
const {splitChatAuxiliary}=load('lib/chat-auxiliary-protocol.ts')
const user=content=>({role:'user',content})
const assistant=content=>({role:'assistant',content})

test('an authorized scene change suppresses stale assistant logistics without removing historical facts or moving evidence',()=>{
 for(const [before,work,latest,fact,obsolete] of [
  ['Ya estamos en la oficina.','Estoy en el hospital. Debo volver al hospital. Me gusta el jazz. Ayer estuve en la oficina.','Dejamos el hospital. Estamos en el parque.','Me gusta el jazz.','Debo volver al hospital.'],
  ['We are at the office.','I am at the office. I have to get back to work. I like jazz. Yesterday I visited the office.','We left the office. We are at the park.','I like jazz.','I have to get back to work.'],
 ]){
  const raw=[user(before),assistant(work),user(latest)],result=projectImmersiveContext(raw)
  assert.equal(result.scene,'green park with trees')
  assert.equal(result.sceneOrigin,'user_transition')
  const sent=result.messages[1].content
  assert.equal(sent.length,work.length)
  assert.ok(sent.includes(fact))
  assert.ok(sent.includes(work.slice(work.lastIndexOf(fact)+fact.length).trim()))
  assert.ok(!sent.includes(obsolete))
  assert.ok(!sent.includes(work.split('.')[0]))
  assert.equal(raw[1].content,work)
  assert.equal(result.messages[2],raw[2])
  const factAt=work.indexOf(fact),span={turn:1,start:factAt,end:factAt+fact.length}
  assert.deepEqual(originalChatSpan(span,sent,work),span)
  assert.equal(originalChatSpan({turn:1,start:0,end:8},sent,work),undefined)
 }
})

test('only an accepted character proposal or a user transition establishes the current scene',()=>{
 for(const [proposal,yes,no] of [
  ['Debo volver a la oficina. \u00bfY si vamos al jard\u00edn?','S\u00ed, vamos.','No, prefiero otra cosa.'],
  ['I have to return to the office. Shall we go to the garden?','Yes, let\u2019s go.','No, I would rather not.'],
 ]){
  const raw=[assistant(proposal)]
  assert.equal(projectImmersiveContext([...raw,user(no)]).scene,undefined)
  const accepted=projectImmersiveContext([...raw,user(yes.replace('\u2019',"'"))])
  assert.equal(accepted.scene,'garden')
  assert.equal(accepted.sceneOrigin,'accepted_proposal')
  assert.doesNotMatch(accepted.messages[0].content,/oficina|office/)
 }
 const change=projectImmersiveContext([user('Estamos en el jard\u00edn.'),assistant('Me gusta este sitio.'),user('Salimos del jard\u00edn.')])
 assert.equal(change.scene,undefined)
 assert.equal(change.sceneOrigin,'user_transition')
})

test('V requires supported spans and leaves D/F independently validated',()=>{
 const turns=[assistant('Un tema anterior.'),user('Estamos en el parque. Env\u00edame una foto.')]
 const reply='Te escucho.'
 const choice={slot:'scene',value:{base:'green park with trees'},time:'current',subject:'both',negated:false,source:{turn:1,start:0,end:21}}
 assert.ok(validateVisualDelta({v:1,ops:[choice]},turns,reply))
 for(const source of [{turn:1,start:0,end:4},{turn:0,start:0,end:8},{turn:2,start:0,end:reply.length}]){
  assert.equal(validateVisualDelta({v:1,ops:[{...choice,source}]},turns,reply),undefined)
 }
 const left=user('Salimos del parque.')
 const stale={...choice,source:{turn:0,start:12,end:18}}
 assert.equal(validateVisualDelta({v:1,ops:[stale]},[left],reply),undefined)
 const photoAt=turns[1].content.indexOf('Env\u00edame'),end=turns[1].content.length
 const f={v:1,fit:'yes',scene:null,source:{turn:1,start:photoAt,end}}
 const invalid={v:1,ops:[{...choice,source:{turn:2,start:0,end:reply.length}}]}
 const result=splitChatAuxiliary(reply+'<D:d>{"v":2,"seen":[0],"ops":[]}<F:f>'+JSON.stringify(f)+'<V:v>'+JSON.stringify(invalid),turns,'d','f','v')
 assert.equal(result.reply,reply)
 assert.ok(result.learning)
 assert.deepEqual(JSON.parse(JSON.stringify(result.commercial?.source)),f.source)
 assert.equal(result.visual,undefined)
})

test('quoted and third-party pacing do not lower the ceiling, while explicit and saved limits do',()=>{
 for(const text of ['En la pel\u00edcula dijeron "solo amigos".','Ella dice que son solo amigos.','Mi amiga prefiere solo amistad.',"In the movie they say 'slow down'.",'They are just friends.','Me gusta la frase \u00absolo amigos\u00bb.']){
  assert.equal(preference(text),null,text)
  assert.equal(resolveContentPolicy(4,{latestText:text}).intensity,'MAXIMUM')
  assert.equal(resolveContentPolicy(4,{latestText:text,rememberedPreference:'sfw'}).intensity,'NORMAL')
 }
 for(const [text,expected] of [['Solo amigos.','sfw'],['Quiero que quedemos solo amigos.','sfw'],['No flirting, please.','sfw'],['Can we slow down?','gentle'],['Prefiero menos intensidad.','gentle'],['Prefiero \u201csolo amistad\u201d.','sfw'],['En la pelicula dijeron \u201csolo amigos\u201d, pero yo prefiero menos intensidad.','gentle']]){
  assert.equal(preference(text),expected,text)
 }
 assert.equal(resolveContentPolicy(4,{maximumLevel:1}).ceilingSource,'safety_fallback')
})
