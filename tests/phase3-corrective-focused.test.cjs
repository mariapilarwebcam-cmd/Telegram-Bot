const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const {fixture:base,root}=require('./helpers/phase2-learning-fixture.cjs');
const reply='Estoy contenta de compartir esta tarde contigo.',turns=[{role:'user',content:'Hola'}];
async function setup(t){
 const h=base(t);for(const f of ['031_visual_context.sql','034_relationship_context.sql'])h.a.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'));
 const r=h.load('lib/relationship-context.ts'),p=h.load('lib/relationship-context-protocol.ts'),state=await h.activate(),frame=await r.readRelationship(h.A,'u',1,0,state),op=h.publish(state,'Hola',undefined,reply);
 const delta=confidence=>p.relationshipChange([1,1,1,0,reply.length,...(confidence===undefined?[]:[confidence])],turns,reply);
 assert.equal(await r.applyRelationship(h.A,frame,op.id,delta(2),turns,reply),true);
 return {...h,r,p,state,delta};
}
function age(h){
 const past=Math.floor(Date.now()/1000)-6*3600,row=h.a.prepare('SELECT state_json FROM relationship_context_states').get(),doc=JSON.parse(row.state_json);doc.feeling.at=past;
 h.a.prepare('UPDATE relationship_context_states SET state_json=?,revision=revision+1').run(JSON.stringify(doc));
 h.a.prepare("UPDATE conversation_history SET created_at=datetime(?,'unixepoch')").run(past);return past;
}
async function publish(h,frame,delta){const op=h.publish(h.state,'Hola',undefined,reply);return {op,saved:await h.r.applyRelationship(h.A,frame,op.id,delta,turns,reply)}}
test('a new emotion omitting confidence never revives a disposition expired before admission',async t=>{
 const h=await setup(t);age(h);const frame=await h.r.readRelationship(h.A,'u',1,1);assert.equal(frame.expired,true);assert.equal(frame.view.confidence,0);
 assert.equal((await publish(h,frame,h.delta())).saved,true);
 const next=await h.r.readRelationship(h.B,'u',1,2);assert.equal(next.view.emotion,'joy');assert.equal(next.view.confidence,0);assert.equal(next.document.feeling.confidence,0);
});
test('expiry without a new emotional delta is cleared once and cannot reappear on the following turn',async t=>{
 const h=await setup(t);age(h);const frame=await h.r.readRelationship(h.A,'u',1,1);assert(frame.expired);
 assert.equal((await publish(h,frame,undefined)).saved,true);
 const next=await h.r.readRelationship(h.B,'u',1,2);assert.equal(next.document.feeling,undefined);assert.equal(next.view.confidence,0);
 let queried=0;const db={transaction:async()=>{queried++;throw Error('unexpected')}};
 assert.equal(await h.r.applyRelationship(db,next,'unused',undefined,turns,reply),false);assert.equal(queried,0);
});
test('active conversation retains effective confidence despite an old initial emotional timestamp',async t=>{
 const h=await setup(t);age(h);h.a.exec("UPDATE conversation_history SET created_at=datetime('now')");
 const frame=await h.r.readRelationship(h.A,'u',1,1);assert.equal(frame.expired,false);assert.equal(frame.view.confidence,2);
 assert((await publish(h,frame,h.delta())).saved);assert.equal((await h.r.readRelationship(h.B,'u',1,2)).view.confidence,2);
});
test('expiry between admission and publication cannot be masked by the current published exchange',async t=>{
 const h=await setup(t),frame=await h.r.readRelationship(h.A,'u',1,1);assert.equal(frame.view.confidence,2);
 h.a.exec("UPDATE conversation_history SET created_at=datetime('now','-6 hours')");
 assert((await publish(h,frame,h.delta())).saved);assert.equal((await h.r.readRelationship(h.B,'u',1,2)).view.confidence,0);
});
test('an explicit newly evidenced confidence remains allowed after expiry',async t=>{
 const h=await setup(t);age(h);const frame=await h.r.readRelationship(h.A,'u',1,1);
 assert((await publish(h,frame,h.delta(1))).saved);assert.equal((await h.r.readRelationship(h.B,'u',1,2)).view.confidence,1);
});
test('familiarity survives emotional expiry and only the expired feeling is removed',async t=>{
 const h=await setup(t),event=h.publish(h.state,'Nuestro picnic juntos.',undefined);
 const state=await h.memory.saveMemory(h.A,h.state,{...h.state.memory,items:[{id:'experience',kind:'event',text:'Nuestro picnic juntos.',key:'shared:picnic',source:event.user,start:0,end:22,confirmed:true}]});
 h.state=state;age(h);const frame=await h.r.readRelationship(h.A,'u',1,2,state);assert.equal(frame.view.familiarity,1);
 assert((await publish(h,frame,undefined)).saved);const next=await h.r.readRelationship(h.B,'u',1,3);assert.equal(next.view.familiarity,1);assert.equal(next.document.feeling,undefined);
});
test('two connections still reject stale revisions and consent revocation after consolidation of reads',async t=>{
 const h=await setup(t),frame=await h.r.readRelationship(h.A,'u',1,1),other=await h.r.readRelationship(h.B,'u',1,1);
 assert((await publish(h,frame,h.delta())).saved);const op=h.publish(h.state,'Hola',undefined,reply);
 assert.equal(await h.r.applyRelationship(h.B,other,op.id,h.delta(),turns,reply),false);
 const current=await h.r.readRelationship(h.B,'u',1,3);await h.memory.mutateMemory(h.A,h.state,{type:'enabled',value:false});
 assert.equal(await h.r.applyRelationship(h.B,current,op.id,h.delta(),turns,reply),false);
});
test('joined publication validation still rejects altered actual assistant bytes',async t=>{
 const h=await setup(t),frame=await h.r.readRelationship(h.A,'u',1,1),op=h.publish(h.state,'Hola',undefined,reply);
 h.a.prepare("UPDATE conversation_history SET content='Different bytes' WHERE id=?").run(op.assistant);
 assert.equal(await h.r.applyRelationship(h.B,frame,op.id,h.delta(),turns,reply),false);
});
test('existing-state update performs seven reads including all validators and one CAS write',async t=>{
 const h=await setup(t),frame=await h.r.readRelationship(h.A,'u',1,1),op=h.publish(h.state,'Hola',undefined,reply),sql=[];
 const db={transaction:async mode=>{const tx=await h.A.transaction(mode);return {...tx,execute:async q=>{sql.push(typeof q==='string'?q:q.sql);return tx.execute(q)}}}};
 assert(await h.r.applyRelationship(db,frame,op.id,h.delta(),turns,reply));
 const reads=sql.filter(s=>/^\s*(SELECT|PRAGMA|WITH)\b/i.test(s)),writes=sql.filter(s=>/^\s*(INSERT|UPDATE|DELETE)\b/i.test(s));
 assert.equal(reads.length,7);assert.equal(writes.length,1);assert(reads.some(s=>s.includes('sqlite_schema')));assert(reads.some(s=>s.includes('PRAGMA foreign_keys')));assert(reads.some(s=>s.includes('actual_reply')));assert(writes[0].includes('revision=?'));
});

test('expiry while the provider is running is cleaned even when it returns no emotional delta',async t=>{
 const h=await setup(t),frame=await h.r.readRelationship(h.A,'u',1,1);assert.equal(frame.expired,false);
 const now=Date.now;Date.now=()=>now()+6*3600000;
 try{
  assert((await publish(h,frame,undefined)).saved);const next=await h.r.readRelationship(h.B,'u',1,2);assert.equal(next.document.feeling,undefined);assert.equal(next.view.confidence,0);
 }finally{Date.now=now}
});
