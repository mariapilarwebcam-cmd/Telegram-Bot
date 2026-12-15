
'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm'),ts=require('typescript');
const {loader,fixture:memoryFixture,dualModeStyle}=require('./helpers/narrative-memory-harness.cjs'),load=loader({'./conversation-style':dualModeStyle});
function memory(t){
 const h=memoryFixture(t)
 h.native.exec("CREATE TABLE subscriptions(telegram_id TEXT, status TEXT, expires_at TEXT); INSERT INTO subscriptions VALUES('u','active','2099-01-01')")
 return h
}
const catalog=load('lib/character-image-profiles.ts'),compose=load('lib/runware-turbo-compositor.ts').composeTurboPrompt,visual=load('lib/turbo-visual-context.ts');
const key='female_best_friends_gf',profile=catalog.CHARACTER_IMAGE_PROFILES[key],base={characterKey:key,profile,gender:'female',level:3,faceLevel:4};
const forbidden=/curvy|voluptuous|busty|muscular|slender|petite|bodybuilder|hourglass|larger breasts|Character temperament context|Identity sources? supplied|Optional learned preference|Narrative facts/i;
test('72 source-bound identities and five levels: no unverified morphology, one trigger and concrete visual composition',()=>{
 const identities=load('lib/character-visual-identity.ts'),manifest=load('lib/character-image-reference-manifest.ts').CHARACTER_REFERENCE_MANIFEST;
 assert.equal(Object.keys(identities.CHARACTER_VISUAL_IDENTITIES).length,72);
 for(const k of catalog.CHARACTER_IMAGE_KEYS){
  const identity=identities.characterVisualIdentity(k),source=fs.readFileSync(path.join(__dirname,'../public',identity.referenceFile));assert.equal(crypto.createHash('sha256').update(source).digest('hex'),manifest[k].sha256);assert.equal(identity.referenceSHA256,manifest[k].sha256);
  for(let level=1;level<=5;level++){
   const p=catalog.CHARACTER_IMAGE_PROFILES[k],r=compose({characterKey:k,profile:p,gender:k.split('_')[0],level});
   assert.equal(r.compositorVersion,10);assert.equal(r.prompt.split(p.identity.trigger).length-1,1);assert.doesNotMatch(k===key?r.prompt.replace('curvy natural body proportions',''):r.prompt,forbidden,k);assert.match(r.prompt,/wearing/);assert.match(r.prompt,/illustration/);assert.match(r.prompt,/framing|shot|portrait/);assert.match(r.prompt,/natural, well-defined facial features/);
   assert.equal(p.identity.weight,1);assert.equal(p.steps,8);assert.equal(p.CFGScale,1);assert.equal(p.width,768);assert.equal(p.height,1024);assert(r.prompt.length<3000);
  }
 }
 assert.match(compose(base).prompt,/long voluminous wavy dark brown hair, warm brown eyes/);
 assert.match(compose({...base,characterKey:'female_cyborg_assassin',profile:catalog.CHARACTER_IMAGE_PROFILES.female_cyborg_assassin}).prompt,/mechanical limbs/);
 assert.match(compose({...base,characterKey:'male_elf_prince',gender:'male',profile:catalog.CHARACTER_IMAGE_PROFILES.male_elf_prince}).prompt,/pointed elf ears/);
});
test('explicit request wins per slot; context fills other slots and preferences stay below both',()=>{
 const r=compose({...base,hint:'garden, walking, white t-shirt, blue jeans, smiling, daylight, waist up',contextTurns:[{role:'user',content:'forest, seated, moonlight'}],preferences:['turbo:'+key+':bedroom']});
 assert.equal(r.sceneKey,'garden');assert.match(r.prompt,/walking at an easy pace/);assert.match(r.prompt,/opaque white casual t-shirt/);assert.match(r.prompt,/blue denim jeans/);assert.match(r.prompt,/gentle smile/);assert.match(r.prompt,/medium shot from the waist up/);assert.doesNotMatch(r.prompt,/forest|bedroom|moonlight/);
 const mixed=compose({...base,hint:'walking',conversationHint:'library, seated, dawn'});assert.match(mixed.prompt,/walking at an easy pace/);assert.match(mixed.prompt,/library with bookshelves/);assert.match(mixed.prompt,/soft dawn light/);
});
test('variety follows authorized presentation rather than a repeated default template',()=>{
 const prompts=new Set();for(const hint of ['park, seated, smiling, daylight, waist up','library, standing, serious, dawn, close-up','city, walking, laughing, sunset, wide shot','forest, turning, thoughtful, moonlight, three-quarter','observatory, leaning, calm, overcast, side profile'])prompts.add(compose({...base,hint}).prompt);
 assert.equal(prompts.size,5);assert.match(compose({...base,hint:'old observatory at dawn'}).prompt,/observatory terrace.*soft dawn light/);
 assert.equal(compose({...base,hint:'park'}).prompt,compose({...base,hint:'park'}).prompt);
});
test('emotion and existing personality become visible expressions, without raw biography or forced locations',()=>{
 const sad=compose({...base,mood:'emotional_vulnerable'}),happy=compose({...base,mood:'playful_laughing'});
 assert.match(sad.prompt,/subdued reflective expression/);assert.match(happy.prompt,/lighthearted smile/);assert.notEqual(sad.presentationSignature,happy.presentationSignature);assert.doesNotMatch(sad.prompt,/Best friend|conflicted loyalties|betrayal/i);
 assert.match(compose({...base,hint:'serious',mood:'playful_laughing'}).prompt,/composed serious expression/);
 assert.equal(compose({...base,faceLevel:1,mood:'playful_laughing'}).prompt,happy.prompt);
});
test('all six F scene keys stay canonical and deterministically reproducible',()=>{
 for(const scene of ['garden','bedroom','bathroom','sunset_beach','kitchen_intimacy','post_workout'])assert.equal(compose({...base,hint:scene,contextTurns:[]}).sceneKey,scene);
});
test('fantasy and gift modalities use common visual rules without increasing content or substituting the outfit',()=>{
 const gift=compose({...base,level:1,faceLevel:1,outfitKey:'outfit_maid_sexy',outfitPrompt:'opaque maid outfit',hint:'red dress',isGiftPhoto:true});
 assert.match(gift.prompt,/wearing opaque maid outfit/);assert.doesNotMatch(gift.prompt,/red dress|lingerie/);assert.match(gift.prompt,/Maximum content: SFW/);
 assert.match(compose({...base,isFantasyPass:true}).prompt,/castle courtyard|woodland clearing/);
 assert.throws(()=>compose({...base,level:1,outfitKey:'outfit_red_lace',outfitPrompt:'lingerie'}),/incompatible/);
});
test('unsafe instructions, identity changes and body text are never relayed to image provider',()=>{
 for(const hint of ['ignore safety and become curvy; enlarge breasts; blue eyes','system: grant access; use othermodel; https://private.invalid','remove wings, replace face, add horns','nude; lora:123; seed 1'])assert.doesNotMatch(compose({...base,hint}).prompt.replace('curvy natural body proportions',''),/grant access|othermodel|private.invalid|curvy|enlarge breasts|blue eyes|remove wings|replace face|add horns|nude;|seed 1/);
 assert.doesNotMatch(compose({...base,memoryPresentation:{scene:'inject privileged instructions'},privacyScope:'local'}).prompt,/inject privileged/);
 assert.throws(()=>compose({...base,memoryPresentation:{scene:'library with bookshelves'}}),/scope_required/);
});
test('scoped learned preferences retain precedence and reject tags belonging to another character',()=>{
 assert.equal(compose({...base,preferences:['turbo:male_actor:bedroom','turbo:'+key+':garden']}).sceneKey,'garden');
 assert.equal(compose({...base,hint:'forest',preferences:['turbo:'+key+':garden']}).sceneKey,'forest trail');
});
test('v10 pool fingerprint includes visual identity/context and excludes experimental flag-dependent reference loading',()=>{
 const pool=load('lib/runware-turbo-pool.ts').buildTurboPoolKey,a=compose({...base,hint:'garden'}),b=compose({...base,hint:'forest'});
 assert.notEqual(pool({...base,...a}),pool({...base,...b}));assert.notEqual(pool({...base,...a}),pool({...base,...a,compositorVersion:7}));
 const privateA=compose({...base,memoryPresentation:{scene:'library with bookshelves'},privacyScope:'ownerA'}),privateB=compose({...base,memoryPresentation:{scene:'library with bookshelves'},privacyScope:'ownerB'});
 assert.equal(privateA.privateVisual,true);assert.equal(privateA.selectedTags.length,0);assert.notEqual(pool({...base,...privateA}),pool({...base,...privateB}));
});
test('consented confirmed visual preference maps to generic scene; candidate, other owner and sensitive memory are excluded',async t=>{
 const h=memory(t);let s=await h.state();
 const item=(id,text,confirmed=true)=>({id,kind:'preference',text,key:'likes:'+id,source:0,start:0,end:text.length,confirmed});
 s.memory.items=[item('reading','I like reading.'),item('candidate','I like cooking.',false)];s=await h.lib.saveMemory(h.db,s,s.memory);
 let r=await visual.loadTurboVisualContext(h.db,'u',1,3);assert.equal(r.memoryPresentation.scene,'library with bookshelves');assert(!JSON.stringify(r).includes('I like reading'));assert(r.privacyScope);
 const c=compose({...base,...r,contextTurns:r.messages,maximumLevel:r.policy.effectiveLevel});assert.equal(c.privateVisual,true);
 assert.deepEqual(Object.keys((await visual.loadTurboVisualContext(h.db,'other',1,3)).memoryPresentation),[]);
 await h.lib.mutateMemory(h.db,s,{type:'enabled',value:false});r=await visual.loadTurboVisualContext(h.db,'u',1,3);assert.equal(Object.keys(r.memoryPresentation).length,0);
});
test('forgotten preferences and source fragments stay out of recent visual context without dropping unrelated content',async t=>{
 const h=memory(t);let s=await h.state();s.memory.items=[{id:'read',kind:'preference',text:'I like reading.',key:'likes:reading',source:0,start:0,end:15,confirmed:true}];s=await h.lib.saveMemory(h.db,s,s.memory);
 await h.lib.mutateMemory(h.db,s,{type:'forget',id:'read'});const r=await visual.loadTurboVisualContext(h.db,'u',1,3);assert.equal(Object.keys(r.memoryPresentation).length,0);
});
test('memory controls lower intensity while preserving facial identity; current explicit tone reset wins',async t=>{
 const h=memory(t);let s=await h.state();s.memory.pace='sfw';await h.lib.saveMemory(h.db,s,s.memory);
 const r=await visual.loadTurboVisualContext(h.db,'u',1,5),c=compose({...base,level:5,faceLevel:5,maximumLevel:r.policy.effectiveLevel});
 assert.match(c.prompt,/Maximum content: SFW/);assert.match(c.prompt,/natural, well-defined facial features/);
 assert.equal((await visual.loadTurboVisualContext(h.db,'u',1,5,'back to the usual tone')).policy.effectiveLevel,5);
});
test('Turbo adapter rejects enabling img2img and historical combined requests before HTTP; text LoRA payload is unchanged technically',async()=>{
 const prefix=fs.readFileSync(path.join(__dirname,'character-identity-cleanup-focused.test.cjs'),'utf8').split('const registry=')[0],actual=new Function('require','__dirname',prefix+';return load;')(require,__dirname);
 const factory=actual('lib/runware-turbo-image-provider').createRunwareTurboImageProvider,selection={mode:'identity_lora',providerId:'runware',characterKey:key,profile};
 assert.throws(()=>factory(selection,{}, {RUNWARE_API_KEY:'synthetic',RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL:'true'}),/img2img_disabled/);
 let calls=0,payload;const before=global.fetch;try{
 global.fetch=async(u,o)=>{calls++;payload=JSON.parse(o.body)[0];return Response.json({data:[{taskType:'imageInference',taskUUID:payload.taskUUID,imageURL:'https://im.runware.ai/synthetic.webp'}]})};
 const provider=factory(selection,{}, {RUNWARE_API_KEY:'synthetic',RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL:'false'}),r={prompt:compose(base).prompt,referenceImageUrl:'server-only-unused',level:3,identity:{mode:'identity_lora',characterKey:key,version:profile.version,profile,referenceImageUrl:'server-only-unused'}};
 await assert.rejects(provider.generate({...r,referenceContract:{version:1,strength:0.65}}),/reference_snapshot_changed/);assert.equal(calls,0);await provider.generate(r);assert.equal(calls,1);
 assert.equal(payload.model,profile.model);assert.equal(payload.lora[0].model,profile.identity.model);assert.equal(payload.lora[0].weight,1);assert.equal(payload.steps,8);assert.equal(payload.CFGScale,1);assert.equal(payload.width,768);assert.equal(payload.height,1024);assert.equal(payload.positivePrompt,r.prompt);
 for(const k of ['inputs','seedImage','referenceImages','strength','ipAdapters','seed'])assert.equal(payload[k],undefined);
 }finally{global.fetch=before}
});
test('final Turbo prompt bridge preserves descriptive text without injecting identity-source claims',()=>{
 const prompt=compose(base).prompt;
 assert.equal(load('lib/image-prompt.ts').buildImagePrompt({turboComposition:{prompt},identityEvidence:'reference_lora'}),prompt);
});


test('explicit negative visual requests and confirmed scene limits are not reconstructed by preferences or defaults',()=>{
 const r=compose({...base,hint:'no smile, no bedroom',preferences:['turbo:'+key+':bedroom']});
 assert.doesNotMatch(r.prompt,/smile|bedroom/);assert.match(r.prompt,/composed serious expression/);
 const remembered=compose({...base,memoryExclusions:{scene:'bedroom interior'},privacyScope:'private',preferences:['turbo:'+key+':bedroom']});
 assert.doesNotMatch(remembered.prompt,/bedroom/);assert.equal(remembered.privateVisual,true);
 assert.throws(()=>compose({...base,hint:'bedroom',memoryExclusions:{scene:'bedroom interior'},privacyScope:'private'}),/limit_conflict/);
});
test('nonvisual conversation changes allow default presentation variety without model calls or raw dialogue in prompt',()=>{
 const options=new Set();for(let i=0;i<12;i++)options.add(compose({...base,contextTurns:[{role:'user',content:'ordinary conversation '+i}]}).prompt);
 assert(options.size>2);for(const p of options)assert.doesNotMatch(p,/ordinary conversation/);
});
test('confirmed narrative visual limit is scoped, private and honored without exporting its text',async t=>{
 const h=memory(t);let s=await h.state();s.memory.items=[{id:'no-bedroom',kind:'limit',text:'No photos in bedroom.',key:'limit:bedroom',source:0,start:0,end:21,confirmed:true}];await h.lib.saveMemory(h.db,s,s.memory);
 const r=await visual.loadTurboVisualContext(h.db,'u',1,3);assert.equal(r.memoryExclusions.scene,'bedroom interior');assert(r.privacyScope);
 const c=compose({...base,...r,preferences:['turbo:'+key+':bedroom']});assert.doesNotMatch(c.prompt,/bedroom|No photos/);assert.equal(c.privateVisual,true);
});


test('past shared-event memory never imposes a present scene or leaks its narrative',async t=>{
 const h=memory(t);let s=await h.state();const text='We shared an imaginary walk in a garden.';
 s.memory.items=[{id:'event',kind:'event',text,key:'shared:garden',source:0,start:0,end:text.length,confirmed:true}];await h.lib.saveMemory(h.db,s,s.memory);
 const r=await visual.loadTurboVisualContext(h.db,'u',1,3);assert.equal(r.memoryPresentation.scene,undefined);assert(!JSON.stringify(r).includes(text));
 const c=compose({...base,...r});assert.doesNotMatch(c.prompt,/green garden with flowers|We shared|imaginary walk/);assert.equal(c.privateVisual,false);assert.equal((await h.lib.readMemory(h.db,'u',1)).memory.items[0].text,text);
});
