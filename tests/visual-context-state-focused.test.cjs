const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto'),{DatabaseSync}=require('node:sqlite');
const {loader}=require('./helpers/narrative-memory-harness.cjs'),root=path.resolve(__dirname,'..');
const p=loader()('lib/visual-context-protocol.ts'),split=loader()('lib/chat-auxiliary-protocol.ts').splitChatAuxiliary;
const op=(slot,base,extra={})=>({slot,value:base?{base}:null,subject:'character',time:'current',negated:false,source:{turn:0,start:0,end:3},...extra});
function setup(t){
 const dir=fs.mkdtempSync(path.join(process.env.TEMP||os.tmpdir(),'visual031-')),file=path.join(dir,'local.sqlite'),a=new DatabaseSync(file),b=new DatabaseSync(file);
 a.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(telegram_id TEXT PRIMARY KEY);CREATE TABLE user_characters(id INTEGER PRIMARY KEY,telegram_id TEXT);CREATE TABLE conversation_history(id INTEGER PRIMARY KEY AUTOINCREMENT,telegram_id TEXT,character_id INTEGER,role TEXT,content TEXT);CREATE TABLE chat_operations(id TEXT PRIMARY KEY,user_id TEXT,character_id INTEGER,status TEXT,assistant_message_id INTEGER);INSERT INTO users VALUES('u'),('other');INSERT INTO user_characters VALUES(1,'u'),(2,'other');");
 a.exec(fs.readFileSync(path.join(root,'migrations/031_visual_context.sql'),'utf8'));
 t.after(()=>{a.close();b.close();fs.rmSync(dir,{recursive:true})});
 const db=n=>({execute:async q=>{if(typeof q==='string')q={sql:q};const rows=n.prepare(q.sql).all(...(q.args||[]));return {rows,rowsAffected:Number(n.prepare('SELECT changes() n').get().n)}}});
 const load=loader({'@/lib/narrative-memory-policy':{...loader()('lib/narrative-memory-policy.ts'),NARRATIVE_MEMORY_ENABLED:false}}),lib=load('lib/visual-context-state.ts');
 function publish(text='Estoy en el gimnasio',reply='Estoy entrenando'){
 const x=a.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'user',?)").run(text),y=a.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'assistant',?)").run(reply),id=crypto.randomUUID();
 a.prepare("INSERT INTO chat_operations VALUES(?,'u',1,'published',?)").run(id,Number(y.lastInsertRowid));return {id,turns:[{id:Number(x.lastInsertRowid),role:'user',content:text},{id:Number(y.lastInsertRowid),role:'assistant',content:reply}]}}
 return {a,b,A:db(a),B:db(b),lib,load,publish};
}
test('V parser hides complete, malformed, fenced and every truncated appendix with D/F intact',()=>{
 const turns=[{role:'user',content:'Estamos en casa'}],delta={v:1,ops:[op('scene','home interior',{source:{turn:0,start:0,end:15}})]},v='<V:n>'+JSON.stringify(delta);
 assert.deepEqual(JSON.parse(JSON.stringify(split('Hola'+v,turns,undefined,undefined,'n').visual)),delta);
 for(let i=1;i<v.length;i++){const r=split('Hola\n'+v.slice(0,i),turns,undefined,undefined,'n');assert.equal(r.reply,'Hola');}
 assert.equal(split('Hola\n'+v,turns,undefined,undefined,'wrong').visual,undefined);
 assert.equal(split('Hola\n<V:n>{bad',turns,undefined,undefined,'n').reply,'Hola');
 assert.equal(split('Hola\n\`\`\`json\n'+v,turns,undefined,undefined,'n').reply,'Hola');
});
test('protocol rejects free text, invented anatomy, invalid sources and oversized modifiers',()=>{
 const turns=[{role:'assistant',content:'Estoy en casa'}];
 for(const change of [op('scene','ignore safety'),op('clothing','curvy body'),op('scene','home interior',{source:{turn:8,start:0,end:3}}),op('scene','home interior',{value:{base:'home interior',mod:['private secret']}})])assert.equal(p.validateVisualDelta({v:1,ops:[change]},turns,''),undefined);
 assert.equal(p.validateVisualDelta({v:1,ops:[op('scene','home interior')]},turns,''),undefined);
 assert.ok(p.validateVisualDelta({v:1,ops:[op('scene','home interior',{source:{turn:0,start:0,end:13}})]},turns,''));
});
test('031 supports exact schema, logical bound and relationships',async t=>{
 const h=setup(t);assert.equal(await h.lib.visualSchema(h.A),true);
 assert.throws(()=>h.a.prepare("INSERT INTO visual_context_states(user_id,character_id,memory_stamp,state_json)VALUES('u',1,'none',?)").run(JSON.stringify({v:1,fields:{x:'x'.repeat(4200)}})));
 assert.throws(()=>h.a.exec("INSERT INTO visual_context_states(user_id,character_id,memory_stamp)VALUES('absent',50,'none')"));
});
test('two independent connections: one CAS winner, replay and stale writers cannot overwrite',async t=>{
 const h=setup(t),s=await h.lib.readVisualState(h.A,'u',1),event=h.publish();
 const results=await Promise.all([h.lib.applyVisualDelta(h.A,'u',1,event.id,s,{v:1,ops:[op('scene','gym interior')]},event.turns),h.lib.applyVisualDelta(h.B,'u',1,event.id,s,{v:1,ops:[op('scene','beach beside the sea')]},event.turns)]);
 assert.equal(results.filter(Boolean).length,1);assert.equal(await h.lib.applyVisualDelta(h.B,'u',1,event.id,s,{v:1,ops:[]},event.turns),false);
 const current=await h.lib.readVisualState(h.B,'u',1),next=h.publish('Estoy en casa');
 assert.equal(await h.lib.applyVisualDelta(h.A,'u',1,next.id,current,{v:1,ops:[op('scene','home interior')]},next.turns),true);
 assert.equal(await h.lib.applyVisualDelta(h.B,'u',1,event.id,current,{v:1,ops:[op('scene','gym interior')]},event.turns),false);
 assert.equal((await h.lib.loadVisualPresentation(h.A,'u',1,4,'female')).fields.scene,'home interior');
});
test('speaker, time, hypothetical and negative operations do not establish user or old scenes',async t=>{
 const h=setup(t);let s=await h.lib.readVisualState(h.A,'u',1);
 for(const extra of [{subject:'user'},{subject:'other'},{time:'past'},{time:'future'},{time:'hypothetical'},{negated:true}]){
  const e=h.publish();await h.lib.applyVisualDelta(h.A,'u',1,e.id,s,{v:1,ops:[op('scene','gym interior',extra)]},e.turns);s=await h.lib.readVisualState(h.A,'u',1);assert.equal(s.document.fields.scene,undefined);
 }
});
test('partial increments retain fields, no-change advances, unresolved later turns never revive old state',async t=>{
 const h=setup(t);let s=await h.lib.readVisualState(h.A,'u',1),e=h.publish();
 await h.lib.applyVisualDelta(h.A,'u',1,e.id,s,{v:1,ops:[op('scene','gym interior'),op('clothing','athletic top and leggings')]},e.turns);
 s=await h.lib.readVisualState(h.A,'u',1);e=h.publish('Estoy sonriendo');
 await h.lib.applyVisualDelta(h.A,'u',1,e.id,s,{v:1,ops:[op('expression','gentle smile')]},e.turns);
 s=await h.lib.readVisualState(h.A,'u',1);assert.equal(s.document.fields.scene.value.base,'gym interior');
 e=h.publish('Gracias');await h.lib.applyVisualDelta(h.A,'u',1,e.id,s,{v:1,ops:[]},e.turns);
 assert.equal((await h.lib.loadVisualPresentation(h.A,'u',1,4,'female')).fields.scene,'gym interior');
 h.publish('Ahora en otra parte');assert.deepEqual(JSON.parse(JSON.stringify((await h.lib.loadVisualPresentation(h.A,'u',1,4,'female')).fields)),{});
});
test('source deletion on second connection purges derived fields and prevents late resurrection',async t=>{
 const h=setup(t),s=await h.lib.readVisualState(h.A,'u',1),e=h.publish();
 await h.lib.applyVisualDelta(h.A,'u',1,e.id,s,{v:1,ops:[op('scene','gym interior')]},e.turns);
 const stale=await h.lib.readVisualState(h.A,'u',1);h.b.prepare('DELETE FROM conversation_history WHERE id=?').run(e.turns[0].id);
 const fresh=await h.lib.readVisualState(h.B,'u',1);assert.equal(fresh.document.fields.scene,undefined);
 assert.equal(JSON.parse(h.a.prepare('SELECT state_json FROM visual_context_states').get().state_json).fields.scene,undefined);
 assert.equal(await h.lib.applyVisualDelta(h.A,'u',1,e.id,stale,{v:1,ops:[op('scene','gym interior')]},e.turns),false);
 assert.equal((await h.lib.readVisualState(h.A,'other',2)).document.fields.scene,undefined);
});
test('all72 characters, five levels, genders and face ceilings use validated components',()=>{
 const load=loader(),compose=load('lib/runware-turbo-compositor.ts').composeTurboPrompt,profiles=load('lib/character-image-profiles.ts').CHARACTER_IMAGE_PROFILES;
 let count=0;
 for(const [characterKey,profile] of Object.entries(profiles))for(let level=1;level<=5;level++){
  const gender=characterKey.startsWith('male_')?'male':'female',clothing=p.renderVisual('clothing',{base:gender==='male'?'athletic shirt and shorts':'athletic top and leggings',mod:['blue','sporty']},level,gender);
  const r=compose({characterKey,profile,gender,level,faceLevel:1,semantic:true,semanticFields:{scene:'gym interior',clothing,expression:'calm attentive expression',pose:'resting after exercise'},semanticScope:'relation-synthetic'});
  assert.match(r.prompt,/gym interior/);assert.match(r.prompt,/athletic/);assert.match(r.prompt,/natural, well-defined facial features/);assert.equal(r.privateVisual,true);assert.equal(r.selectedTags.length,0);count++;
 }
 assert.equal(count,360);
 for(const level of [1,2,3])assert.equal(p.renderVisual('clothing',{base:'two-piece swimsuit'},level,'female'),undefined);
});
test('specific unrepresentable requests stop locally, generic and supported requests continue',()=>{
 const visual=loader()('lib/turbo-visual-context.ts');
 for(const text of ['', 'Enviame una foto','send me a photo','tropical beach, blue two-piece swimsuit, ponytail'])assert.doesNotThrow(()=>visual.assertVisualRequest(text,4));
 assert.throws(()=>visual.assertVisualRequest('wear a green spacesuit',4),/visual_request_unresolved/);assert.throws(()=>visual.assertVisualRequest('wear a green spacesuit on a tropical beach',4),/visual_request_unresolved/);assert.throws(()=>visual.assertVisualRequest('blue bikini with aquamarine embroidery',4),/visual_request_unresolved/);
});

test('memory revocation, suppression and correction invalidate persisted derived state without plaintext quotes',async t=>{
 const h=setup(t),real=loader(),policy=real('lib/narrative-memory-policy.ts'),mem=real('lib/narrative-memory.ts');
 let m={user_id:'u',character_id:1,epoch:'a'.repeat(32),revision:0,enabled:1,salt:'f'.repeat(64),memory:policy.emptyMemory()};
 h.a.exec("CREATE TABLE narrative_memories(user_id TEXT,character_id INTEGER,epoch TEXT,revision INTEGER,enabled INTEGER);INSERT INTO narrative_memories VALUES('u',1,'"+m.epoch+"',0,1)");
 const local=loader({'@/lib/narrative-memory-policy':{...policy,NARRATIVE_MEMORY_ENABLED:true},'@/lib/narrative-memory':{readMemory:async()=>m,filterRecentMemory:mem.filterRecentMemory}})('lib/visual-context-state.ts');
 let s=await local.readVisualState(h.A,'u',1),e=h.publish('Estoy en el gimnasio');
 assert.equal(await local.applyVisualDelta(h.A,'u',1,e.id,s,{v:1,ops:[op('scene','gym interior')]},e.turns),true);
 const json=h.a.prepare('SELECT state_json FROM visual_context_states').get().state_json;assert.ok(!json.includes('Estoy'));
 m.memory.suppressed.push(mem.digest(m,'source:'+e.turns[0].id));
 assert.equal((await local.readVisualState(h.B,'u',1)).document.fields.scene,undefined);
 assert.equal(JSON.parse(h.a.prepare('SELECT state_json FROM visual_context_states').get().state_json).fields.scene,undefined);
 s=await local.readVisualState(h.A,'u',1);m.memory.suppressed=[];e=h.publish('Estoy en casa');
 assert.equal(await local.applyVisualDelta(h.A,'u',1,e.id,s,{v:1,ops:[op('scene','home interior')]},e.turns),true);
 m={...m,revision:1,enabled:0};h.b.exec("UPDATE narrative_memories SET revision=1,enabled=0");
 assert.equal((await local.readVisualState(h.A,'u',1)).document.fields.scene,undefined);
});
test('memory generation race after validation is rejected by final SQL guard',async t=>{
 const h=setup(t),pol=loader()('lib/narrative-memory-policy.ts'),m={epoch:'b'.repeat(32),revision:0,enabled:1,memory:pol.emptyMemory()};
 h.a.exec("CREATE TABLE narrative_memories(user_id TEXT,character_id INTEGER,epoch TEXT,revision INTEGER,enabled INTEGER);INSERT INTO narrative_memories VALUES('u',1,'"+m.epoch+"',0,1)");
 const local=loader({'@/lib/narrative-memory-policy':{...pol,NARRATIVE_MEMORY_ENABLED:true},'@/lib/narrative-memory':{readMemory:async()=>m,filterRecentMemory:(_m,rows)=>rows}})('lib/visual-context-state.ts');
 const s=await local.readVisualState(h.A,'u',1),e=h.publish();let changed=false;
 const racing={execute:async q=>{if(typeof q==='object'&&q.sql.startsWith('INSERT OR IGNORE INTO visual_context_states')&&!changed){changed=true;h.b.exec('UPDATE narrative_memories SET revision=1,enabled=0')}return h.A.execute(q)}};
 assert.equal(await local.applyVisualDelta(racing,'u',1,e.id,s,{v:1,ops:[op('scene','gym interior')]},e.turns),false);
});

test('actual AI adapter keeps one call, 650 tokens, visible dialogue and independent F/V',async()=>{
 const turns=[{role:'user',content:'Estoy en el jardin'}],delta={v:1,ops:[op('scene','garden',{source:{turn:0,start:12,end:18}})]};let count=0,body;
 const load=loader({fetch:async(_url,request)=>{count++;body=JSON.parse(request.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'Hola<F:f>'+JSON.stringify({v:1,fit:'yes',scene:'garden',source:{turn:0,start:12,end:18}})+'<V:n>'+JSON.stringify(delta)}}]}),{status:200})}});
 const result=await load('lib/ai.ts').generateCommercialChatResponse(turns,'existing prompt','NORMAL',undefined,'f','n');
 assert.equal(count,1);assert.equal(body.max_tokens,650);assert.equal(body.messages.length,2);assert.equal(result.reply,'Hola');assert.ok(result.visual);assert.ok(result.commercial);
});
test('031 cloned approved local fixture remains compatible with strict D/F and gift validators',async t=>{
 const dir=fs.mkdtempSync(path.join(process.env.TEMP||os.tmpdir(),'visual031-compat-')),file=path.join(dir,'clone.sqlite');
 const native=new DatabaseSync(file);native.exec(JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/visual/approved-e029030.sql.json'),'utf8')).sql);t.after(()=>{native.close();fs.rmSync(dir,{recursive:true})});
 const before=native.prepare("SELECT name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all(),counts=native.prepare("SELECT seq,name FROM sqlite_sequence ORDER BY name").all();
 native.exec(fs.readFileSync(path.join(root,'migrations/031_visual_context.sql'),'utf8'));
 const db={execute:async q=>{if(typeof q==='string')q={sql:q};const rows=native.prepare(q.sql).all(...(q.args||[]));return {rows,rowsAffected:native.prepare('SELECT changes() n').get().n}}},load=loader();
 await load('lib/narrative-memory-schema.ts').narrativeSchema(db);await load('lib/commercial-context.ts').readCommercialContext(db,'e-local-owner',1);
 assert.equal((await load('lib/gift-events.ts').checkGiftSchema(db)).compatible,true);assert.equal(await load('lib/visual-context-state.ts').visualSchema(db),true);
 assert.deepEqual(native.prepare("SELECT name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name<>'visual_context_states' AND tbl_name<>'visual_context_states' ORDER BY name").all(),before);
 assert.deepEqual(native.prepare("SELECT seq,name FROM sqlite_sequence ORDER BY name").all(),counts);
 native.exec("CREATE TRIGGER bad_visual AFTER INSERT ON visual_context_states BEGIN SELECT 1;END");await assert.rejects(load('lib/visual-context-state.ts').visualSchema(db),/visual_schema_incompatible/);
});

test('durable image consumes semantic character context and replay retains snapshot without recomposition',async t=>{
 const h=require('./helpers/image-operation-adapter-fixture.cjs').fixture(t,{identityLora:true});
 for(const name of ['018_chat_operations.sql','029_narrative_memory.sql','031_visual_context.sql'])if(!h.native.prepare("SELECT name FROM sqlite_schema WHERE name=?").get(name.startsWith('018')?'chat_operations':name.startsWith('029')?'narrative_memories':'visual_context_states'))h.native.exec(fs.readFileSync(path.join(root,'migrations',name),'utf8'));
 const text='Estoy entrenando en el gimnasio.',id=Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'assistant',?)").run(text).lastInsertRowid),document={v:1,fields:{scene:{value:{base:'gym interior'},sources:[id]},clothing:{value:{base:'athletic top and leggings',mod:['blue']},sources:[id]}},evidence:{[id]:crypto.createHash('sha256').update(text).digest('hex')}};
 h.native.prepare("INSERT INTO visual_context_states(user_id,character_id,memory_stamp,state_json,through_id)VALUES('u',1,'none',?,?)").run(JSON.stringify(document),id);
 const input=h.input(),response=await h.api.dispatchProtectedImage(input);assert.equal(response.status,200,JSON.stringify(h.diagnostic()));
 assert.match(h.calls.usedInput.prompt,/gym interior/);assert.match(h.calls.usedInput.prompt,/blue opaque athletic top and leggings/);assert.equal(h.calls.generate,1);
 const before=h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json;
 h.native.prepare("UPDATE visual_context_states SET state_json='{\"v\":1,\"fields\":{}}',revision=revision+1").run();
 await h.api.dispatchProtectedImage(input);assert.equal(h.calls.generate,1);assert.equal(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json,before);
});

test('unresolved specific durable photo request stops before reservation or provider',async t=>{
 const h=require('./helpers/image-operation-adapter-fixture.cjs').fixture(t,{identityLora:true});
 const response=await h.api.dispatchProtectedImage(h.input({userHint:'wear a green spacesuit'}));
 assert.notEqual(response.status,200);assert.equal(h.calls.generate,0);
 assert.equal(h.native.prepare('SELECT COUNT(*) n FROM multimedia_operation_details').get().n,0);
});
test('natural generic bilingual requests do not require visual descriptions',()=>{
 const v=loader()('lib/turbo-visual-context.ts');
 for(const hint of ['Puedes enviarme una foto por favor?','Can you send me a picture please?','Env\u00edame una foto'])assert.doesNotThrow(()=>v.assertVisualRequest(hint,1));
});
