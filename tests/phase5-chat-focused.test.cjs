const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {setup}=require('./helpers/chat-operations-harness.cjs'),{loader}=require('./helpers/narrative-memory-harness.cjs');
for(const profile of ['new_free','recurring_free','occasional','habitual','vip'])test('phase5 chat skips extended F when backend has no eligible action: '+profile,async t=>{
 const h=await setup(t),r=h.route({profile,media:{mediaPreflight:async()=>null},provider:async prompt=>{assert(!prompt.includes('<F:'));return 'Complete natural dialogue.'}});
 const id=crypto.randomUUID(),a=await r.post({request_id:id,message:'Hola'});assert.equal(a.status,200);assert.equal(r.counts.provider,1);
 assert.equal(r.counts.resources.maxTokens,loader()('lib/chat-resource-policy.ts').RESOURCE_PROFILES[profile].output);
 await r.post({request_id:id,message:'Hola'});assert.equal(r.counts.provider,1);
});
test('phase5 chat optional projection failure cannot refund or regenerate a published response',async t=>{
 const h=await setup(t),r=h.route({profile:'habitual',media:{mediaPreflight:async()=>{throw Error('optional schema unavailable')}},provider:async()=> 'Complete response<F:incomplete'});
 const request_id=crypto.randomUUID();assert.equal((await r.post({request_id,message:'Hola'})).status,200);
 await r.post({request_id,message:'Hola'});assert.equal(r.counts.provider,1);
 assert.equal((await h.db.execute("SELECT bonus_gems FROM users WHERE telegram_id='123456789'")).rows[0].bonus_gems,9);
 assert.equal((await h.db.execute("SELECT content FROM conversation_history WHERE role='assistant'")).rows[0].content,'Complete response');
});
test('phase5 eligible F uses one call and respects current explicit audio preference without duplicated history',async t=>{
 const h=await setup(t),frame={eligible:true,revision:0,state:{v:1,blocked:[],preferences:[{tag:'medium:audio',choice:'prefer',source:1,at:1}]},explicit:true},r=h.route({
 audioReady:true,profile:'habitual',media:{mediaPreflight:async()=>frame},provider:async prompt=>{
 assert(prompt.includes('Eligible media: audio'));assert(prompt.includes('medium:audio'));
 const nonce=/<F:([^>]+)>/.exec(prompt)?.[1];assert(nonce);
 return 'Natural dialogue.<F:'+nonce+'>'+JSON.stringify({v:2,fit:'yes',media:'audio',scene:null,source:{turn:0,start:0,end:16}});
 }});
 assert.equal((await r.post({message:'Quiero un audio.'})).status,200);assert.equal(r.counts.provider,1);
 assert.equal(r.counts.messages.filter(m=>m.content==='Quiero un audio.').length,1);
});
for(const profile of ['new_free','recurring_free','occasional','habitual','vip'])test('phase5 D2 F2 V3 share the approved output cap and hide truncation: '+profile,async()=>{
 const env={OPENROUTER_API_KEY:'synthetic-no-network'},turns=[{role:'user',content:'Quiero un audio.'}],p=loader()('lib/chat-resource-policy.ts').policyFor(profile);
 let calls=0;const ai=loader({env,fetch:async(_u,init)=>{calls++;assert.equal(JSON.parse(init.body).max_tokens,p.output);return Response.json({choices:[{finish_reason:'length',message:{content:'A complete reply.<F:f>{"v":2,"fit":"yes","media":"audio","scene":null,"source":{"turn":0,"start":0,"end":16}}<V:v>{"v":3,"o":['}}]})}})('lib/ai.ts');
 const r=await ai.generateCommercialChatResponse(turns,'existing personality and authorized context','NORMAL','d','f','v',{profile,maxTokens:p.output});
 assert.equal(r.reply,'A complete reply.');assert.equal(r.commercial,undefined);assert.equal(r.visual,undefined);assert.equal(calls,1);
});
