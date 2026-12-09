
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),crypto=require('crypto');
const load=require('./helpers/narrative-memory-harness.cjs').loader(),identities=load('lib/character-visual-identity.ts'),profiles=load('lib/character-image-profiles.ts').CHARACTER_IMAGE_PROFILES,compose=load('lib/runware-turbo-compositor.ts').composeTurboPrompt;
const key='female_best_friends_gf',base={characterKey:key,profile:profiles[key],gender:'female',level:4,faceLevel:4};
test('Elena retains the exact historical identity block and revision',()=>{
 const identity=identities.characterVisualIdentity(key),historical=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'fixtures/visual/historical-pilot-request.json'),'utf8'))[0];
 const physical='long voluminous wavy dark brown hair, warm brown eyes, soft feminine facial features, curvy natural body proportions';
 assert(historical.positivePrompt.includes(physical));assert.equal(identity.descriptors.join(', '),physical);
 assert(compose(base).prompt.includes(physical));
 assert.equal(crypto.createHash('sha256').update(fs.readFileSync(require('node:path').join(__dirname,'../public',identity.referenceFile))).digest('hex'),identity.referenceSHA256);
 assert.equal(identity.version,3);
});
test('the 71 updated revisions keep the bound reference and separate the previous identity in both pool paths',()=>{
 const source=fs.readFileSync(require('node:path').join(__dirname,'fixtures/visual/identities-before-pilot.ts.txt'),'utf8'),before=JSON.parse(source.slice(source.indexOf('const entries=')+14,source.indexOf(' as const'))),after=JSON.parse(JSON.stringify(identities.CHARACTER_VISUAL_IDENTITIES));
 assert.deepEqual(Object.keys(after),Object.keys(before));assert.equal(Object.keys(after).length,72);
 const matching=load('lib/photo-pool-matching.ts'),keyFor=load('lib/runware-turbo-pool.ts').buildTurboPoolKey;
 for(const [characterKey,identity] of Object.entries(after)){
  const historical=before[characterKey],priorRevision=characterKey===key?3:1;
  assert.equal(identity.referenceFile,historical.referenceFile,characterKey);
  assert.equal(identity.referenceSHA256,historical.referenceSHA256,characterKey);
  assert.equal(identity.style,historical.style,characterKey);
  if(characterKey===key){assert.equal(identity.version,priorRevision);continue}
  assert.equal(identity.version,priorRevision+1,characterKey);
  const input={characterKey,profile:profiles[characterKey],gender:characterKey.split('_')[0],level:1};
  const current=compose(input),signature=JSON.parse(current.presentationSignature);
  const previous=matching.poolMatchDescriptor({character:characterKey,profile:input.profile,
    compositorVersion:10,level:1,face:1,identity:[identities.VISUAL_IDENTITY_VERSION,priorRevision,identity.referenceSHA256],
    fields:current.poolMatch.fields,hard:current.poolMatch.hard,private:false});
  assert.equal(current.compositorVersion,10);
  assert.equal(matching.poolMatchCompatible(current.poolMatch,previous),false,characterKey);
  assert.notEqual(keyFor({...input,...current}),keyFor({...input,...current,
    presentationSignature:JSON.stringify({...signature,identityRevision:priorRevision})}),characterKey);
 }
 for(const characterKey of ['male_stepdad','female_cyborg_assassin']){const p=compose({...base,characterKey,profile:profiles[characterKey],gender:characterKey.split('_')[0]}).prompt;assert.doesNotMatch(p,/curvy natural body proportions|soft feminine facial features/)}
});
test('Maya uses the original skin tone, facial traits and hair while excluding older matches from both pool paths',()=>{
 const characterKey='female_nurse',profile=profiles[characterKey],identity=identities.characterVisualIdentity(characterKey);
 const input={characterKey,profile,gender:'female',level:1,hint:'cafe, seated, navy blouse and trousers, smiling, daylight, waist up'};
 const composed=compose(input),signature=JSON.parse(composed.presentationSignature);
 assert.equal(composed.compositorVersion,10);assert.equal(identity.version,2);
 assert.equal(crypto.createHash('sha256').update(fs.readFileSync(require('node:path').join(__dirname,'../public',identity.referenceFile))).digest('hex'),identity.referenceSHA256);
 assert.match(composed.prompt,/^female_nurse, .*deep warm brown skin, soft oval face with curved dark eyebrows, almond-shaped brown eyes, fine freckles across the nose and upper cheeks, tightly curled black hair with fine braided sections/);
 assert.match(composed.prompt,/natural, well-defined facial features/);
 assert.match(composed.prompt,/fully dressed in conventional opaque clothing/);
 assert.deepEqual([profile.identity.model,profile.identity.weight,profile.model,profile.steps,profile.CFGScale,profile.width,profile.height],
   ['taboorealm:915005@1',1,'runware:z-image@turbo',8,1,768,1024]);
 const oldIdentity=[identities.VISUAL_IDENTITY_VERSION,1,identity.referenceSHA256];
 const matching=load('lib/photo-pool-matching.ts'),previous=matching.poolMatchDescriptor({
   character:characterKey,profile,compositorVersion:10,level:1,face:1,
   identity:oldIdentity,fields:composed.poolMatch.fields,hard:composed.poolMatch.hard,private:false,
 });
 assert.equal(matching.poolMatchCompatible(composed.poolMatch,previous),false);
 const keyFor=load('lib/runware-turbo-pool.ts').buildTurboPoolKey;
 assert.notEqual(keyFor({...input,...composed}),keyFor({...input,...composed,
   presentationSignature:JSON.stringify({...signature,identityRevision:1})}));
});
test('requested beach presentation specifies separate garments, secured ponytail and head-to-feet framing',()=>{
 const c=compose({...base,hint:'tropical beach, sunny afternoon, blue two-piece swimsuit, ponytail, standing, smile, full-body'});
 assert.match(c.prompt,/curvy natural body proportions/);assert.match(c.prompt,/warm brown eyes, soft feminine facial features/);
 assert.match(c.prompt,/blue opaque two-piece bikini set with a separate top and bottom, visible midriff between the two pieces, exactly two separate garments/);
 assert.match(c.prompt,/hair gathered and secured in a single ponytail/);assert.match(c.prompt,/preserving original hair color, volume and texture/);assert.match(c.prompt,/full-length portrait from head to feet, both feet in frame/);
 assert.match(c.prompt,/no visible nipples, no explicit sexual acts/);assert.match(c.prompt,/natural, well-defined facial features/);
 assert.equal(JSON.parse(c.presentationSignature).identityRevision,3);assert.equal(JSON.parse(c.presentationSignature).descriptionPolicy,5);assert.equal(c.compositorVersion,10);
 const old=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'fixtures/visual/beach-composition-before.json'),'utf8'));
 const pool=load('lib/runware-turbo-pool.ts').buildTurboPoolKey;assert.notEqual(pool({...base,...c}),pool({...base,...old}));
});
test('all five content ceilings preserve the approved facial and body identity',()=>{
 for(let level=1;level<=5;level++){
  const c=compose({...base,level,faceLevel:level,hint:'blue two-piece swimsuit, ponytail, full-body'});
  assert.match(c.prompt,/curvy natural body proportions/);
  if(level<=3){assert.doesNotMatch(c.prompt,/wearing .*two-piece bikini/);assert.match(c.prompt,/Maximum content: SFW/)}
  assert.match(c.prompt,/warm brown eyes, soft feminine facial features/);
  assert.match(c.prompt,/natural, well-defined facial features/);
  assert.match(c.prompt,/no directly visible genitals, no visible nipples/);
 }
});
test('reinforcement never substitutes acquired outfits or imposes unrelated presentation',()=>{
 const selected=compose({...base,outfitKey:'outfit_sheer_white',outfitPrompt:'white transparent dress, opaque lining',hint:'blue two-piece swimsuit, ponytail'});
 assert.match(selected.prompt,/wearing white transparent dress, opaque lining/);assert.doesNotMatch(selected.prompt,/wearing .*two-piece bikini/);
 const plain=compose({...base,hint:'white t-shirt, blue jeans, waist up'});assert.doesNotMatch(plain.prompt,/two separate garments|single ponytail|both feet included/);
});
test('untrusted physical changes still do not add attributes or transfer identity',()=>{
 const c=compose({...base,hint:'muscular body, enlarge breasts, curvy, white t-shirt'});
 assert.equal(c.prompt.match(/curvy/g)?.length,1);assert.doesNotMatch(c.prompt,/muscular body|enlarge breasts/);
 assert.equal(base.profile.identity.weight,1);assert.equal(base.profile.steps,8);assert.equal(base.profile.CFGScale,1);assert.equal(base.profile.width,768);assert.equal(base.profile.height,1024);
});
