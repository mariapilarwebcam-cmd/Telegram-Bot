const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs')
const {room,compile}=require('./helpers/photo-rights-harness.cjs'),{moduleFor}=require('./helpers/commercial-opportunities-harness.cjs')
function setup(t){const h=room(t);for(const n of ['014_commercial_events_preferences.sql','015_commercial_opportunities.sql','030_commercial_context.sql'])h.native.exec(fs.readFileSync('migrations/'+n,'utf8'));h.op=moduleFor(h,{f:true});return h}
function message(h){return Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'assistant','reply')").run().lastInsertRowid)}
function prepare(h,extra={}){return h.op.prepareCommercialOpportunity(h.db,{userId:'u',character:{...h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()},level:1,presentationLevel:1,faceLevel:1,f:true,signal:{v:1,fit:'yes',scene:'garden',source:{turn:0,start:0,end:6}},messageId:message(h),sequence:20,text:'quiero foto en jardin',contextText:'jardin',eligible:true,lang:'es',privateReady:true,...extra})}
async function stock(h,id,scene='garden'){h.image(id,'orig/photo'+id+'.webp');const photo=await h.rights.resolveCanonicalPhoto(h.db,id);h.native.prepare("UPDATE photo_assets SET category='reusable',classification_reason='verified',metadata_json=? WHERE id=?").run(JSON.stringify({scene,faceLevel:1,outfit:null,commercial_epoch:h.native.prepare('SELECT token FROM commercial_epoch').get().token}),photo.id);h.native.prepare('UPDATE generated_images SET max_level=1 WHERE id=?').run(id);return photo}
const {loader}=require('./helpers/narrative-memory-harness.cjs')
test('declined ready proposal does not block after cooldown; content and replay remain excluded',async t=>{
 const h=setup(t);await stock(h,1);await stock(h,2);const now=Math.floor(Date.now()/1000),o=(await prepare(h,{text:'el jardin',now})).opportunity;
 const observe=compile('lib/commercial-observations.ts',{'@/lib/commercial-events':h.commerce});await observe.observeCommercialEvent(h.db,'u',{kind:'explicit_rejection',opportunityId:o.id});h.native.prepare('UPDATE commercial_opportunities SET expires_at=? WHERE id=?').run(now+172800,o.id);
 assert(!(await prepare(h,{sequence:40,text:'el jardin',now:now+4000})).opportunity);
 const next=await prepare(h,{sequence:40,text:'el jardin',now:now+86401});assert(next.opportunity);assert.notEqual(next.opportunity.image_id,o.image_id);
 assert(!(await prepare(h,{messageId:o.message_id,sequence:50,text:'el jardin',now:now+86402})).opportunity);
 assert(!(await prepare(h,{sequence:60,text:'el jardin',now:now+90002})).opportunity);
 h.native.prepare('UPDATE commercial_opportunities SET expires_at=? WHERE id=?').run(now-1,o.id);const available=await h.delivery.listReusablePhotos(h.db,{userId:'u',characterKey:'female_model',level:1,turbo:false,privateMode:true,outfit:null,faceLevel:1,excludePending:true});assert(!available.some(row=>Number(row.id)===Number(o.image_id)));
 await assert.rejects(h.op.validatePoolOpportunity(h.db,'u',{...h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()},1,o.id),/expired|declined/)
})
test('ordinary F update retains all validations without redundant INSERT',async t=>{
 const h=setup(t),ctx=loader()('lib/commercial-context.ts');let queries=[];const tx={execute:async q=>{queries.push(typeof q==='string'?q:q.sql);return h.db.execute(q)}};
 const id=Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'user','hola')").run().lastInsertRowid);
 await ctx.updateCommercialContext(tx,'u',1,id,'hola');assert.equal(queries.length,5);queries=[];await ctx.updateCommercialContext(tx,'u',1,id,'hola');assert.equal(queries.length,4);assert(!queries.some(q=>q.startsWith('INSERT')));assert(queries.some(q=>q.includes('PRAGMA')));assert(queries.some(q=>q.includes('sqlite_schema')));await assert.rejects(ctx.updateCommercialContext(tx,'other',2,id,'hola'),/source/)
})
for(const level of [1,2,3,4,5])test('face visibility5 expression follows visual ceiling'+level,()=>{
 const c=loader()('lib/runware-turbo-compositor.ts'),profile={model:'x',version:1,identity:{model:'x',trigger:'adult_trigger',weight:1},steps:4,CFGScale:1,width:512,height:768};const r=c.composeTurboPrompt({characterKey:'female_model',gender:'female',profile,level,faceLevel:5});assert.match(r.prompt,/natural, well-defined facial features/);const fields=JSON.parse(r.presentationSignature).fields;assert(['slight playful smile','warm amused expression'].includes(fields.expression));assert(r.prompt.includes(fields.expression));assert.match(fields.clothing,/opaque/);assert.doesNotMatch(r.prompt,/seductive playful expression/);assert.match(r.prompt,level<=3?/Maximum content: SFW/:/Maximum content: non-explicit sensuality only/)

})
test('F off uses original history including message IDs, excluding current appended turn',async t=>{
 const {setup}=require('./helpers/chat-operations-harness.cjs'),h=await setup(t);await h.db.execute("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('123456789',1,'user','garden')");let captured;
 const r=h.route({narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:false},audioReady:true,media:{mediaPreflight:async()=>({eligible:true,revision:0,state:{v:1,blocked:[],preferences:[]},explicit:false})},opportunities:{conversationalPhotoContext:(latest,history)=>{captured=history;return latest},prepareCommercialOpportunity:async()=>({enabled:false})}});assert.equal((await r.post({message:'hola'})).status,200);assert.equal(captured.length,1);assert(captured[0].id);assert.equal(captured[0].content,'garden')
})
