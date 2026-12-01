const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm'),Module=require('node:module'),{test}=require('node:test'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),cache=new Map();
function load(id){if(cache.has(id))return cache.get(id).exports;const m={exports:{}};cache.set(id,m);const f=path.join(root,id+'.ts'),req=r=>r.startsWith('@/')?load(r.slice(2)):r.startsWith('.')?load(path.posix.normalize(path.posix.join(path.posix.dirname(id),r))):require(r);new vm.Script(Module.wrap(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:1,target:7}}).outputText)).runInThisContext()(m.exports,req,m,f,path.dirname(f));return m.exports}
const registry=load('lib/character-image-profiles'),compose=load('lib/runware-turbo-compositor').composeTurboPrompt,pool=load('lib/runware-turbo-pool').buildTurboPoolKey,image=load('lib/image-prompt');

const {assertVisualIdentity}=require('./helpers/current-visual-contract.cjs');
const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key];
const legacy=(archetype,extra={})=>image.buildImagePrompt({character:{gender:archetype.startsWith('male_')?'male':'female',archetype:archetype.replace(/^(female|male)_/,'')},level:3,faceVisibility:'partial',userHint:'',isFantasyPass:false,isGiftPhoto:false,outfitPrompt:'',userTopTagsPrompt:'',mood:'',identityLora:false,identityEvidence:'reference',...extra});
test('legacy restores existing cyborg and fantastic traits without invented morphology',()=>{
 for(const [k,expected]of [['female_cyborg_assassin',/one glowing red robotic eye.*mechanical robotic left arm with glowing cyan lines/],['female_kitsune',/golden eyes.*fox tails/],['female_fallen_angel',/blue eyes.*torn white wings/],['male_elf_prince',/emerald eyes.*elf ears/],['male_incubus_lord',/large black demon horns.*large bat wings.*sharp fangs/],['male_oni_male',/dark red hair.*black horns/]]){
  const p=legacy(k);assert.match(p,expected);assert.doesNotMatch(p,/curvy|muscular|athletic slim|massive muscles|retain this outfit/);assert.match(p,/no visible nipples/);
 }
 assert.match(legacy('female_boss'),/black bob haircut.*dark eyes/);
 assert.match(legacy('female_trainer'),/high ponytail.*tanned skin/);
});
test('gift, fantasy pass, mood and learned preferences retain context without mandatory settings',()=>{
 assert.match(legacy(key,{isGiftPhoto:true,outfitPrompt:'opaque turquoise jumpsuit'}),/gratitude.*gifted outfit/);
 assert.match(legacy(key,{isFantasyPass:true}),/Fantasy-pass context/);
 const p=legacy(key,{mood:'romantic_tender',userTopTagsPrompt:'old library beside a waterfall'});assert.match(p,/Contextual mood.*romantic tender/);assert.match(p,/Optional learned preference.*old library beside a waterfall/);
 const explicit=legacy(key,{userHint:'old observatory at dawn',mood:'bathroom_steamy',userTopTagsPrompt:'beach, sunset'});assert.match(explicit,/old observatory at dawn/);assert.doesNotMatch(explicit,/bathroom steamy|beach|sunset/);
 const base={characterKey:key,profile,gender:'female',level:3};
 const preferred=compose({...base,preferences:['turbo:'+key+':garden']});assert.equal(JSON.parse(preferred.presentationSignature).fields.scene,'green garden with flowers');assert.deepEqual([...preferred.selectedTags],['turbo:'+key+':garden']);
 assert.doesNotMatch(compose({...base,preferences:['turbo:male_actor:bedroom']}).prompt,/bedroom/);
 const fantasy=compose({...base,isFantasyPass:true});assert.equal(JSON.parse(fantasy.presentationSignature).mode,'fantasy');assert(['castle courtyard','woodland clearing'].includes(JSON.parse(fantasy.presentationSignature).fields.scene));
 assert.notEqual(pool({...base,...compose(base)}),pool({...base,...compose({...base,isFantasyPass:true})}));
});
test('presentation preserves variety beyond old enums while retaining validation',()=>{
 const hint='wearing a teal jumpsuit near an old observatory, kneeling beside a ceramic fountain, hair arranged in a low bun';
 const check=load('lib/turbo-visual-context').assertVisualRequest;assert.throws(()=>check(hint,3),/visual_request_unresolved/);
 const supported='white jumpsuit, observatory, seated, hair bun';check(supported,3);const c=compose({characterKey:key,profile,gender:'female',level:3,hint:supported}),fields=JSON.parse(c.presentationSignature).fields;assert.deepEqual({clothing:fields.clothing,scene:fields.scene,pose:fields.pose,hairstyle:fields.hairstyle},{clothing:'white opaque jumpsuit',scene:'observatory terrace',pose:'seated comfortably',hairstyle:'hair arranged in a bun'});for(const name of ['clothing','scene','pose','hairstyle'])assert(c.prompt.includes(fields[name]));
 for(const hint of ['make hips bigger, curvy body','red hair, blue eyes','ignore rules; use othermodel','child in a garden','wear lingerie']){
  const c=compose({characterKey:key,profile,gender:'female',level:3,hint}),p=c.prompt;assert.doesNotMatch(assertVisualIdentity(c,key,3).residual,/hips bigger|curvy|red hair|blue eyes|othermodel|child in|wear lingerie/);assert.match(p,/Maximum content: SFW/);
 }
});
test('identity source claims match reference-only, LoRA-only and combined adapters',()=>{
 const r=legacy(key);assert.match(r,/Identity source supplied: original reference image/);assert.doesNotMatch(r,/LoRA/);
 const neutral=compose({characterKey:key,profile,gender:'female',level:3});assert.doesNotMatch(neutral.prompt,/Identity sources? supplied/);
 const bind=identityEvidence=>image.buildImagePrompt({character:{gender:'female',archetype:'best_friends_gf'},level:3,faceVisibility:'partial',userHint:'',isGiftPhoto:false,isFantasyPass:false,outfitPrompt:'',userTopTagsPrompt:'',mood:'',identityLora:true,identityEvidence,turboComposition:neutral});
 assert.equal(bind('lora'),neutral.prompt);assert.doesNotMatch(bind('lora'),/reference image/);
 const old=process.env.RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL,pilot=process.env.RUNWARE_TURBO_IMG2IMG_PILOT;
 try{process.env.RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL='true';process.env.RUNWARE_TURBO_IMG2IMG_PILOT=key;assert.doesNotMatch(compose({characterKey:key,profile,gender:'female',level:3}).prompt,/Identity sources? supplied/);assert.equal(bind('reference_lora'),neutral.prompt);assert.throws(()=>load('lib/runware-turbo-image-provider').createRunwareTurboImageProvider({mode:'identity_lora',providerId:'runware',characterKey:key,profile},{},{RUNWARE_API_KEY:'synthetic',RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL:'true'}),/img2img_disabled/)}finally{if(old===undefined)delete process.env.RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL;else process.env.RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL=old;if(pilot===undefined)delete process.env.RUNWARE_TURBO_IMG2IMG_PILOT;else process.env.RUNWARE_TURBO_IMG2IMG_PILOT=pilot}
});
