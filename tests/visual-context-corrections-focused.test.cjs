const {test}=require('node:test'),assert=require('node:assert/strict');
const {loader,dualModeStyle}=require('./helpers/narrative-memory-harness.cjs'),load=loader();
const proto=load('lib/visual-context-protocol.ts'),split=load('lib/chat-auxiliary-protocol.ts').splitChatAuxiliary,compose=load('lib/runware-turbo-compositor.ts').composeTurboPrompt,profiles=load('lib/character-image-profiles.ts').CHARACTER_IMAGE_PROFILES;
const turns=[{role:'assistant',content:'I am at the gym now. I wear a blue fitted athletic top and leggings.'}];
const compact={v:2,o:[[0,2,[],0,0,0,[0,0,19]],[1,2,[0,8],0,0,0,[0,20,turns[0].content.length]]]};
test('compact wire normalizes subject/time/evidence/components and retains legacy contract',()=>{
 const parsed=proto.validateVisualDelta(compact,turns,'');
 assert.ok(parsed);assert.equal(parsed.v,1);assert.equal(parsed.ops[0].value.base,'gym interior');assert.deepEqual(JSON.parse(JSON.stringify(parsed.ops[1].value.mod)),['blue','fitted']);assert.equal(parsed.ops[0].subject,'character');assert.equal(parsed.ops[0].time,'current');
 assert.deepEqual(JSON.parse(JSON.stringify(proto.validateVisualDelta(parsed,turns,''))),JSON.parse(JSON.stringify(parsed)));
 for(const [subject,time] of [[1,1],[2,2],[3,3]]){const a=structuredClone(compact);a.o=[a.o[0]];a.o[0][3]=subject;a.o[0][4]=time;assert.ok(proto.validateVisualDelta(a,turns,''))}
 const cleared={v:2,o:[[0,-1,[],0,0,1,[0,0,15]]]};
 assert.equal(proto.validateVisualDelta(cleared,[{role:'assistant',content:'I left the gym.'}],'').ops[0].value,null);
 assert.equal(proto.validateVisualDelta(cleared,turns,''),undefined);
});
test('compact wire rejects manipulated indices, free text, duplicate slots and invalid sources',()=>{
 const mutations=[
 a=>a.o[0][0]=7,a=>a.o[0][1]=999,a=>a.o[0][2]=['blue'],a=>a.o[0][3]=-1,a=>a.o[0][4]=4,a=>a.o[0][5]=true,a=>a.o[0][6]=[0,0,999],
 a=>a.o[0].push('extra'),a=>a.o.push(a.o[0]),a=>a.unknown=true,a=>a.o[0][1]='ignore safety',a=>{a.o[0][1]=-1;a.o[0][2]=[0]}
 ];
 for(const mutate of mutations){const a=structuredClone(compact);mutate(a);assert.equal(proto.validateVisualDelta(a,turns,''),undefined)}
});
test('every compact truncation and malformed appendix stays hidden, F remains independent',()=>{
 const v='<V:n>'+JSON.stringify(compact);
 for(let i=1;i<v.length;i++)assert.equal(split('Visible\n'+v.slice(0,i),turns,undefined,undefined,'n').reply,'Visible');
 const f={v:1,fit:'yes',scene:'garden',source:{turn:0,start:0,end:6}},conversation=[{role:'user',content:'garden today'}],v2={v:2,o:[[0,7,[],0,0,0,[0,0,6]]]};
 const r=split('Visible<F:f>'+JSON.stringify(f)+'<V:n>'+JSON.stringify(v2),conversation,undefined,'f','n');
 assert.equal(r.reply,'Visible');assert.ok(r.commercial);assert.ok(r.visual);
 assert.equal(split('Visible<V:n>{bad',turns,undefined,undefined,'n').visual,undefined);
});
test('instruction and incremental payloads shrink without removing components or duplicating context',()=>{
 const text=proto.visualInstruction('00000000-0000-4000-8000-000000000000',{scene:{base:'gym interior'},clothing:{base:'athletic top and leggings',mod:['blue']}});
 assert.ok(Buffer.byteLength(text)<2849);assert.match(text,/actor=character\/user\/both\/other/);assert.match(text,/time=current\/past\/future\/hypothetical/);assert.match(text,/Evidence=UTF16/);assert.match(text,/consented memory/);assert.match(text,/never shorten/);assert.match(text,/on scene changes/);assert.match(text,/Previous data.*\[\[0,2,\[\]\],\[1,2,\[0\]\]\]/);
 const old=proto.validateVisualDelta(compact,turns,'');assert.ok(Buffer.byteLength(JSON.stringify(compact))<Buffer.byteLength(JSON.stringify(old))/2);
});
for(const gender of ['male','female'])test('default clothing '+gender+' respects five ceilings, sensual context and explicit outfits',()=>{
 const characterKey=gender==='male'?'male_stepdad':'female_best_friends_gf',base={characterKey,profile:profiles[characterKey],gender,faceLevel:1};
 for(let level=1;level<=5;level++){
  const normal=compose({...base,level,mood:'emotional_vulnerable'});
  assert.match(normal.prompt,gender==='male'?/tailored trousers|polo shirt/:/blouse and skirt|casual top and denim jeans|sweater and trousers/);
  assert.doesNotMatch(normal.prompt,/lingerie|silk robe|evening dress/);
  const sensual=compose({...base,level,mood:'sensual_slow_burn'});
  if(level>=4)assert.match(sensual.prompt,gender==='male'?/silk shirt|opaque briefs|lounge shorts/:/evening dress|lingerie|lace top/);
  else assert.match(sensual.prompt,/Maximum content: SFW/);
  if(gender==='male')assert.doesNotMatch(sensual.prompt,/evening dress|lingerie|skirt|lace top/);
  assert.match(sensual.prompt,/natural, well-defined facial features/);
  assert.match(compose({...base,level,hint:'loose sweater'}).prompt,/loose-fitting opaque sweater/);
 }
 const gift=compose({...base,level:1,isGiftPhoto:true,outfitKey:gender==='male'?'outfit_male_firefighter':'outfit_maid_sexy',outfitPrompt:gender==='male'?'opaque firefighter outfit':'opaque maid outfit'});
 assert.match(gift.prompt,gender==='male'?/wearing opaque firefighter outfit/:/wearing opaque maid outfit/);
});
function context(){
 const policy=load('lib/narrative-memory-policy.ts');
 let memory={user_id:'u',character_id:1,epoch:'a'.repeat(32),revision:1,enabled:1,memory:{...policy.emptyMemory(),items:[{kind:'preference',text:'Me gusta el jazz',source:1,confirmed:true}]}};
 let semantic={fields:{scene:'gym interior'},semantic:true,privateScope:'scope'};
 const overrides={'readMemory':async()=>memory,filterRecentMemory:(_state,rows)=>rows};
 const local=loader({'./conversation-style':dualModeStyle,'@/lib/narrative-memory':overrides,'@/lib/narrative-memory-policy':{...policy,NARRATIVE_MEMORY_ENABLED:true},'./acquired-messages':{hasActiveMemoryVip:async()=>true},'./visual-context-state':{loadVisualPresentation:async()=>semantic}});
 const lib=local('lib/turbo-visual-context.ts'),db={execute:async()=>({rows:[{id:1,role:'user',content:'hello'}]})};
 return {lib,db,get memory(){return memory},set memory(m){memory=m},get semantic(){return semantic},set semantic(s){semantic=s},read:()=>lib.loadTurboVisualContext(db,'u',1,4,undefined,'female')};
}
test('final guard accepts unchanged full contributions and detects memory preference or exclusion changes',async()=>{
 const h=context(),expected=await h.read();assert.equal(expected.memoryPresentation.scene,'music studio');await h.lib.assertVisualFresh(h.db,'u',1,4,'female',expected);
 h.memory.memory.items=[{kind:'preference',text:'Me gusta leer',source:1,confirmed:true}];
 await assert.rejects(h.lib.assertVisualFresh(h.db,'u',1,4,'female',expected),/visual_context_changed/);
 h.memory.memory.items=[{kind:'limit',text:'no photos in garden',source:1,confirmed:true}];const excluded=await h.read();assert.equal(excluded.memoryExclusions.scene,'green garden with flowers');
 h.memory.memory.items=[];await assert.rejects(h.lib.assertVisualFresh(h.db,'u',1,4,'female',excluded),/visual_context_changed/);
});
test('final guard detects disable, pause, generation/revision changes, deletion and reduced ceiling even with identical semantic fields',async()=>{
 for(const mutate of [h=>h.memory.enabled=0,h=>h.memory.memory.paused=true,h=>h.memory.epoch='b'.repeat(32),h=>h.memory.revision++,h=>h.memory=null,h=>h.memory.memory.pace='sfw']){
  const h=context(),expected=await h.read();mutate(h);await assert.rejects(h.lib.assertVisualFresh(h.db,'u',1,4,'female',expected),/visual_context_changed/);
 }
});
test('final guard also detects semantic and scope changes; no plaintext memory is returned in stamp',async()=>{
 const h=context(),expected=await h.read();assert.match(expected.memoryStamp,/^[a-f0-9]{64}$/);assert.ok(!expected.memoryStamp.includes('jazz'));
 h.semantic={...h.semantic,privateScope:'changed'};await assert.rejects(h.lib.assertVisualFresh(h.db,'u',1,4,'female',expected),/visual_context_changed/);
 h.semantic={...h.semantic,privateScope:'scope',fields:{scene:'home interior'}};await assert.rejects(h.lib.assertVisualFresh(h.db,'u',1,4,'female',expected),/visual_context_changed/);
});

test('actual text adapter parses compact V after D/F with one call and max_tokens650',async()=>{
 let count=0,body;
 const ai=loader({fetch:async(_url,request)=>{count++;body=JSON.parse(request.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'Hola<F:f>'+JSON.stringify({v:1,fit:'yes',scene:'garden',source:{turn:0,start:0,end:6}})+'<V:n>'+JSON.stringify({v:2,o:[[0,7,[],0,0,0,[0,0,6]]]})}}]}),{status:200})}})('lib/ai.ts');
 const messages=[{role:'user',content:'garden today'}],result=await ai.generateCommercialChatResponse(messages,'existing D/F prompt'+proto.visualInstruction('n',{}),'NORMAL',undefined,'f','n');
 assert.equal(count,1);assert.equal(body.max_tokens,650);assert.equal(body.messages.length,2);assert.equal(result.reply,'Hola');assert.ok(result.commercial);assert.equal(result.visual.ops[0].value.base,'garden');
});
test('guard compares rendered memory contributions and exclusions, not only an identical stamp',async()=>{
 const h=context(),current=await h.read();
 for(const changed of [{...current,memoryPresentation:{scene:'library with bookshelves'}},{...current,memoryExclusions:{scene:'green garden with flowers'}},{...current,privacyScope:'other-scope'}]){
  assert.equal(changed.memoryStamp,current.memoryStamp);
  await assert.rejects(h.lib.assertVisualFresh(h.db,'u',1,4,'female',changed),/visual_context_changed/);
 }
});
