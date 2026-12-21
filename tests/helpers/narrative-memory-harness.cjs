const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),{DatabaseSync}=require('node:sqlite')
const root=path.resolve(__dirname,'../..')
const compiledSources=new Map()
function loader(overrides={}){
 const cache=new Map()
 function load(file){
  if(cache.has(file))return cache.get(file)
  const exports={};cache.set(file,exports)
  if(!compiledSources.has(file))compiledSources.set(file,ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{fileName:file,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText);const source=compiledSources.get(file)
  vm.runInNewContext(source,{exports,Error,TextEncoder,structuredClone,Buffer,Response,Request,URL,AbortSignal,AbortController,Date,setTimeout,clearTimeout,...overrides.globals,crypto:require('node:crypto').webcrypto,process:{env:overrides.env??{}},console:overrides.globals?.console??{log(){},warn(){},error(){}},fetch:overrides.fetch||(()=>{throw Error('Network forbidden')}),require(id){if(id in overrides)return overrides[id];if(id.startsWith('node:'))return require(id);const resolved=id.startsWith('@/')?id.slice(2):id.startsWith('.')?path.posix.normalize(path.posix.join(path.posix.dirname(file),id)):null;if(resolved)return load(resolved+(fs.existsSync(path.join(root,resolved+'.ts'))?'.ts':'.tsx'));throw Error('Unexpected import '+id)}})
  return exports
 }
 return load
}
function fixture(t,file=':memory:',overrides={}){
 if(file!==':memory:'){const resolved=path.resolve(file);if(!resolved.startsWith(root+path.sep))throw Error('SQLite fixture must be inside repository');fs.mkdirSync(path.dirname(resolved),{recursive:true})}
 const native=new DatabaseSync(file);t.after(()=>native.close())
 native.exec("CREATE TABLE users(telegram_id TEXT PRIMARY KEY);CREATE TABLE user_characters(id INTEGER PRIMARY KEY,telegram_id TEXT,gender TEXT DEFAULT 'female',archetype TEXT DEFAULT 'best_friends_gf');CREATE TABLE conversation_history(id INTEGER PRIMARY KEY AUTOINCREMENT,telegram_id TEXT,character_id INTEGER,role TEXT,content TEXT);INSERT INTO users VALUES('u'),('other');INSERT INTO user_characters(id,telegram_id) VALUES(1,'u'),(2,'other');")
 native.exec(fs.readFileSync(path.join(root,'migrations/018_chat_operations.sql'),'utf8'))
 native.exec(fs.readFileSync(path.join(root,'migrations/029_narrative_memory.sql'),'utf8'))
 const db={async execute(q){if(typeof q==='string')q={sql:q};const rows=native.prepare(q.sql).all(...(q.args||[]));return {rows,rowsAffected:native.prepare('SELECT changes() n').get().n,lastInsertRowid:native.prepare('SELECT last_insert_rowid() n').get().n}}}
 const load=loader(overrides),lib=load('lib/narrative-memory.ts'),policy=load('lib/narrative-memory-policy.ts'),protocol=load('lib/narrative-memory-protocol.ts')
 async function state(){let s=await lib.createMemory(db,'u',1);return lib.mutateMemory(db,s,{type:'enabled',value:true})}
 function publish(s,text='Me gusta el cafe.',requestId,operationId,metadata={}){
  const id=operationId??require('node:crypto').randomUUID(),rid=requestId??'m1_'+s.epoch+'_'+require('node:crypto').randomUUID()
  if(!operationId)native.prepare("INSERT INTO chat_operations(id,user_id,request_id,character_id,intent_hash,message,penalty,history_slots,mode,units)VALUES(?,'u',?,1,'hash',?,0,1,'bonus',1)").run(id,rid,text)
  native.prepare("UPDATE chat_operations SET status='provider_started' WHERE id=?").run(id)
  native.prepare("UPDATE chat_operations SET status='response_ready',response_text='reply',metadata_json=? WHERE id=?").run(JSON.stringify(metadata),id)
  const a=native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'user',?)").run(text)
  const b=native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'assistant','reply')").run()
  native.prepare("UPDATE chat_operations SET status='published',user_message_id=?,assistant_message_id=?,result_json='{}' WHERE id=?").run(Number(a.lastInsertRowid),Number(b.lastInsertRowid),id)
  return {id,userId:Number(a.lastInsertRowid),source:Number(b.lastInsertRowid)}
 }
 return {native,db,load,lib,policy,protocol,state,publish}
}
function connect(native){
 const db={async execute(q){if(typeof q==='string')q={sql:q};const rows=native.prepare(q.sql).all(...(q.args||[]));return {rows,rowsAffected:native.prepare('SELECT changes() n').get().n}},async transaction(){native.exec('BEGIN IMMEDIATE');let active=true;return {execute:db.execute,async commit(){native.exec('COMMIT');active=false},async rollback(){if(active){native.exec('ROLLBACK');active=false}},close(){if(active){native.exec('ROLLBACK');active=false}}}}};return db
}
// Fixtures built on schemas before 039/041 exercise the original dual-mode readers.
const dualModeStyle={...loader()('lib/conversation-style.ts'),NATURAL_CONVERSATION_ENABLED:true,
 effectiveConversationStyle:value=>value==='immersive'?'immersive':'natural'}
module.exports={loader,fixture,root,connect,dualModeStyle}
