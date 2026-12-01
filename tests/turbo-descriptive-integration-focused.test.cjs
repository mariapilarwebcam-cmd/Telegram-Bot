
'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {fixture}=require('./helpers/image-operation-adapter-fixture.cjs'),{loader}=require('./helpers/narrative-memory-harness.cjs'),load=loader();
function install(h){if(!h.native.prepare("SELECT name FROM sqlite_schema WHERE name='narrative_memories'").get()){if(!h.native.prepare("SELECT name FROM sqlite_schema WHERE name='chat_operations'").get())h.native.exec(fs.readFileSync('migrations/018_chat_operations.sql','utf8'));h.native.exec(fs.readFileSync('migrations/029_narrative_memory.sql','utf8'))}}
function message(h,text){h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'user',?)").run(text)}
test('normal durable Turbo snapshots current descriptive context and replay never recomposes it',async t=>{
 const h=fixture(t,{identityLora:true});install(h);require('./helpers/current-visual-contract.cjs').seedSemantic(h,{scene:{base:'garden'},pose:{base:'walking naturally'},clothing:{base:'casual top and denim jeans',mod:['white']}},'garden, walking naturally, white casual top and denim jeans');
 const input=h.input(),r=await h.api.dispatchProtectedImage(input);assert.equal(r.status,200,JSON.stringify(h.diagnostic()));
 const prompt=h.calls.usedInput.prompt;assert.match(prompt,/green garden with flowers/);assert.match(prompt,/walking naturally/);assert.match(prompt,/white opaque casual top and denim jeans/);assert.doesNotMatch(prompt,/Character temperament context|reference image|Narrative facts/);
 const old=h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json;message(h,'bedroom, seated');await h.api.dispatchProtectedImage(input);assert.equal(h.calls.generate,1);assert.equal(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json,old);
});
test('consented memory-derived photo remains private with no private text in prompt or commercial tags',async t=>{
 const h=fixture(t,{identityLora:true});install(h);const memory=load('lib/narrative-memory.ts');let s=await memory.createMemory(h.db,'u',1);s=await memory.mutateMemory(h.db,s,{type:'enabled',value:true});
 s.memory.items=[{id:'reading',kind:'preference',text:'I like reading.',key:'likes:reading',source:0,start:0,end:15,confirmed:true}];await memory.saveMemory(h.db,s,s.memory);
 const r=await h.api.dispatchProtectedImage(h.input());assert.equal(r.status,200,JSON.stringify(h.diagnostic()));assert.match(h.calls.usedInput.prompt,/library with bookshelves/);assert.doesNotMatch(h.calls.usedInput.prompt,/I like|reading|Narrative facts/);
 const asset=h.native.prepare('SELECT category,metadata_json FROM photo_assets ORDER BY rowid DESC LIMIT 1').get();assert.equal(asset.category,'private');
 const plan=JSON.parse(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json).terms.plan;assert.equal(plan.privateVisual,true);
});
test('explicit request overrides a remembered visual preference without changing stored narrative memory',async t=>{
 const h=fixture(t,{identityLora:true});install(h);const memory=load('lib/narrative-memory.ts');let s=await memory.createMemory(h.db,'u',1);s=await memory.mutateMemory(h.db,s,{type:'enabled',value:true});
 s.memory.items=[{id:'reading',kind:'preference',text:'I like reading.',key:'likes:reading',source:0,start:0,end:15,confirmed:true}];s=await memory.saveMemory(h.db,s,s.memory);
 const r=await h.api.dispatchProtectedImage(h.input({userHint:'forest, standing'}));assert.equal(r.status,200,JSON.stringify(h.diagnostic()));assert.match(h.calls.usedInput.prompt,/forest trail/);assert.doesNotMatch(h.calls.usedInput.prompt,/library/);assert.equal((await memory.readMemory(h.db,'u',1)).memory_json,s.memory_json);
});
test('approved historical artifact snapshot is delivered unchanged while new selection is unavailable',async t=>{
 const h=fixture(t,{identityLora:true});install(h);h.controls.downloadError='runware_download_tls';
 const i=h.input();const first=await h.api.dispatchProtectedImage(i);assert.notEqual(first.status,200);const before=h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json;
 h.env.COMMERCIAL_PHOTOS_ENABLED='false';h.controls.factoryHook=()=>assert.fail('No fresh admission allowed');
 const reply=await h.api.reconcileProtectedImage(i);assert.notEqual(reply.status,200);assert.equal(h.calls.generate,1);assert.equal(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json,before);
});


test('F accepted generation consumes only authorized conversational scene, never independent narrative preferences',async t=>{
 const h=fixture(t,{identityLora:true,f:true});install(h);h.native.exec(fs.readFileSync('migrations/030_commercial_context.sql','utf8'));
 for(let n=0;n<90;n++)message(h,'synthetic');
 const memory=load('lib/narrative-memory.ts');let s=await memory.createMemory(h.db,'u',1);s=await memory.mutateMemory(h.db,s,{type:'enabled',value:true});
 s.memory.items=[{id:'reading',kind:'preference',text:'I like reading.',key:'likes:reading',source:0,start:0,end:15,confirmed:true}];await memory.saveMemory(h.db,s,s.memory);
 const c={...h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()},messageId=Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'assistant','reply')").run().lastInsertRowid);
 const prepared=await h.opportunities.prepareCommercialOpportunity(h.db,{userId:'u',character:c,level:5,presentationLevel:1,faceLevel:5,f:true,signal:{v:1,fit:'yes',scene:'garden',source:{turn:0,start:0,end:6}},messageId,sequence:90,text:'quiero foto en jardin',contextText:'jardin',eligible:true,lang:'es',privateReady:true});
 assert.equal(prepared.opportunity?.mode,'generate',JSON.stringify(prepared));
 const expected=JSON.parse(prepared.opportunity.context_json).poolKey;
 const r=await h.api.dispatchProtectedImage(h.input({body:{photo_protocol:1,is_direct_request:false,commercial_opportunity_id:prepared.opportunity.id}}));
 assert.equal(r.status,200,JSON.stringify(h.diagnostic()));const plan=JSON.parse(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json).terms.plan;
 assert.match(plan.prompt,/green garden with flowers/);assert.doesNotMatch(plan.prompt,/library|reading|I like/);assert.equal(plan.poolKey,expected);assert.equal(plan.privateVisual,false);
});
