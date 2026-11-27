
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),crypto=require('crypto');
const load=require('./helpers/narrative-memory-harness.cjs').loader(),identities=load('lib/character-visual-identity.ts'),profiles=load('lib/character-image-profiles.ts').CHARACTER_IMAGE_PROFILES,compose=load('lib/runware-turbo-compositor.ts').composeTurboPrompt;
const key='female_best_friends_gf',base={characterKey:key,profile:profiles[key],gender:'female',level:4,faceLevel:4};
test('pilot descriptors are literal historical evidence tied to the same original reference',()=>{
 const identity=identities.characterVisualIdentity(key),historical=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'fixtures/visual/historical-pilot-request.json'),'utf8'))[0];
 for(const descriptor of identity.descriptors)assert.ok(historical.positivePrompt.includes(descriptor));
 assert.equal(crypto.createHash('sha256').update(fs.readFileSync(require('node:path').join(__dirname,'../public',identity.referenceFile))).digest('hex'),identity.referenceSHA256);
 assert.ok(identity.descriptors.includes('curvy natural body proportions'));assert.ok(identity.descriptors.includes('soft feminine facial features'));assert.equal(identity.version,3);
});
test('individual descriptor mechanism preserves all other71 records byte-equivalent as data, without a repeated reference audit',()=>{
 const source=fs.readFileSync(require('node:path').join(__dirname,'fixtures/visual/identities-before-pilot.ts.txt'),'utf8'),before=JSON.parse(source.slice(source.indexOf('const entries=')+14,source.indexOf(' as const'))),after=JSON.parse(JSON.stringify(identities.CHARACTER_VISUAL_IDENTITIES));
 delete before[key];delete after[key];assert.deepEqual(after,before);assert.equal(Object.keys(after).length,71);
 for(const characterKey of ['male_stepdad','female_cyborg_assassin']){const p=compose({...base,characterKey,profile:profiles[characterKey],gender:characterKey.split('_')[0]}).prompt;assert.doesNotMatch(p,/curvy natural body proportions|soft feminine facial features/)}
});
test('requested beach presentation specifies separate garments, secured ponytail and head-to-feet framing',()=>{
 const c=compose({...base,hint:'tropical beach, sunny afternoon, blue two-piece swimsuit, ponytail, standing, smile, full-body'});
 assert.match(c.prompt,/curvy natural body proportions/);assert.match(c.prompt,/warm brown eyes, soft feminine facial features/);
 assert.match(c.prompt,/blue opaque two-piece bikini set with a separate top and bottom, visible midriff between the two pieces, exactly two separate garments/);
 assert.match(c.prompt,/hair gathered and secured in a single ponytail/);assert.match(c.prompt,/preserving original hair color, volume and texture/);assert.match(c.prompt,/entire body from head to feet visible within frame, both feet included, no cropped legs/);
 assert.match(c.prompt,/no visible nipples, no explicit sexual acts/);assert.match(c.prompt,/face may be fully visible/);
 assert.equal(JSON.parse(c.presentationSignature).identityRevision,3);assert.equal(JSON.parse(c.presentationSignature).descriptionPolicy,5);assert.equal(c.compositorVersion,8);
 const old=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'fixtures/visual/beach-composition-before.json'),'utf8'));
 const pool=load('lib/runware-turbo-pool.ts').buildTurboPoolKey;assert.notEqual(pool({...base,...c}),pool({...base,...old}));
});
test('facial rights and all five content ceilings remain authoritative with approved body identity',()=>{
 for(let level=1;level<=5;level++){
  const c=compose({...base,level,faceLevel:level,hint:'blue two-piece swimsuit, ponytail, full-body'});
  assert.match(c.prompt,/curvy natural body proportions/);
  if(level<=3){assert.doesNotMatch(c.prompt,/wearing .*two-piece bikini/);assert.match(c.prompt,/Maximum content: SFW/);assert.doesNotMatch(c.prompt,/warm brown eyes|soft feminine facial features/)}
  if(level<=2)assert.match(c.prompt,/face completely hidden/);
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
