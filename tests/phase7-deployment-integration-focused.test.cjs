
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),crypto=require('node:crypto');
const {root,loader}=require('./helpers/narrative-memory-harness.cjs'),v=JSON.parse(fs.readFileSync(path.join(root,'vercel.json'),'utf8'));

test('Pro schedule covers eight independent authenticated roles with bounded budgets and no duplicate paths',()=>{
 assert.equal(v.crons.length,8);assert.equal(new Set(v.crons.map(x=>x.path)).size,8);
 const routes=['payment-reconciliation','gift-delivery','vip-payments','proactive','maintenance','recovery-health'];
 for(const name of routes){assert(fs.existsSync(path.join(root,'app/api/cron',name,'route.ts')));assert(v.crons.some(x=>x.path==='/api/cron/'+name))}
 assert(v.crons.some(x=>x.path==='/api/support/webhook/recover'));assert(v.crons.some(x=>x.path==='/api/bot/cron_referral_notifications'));
 assert.equal(v.crons.find(x=>x.path.endsWith('payment-reconciliation')).schedule,'*/5 * * * *');
 const delta=fs.readFileSync(path.join(root,'CONFIG/PHASE7.env.example'),'utf8');assert(delta.includes('RECOVERY_EXPECTED_INTERVAL_SECONDS=300'));assert(delta.includes('COMMERCIAL_AUDIO_PROMO_ENABLED=false'));
 assert.equal(JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).engines.node,'22.x');
 assert.equal(JSON.parse(fs.readFileSync(path.join(root,'package-lock.json'),'utf8')).packages[''].engines.node,'22.x');
});

for(const name of ['payment-reconciliation','gift-delivery','vip-payments','proactive','maintenance','recovery-health'])test('scheduled '+name+' rejects missing or forged cron auth before touching SQL',async()=>{
 let sql=0;const db={execute(){sql++;throw Error('SQL forbidden before auth')},transaction(){sql++;throw Error('SQL forbidden before auth')}};
 const load=loader({crypto,'@/lib/gift-photo-adapter':{giftPhotoOperationsEnabled:()=>true,createDurableGiftPhotoWorker(){throw Error('worker forbidden before auth')}},'@/lib/turso':{db},'./turso':{db},'./vip-payments':{applyVipPayment(){throw Error('no payment')}},'next/server':{NextResponse:{json:(data,init)=>Response.json(data,init)}},env:{CRON_SECRET:'synthetic_cron_only',RECOVERY_EXPECTED_INTERVAL_SECONDS:'300'}});
 const route=load('app/api/cron/'+name+'/route.ts');
 for(const header of [null,'Bearer wrong']){const response=await route.GET(new Request('https://local.invalid/cron',{headers:header?{authorization:header}:{}}));assert.equal(response.status,401)}
 assert.equal(sql,0);
});

test('all eight empty voice bindings remain prepared rather than claiming configured production identities',()=>{
 const load=loader(),catalog=load('lib/audio-voice-catalog.ts'),raw=fs.readFileSync(path.join(root,'CONFIG/AUDIO-VOICES.example.json'),'utf8');
 for(const key of Object.keys(catalog.AUDIO_VOICE_PROFILES)){const r=catalog.voiceReadiness(key,{AUDIO_VOICE_BINDINGS_JSON:raw});assert.equal(r.status,'prepared');assert.equal(r.binding,undefined)}
 assert.equal(Object.keys(catalog.AUDIO_VOICE_PROFILES).length,8);
 assert.equal(load('lib/commercial-promotions.ts').promotionConfiguration({}).enabled,false);
});

for(const profile of ['new_free','recurring_free','occasional','habitual','vip'])test('cross-phase chat visual state composes an identity-only pool descriptor at the '+profile+' cap',async()=>{
 let calls=0;const reply='Estoy en la playa tropical con una sonrisa natural.',turns=[{role:'user',content:'?Como estas?'}];
 const visual={v:3,o:[[0,3,[0],0,0,0,[1,0,reply.length]]]},load=loader({env:{OPENROUTER_API_KEY:'synthetic_no_network'},fetch:async(_url,init)=>{
  calls++;const p=JSON.parse(init.body);assert.equal(p.max_tokens,load('lib/chat-resource-policy.ts').policyFor(profile).output);
  assert.equal(p.messages.filter(m=>m.content===turns[0].content).length,1);
  return Response.json({choices:[{finish_reason:'stop',message:{content:reply+'<V:v>'+JSON.stringify(visual)+'<F:f>{'}}],usage:{prompt_tokens:100,completion_tokens:40},model:'synthetic'});
 }});
 const p=load('lib/chat-resource-policy.ts').policyFor(profile),ai=load('lib/ai.ts');
 const response=await ai.generateCommercialChatResponse(turns,'approved personality, authorized memory and conversation','NORMAL','d','f','v',{profile,maxTokens:p.output});
 assert.equal(calls,1);assert.equal(response.reply,reply);assert(response.visual);assert.equal(response.commercial,undefined);
 for(const key of ['female_best_friends_gf','male_actor']){
  const gender=key.startsWith('female')?'female':'male',fields={};
  const protocol=load('lib/visual-context-protocol.ts');
  for(const op of response.visual.ops)fields[op.slot]=protocol.renderVisual(op.slot,op.value,4,gender);
  const composition=load('lib/runware-turbo-compositor.ts').composeTurboPrompt({characterKey:key,profile:load('lib/character-image-profiles.ts').CHARACTER_IMAGE_PROFILES[key],gender,level:4,faceLevel:4,semantic:true,semanticFields:fields});
  assert(composition.prompt.includes('tropical'));assert(composition.poolMatch.hard.includes('scene'));
  assert.equal(composition.poolMatch.character,key);assert.equal(composition.poolMatch.face,4);assert.equal(composition.poolMatch.level,4);
 }
});

test('client commercial activation has no server dependency and backend retains the identical active flag',()=>{
 const vm=require('node:vm'),ts=require('typescript'),source=fs.readFileSync(path.join(root,'lib/commercial-flags.ts'),'utf8'),exports={};
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,require(){assert.fail('client activation must have no imports')}});
 assert.equal(exports.COMMERCIAL_INTELLIGENCE_ENABLED,true);
 assert.equal(loader()('lib/commercial-context.ts').COMMERCIAL_INTELLIGENCE_ENABLED,exports.COMMERCIAL_INTELLIGENCE_ENABLED);
 const page=fs.readFileSync(path.join(root,'app/chat/[id]/page.tsx'),'utf8');
 assert(page.includes("from '@/lib/commercial-flags'"));assert(!page.includes("from '@/lib/commercial-context'"));
});
