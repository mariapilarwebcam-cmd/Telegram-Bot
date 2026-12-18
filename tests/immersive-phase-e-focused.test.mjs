import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import libraries from './helpers/narrative-memory-harness.cjs';
import harness from './helpers/chat-operations-harness.cjs';

const {loader}=libraries;
const {OWNER,root,setup}=harness;
const load=loader();
const {selectNarrativeLength,visibleCharacterBudget,completionBudget,withResponseBudget}=load('lib/chat-resource-policy.ts');
const {presentImmersiveReply}=load('lib/dialogue-format.ts');
const {buildSystemPrompt}=load('lib/ai.ts');
const {visualProtocol,visualInstruction}=load('lib/visual-context-protocol.ts');
const plain={D:false,F:false,V:false};
const full={D:true,F:true,V:true,R:true};
const profiles={recurring_free:220,new_free:300,occasional:400,habitual:500,vip:650};

test('chooses reaction, ordinary dialogue and scene development based on intent, director and current scene',()=>{
 const choose=(message,extra={})=>selectNarrativeLength({message,establishedScene:false,changedScene:false,...extra});
 for(const text of ['Sí.','Gracias.','Sure.','Thanks.','En una frase, describe la escena.','Keep it brief.']){
  assert.equal(choose(text,{establishedScene:true,initiative:'develop'}),'brief',text);
 }
 assert.equal(choose('No sigas.',{initiative:'respect'}),'brief');
 assert.equal(choose('¿Te acuerdas del atlas?',{recall:true,establishedScene:true,initiative:'develop'}),'standard');
 assert.equal(choose('What book would you choose?'),'standard');
 assert.equal(choose('Continúa la historia.'),'scene');
 assert.equal(choose('Continúa la escena en la biblioteca.'),'scene');
 assert.equal(choose('We walk into the park.',{changedScene:true}),'scene');
 assert.equal(choose('*Abro el atlas y lo pongo sobre la mesa.*',{establishedScene:true}),'scene');
 assert.equal(choose('Go ahead.',{establishedScene:true,initiative:'develop'}),'scene');
});

test('visible ceilings and max_tokens are independent of content level and reserve each active appendix',()=>{
 for(const [profile,maximum] of Object.entries(profiles)){
  assert.equal(visibleCharacterBudget(profile,'scene'),maximum);
  assert.ok(visibleCharacterBudget(profile,'brief')<visibleCharacterBudget(profile,'standard'));
  assert.ok(visibleCharacterBudget(profile,'standard')<maximum);
  for(const length of ['brief','standard','scene']){
   const dialogue=completionBudget(profile,plain,length);
   assert.equal(completionBudget(profile,{...plain,D:true},length)-dialogue,96);
   assert.equal(completionBudget(profile,{...plain,F:true},length)-dialogue,96);
   assert.equal(completionBudget(profile,{...plain,V:true},length)-dialogue,320);
   assert.equal(completionBudget(profile,{...plain,R:true},length),dialogue);
   assert.equal(completionBudget(profile,full,length)-dialogue,560);
   for(const intensity of ['NORMAL','ULTRA']){
    const prompt=withResponseBudget(buildSystemPrompt('en',intensity,5,'Character',115),profile,'en',length);
    assert.match(prompt,new RegExp('Maximum '+visibleCharacterBudget(profile,length)+' visible characters, no minimum'));
    assert.equal((prompt.match(/Maximum \d+/g)??[]).length,1);
    assert.match(prompt,intensity==='NORMAL'?/Remain SFW/:/Romantic non-explicit sensuality/);
   }
  }
 }
});

test('short replies need no punctuation and interrupted prose ends at a complete beat without cutting actions',()=>{
 assert.equal(presentImmersiveReply('Sí',100).text,'Sí');
 assert.equal(presentImmersiveReply('Yes',100).text,'Yes');
 assert.equal(presentImmersiveReply('Vale. *Empieza a buscar el atlas antiguo*',14).text,'Vale.');
 assert.equal(presentImmersiveReply('Vale. *Empieza a buscar',100,true).text,'Vale.');
 assert.equal(presentImmersiveReply('«De acuerdo.» *Asiente.* Y luego salimos',100,true).text,'«De acuerdo.» *Asiente.*');
 assert.equal(presentImmersiveReply('*Empieza a buscar',100,true).text,'');
 assert.equal(presentImmersiveReply('Sí. Ahora te explico qué ocurrió',10).text,'Sí.');
 assert.equal(presentImmersiveReply('A𐐀. Long phrase.',3).text,'A𐐀.');
});

test('one provider result keeps complete D and F alongside a truncated V and never displays markup',async()=>{
 const user='A photo, please.';
 const d=JSON.stringify({v:2,seen:[0],ops:[]});
 const f=JSON.stringify({v:2,fit:'yes',media:'photo',scene:null,source:{turn:0,start:0,end:user.length}});
 let calls=0,payload;
 const api=loader({fetch:async(_url,request)=>{
  calls++;
  payload=JSON.parse(request.body);
  return Response.json({choices:[{finish_reason:'length',message:{content:'Of course.\n<D:d>'+d+'\n<F:f>'+f+'\n<V:v>{"v":3,"o":[],"e":['}}]});
 }})('lib/ai.ts');
 const budget=completionBudget('occasional',full,'brief');
 const result=await api.generateCommercialChatResponse([{role:'user',content:user}],'system','NORMAL','d','f','v',{profile:'occasional',maxTokens:budget,maxVisibleChars:100});
 assert.equal(calls,1);
 assert.equal(payload.max_tokens,budget);
 assert.equal(result.reply,'Of course.');
 assert.ok(result.learning);
 assert.equal(result.commercial?.fit,'yes');
 assert.equal(result.visual,undefined);
 assert.equal(result.relationship,undefined);
});

test('recorte preserves the photo refusal and drops V/R evidence beyond the published reply',async()=>{
 const user='A photo, please.',first='Estoy en el jardín.',rest=' No voy a enviar fotos. Me alegra verte.';
 const reply=first+rest;
 const garden=reply.indexOf('el jardín'),emotion=reply.indexOf('Me alegra verte');
 const v=JSON.stringify({v:3,o:[[0,7,[],0,0,0,[1,garden,garden+'el jardín'.length]]],e:[1,1,1,emotion,reply.length-1,2]});
 const api=loader({fetch:async()=>Response.json({choices:[{finish_reason:'stop',message:{content:reply+'<V:v>'+v}}]})})('lib/ai.ts');
 const result=await api.generateCommercialChatResponse([{role:'user',content:user}],'system','NORMAL',undefined,undefined,'v',{profile:'vip',maxTokens:700,maxVisibleChars:first.length});
 assert.equal(result.reply,first);
 assert.ok(result.photoDeclinedInFullReply);
 const span=result.visual?.ops[0]?.source;
 assert.ok(span);
 assert.equal(result.reply.slice(span.start,span.end),'el jardín');
 assert.equal(result.relationship,undefined);
});

test('stable persona and visual dictionary stay ahead of progress, length and volatile appendix data',()=>{
 const prompt=(count,length,nonce)=>withResponseBudget(buildSystemPrompt('en','MAXIMUM',4,'Maya',count,visualProtocol),'vip','en',length)+visualInstruction(nonce,{},false);
 const first=prompt(41,'brief','first'),second=prompt(72,'scene','second');
 assert.equal(first.split('Stage progress:')[0],second.split('Stage progress:')[0]);
 assert.match(first,/Stage progress: 2%/);
 assert.match(second,/Stage progress: 64%/);
 assert.equal((first.match(/Dictionary:/g)??[]).length,1);
 assert.match(second,/<V:second>/);
 assert.doesNotMatch(first.split('Stage progress:')[0],/<V:/);
});

test('actual route sends the brief budget once, publishes two letters and records the maximum separately',async t=>{
 const h=await setup(t,{launch:true,bonus:10});
 await h.db.executeMultiple(readFileSync(join(root,'migrations','029_narrative_memory.sql'),'utf8'));
 await h.db.execute("UPDATE users SET language='es'");
 let calls=0,payload;
 const route=h.route({profile:'recurring_free',fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:false},realTransport:async(_url,request)=>{
  calls++;
  payload=JSON.parse(request.body);
  return Response.json({choices:[{finish_reason:'stop',message:{content:'Sí'}}],usage:{completion_tokens:1}});
 }});
 const request_id=randomUUID(),input={request_id,message:'Claro.'};
 const response=await route.post(input);
 const body=await response.json();
 assert.equal(response.status,200,JSON.stringify(body));
 assert.equal(body.response,'Sí');
 assert.equal(payload.max_tokens,completionBudget('recurring_free',plain,'brief'));
 assert.match(payload.messages[0].content,/Máximo 100 caracteres visibles, sin mínimo/);
 assert.equal((await route.post(input)).status,200);
 assert.equal(calls,1);
 const {metadata_json}= (await h.db.execute({sql:'SELECT metadata_json FROM chat_operations WHERE user_id=? AND request_id=?',args:[OWNER,request_id]})).rows[0];
 const usage=JSON.parse(metadata_json).text_usage;
 assert.equal(usage.max_visible_chars,100);
 assert.equal(usage.max_output_tokens,payload.max_tokens);
 assert.equal(usage.output_tokens,1);
});
