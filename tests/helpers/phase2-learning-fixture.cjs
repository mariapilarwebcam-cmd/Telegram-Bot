const fs=require('fs'),path=require('path'),crypto=require('crypto'),{DatabaseSync}=require('node:sqlite'),{loader,dualModeStyle}=require('./narrative-memory-harness.cjs');
const root=path.resolve(__dirname,'../..'),temp=path.join(root,'.local-test-tmp');fs.mkdirSync(temp,{recursive:true});
function fixture(t,{feedback=true}={}){
 const dir=fs.mkdtempSync(path.join(temp,'phase2-')),file=path.join(dir,'test.sqlite'),a=new DatabaseSync(file);
 a.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(telegram_id TEXT PRIMARY KEY,created_at TEXT DEFAULT CURRENT_TIMESTAMP);CREATE TABLE user_characters(id INTEGER PRIMARY KEY,telegram_id TEXT);CREATE TABLE conversation_history(id INTEGER PRIMARY KEY AUTOINCREMENT,telegram_id TEXT,character_id INTEGER,role TEXT,content TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,reaction TEXT);INSERT INTO users(telegram_id)VALUES('u'),('other');INSERT INTO user_characters VALUES(1,'u'),(2,'other'),(3,'u');");
 a.exec(fs.readFileSync(path.join(root,'migrations/018_chat_operations.sql'),'utf8'));a.exec(fs.readFileSync(path.join(root,'migrations/029_narrative_memory.sql'),'utf8'));
 if(feedback){a.exec('CREATE TABLE recovery_jobs(name TEXT PRIMARY KEY)');a.exec(fs.readFileSync(path.join(root,'migrations/033_individual_learning.sql'),'utf8'))}
 const b=new DatabaseSync(file);b.exec('PRAGMA foreign_keys=ON');
 const adapter=n=>({async execute(q){if(typeof q==='string')q={sql:q};const st=n.prepare(q.sql);if(st.columns().length)return {rows:st.all(...(q.args??[])),rowsAffected:n.prepare('SELECT changes() n').get().n};const r=st.run(...(q.args??[]));return {rows:[],rowsAffected:r.changes,lastInsertRowid:r.lastInsertRowid}},async transaction(){n.exec('BEGIN IMMEDIATE');let active=true;const self=adapter(n);return {execute:self.execute,async commit(){n.exec('COMMIT');active=false},async rollback(){if(active){n.exec('ROLLBACK');active=false}},close(){if(active){n.exec('ROLLBACK');active=false}}}}});
 const A=adapter(a),B=adapter(b),load=loader({'./conversation-style':dualModeStyle}),memory=load('lib/narrative-memory.ts'),learning=load('lib/narrative-learning.ts');
 t.after(()=>{a.close();b.close();if(!dir.startsWith(temp+path.sep))throw Error('unsafe fixture path');fs.rmSync(dir,{recursive:true,force:true})});
 async function activate(owner='u',character=1){let s=await memory.createMemory(A,owner,character);return memory.mutateMemory(A,s,{type:'enabled',value:true})}
 function publish(state,text,delta,reply='Synthetic reply',extra={}){
  const id=crypto.randomUUID(),rid='m1_'+state.epoch+'_'+crypto.randomUUID();
  a.prepare("INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units)VALUES(?,?,?,?,?,?,0,1,'bonus',1)").run(id,state.user_id,rid,state.character_id,'intent',text);
  a.prepare("UPDATE chat_operations SET status='provider_started' WHERE id=?").run(id);
  const packet=delta?{v:2,epoch:state.epoch,status:'complete',map:[0],delta}:undefined;
  a.prepare("UPDATE chat_operations SET status='response_ready',response_text=?,metadata_json=? WHERE id=?").run(reply,JSON.stringify({narrative_epoch:state.epoch,...(packet?{learning:packet}:{}),...extra}),id);
  const user=Number(a.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES(?,?,'user',?)").run(state.user_id,state.character_id,text).lastInsertRowid);
  const assistant=Number(a.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES(?,?,'assistant',?)").run(state.user_id,state.character_id,reply).lastInsertRowid);
  a.prepare("UPDATE chat_operations SET status='published',user_message_id=?,assistant_message_id=?,result_json='{}' WHERE id=?").run(user,assistant,id);
  return {id,user,assistant}
 }
 return {a,b,A,B,load,memory,learning,activate,publish};
}
module.exports={fixture,loader,root};
