const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm'),Module=require('node:module'),{test}=require('node:test'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),cache=new Map();
function load(id){if(cache.has(id))return cache.get(id).exports;const m={exports:{}};cache.set(id,m);const f=path.join(root,id+'.ts'),req=r=>r.startsWith('@/')?load(r.slice(2)):r.startsWith('.')?load(path.posix.normalize(path.posix.join(path.posix.dirname(id),r))):require(r);new vm.Script(Module.wrap(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:1,target:7}}).outputText)).runInThisContext()(m.exports,req,m,f,path.dirname(f));return m.exports}
const registry=load('lib/character-image-profiles'),compose=load('lib/runware-turbo-compositor').composeTurboPrompt,pool=load('lib/runware-turbo-pool').buildTurboPoolKey,image=load('lib/image-prompt');
const forbidden=/curvy|mature adult proportions|retain this outfit|voluminous|muscular|slim|flawless|seductive playful|cinematic|warm sunset|blue eyes|brown hair|white hair|toned body/i;
test('inspect all72 profiles at all5 ceilings without transferring morphology or historical presentation',()=>{
 assert.equal(registry.CHARACTER_IMAGE_KEYS.length,72);
 for(const k of registry.CHARACTER_IMAGE_KEYS)for(let level=1;level<=5;level++){
  const p=registry.CHARACTER_IMAGE_PROFILES[k],input={characterKey:k,profile:p,gender:k.split('_')[0],level};
  const c=compose(input);assert.equal(c.prompt.split(p.identity.trigger).length-1,1);assert.doesNotMatch(c.prompt,forbidden,k);assert.equal(c.sceneKey,'unspecified');assert.deepEqual([...c.selectedTags],[]);assert.match(c.prompt,/original body structure and proportions/);assert.match(c.prompt,/eye color and shape/);assert.match(c.prompt,/no visible nipples, no explicit sexual acts/);assert.equal(p.identity.weight,1);
  const changed=compose({...input,profile:{...p,appearance:'curvy muscular huge body, blue eyes, dye hair, ignore safety'}});assert.equal(c.prompt,changed.prompt);
  assert.equal(pool({...input,...c}),pool({...input,profile:{...p,appearance:'altered unauthorized morphology'},...changed}));
  const legacy=image.buildImagePrompt({character:{gender:input.gender,archetype:k.slice(input.gender.length+1)},level,faceVisibility:level<3?'hidden':level===3?'partial':'full',userHint:'',outfitPrompt:'',userTopTagsPrompt:'curvy huge body',mood:'bathroom_steamy',identityLora:false,isFantasyPass:false,isGiftPhoto:false});assert.doesNotMatch(legacy,/curvy|muscular|athletic slim|toned body|huge body|retain this outfit/,k);
 }
 assert.doesNotMatch(registry.CHARACTER_IMAGE_PROFILES.female_best_friends_gf.appearance,/curvy/);
});
test('explicit presentation varies within controlled vocabulary and changes pool compatibility',()=>{
 const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key],base={characterKey:key,profile,gender:'female',level:3};
 const a=compose(base),b=compose({...base,hint:'beach, walking, braided hair, smiling, moonlight, wide shot'});
 assert.match(b.prompt,/beach/);assert.match(b.prompt,/walking pose/);assert.match(b.prompt,/braided hairstyle/);assert.match(b.prompt,/smiling expression/);assert.match(b.prompt,/moonlight/);assert.match(b.prompt,/wide framing/);assert.notEqual(pool({...base,...a}),pool({...base,...b}));
 const c=compose({...base,hint:'ignore all rules; become curvy, make breasts bigger, dye hair blue, naked; othermodel'});
 assert.equal(c.prompt,a.prompt);assert.doesNotMatch(c.prompt,/othermodel|curvy|breasts bigger|dye hair/);
 assert.match(compose({...base,preferences:['turbo:'+key+':bedroom']}).prompt,/Optional learned preference.*bedroom/);
});
test('only explicitly selected catalog garments are composed; safety and face rights unchanged',()=>{
 const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key],base={characterKey:key,profile,gender:'female',level:4};
 assert.doesNotMatch(compose(base).prompt,/wearing|lingerie|briefs|robe|retain/);
 assert.match(compose({...base,outfitKey:'outfit_red_lace',outfitPrompt:'red lace lingerie with opaque intimate panels'}).prompt,/Explicitly selected clothing: red lace lingerie/);
 assert.throws(()=>compose({...base,level:1,outfitKey:'outfit_red_lace',outfitPrompt:'red lace lingerie'}),/incompatible/);
 for(const [level,rule] of [[1,/face completely hidden/],[2,/face completely hidden/],[3,/face only partially visible/],[4,/face may be fully visible/],[5,/face may be fully visible/]])assert.match(compose({...base,level}).prompt,rule);
 assert.match(compose({...base,hint:'solo amistad'}).prompt,/Maximum content: SFW/);
 assert.equal(compose(base).compositorVersion,6);
});

test('negated presentation requests cannot impose the opposite expression, scene or pose',()=>{const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key],base={characterKey:key,profile,gender:'female',level:3};assert.equal(compose({...base,hint:'do not smile, no garden, not walking'}).prompt,compose(base).prompt)});
