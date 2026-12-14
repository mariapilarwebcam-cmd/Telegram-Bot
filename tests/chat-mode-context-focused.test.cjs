'use strict'
const assert=require('node:assert/strict')
const {test}=require('node:test')
const {randomUUID}=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {setup,OWNER}=require('./helpers/chat-operations-harness.cjs')
const load=loader()
const {CHARACTER_PERSONALITIES,composeCharacterPersonality}=load('lib/character-personalities.ts')
const {DIGITAL_PROFILES,digitalVoice}=load('lib/chat-digital-profiles.ts')
const {buildNaturalSystemPrompt,buildSystemPrompt,getIntensity}=load('lib/ai.ts')
const {naturalOpening}=load('lib/natural-chat-openings.ts')
const context=load('lib/chat-mode-context.ts')
const {remoteChatBubbles,recentPhoneRhythm}=load('lib/chat-phone-presentation.ts')

test('1440 prompt and opening combinations use a unique phone profile only in written chat',()=>{
 const keys=Object.keys(CHARACTER_PERSONALITIES)
 assert.equal(keys.length,72)
 assert.deepEqual(Object.keys(DIGITAL_PROFILES).sort(),keys.sort())
 const openings=new Set()
 let total=0
 for(const lang of ['es','en']){
  assert.equal(new Set(keys.map(key=>digitalVoice(key,lang))).size,72)
  for(const key of keys){
   const i=key.indexOf('_'),gender=key.slice(0,i),archetype=key.slice(i+1)
   const name='Local'
   const opening=naturalOpening(lang,{gender,archetype,character_name:name})
   assert(opening.includes(name))
   assert(!/[\*]/u.test(opening))
   openings.add(lang+opening)
   for(let level=1;level<=5;level++)for(const mode of ['natural','immersive']){
    const phone=mode==='natural'
    const identity=composeCharacterPersonality({gender,archetype,name,language:lang,level,channel:phone?'natural-chat':'chat'})
    const intensity=getIntensity([0,4,14,39,99][level-1],false,level)
    const voice=digitalVoice(key,lang)
    const prompt=phone?buildNaturalSystemPrompt(lang,intensity,level,identity+'\n'+voice):
     buildSystemPrompt(lang,intensity,level,identity)
    assert.equal(prompt.includes('[[bubble]]'),phone)
    assert.equal(prompt.includes(voice),phone)
    if(phone)assert.match(prompt,lang==='es'?/mensajes a distancia/:/texting at a distance/)
    else assert.match(prompt,lang==='es'?/acciones breves/:/brief actions/)
    total++
   }
  }
 }
 assert.equal(total,1440)
 assert.equal(openings.size,144)
})

test('041 preserves history and old writers, proves openings, and rejects reclassification',async t=>{
 const h=await setup(t,{style:'natural'})
 const file=suffix=>fs.readFileSync(path.join(__dirname,'../migrations/041_chat_opening_provenance'+suffix+'.sql'),'utf8')
 const add=()=>h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('"+OWNER+"',1,'assistant','Archived')")
 await add()
 assert.equal((await h.db.execute(file('.preflight'))).rows[0].ready_041,1)
 assert.equal((await context.getModeChatHistory(h.db,OWNER,1,'natural',10)).length,0)
 await h.db.executeMultiple(file(''))
 assert.equal((await h.db.execute(file('.verify'))).rows[0].verified_041,1)
 await add()
 await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content,chat_opening_style) VALUES('"+OWNER+"',1,'assistant','Phone opening','natural')")
 await assert.rejects(h.db.execute("UPDATE conversation_history SET chat_opening_style='immersive' WHERE id=3"))
 await assert.rejects(h.db.execute("UPDATE conversation_history SET chat_opening_style='natural' WHERE id=1"))
 const phone=await context.getModeChatHistory(h.db,OWNER,1,'natural',10)
 assert.deepEqual(phone.map(x=>x.id),[3])
 assert.equal((await context.getModeChatHistory(h.db,OWNER,1,'immersive',10)).length,0)
 assert.equal((await context.readChatMessageStyles(h.db,OWNER,1,[1,2,3])).get(3),'natural')
 assert.equal((await context.readChatMessageStyles(h.db,'other',1,[3])).size,0)
 assert.equal((await h.db.execute("SELECT count(*) AS n FROM conversation_history WHERE chat_opening_style IS NULL")).rows[0].n,2)
})

test('both modes resume their own persisted turns, debit once, and keep archive outside model input',async t=>{
 const h=await setup(t,{style:'immersive',bonus:12})
 await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('"+OWNER+"',1,'assistant','ARCHIVE_ONLY')")
 const r=h.route({realPrompts:true,narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},
  provider:async prompt=>prompt.includes('[[bubble]]')?'Sí. [[bubble]] Te escribo luego.':'*Se sienta junto a la ventana.* Hola.'})
 const send=async(message,request_id=randomUUID())=>{
  const res=await r.post({message,request_id}),body=await res.json()
  assert.equal(res.status,200,JSON.stringify(body))
  return body
 }
 const first=await send('IMMERSIVE_ONLY')
 assert.equal(first.conversation_style,'immersive')
 await h.db.execute("UPDATE users SET conversation_style='natural'")
 const id=randomUUID(),phone=await send('PHONE_ONLY',id)
 assert.deepEqual(phone.display_bubbles,['Sí.','Te escribo luego.'])
 assert(r.counts.messages.every(m=>!m.content.includes('IMMERSIVE_ONLY')&&!m.content.includes('ARCHIVE_ONLY')))
 await h.db.execute("UPDATE users SET conversation_style='immersive'")
 assert.deepEqual(await send('PHONE_ONLY',id),phone)
 assert.equal(r.counts.provider,2)
 await send('IMMERSIVE_RESUME')
 const immersive=await context.getModeChatHistory(h.db,OWNER,1,'immersive',12)
 assert.equal(immersive.filter(m=>m.role==='user').length,2)
 assert(immersive.some(m=>m.content==='IMMERSIVE_ONLY'))
 assert(immersive.every(m=>!m.content.includes('PHONE_ONLY')&&!m.content.includes('ARCHIVE_ONLY')))
 await h.db.execute("UPDATE users SET conversation_style='natural'")
 await send('PHONE_RESUME')
 assert(r.counts.messages.some(m=>m.content==='PHONE_ONLY'))
 assert(r.counts.messages.every(m=>!m.content.includes('IMMERSIVE_ONLY')&&!m.content.includes('IMMERSIVE_RESUME')))
 assert.equal(r.counts.provider,4)
 assert.equal(await h.count('gem_transactions'),4)
})

test('mode-local moment metadata honors evidence, expiry and visual deletion',()=>{
 const reply='Estoy en la biblioteca.'
 const base={id:7,role:'assistant',content:reply,mode_reply:reply,mode_epoch:'example-epoch',created_at:'2026-12-14 15:00:00'}
 const source={turn:1,start:0,end:reply.length}
 const emotion={emotion:'curiosity',intensity:1,confidence:2,...source}
 const layout={v:1,ops:[{slot:'scene',value:{base:'library'},subject:'character',time:'current',negated:false,source}]}
 const cue=context.captureChatMoment(reply,1,'immersive',emotion,layout)
 const row={...base,mode_moment_json:JSON.stringify(cue)}
 const now=Date.parse('2026-12-14T15:10:00Z')
 assert.equal(context.readChatMoments([row],base.mode_epoch,now).scene.scene.base,'library')
 assert.equal(context.readChatMoments([row],base.mode_epoch,now).emotion.emotion,'curiosity')
 assert.equal(context.captureChatMoment(reply,1,'natural',emotion,layout).scene.length,0)
 assert.equal(context.readChatMoments([{...row,content:'Redactado'}],base.mode_epoch,now).emotion,undefined)
 assert.equal(context.readChatMoments([row],'new-consent-generation',now).emotion,undefined)
 assert.equal(context.readChatMoments([row],base.mode_epoch,Date.parse('2026-12-15T00:00:00Z')).emotion,undefined)
 const clearing=context.captureChatMoment(reply,1,'immersive',undefined,{v:1,ops:[{...layout.ops[0],value:null}]})
 assert.equal(context.readChatMoments([row,{...base,mode_moment_json:JSON.stringify(clearing)}],base.mode_epoch,now).scene.scene,null)
 assert.deepEqual({...context.originalChatSpan(source,reply,'*Se sienta.* '+reply)},{turn:1,start:13,end:13+reply.length})
 assert.equal(context.originalChatSpan(source,reply,reply+' '+reply),undefined)
})

// Production supplied counts and symptoms. These are synthetic stand-ins, not transcripts.
test('Maya four-turn regression uses recent emoji evidence without rewriting legitimate words',()=>{
 const texts=['Claro 😊. Me alegra leerte.','Estoy por terminar el día 😊.','Qué alivio 😊.','Me queda otro rato 😊.']
 const history=texts.map(content=>({role:'assistant',content}))
 const calm=recentPhoneRhythm([], 'es'),streak=recentPhoneRhythm(history,'es')
 assert.notEqual(streak,calm)
 assert.match(streak,/emoji/i)
 assert(remoteChatBubbles(texts[0],180,'es').join(' ').includes('😊'))
 const two=remoteChatBubbles('Me alegra leerte. [[bubble]] Por cierto, encontré tu libro.',180,'es')
 assert.deepEqual(Array.from(two),['Me alegra leerte.','Por cierto, encontré tu libro.'])
})

test('Camila cold-start regression strips shared presence from five simulated turns and keeps remote dialogue',()=>{
 for(const text of [
  'Te veo sonreír a mi lado. ¿Qué tal el libro?',
  'Me siento a tu lado. El final me sorprendió.',
  'Te tomo de la mano. Luego me cuentas.',
  'Puedo verte sonreír. Ayer me acordé de ti.',
  'Estoy sentada a tu lado. ¿Nos vemos mañana?',
 ]){
  const bubbles=remoteChatBubbles(text,180,'es')
  assert(bubbles.length)
  assert.doesNotMatch(bubbles.join(' '),/a tu lado|a mi lado|puedo verte|te tomo de la mano/i)
  assert.doesNotMatch(bubbles.join(' '),/\p{Extended_Pictographic}/u)
 }
 assert.equal(remoteChatBubbles('¿Nos vemos mañana?',180,'es')[0],'¿Nos vemos mañana?')
})
