import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import utilities from './helpers/narrative-memory-harness.cjs';
import chatHarness from './helpers/chat-operations-harness.cjs';

const { loader }=utilities;
const { OWNER,root,setup }=chatHarness;
const load=loader();
const {planImmersiveDirection,immersiveDirectionInstruction}=load('lib/immersive-director.ts');
const {presentImmersiveReply}=load('lib/dialogue-format.ts');
const {splitChatAuxiliary,presentImmersiveAuxiliary}=load('lib/chat-auxiliary-protocol.ts');
const {immersiveOpening}=load('lib/immersive-opening.ts');
const {CHARACTER_PERSONALITIES}=load('lib/character-personalities.ts');
const context={
 seed:'operation-1',language:'es',message:'Claro.',history:[],personality:'Voz juguetona y franca.',
 stageProgress:30,familiarity:0,establishedScene:true,changedScene:false,recall:false,
};

test('repeated openings, gestures and closing questions are recognized from authorized replies',()=>{
 const history=[
  {role:'assistant',content:'*Sonríe apenas.* El café está listo. ¿Y tú?'},
  {role:'user',content:'La novela está sobre la mesa.'},
  {role:'assistant',content:'*Sonríe otra vez.* La novela me gustó. ¿Qué opinas?'},
 ];
 const input={...context,history};
 const plan=planImmersiveDirection(input);
 assert.notEqual(plan.opening,'action');
 assert.equal(plan.repeatedGesture?.[0],'la sonrisa');
 assert.equal(plan.repeatedQuestion,true);
 assert.equal(immersiveDirectionInstruction(input),immersiveDirectionInstruction(input));
 assert.doesNotMatch(immersiveDirectionInstruction(input),/novela|café/);
 const alternatives=new Set(Array.from({length:25},(_,i)=>planImmersiveDirection({...input,seed:'turn-'+i}).opening));
 assert.ok(alternatives.size>=2,Array.from(alternatives).join(','));
});

test('context, character and earned familiarity shape initiative without overriding boundaries',()=>{
 const initiative=(changes={})=>planImmersiveDirection({...context,...changes}).initiative;
 assert.equal(initiative({message:'No quiero cambiar de escena. Sorpréndeme.'}),'respect');
 assert.equal(initiative({message:'Just friends. What do you suggest?',language:'en'}),'respect');
 assert.equal(initiative({message:'Hasta mañana.'}),'respect');
 assert.equal(initiative({message:'*Se queda quieto.* «No, para.»'}),'respect');
 assert.equal(initiative({message:'“I want to stop.”',language:'en'}),'respect');
 assert.equal(initiative({message:'Mejor hablemos de otra cosa. Sorpréndeme.',familiarity:3}),'respect');
 assert.equal(initiative({message:"I'm not comfortable with this. What do you suggest?",language:'en',familiarity:3}),'respect');
 assert.notEqual(initiative({message:'En la película dijo «No, para». ¿Qué opinas?'}),'respect');
 assert.equal(initiative({message:'¿De qué color era el libro?',recall:true}),'answer');
 assert.equal(initiative({message:'Sorpréndeme.',changedScene:true}),'follow');
 assert.equal(initiative({message:'Your call.',language:'en'}),'develop');
 assert.equal(initiative({personality:'Una persona reservada.',stageProgress:90}),'follow');
 assert.equal(initiative({mood:'concern',stageProgress:90}),'follow');
 assert.equal(initiative(),'offer');
 assert.equal(initiative({stageProgress:64}),'develop');
 assert.equal(initiative({familiarity:1}),'develop');
 const plausible=new Set()
 for(const language of ['es','en'])for(let i=0;i<64;i++){
  for(const message of language==='es'?['Claro.','¿Qué ves?','Vaya.']:['Sure.','What do you see?','Wow.']){
   plausible.add(planImmersiveDirection({...context,seed:'sample-'+i,language,message,personality:'Quiet, observant and reserved.'}).opening)
  }
 }
 assert.deepEqual([...plausible].sort(),['action','dialogue','observation','reaction','setting','thought'])
 assert.match(immersiveDirectionInstruction({...context,message:'Tell me about this place.',language:'en'}),/Address the request/);
 assert.doesNotMatch(immersiveDirectionInstruction({...context,message:'No me sigas.'}),/abre con/);
});

test('inline asterisks and quotes survive while complete emoji sequences are removed',()=>{
 const dialogue='«Estoy aquí.» *Se sienta y dice "tranquilo".* «Te escucho.»';
 assert.equal(presentImmersiveReply(dialogue).text,dialogue);
 assert.equal(presentImmersiveReply('👍🏽 '+dialogue+' 🇨🇱 👨‍👩‍👧‍👦 1️⃣ 🏳️‍🌈').text,dialogue);
 assert.equal(presentImmersiveReply('© 2026. Hola 🙂, ¿qué tal?').text,'© 2026. Hola, ¿qué tal?');
 assert.equal(presentImmersiveReply('Hola😊Maya').text,'Hola Maya');
 assert.equal(presentImmersiveReply('*🙂*').text,'');
});

test('D/F inputs stay exact and only unchanged V/R spans survive emoji cleanup',()=>{
 const user='A photo, please.';
 const input=[{role:'user',content:user}];
 const reply='😀 *Me siento.* Estoy en el jardín. Me alegra verte.';
 const place='en el jardín',feeling='Me alegra verte';
 const d=JSON.stringify({v:2,seen:[0],ops:[]});
 const f=JSON.stringify({v:2,media:'photo',fit:'yes',scene:null,source:{turn:0,start:0,end:user.length}});
 const v=JSON.stringify({v:3,o:[[0,7,[],0,0,0,[1,reply.indexOf(place),reply.indexOf(place)+place.length]]],
  e:[1,1,1,reply.indexOf(feeling),reply.indexOf(feeling)+feeling.length,2]});
 const raw=reply+'\n<D:d>'+d+'\n<F:f>'+f+'\n<V:v>'+v;
 const parsed=splitChatAuxiliary(raw,input,'d','f','v');
 const presented=presentImmersiveAuxiliary(parsed,input);
 assert.ok(presented.learning);
 assert.equal(presented.commercial?.source.end,user.length);
 assert.equal(presented.reply,'*Me siento.* Estoy en el jardín. Me alegra verte.');
 const visual=presented.visual?.ops[0]?.source;
 assert.ok(visual);
 assert.equal(presented.reply.slice(visual.start,visual.end),place);
 const emotion=presented.relationship;
 assert.ok(emotion);
 assert.equal(presented.reply.slice(emotion.start,emotion.end),feeling);
 const overlap={...parsed,visual:{v:1,ops:[{...parsed.visual.ops[0],source:{...parsed.visual.ops[0].source,start:0}}]}};
 assert.equal(presentImmersiveAuxiliary(overlap,input).visual?.ops.length,0);
});

test('all characters have deterministic variation in ES/EN with no new opening emojis',()=>{
 const emoji=new RegExp('\\p{RGI_Emoji}','v');
 const roster=Object.keys(CHARACTER_PERSONALITIES);
 assert.equal(roster.length,72);
 for(const [characterId,key] of roster.entries())for(const language of ['es','en']){
  const split=key.indexOf('_');
  const settings={owner:'u-0',characterId,gender:key.slice(0,split),archetype:key.slice(split+1),name:'Nom',language,userGender:'female'};
  assert.equal(immersiveOpening(settings),immersiveOpening(settings));
  const alternatives=new Set(Array.from({length:16},(_,i)=>immersiveOpening({...settings,owner:'u-'+i})));
  assert.ok(alternatives.size>=2,key+' '+language);
  const imposed=/\b(?:llegaste|te vi entrar|al verte entrar|te estuve esperando|tarde otra vez|a solas|levantaste|you arrived|you came|you're early|you're late|when you enter|we're alone|waiting for you|close the door|you walk in)\b/i;
  assert.ok([...alternatives].every(line=>!emoji.test(line)&&line.trim().length>0&&!imposed.test(line)),key);
 }
});

test('the actual route sends one director hint, publishes the cleaned reply and replays it without another debit',async t=>{
 const h=await setup(t,{launch:true,bonus:10});
 await h.db.executeMultiple(readFileSync(join(root,'migrations','029_narrative_memory.sql'),'utf8'));
 await h.db.execute("UPDATE users SET language='es'");
 const request_id=randomUUID();
 const input={request_id,message:'Estamos en la biblioteca. Sorpréndeme.'};
 let calls=0,system='';
 const route=h.route({realTransport:async(_url,init)=>{
  calls++;
  const payload=JSON.parse(init.body);
  system=payload.messages[0].content;
  return Response.json({choices:[{message:{content:'<think>provider reasoning</think>«Aquí estoy.» *Se sienta.* «¿Qué leemos?» 🙂'},finish_reason:'stop'}]});
 }});
 const first=await route.post(input);
 const published=await first.json();
 assert.equal(first.status,200,JSON.stringify(published));
 assert.equal(published.response,'«Aquí estoy.» *Se sienta.* «¿Qué leemos?»');
 assert.match(system,/Si encaja, abre con/);
 assert.match(system,/Setting: "la biblioteca"/);
 const replay=await route.post(input);
 assert.deepEqual(await replay.json(),published);
 assert.equal(calls,1);
 assert.equal(await h.count('gem_transactions'),1);
 const row=(await h.db.execute({sql:'SELECT content FROM conversation_history WHERE telegram_id=? AND id=?',args:[OWNER,published.assistant_message_id]})).rows[0];
 assert.equal(row.content,published.response);
});


test('a completed emoji-only reply uses one official refund and publishes no empty chat turn',async t=>{
 const h=await setup(t,{launch:true,bonus:10});
 await h.db.executeMultiple(readFileSync(join(root,'migrations','029_narrative_memory.sql'),'utf8'));
 let calls=0;
 const route=h.route({realTransport:async()=>{
  calls++;
  return Response.json({choices:[{message:{content:'*🙂*'},finish_reason:'stop'}]});
 }});
 const request_id=randomUUID(),input={request_id,message:'Hola.'};
 const response=await route.post(input);
 assert.equal(response.status,502,JSON.stringify(await response.clone().json()));
 assert.equal(await h.count('conversation_history'),0);
 assert.equal((await h.balance()).bonus_gems,10);
 assert.equal(await h.count('gem_transactions'),2);
 const retry=await route.post(input);
 assert.equal(retry.status,409);
 assert.equal(calls,1);
 assert.equal(await h.count('gem_transactions'),2);
});