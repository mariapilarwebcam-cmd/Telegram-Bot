const {test}=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),path=require('node:path')
const {loader,root}=require('./helpers/narrative-memory-harness.cjs')
const load=loader(),protocol=load('lib/chat-auxiliary-protocol.ts'),signals=load('lib/commercial-signals.ts')
const turns=[{role:'user',content:'Quiero una foto en el jardin'}],f={v:1,fit:'yes',scene:'garden',source:{turn:0,start:22,end:28}}
for(const d of [false,true])for(const flag of [false,true])test('D/F one call650: '+d+'/'+flag,async()=>{
 let calls=0
 const delta={through:2,ops:[]},raw='Hola'+(d?'<D:dn>'+JSON.stringify(delta):'')+(flag?'<F:fn>'+JSON.stringify(f):'')
 const ai=loader({fetch:async(_url,init)=>{calls++;assert.equal(JSON.parse(init.body).max_tokens,650);return Response.json({choices:[{message:{content:raw},finish_reason:'stop'}]})}})('lib/ai.ts')
 const result=flag?await ai.generateCommercialChatResponse(turns,'prompt','NORMAL',d?'dn':undefined,'fn'):d?await ai.generateNarrativeChatResponse(turns,'prompt','NORMAL','dn'):{reply:await ai.generateChatResponse(turns,'prompt')}
 assert.equal(result.reply,'Hola');assert.equal(calls,1);if(flag)assert.equal(result.commercial.scene,'garden');if(d)assert.equal(result.delta.through,2)
})
for(const raw of ['Hola\n```json\n{"fit":','Hola```<Fwrong','Hola<Fwrong','Hola<Dwrong','Hola<F','Hola<F:fn>{','Hola<D:dn>{"through":2','Hola<F:fn>{"v":1,"v":2}','Hola\n{"fit":','Hola<'])test('auxiliary truncation hidden '+raw,()=>{const r=protocol.splitChatAuxiliary(raw,turns,'dn','fn');assert.equal(r.reply,'Hola');assert.equal(r.commercial,undefined)})
test('both appendices parsed independently in either order',()=>{const d='<D:dn>'+JSON.stringify({through:2,ops:[]}),fpart='<F:fn>'+JSON.stringify(f);for(const raw of ['Hola'+d+fpart,'Hola'+fpart+d]){const r=protocol.splitChatAuxiliary(raw,turns,'dn','fn');assert.equal(r.reply,'Hola');assert.equal(r.commercial.scene,'garden');assert.equal(r.delta.through,2)}})
test('no positive signal from negative source, assistant, or unknown memory',()=>{
 assert.equal(signals.validateCommercialSignal({...f,source:{turn:0,start:22,end:28}},[{role:'user',content:'No quiero fotos en el jardin'}]),undefined)
 assert.equal(signals.validateCommercialSignal({...f,source:{turn:10,start:0,end:6}},turns),undefined)
 assert.equal(signals.validateCommercialSignal(f,[{role:'assistant',content:turns[0].content}]),undefined)
})
test('030 preserves strict source ownership and ordering',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec("CREATE TABLE commercial_controls(user_id TEXT,character_id INTEGER,blocked INTEGER DEFAULT 0,PRIMARY KEY(user_id,character_id));CREATE TABLE user_characters(id INTEGER PRIMARY KEY,telegram_id TEXT);CREATE TABLE conversation_history(id INTEGER PRIMARY KEY,telegram_id TEXT,character_id INTEGER,role TEXT,content TEXT);INSERT INTO user_characters VALUES(1,'u'),(2,'other');INSERT INTO conversation_history VALUES(1,'u',1,'user','solo amistad'),(2,'u',1,'user','volvamos al tono habitual'),(3,'u',1,'user','Me gustan las fotos en el jardin');")
 const sql={async execute(q){if(typeof q==='string')q={sql:q};return {rows:db.prepare(q.sql).all(...(q.args||[]))}}},ctx=load('lib/commercial-context.ts')
 await assert.rejects(ctx.readCommercialContext(sql,'u',1),/schema/)
 db.exec(fs.readFileSync(path.join(root,'migrations/030_commercial_context.sql'),'utf8'))
 await ctx.updateCommercialContext(sql,'u',1,2,'volvamos al tono habitual');await ctx.updateCommercialContext(sql,'u',1,1,'solo amistad')
 assert.equal((await ctx.readCommercialContext(sql,'u',1)).state.pace.value,'usual')
 await ctx.updateCommercialContext(sql,'u',1,3,'Me gustan las fotos en el jardin');assert.equal((await ctx.readCommercialContext(sql,'u',1)).state.preferences[0].tag,'scene:garden')
 await assert.rejects(ctx.updateCommercialContext(sql,'other',2,1,'solo amistad'),/source/)
 assert.throws(()=>db.exec("UPDATE commercial_controls SET context_json='invalid'"),/CHECK/)
 assert.throws(()=>db.exec("UPDATE commercial_controls SET context_revision=-1"),/CHECK/)
})
test('reduced intensity preserves earned face rights and separates pool keys',()=>{
 const {compile}=require('./helpers/photo-rights-harness.cjs'),policy=require('./helpers/content-policy.cjs')
 const outfits=compile('lib/runware-turbo-outfits.ts',{'@/lib/outfits':compile('lib/outfits.ts'),'@/lib/content-policy':policy})
 const compositor=compile('lib/runware-turbo-compositor.ts',{'@/lib/runware-turbo-outfits':outfits,'@/lib/content-policy':policy})
 const profile={model:'x',version:1,identity:{model:'x',trigger:'adult_trigger',weight:1},steps:4,CFGScale:1,width:512,height:768}
 const full=compositor.composeTurboPrompt({characterKey:'female_model',gender:'female',profile,level:1,faceLevel:5}),hidden=compositor.composeTurboPrompt({characterKey:'female_model',gender:'female',profile,level:1,faceLevel:1})
 assert(full.prompt.includes('face may be fully visible'));assert(!full.prompt.includes('lingerie'));assert(hidden.prompt.includes('face completely hidden'))
 const pool=load('lib/runware-turbo-pool.ts');assert.notEqual(pool.buildTurboPoolKey({...full,characterKey:'female_model',profile,level:1}),pool.buildTurboPoolKey({...hidden,characterKey:'female_model',profile,level:1}))
})
test('copy covers72 identities and5levels without claims of generation',()=>{
 const copy=load('lib/commercial-copy.ts'),personalities=load('lib/character-personalities.ts')
 for(const key of Object.keys(personalities.CHARACTER_PERSONALITIES))for(let level=1;level<=5;level++){const split=key.indexOf('_'),c={gender:key.slice(0,split),archetype:key.slice(split+1),character_name:'Synthetic'};for(const language of ['es','en']){const text=copy.commercialInvitation(c,'generate','garden',language,level);assert(text.includes(language==='es'?'no esta generada':'not been generated'));assert(!text.includes('Me dijiste'))}}
})

test('negative scene preference does not globally block compatible photos',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec("CREATE TABLE commercial_controls(user_id TEXT,character_id INTEGER,blocked INTEGER DEFAULT 0,PRIMARY KEY(user_id,character_id));CREATE TABLE user_characters(id INTEGER PRIMARY KEY,telegram_id TEXT);CREATE TABLE conversation_history(id INTEGER PRIMARY KEY,telegram_id TEXT,character_id INTEGER,role TEXT,content TEXT);INSERT INTO user_characters VALUES(1,'u');INSERT INTO conversation_history VALUES(1,'u',1,'user','No me gustan las fotos en el jardin');");db.exec(fs.readFileSync(path.join(root,'migrations/030_commercial_context.sql'),'utf8'));const tx={async execute(q){if(typeof q==='string')q={sql:q};return {rows:db.prepare(q.sql).all(...(q.args||[]))}}};const result=await load('lib/commercial-context.ts').updateCommercialContext(tx,'u',1,1,'No me gustan las fotos en el jardin');assert.equal(result.blocked,0);assert.equal(result.state.preferences[0].choice,'avoid');assert.equal(result.state.preferences[0].tag,'scene:garden')
})

test('decline stops banner acceptance before asynchronous telemetry and waits for confirmed success',async()=>{
 const client=load('lib/commercial-client.ts');let stopped=false,confirmed=0,release;const response=new Promise(r=>release=r),events=[]
 const pending=client.declineCommercialOpportunity({stopPropagation(){stopped=true}},async(url,init)=>{assert.equal(stopped,true);events.push({url,body:JSON.parse(init.body)});return response},'a1234567-1234-4234-8234-123456789012',()=>confirmed++)
 assert.equal(stopped,true);assert.equal(confirmed,0);assert.equal(events[0].url,'/api/photos/events');assert.equal(events[0].body.kind,'explicit_rejection');release(Response.json({ok:true}));await pending;assert.equal(confirmed,1)
 await client.declineCommercialOpportunity({stopPropagation(){}},async()=>new Response('',{status:503}),'id',()=>confirmed++);assert.equal(confirmed,1)
})

for(const tamper of ['default','check'])test('030 reader rejects incompatible '+tamper,async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('CREATE TABLE commercial_controls(user_id TEXT,character_id INTEGER,blocked INTEGER DEFAULT 0,PRIMARY KEY(user_id,character_id));CREATE TABLE user_characters(id INTEGER PRIMARY KEY,telegram_id TEXT)');let ddl=fs.readFileSync(path.join(root,'migrations/030_commercial_context.sql'),'utf8');ddl=tamper==='default'?ddl.replace('DEFAULT 0 CHECK','DEFAULT 1 CHECK'):ddl.replace('<=2048','<=4096');db.exec(ddl);const tx={async execute(q){if(typeof q==='string')q={sql:q};return {rows:db.prepare(q.sql).all(...(q.args||[]))}}};await assert.rejects(load('lib/commercial-context.ts').readCommercialContext(tx,'u',1),/schema_incompatible/)
})
