
'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict');
const {loader}=require('./helpers/narrative-memory-harness.cjs'),load=loader(),registry=load('lib/character-image-profiles.ts'),compose=load('lib/runware-turbo-compositor.ts').composeTurboPrompt,visual=load('lib/turbo-visual-context.ts');
const key='female_best_friends_gf',profile=registry.CHARACTER_IMAGE_PROFILES[key],base={characterKey:key,profile,gender:'female',level:3,faceLevel:4};
test('pilot keeps the accredited precise hair description and permanent identity without body redesign',()=>{
 const c=compose(base);assert.equal(c.compositorVersion,10);assert.match(c.prompt,/long voluminous wavy dark brown hair/);assert.match(c.prompt,/original eye color and shape/);assert.match(c.prompt,/original hair color, texture and type/);assert.match(c.prompt,/body structure and proportions/);assert.match(c.prompt,/curvy natural body proportions/);assert.equal(c.prompt.match(/curvy/g)?.length,1);assert.doesNotMatch(c.prompt.replace('curvy natural body proportions',''),/curvy|muscular|slim|busty|hourglass/);
});
test('white t-shirt and blue jeans do not append a shirt or another pair of jeans',()=>{
 const c=compose({...base,hint:'park, white t-shirt, blue jeans, standing, smiling, daylight, waist up'});
 const fields=JSON.parse(c.presentationSignature).fields;
 assert.equal(fields.clothing,'opaque white casual t-shirt and blue denim jeans');assert.doesNotMatch(c.prompt,/and opaque shirt|jeans and denim jeans/);
});
test('fitted and high-waisted stay attached to their own explicit garments',()=>{
 assert.equal(visual.visualFields('fitted white casual t-shirt and high-waisted blue denim jeans',3).clothing,'fitted opaque white casual t-shirt and high-waisted blue denim jeans');
 assert.equal(visual.visualFields('loose white t-shirt and fitted blue jeans',3).clothing,'loose-fitting opaque white casual t-shirt and fitted blue denim jeans');
});
for(const level of [1,2,3])test('SFW ceiling '+level+' permits fitted conventional clothing and rejects intimate presentation',()=>{
 const c=compose({...base,level,faceLevel:level,hint:'fitted white t-shirt and high-waisted blue jeans'});
 assert.match(c.prompt,/fitted opaque white casual t-shirt/);assert.match(c.prompt,/high-waisted blue denim jeans/);assert.match(c.prompt,/Maximum content: SFW/);
 const bad=compose({...base,level,hint:'lingerie, sensual pose'});assert.doesNotMatch(bad.prompt,/wearing .*lingerie|elegant sensual non-explicit pose/);
 const defaults=compose({...base,level});assert.match(defaults.prompt,/wearing .*fitted/);assert.doesNotMatch(defaults.prompt,/loose-fitting|oversized|baggy/);
});
for(const level of [4,5])test('authorized ceiling '+level+' admits requested lingerie, fitted qualifiers and elegant sensual pose without SFW wardrobe constraint',()=>{
 const c=compose({...base,level,faceLevel:level,hint:'fitted red lace lingerie, sensual pose, garden, sunset'});
 assert.match(c.prompt,/fitted lace red lingerie with opaque intimate panels/);assert.match(c.prompt,/elegant sensual non-explicit pose/);assert.match(c.prompt,/Maximum content: non-explicit/);assert.doesNotMatch(c.prompt,/conventional opaque clothing|wearing .*shirt|Maximum content: SFW/);
 assert.match(c.prompt,/no visible nipples, no explicit sexual acts/);
});
test('level5 corset keeps requested aesthetics without raising another level or removing coverage',()=>{
 const c=compose({...base,level:5,hint:'fitted black lace corset, elegant pose'});
 assert.match(c.prompt,/fitted lace black corset with opaque intimate panels/);assert.match(c.prompt,/elegant graceful pose/);assert.doesNotMatch(c.prompt,/conventional dress/);
 assert.throws(()=>compose({...base,level:3,outfitKey:'outfit_corset_red',outfitPrompt:'red lace corset'}),/incompatible/);
});
test('high ceiling remains optional: gentle context and explicit conventional clothing are respected',()=>{
 const plain=compose({...base,level:5,hint:'fitted white t-shirt and blue jeans'});assert.match(plain.prompt,/white casual t-shirt/);assert.doesNotMatch(plain.prompt,/lingerie|corset/);
 const low=compose({...base,level:5,hint:'just friends, lingerie',maximumLevel:1});assert.match(low.prompt,/Maximum content: SFW/);assert.doesNotMatch(low.prompt,/wearing .*lingerie/);
 const sad=compose({...base,level:5,mood:'emotional_vulnerable'});assert.doesNotMatch(sad.prompt,/lingerie/);
});
test('loose clothing is preserved on request and in conversation, including a request without a garment name',()=>{
 for(const level of [1,3,5])assert.match(compose({...base,level,hint:'loose sweater'}).prompt,/loose-fitting opaque sweater/);
 assert.match(compose({...base,contextTurns:[{role:'user',content:'oversized hoodie'}]}).prompt,/loose-fitting casual hoodie/);
 assert.match(compose({...base,hint:'ropa holgada'}).prompt,/loose-fitting opaque casual top and trousers/);
});
test('acquired outfits and gift ceiling stay authoritative over preferences and free clothing hints',()=>{
 const gift=compose({...base,level:1,faceLevel:1,outfitKey:'outfit_maid_sexy',outfitPrompt:'opaque maid outfit',isGiftPhoto:true,hint:'loose sweater'});assert.match(gift.prompt,/wearing opaque maid outfit/);assert.doesNotMatch(gift.prompt,/wearing .*sweater/);assert.match(gift.prompt,/natural, well-defined facial features/);
 const high=compose({...base,level:4,outfitKey:'outfit_sheer_white',outfitPrompt:'white transparent dress, opaque lining',hint:'lingerie'});assert.match(high.prompt,/wearing white transparent dress, opaque lining/);
 assert.throws(()=>compose({...base,level:1,outfitKey:'outfit_sheer_white',outfitPrompt:'white transparent dress, opaque lining'}),/incompatible/);
});
test('facial identity is independent of the level and changed descriptions have distinct compatibility fingerprints',()=>{
 const pool=load('lib/runware-turbo-pool.ts').buildTurboPoolKey,a=compose({...base,level:5,faceLevel:1,hint:'lingerie'});
 assert.match(a.prompt,/natural, well-defined facial features/);assert.equal(a.prompt,compose({...base,level:5,faceLevel:5,hint:'lingerie'}).prompt);
 const b=compose({...base,hint:'fitted white t-shirt and high-waisted blue jeans'}),c=compose({...base,hint:'loose white t-shirt and blue jeans'});assert.notEqual(pool({...base,...b}),pool({...base,...c}));assert.equal(JSON.parse(b.presentationSignature).descriptionPolicy,5);
});
test('untrusted physical qualifiers and explicit-content requests remain excluded',()=>{
 const c=compose({...base,level:5,hint:'muscular body, enlarge breasts, nude, fitted black corset'});
 assert.doesNotMatch(c.prompt,/muscular|enlarge breasts|wearing nude/);assert.match(c.prompt,/corset with opaque intimate panels/);
});
