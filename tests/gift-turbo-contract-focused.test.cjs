
'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./helpers/gift-photo-durable-fixture.cjs');
const {loader}=require('./helpers/narrative-memory-harness.cjs'),pure=loader(),profiles=pure('lib/character-image-profiles.ts');
const count=(h,table)=>h.native.prepare('SELECT count(*) n FROM '+table).get().n;
const snapshot=h=>h.native.prepare('SELECT snapshot_json FROM gift_photo_operation_details').get().snapshot_json;

test('gift v2 Runware transmits admitted individual LoRA and selected outfit with original technical parameters',async t=>{
 const h=fixture(t),e=await h.actualCreate(),r=await h.worker.process(h.identity(e.event.id));assert.equal(r.kind,'ready');
 const plan=JSON.parse(snapshot(h)),profile=profiles.CHARACTER_IMAGE_PROFILES.female_model,payload=h.calls.payload;
 assert.equal(plan.generation.version,2);assert.equal(plan.generation.request.identity.characterKey,'female_model');assert.equal(payload.model,profile.model);
 assert.equal(payload.lora[0].model,profile.identity.model);assert.equal(payload.lora[0].weight,1);assert.equal(payload.lora.length,1);
 assert.equal(payload.steps,8);assert.equal(payload.CFGScale,1);assert.equal(payload.width,768);assert.equal(payload.height,1024);
 assert.match(payload.positivePrompt,/maid outfit/);assert.match(payload.positivePrompt,/long dark chestnut hair with soft waves/);assert.match(payload.positivePrompt,/wearing maid outfit/);assert.doesNotMatch(payload.positivePrompt,/Character temperament context|Identity source supplied|reference image/);assert.match(payload.positivePrompt,/Maximum content: SFW/);
 assert.equal(payload.inputs,undefined);assert.equal(payload.strength,undefined);assert.equal(payload.ipAdapters,undefined);assert.equal(payload.taskUUID,h.native.prepare('SELECT attempt_id FROM gift_photo_operation_details').get().attempt_id);
 assert.equal(h.calls.generate,1);assert.equal(count(h,'user_inventory'),0);assert.equal(count(h,'photo_access_grants'),1);
 const before=snapshot(h);h.env.IMAGE_PROVIDER='wiro';assert.equal((await h.worker.process(h.identity(e.event.id))).kind,'ready');assert.equal(snapshot(h),before);assert.equal(h.calls.generate,1);
});

test('gift v2 Wiro remains explicit reference-only backup without LoRA or automatic substitution',async t=>{
 const h=fixture(t);h.env.IMAGE_PROVIDER='wiro';const e=await h.actualCreate();assert.equal((await h.worker.process(h.identity(e.event.id))).kind,'ready');
 const p=JSON.parse(snapshot(h));assert.equal(p.providerId,'wiro');assert.equal(p.generation.request.identity.mode,'reference');assert.match(p.prompt,/Identity source supplied: original reference image/);assert.doesNotMatch(p.prompt,/LoRA/);assert.equal(h.calls.http??0,0);
});

test('gift assignment rejects foreign owner and incompatible selected clothing before consumption',async t=>{
 const h=fixture(t);await assert.rejects(h.adapter.assertGiftAssignmentReady(h.db,{userId:'other',characterId:1,outfitKey:'outfit_maid_sexy'}),/character_not_found/);
 assert.equal(count(h,'user_inventory'),1);assert.equal(h.calls.factory,0);
 h.native.exec("UPDATE gacha_outfits SET prompt_tag='nude body'");await assert.rejects(h.actualCreate(),/coverage_incompatible/);
 assert.equal(count(h,'user_inventory'),1);assert.equal(count(h,'gift_events'),0);assert.equal(h.calls.generate,0);
});

test('gift assignment fences an outfit catalog change before inventory consumption',async t=>{
 const h=fixture(t),check=await h.adapter.assertGiftAssignmentReady(h.db,{userId:'u',characterId:1,outfitKey:'outfit_maid_sexy'});
 h.native.exec("UPDATE gacha_outfits SET prompt_tag='opaque jacket and trousers'");
 await assert.rejects(check(h.db),/snapshot_changed/);assert.equal(count(h,'user_inventory'),1);assert.equal(count(h,'gift_events'),0);assert.equal(h.calls.generate,0);
});

test('historical unstarted Wiro snapshot resumes with exact original prompt and no LoRA upgrade',async t=>{
 const h=fixture(t),e=await h.create(),i=h.identity(e.event.id),prepare=h.deps.prepare;
 h.deps.prepare=async(...args)=>({...await prepare(...args),providerId:'wiro'});
 h.faults.sql=/SET provider_started_at/;await assert.rejects(h.api.processGiftPhoto(h.deps,i),/SQL fixture/);
 const before=snapshot(h);assert.equal(JSON.parse(before).generation,undefined);
 h.clock.seconds=301;h.env.IMAGE_PROVIDER='wiro';assert.equal((await h.worker.process(i)).kind,'ready');
 assert.equal(snapshot(h),before);assert.equal(h.calls.usedInput.prompt,'gift outfit portrait');assert.equal(h.calls.usedInput.identity,undefined);assert.equal(h.calls.generate,1);assert.equal(count(h,'user_inventory'),0);
});

test('historical uncertain SDXL gift cannot select Wiro or Turbo and never regenerates',async t=>{
 const h=fixture(t),e=await h.create(),i=h.identity(e.event.id),prepare=h.deps.prepare;
 h.deps.prepare=async(...args)=>({...await prepare(...args),modelId:'civitai:101055@128078'});
 h.faults.provider=true;await assert.rejects(h.api.processGiftPhoto(h.deps,i));const before=snapshot(h);
 h.clock.seconds=301;h.env.IMAGE_PROVIDER='wiro';h.faults.factoryHook=()=>assert.fail('No new admission on uncertainty');
 assert.equal((await h.worker.process(i)).kind,'uncertain');assert.equal(snapshot(h),before);assert.equal(h.calls.generate,1);assert.equal(h.calls.factory,0);assert.equal(count(h,'user_inventory'),0);
});

for(const broken of ['version','foreign_identity','extra_request_key'])test('gift v2 rejects '+broken+' before provider-start without another consumption',async t=>{
 const h=fixture(t),e=await h.create(),i=h.identity(e.event.id),prepare=h.deps.prepare,profile=profiles.CHARACTER_IMAGE_PROFILES.female_model;
 h.deps.prepare=async(...args)=>{const p=await prepare(...args);p.modelId=profile.model;p.generation={version:broken==='version'?999:2,request:{prompt:p.prompt,referenceImageUrl:p.referenceImageUrl,level:1,identity:{mode:'identity_lora',version:profile.version,characterKey:broken==='foreign_identity'?'male_actor':'female_model',referenceImageUrl:p.referenceImageUrl,profile}}};if(broken==='extra_request_key')p.generation.request.unapproved='injection';return p};
 h.faults.sql=/SET provider_started_at/;await assert.rejects(h.api.processGiftPhoto(h.deps,i),/SQL fixture/);
 const before=snapshot(h);h.clock.seconds=301;await assert.rejects(h.worker.process(i),/snapshot_changed/);
 assert.equal(snapshot(h),before);assert.equal(h.native.prepare('SELECT provider_started_at FROM gift_photo_operation_details').get().provider_started_at,null);
 assert.equal(h.calls.generate,0);assert.equal(count(h,'user_inventory'),0);assert.equal(count(h,'gift_events'),1);
});


test('gift v2 configuration revoked at committed provider-start prevents HTTP without switching provider',async t=>{
 const h=fixture(t),e=await h.actualCreate(),i=h.identity(e.event.id);
 h.faults.startCommit=async()=>{h.env.IMAGE_PROVIDER='wiro'};
 await assert.rejects(h.worker.process(i),/snapshot_changed/);
 assert.equal(h.calls.generate,0);assert.equal(h.calls.http??0,0);assert.equal(count(h,'user_inventory'),0);
 const before=snapshot(h),d=h.native.prepare('SELECT provider_started_at,review_reason FROM gift_photo_operation_details').get();
 assert.notEqual(d.provider_started_at,null);assert(d.review_reason);assert.equal(JSON.parse(before).providerId,'runware');
 const factories=h.calls.factory;h.clock.seconds=301;assert.equal((await h.worker.process(i)).kind,'uncertain');assert.equal(h.calls.factory,factories);assert.equal(snapshot(h),before);
});
