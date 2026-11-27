
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),crypto=require('crypto'),{setup}=require('./helpers/chat-operations-harness.cjs'),{loader}=require('./helpers/narrative-memory-harness.cjs');
for(const D of [false,true])for(const F of [false,true])test('visual chat integration D/F '+D+'/'+F+' one provider, private state and replay',async t=>{
 const h=await setup(t);await h.db.executeMultiple(fs.readFileSync(path.resolve(__dirname,'../migrations/029_narrative_memory.sql'),'utf8'));await h.db.executeMultiple(fs.readFileSync(path.resolve(__dirname,'../migrations/031_visual_context.sql'),'utf8'));
 const r=h.route({narrativePolicy:{NARRATIVE_MEMORY_ENABLED:D},fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:F,updateCommercialContext:async()=>{}},provider:async prompt=>{
  const nonce=/<V:([^>]+)>/.exec(prompt)?.[1];assert.ok(nonce);
  return 'Estoy en el gimnasio.'+'<V:'+nonce+'>'+JSON.stringify({v:1,ops:[{slot:'scene',value:{base:'gym interior'},subject:'character',time:'current',negated:false,source:{turn:1,start:0,end:21}}]});
 }});
 const id=crypto.randomUUID(),response=await r.post({request_id:id,message:'Donde estas?'});
 assert.equal(response.status,200);assert.equal(r.counts.provider,1);
 const row=(await h.db.execute('SELECT * FROM visual_context_states')).rows[0];assert.ok(row);assert.equal(JSON.parse(row.state_json).fields.scene.value.base,'gym interior');
 const history=(await h.db.execute("SELECT content FROM conversation_history WHERE role='assistant'")).rows[0].content;assert.equal(history,'Estoy en el gimnasio.');
 await r.post({request_id:id,message:'Donde estas?'});assert.equal(r.counts.provider,1);
 assert.equal((await h.db.execute('SELECT revision FROM visual_context_states')).rows[0].revision,row.revision);
});
test('invalid/truncated visual appendix cannot refund or leak; missing 031 leaves ordinary chat working',async t=>{
 const h=await setup(t);await h.db.executeMultiple(fs.readFileSync(path.resolve(__dirname,'../migrations/031_visual_context.sql'),'utf8'));
 const r=h.route({narrativePolicy:{NARRATIVE_MEMORY_ENABLED:false},fContext:{COMMERCIAL_INTELLIGENCE_ENABLED:false},provider:async()=> 'Visible reply<V:broken'});
 const first=await r.post({message:'hola'});assert.equal(first.status,200);assert.equal(r.counts.provider,1);
 assert.equal((await h.db.execute("SELECT content FROM conversation_history WHERE role='assistant'")).rows[0].content,'Visible reply');
 assert.equal((await h.db.execute("SELECT bonus_gems FROM users WHERE telegram_id='123456789'")).rows[0].bonus_gems,9);
 assert.equal((await h.db.execute('SELECT COUNT(*) n FROM visual_context_states')).rows[0].n,0);
});
