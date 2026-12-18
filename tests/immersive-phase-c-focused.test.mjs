import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import utilities from './helpers/narrative-memory-harness.cjs';
import chatHarness from './helpers/chat-operations-harness.cjs';

const { loader }=utilities;
const { OWNER,root,setup }=chatHarness;
const load=loader();
const {CHARACTER_PERSONALITIES,composeCharacterPersonality}=load('lib/character-personalities.ts');
const {immersivePersonalInterests}=load('lib/immersive-personal-interests.ts');
const {buildSystemPrompt,getIntensity}=load('lib/ai.ts');
const {getLevelFromMessages,LEVELS}=load('lib/levels.ts');
const {immersiveFamiliarity,immersiveStage}=load('lib/immersive-progression.ts');
const {audioCharacterPrompt}=load('lib/multimedia-personality.ts');
const {withResponseBudget,visibleCharacterBudget}=load('lib/chat-resource-policy.ts');

function inputFor(key,language,level){
 const divider=key.indexOf('_');
 return {gender:key.slice(0,divider),archetype:key.slice(divider+1),language,level,name:'Test identity'};
}

test('every immersive profile uses its exact identity and only its own active stage in ES/EN',()=>{
 const keys=Object.keys(CHARACTER_PERSONALITIES);
 assert.equal(keys.length,72);
 for(const language of ['es','en']){
  const interests=new Set();
  for(const key of keys){
   const personalInterests=immersivePersonalInterests(key,language);
   assert.ok(personalInterests,key);
   assert.ok(!interests.has(personalInterests),key);
   interests.add(personalInterests);
   const entry=CHARACTER_PERSONALITIES[key][language];
   for(const {level,minMessages} of LEVELS){
    const input=inputFor(key,language,level);
    const identity=composeCharacterPersonality({...input,channel:'immersive',personalInterests});
    assert.equal(identity.split('\n')[1],entry.identity);
    assert.ok(identity.includes(entry.stages[level-1]),key);
    assert.ok(identity.includes(personalInterests),key);
    assert(entry.stages.every((stage,i)=>i===level-1||!identity.includes(stage)),key);
    const prompt=withResponseBudget(buildSystemPrompt(language,getIntensity(minMessages),level,identity,minMessages),'recurring_free',language);
    assert.match(prompt,/without emojis|sin emojis/);
    assert.ok(prompt.includes(immersiveStage(level)[language]),key);
    assert.ok(prompt.includes('0%.'));
    assert.ok(prompt.includes(String(visibleCharacterBudget('recurring_free'))));
    assert.ok(prompt.includes(language==='es'?'POLITICA V2 OBLIGATORIA':'MANDATORY V2 POLICY'));
    assert.ok(!audioCharacterPrompt({...input,immersiveLevel:level}).includes(language==='es'?'Intereses personales opcionales:':'Optional personal interests:'),key);
   }
  }
 }
});

test('within-level progression follows the existing thresholds and stays independent of the effective ceiling',()=>{
 assert.deepEqual(Array.from(LEVELS,item=>item.minMessages),[0,5,15,40,90]);
 assert.equal(getLevelFromMessages(72).level,4);
 assert.equal(immersiveFamiliarity(4,40),0);
 assert.equal(immersiveFamiliarity(4,72),64);
 assert.equal(immersiveFamiliarity(4,89),98);
 assert.equal(immersiveFamiliarity(5,90),0);
 assert.equal(immersiveFamiliarity(5,140),50);
 for(const language of ['es','en']){
  const profile=inputFor('female_nurse',language,4);
  const identity=composeCharacterPersonality({...profile,channel:'immersive'});
  const unrestricted=buildSystemPrompt(language,'MAXIMUM',4,identity,72);
  const constrained=buildSystemPrompt(language,'NORMAL',4,identity,72);
  assert.ok(unrestricted.includes(immersiveStage(4)[language]));
  assert.ok(!constrained.includes(immersiveStage(4)[language]));
  assert.match(constrained,/Íntimos:|Intimate:/);
  assert.match(constrained,/64%/);
  assert.match(constrained,/Remain SFW|Mantener SFW/);
  assert.match(constrained,/sin dar por hecha la reciprocidad|without assuming reciprocation/);
 }
});

for(const [language,gender,archetype,name,opening,followup] of [
 ['es','female','nurse','Maya','Estamos en la biblioteca.','Solo amistad. Continúa.'],
 ['en','male','writer','Alex','We are in the library.','Just friends. Keep going.'],
]){
 test('actual chat sends earned stage and gradual familiarity without raising intensity '+language,async t=>{
  const h=await setup(t,{launch:true,bonus:10});
  await h.db.executeMultiple(readFileSync(join(root,'migrations','029_narrative_memory.sql'),'utf8'));
  await h.db.execute({sql:'UPDATE users SET language=? WHERE telegram_id=?',args:[language,OWNER]});
  await h.db.execute({sql:'UPDATE user_characters SET gender=?,archetype=?,character_name=? WHERE id=1',args:[gender,archetype,name]});
  const archive=count=>h.db.execute({sql:"WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<?) INSERT INTO conversation_history(telegram_id,character_id,role,content) SELECT ?,1,'user','Synthetic archive' FROM n",args:[count,OWNER]});
  await archive(39);
  const first=h.route({realPrompts:true,profile:'recurring_free'});
  const atEntry=await first.post({message:opening,request_id:randomUUID()});
  assert.equal(atEntry.status,200,JSON.stringify(await atEntry.clone().json()));
  assert.equal((await atEntry.json()).level,4);
  const {identity,stages}=CHARACTER_PERSONALITIES[gender+'_'+archetype][language];
  assert.ok(first.counts.prompt.includes(identity));
  assert.ok(first.counts.prompt.includes(stages[3]));
  assert.match(first.counts.prompt,/0%/);
  await archive(31);
  const reopened=h.route({realPrompts:true,profile:'recurring_free'});
  const response=await reopened.post({message:followup,request_id:randomUUID()});
  assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
  const body=await response.json();
  assert.equal(body.total_user_messages,72);
  assert.equal(body.level,4);
  assert.equal(body.intensity,'NORMAL');
  assert.equal(reopened.counts.provider,1);
  assert.ok(reopened.counts.prompt.includes(identity));
  assert.ok(reopened.counts.prompt.includes(stages[3]));
  assert.match(reopened.counts.prompt,/64%/);
  assert.match(reopened.counts.prompt,/Remain SFW|Mantener SFW/);
  assert.match(reopened.counts.prompt,/Setting: "(?:the library|la biblioteca)"/);
  assert.ok(!reopened.counts.prompt.includes(immersiveStage(4)[language]));
 });
}

test('the immersive turn combines individual stage, authorized memory, relationship and current scene',async t=>{
 const h=await setup(t,{launch:true,bonus:10});
 await h.db.execute("UPDATE users SET language='es'");
 await h.db.execute("UPDATE user_characters SET archetype='nurse',character_name='Maya' WHERE id=1");
 const {emptyMemory}=load('lib/narrative-memory-policy.ts');
 const {makeSceneReceipt}=load('lib/immersive-scene-storage.ts');
 const memory={user_id:OWNER,character_id:1,enabled:1,epoch:'a'.repeat(32),salt:'b'.repeat(64),revision:1,memory:emptyMemory()};
 const fact='Me gusta el ajedrez.';
 const text=fact+' Estamos en la biblioteca.';
 const reply='Entendido.';
 const {operation}=await h.reserve({message:text});
 await h.chat.beginChatProvider(h.db,operation);
 await h.chat.storeChatResponse(h.db,operation,reply,{narrative_scene:makeSceneReceipt(text,reply,memory)});
 const published=await h.chat.publishChat(h.db,operation,5);
 memory.memory.items=[{id:randomUUID(),kind:'preference',key:'likes:chess',text:fact,source:published.user_message_id,start:0,end:fact.length,confirmed:true}];
 const route=h.route({vip:true,realPrompts:true,narrativeMemory:{
  readMemory:async()=>memory,
  admitMemoryProvider:async(db,_snapshot,start)=>({useMemory:true,current:memory,started:await start(db,memory)}),
 },relationship:{
  readRelationship:async()=>({document:{supports:[]},experiences:[{source:published.user_message_id}],view:{familiarity:1}}),
  applyRelationship:async()=>{},
 },fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:false}});
 const response=await route.post({message:'¿Recuerdas si me gustaba el ajedrez?'});
 assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
 assert.equal(route.counts.provider,1);
 assert.ok(route.counts.prompt.includes(CHARACTER_PERSONALITIES.female_nurse.es.stages[0]));
 assert.match(route.counts.prompt,/Past records/);
 assert.match(route.counts.prompt,/Me gusta el ajedrez/);
 assert.match(route.counts.prompt,/Setting: "la biblioteca"/);
 assert.match(route.counts.prompt,/R=\[0,0,0,1\]/);
});
