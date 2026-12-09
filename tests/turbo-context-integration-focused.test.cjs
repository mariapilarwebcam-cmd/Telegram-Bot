const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{test}=require('node:test');
const {fixture}=require('./helpers/image-operation-adapter-fixture.cjs');
function seedTags(h){h.native.exec("CREATE TABLE IF NOT EXISTS user_tag_scores(user_id TEXT,tag TEXT,score INTEGER);INSERT INTO user_tag_scores VALUES('u','turbo:female_model:garden',10),('other','turbo:female_model:bedroom',100),('u','turbo:male_actor:bedroom',100),('u','turbo:femaleXmodel:bedroom',100)")}
function input(h,hint=''){if(!h.native.prepare('SELECT COUNT(*) n FROM conversation_history').get().n)h.native.exec("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'user','amor, abrazo')");return h.input({userHint:hint,recent:['forged client history']})}
test('durable Turbo uses scoped preferences and mood with no commercial epoch, and snapshots the effective source',async t=>{
 const h=fixture(t,{identityLora:true});seedTags(h);
 for(const name of ['commercial_epoch','commercial_events','commercial_preferences','commercial_event_receipts'])h.native.exec('ALTER TABLE '+name+' RENAME TO archived_'+name);
 const i=input(h),r=await h.api.dispatchProtectedImage(i);
 assert.equal(r.status,200,JSON.stringify(h.diagnostic()));assert.match(h.calls.usedInput.prompt,/green garden with flowers/);assert.match(h.calls.usedInput.prompt,/natural, well-defined facial features/);assert.doesNotMatch(h.calls.usedInput.prompt,/face completely hidden|no visible facial features/);assert.doesNotMatch(h.calls.usedInput.prompt,/bedroom/);assert.match(h.calls.usedInput.prompt,/syntheticchar/);assert.doesNotMatch(h.calls.usedInput.prompt,/Identity source supplied/);assert.doesNotMatch(h.calls.usedInput.prompt,/reference image/);
 const before=h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json;
 h.native.exec("UPDATE user_tag_scores SET tag='turbo:female_model:beach' WHERE user_id='u'");
 await h.api.dispatchProtectedImage(i);assert.equal(h.calls.generate,1);assert.equal(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json,before);
});
test('durable commercial epoch excludes learned history; explicit request takes priority over mood',async t=>{
 const h=fixture(t,{identityLora:true});seedTags(h);const r=await h.api.dispatchProtectedImage(input(h,'forest, standing'));
 assert.equal(r.status,200,JSON.stringify(h.diagnostic()));assert.match(h.calls.usedInput.prompt,/forest/);assert.doesNotMatch(h.calls.usedInput.prompt,/Optional learned preference|Contextual mood|garden|bedroom/);
});
const prefix=fs.readFileSync(path.join(__dirname,'character-identity-cleanup-focused.test.cjs'),'utf8').split('const registry=')[0];
const load=new Function('require','__dirname',prefix+';return load;')(require,__dirname);
const registry=load('lib/character-image-profiles'),image=load('lib/image-prompt'),compose=load('lib/runware-turbo-compositor').composeTurboPrompt;
test('Turbo payload is descriptive text plus LoRA and enabling combined contract is denied',async()=>{
 const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key],original=global.fetch;
 try{for(const combined of [false,true]){
  let payload;global.fetch=async(u,o)=>{payload=JSON.parse(o.body)[0];return Response.json({data:[{taskType:'imageInference',taskUUID:payload.taskUUID,imageURL:'https://im.runware.ai/synthetic.webp'}]})};
  const env={RUNWARE_API_KEY:'test-placeholder',...(combined?{RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL:'true',RUNWARE_TURBO_IMG2IMG_PILOT:key}:{})};
  if(combined){assert.throws(()=>load('lib/runware-turbo-image-provider').createRunwareTurboImageProvider({mode:'identity_lora',providerId:'runware',characterKey:key,profile},{},env),/img2img_disabled/);continue}
  const provider=load('lib/runware-turbo-image-provider').createRunwareTurboImageProvider({mode:'identity_lora',providerId:'runware',characterKey:key,profile},{},env);
  const composition=compose({characterKey:key,profile,gender:'female',level:3,mood:'emotional_vulnerable'});
  const prompt=image.buildImagePrompt({character:{gender:'female',archetype:'best_friends_gf'},level:3,faceVisibility:'partial',userHint:'',isGiftPhoto:false,isFantasyPass:false,outfitPrompt:'',userTopTagsPrompt:'',mood:'',identityLora:true,identityEvidence:provider.referenceContract?'reference_lora':'lora',turboComposition:composition});
  await provider.generate({prompt,level:3,referenceImageUrl:'server-reference',referenceContract:provider.referenceContract,identity:{mode:'identity_lora',characterKey:key,version:profile.version,profile,referenceImageUrl:'server-reference'}});
  assert.equal(!!payload.inputs?.seedImage,combined);assert.equal(payload.lora[0].weight,1);assert.match(payload.positivePrompt,/long voluminous wavy dark brown hair/);
  if(combined){assert.match(payload.positivePrompt,/Identity sources supplied: original reference image and individual identity LoRA/);assert.equal(payload.strength,0.65)}
  else assert.doesNotMatch(payload.positivePrompt,/reference image/);
 }}finally{global.fetch=original}
});
test('emotion changes visual fields and explicit expression overrides inferred emotion',()=>{
 const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key],base={characterKey:key,profile,gender:'female',level:3},pool=load('lib/runware-turbo-pool').buildTurboPoolKey;
 const a=compose(base),b=compose({...base,mood:'emotional_vulnerable'});assert.match(b.prompt,/subdued reflective expression/);assert.notEqual(pool({...base,...a}),pool({...base,...b}));
 assert.doesNotMatch(compose({...base,mood:'emotional_vulnerable',hint:'forest, serious'}).prompt,/subdued reflective expression/);
});

test('retired SDXL is denied and Wiro reference-only declarations agree with effective parameters',async()=>{
 const prompt=image.buildImagePrompt({character:{gender:'female',archetype:'best_friends_gf'},level:3,faceVisibility:'partial',userHint:'garden',isGiftPhoto:false,isFantasyPass:false,outfitPrompt:'',userTopTagsPrompt:'',mood:'',identityLora:false,identityEvidence:'reference'});
 assert.throws(()=>load('lib/runware').createRunwareClient({}, {RUNWARE_API_KEY:'test',RUNWARE_MODEL:'civitai:101055@128078'}),/sdxl_retired/);
 let params;const exports={},ts=require('typescript'),sdk={WiroClient:class{async runModel(m,p){params=p;return {result:true,socketaccesstoken:'synthetic'}}async waitForTask(){return {tasklist:[{pexit:'0',outputs:[{url:'https://output.invalid/synthetic.webp'}]}]}}}};
 const js=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/wiro.ts'),'utf8'),{compilerOptions:{module:1,target:7}}).outputText;
 new Function('exports','require','process',js)(exports,r=>r==='@wiro-ai/wiro-mcp/client'?sdk:r.startsWith('@/')?load(r.slice(2)):require(r),{env:{WIRO_API_KEY:'test'}});
 await exports.generateWiroImage(prompt,'https://assets.invalid/female_best_friends_gf.jpg',3);
 assert.equal(params.inputImage,'https://assets.invalid/female_best_friends_gf.jpg');assert.equal(params.lora,undefined);assert.match(params.prompt,/Identity source supplied: original reference image/);assert.doesNotMatch(params.prompt,/LoRA/);
});
