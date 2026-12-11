'use strict'
const fs=require('fs'),path=require('path'),os=require('os'),vm=require('vm'),ts=require('typescript'),crypto=require('crypto'),{DatabaseSync}=require('node:sqlite')
const root=path.resolve(__dirname,'../..'),migration=fs.readFileSync(path.join(root,'migrations/026_maintenance_proactivity.sql'),'utf8'),fixedNow=Date.parse('2026-11-19T15:00:00.000Z')/1000
const proactiveMigration=fs.readFileSync(path.join(root,'migrations/040_proactive_conversation.sql'),'utf8')
function adapter(file,clock,options={}){
 const open=()=>{const d=new DatabaseSync(file);d.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=10000');d.function('unixepoch',()=>BigInt(clock.now));return d}
 const execute=(d,input)=>{const {sql,args=[]}=typeof input==='string'?{sql:input}:input;if(options.failSql?.(sql))throw Error('synthetic SQL failure');if(options.zeroSql?.(sql))return {rows:[],rowsAffected:0};const s=d.prepare(sql);if(s.columns().length)return {rows:s.all(...args),rowsAffected:d.prepare('SELECT changes() n').get().n};const r=s.run(...args);return {rows:[],rowsAffected:r.changes,lastInsertRowid:r.lastInsertRowid}}
 return {async execute(q){const d=open();try{return execute(d,q)}finally{d.close()}},async transaction(){const d=open();d.exec('BEGIN IMMEDIATE');let closed=false,statements=[];return {async execute(q){statements.push(typeof q==='string'?q:q.sql);return execute(d,q)},async commit(){d.exec('COMMIT');d.close();closed=true;if(options.lostCommit?.(statements))throw Error('synthetic commit response lost')},async rollback(){if(!closed){d.exec('ROLLBACK');d.close();closed=true}}}}}
}
function modules(db){const cache=new Map();function load(file){if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,{exports,Buffer,Date,Intl,JSON,URL,Request,Response,AbortSignal,AbortController,TextDecoder,setTimeout,clearTimeout,console:{log(){throw Error('payload logging forbidden')},info(){throw Error('payload logging forbidden')},warn(){throw Error('payload logging forbidden')},error(){throw Error('payload logging forbidden')}},fetch(){throw Error('real network forbidden')},process:{env:{}},require(id){if(id==='node:crypto')return crypto;if(id==='./character-catalog')return require('./character-catalog.cjs');if(id.startsWith('./'))return load('lib/'+id.slice(2)+'.ts');throw Error('Unexpected import '+id)}});return exports}return {load,schema:load('lib/automation-schema.ts'),maintenance:load('lib/maintenance-operations.ts'),preferences:load('lib/notification-preferences.ts'),proactive:load('lib/proactive-notifications.ts')}}
function setup(t,{migrate=true}={}){
 const temp=path.resolve(os.tmpdir());if(!temp.startsWith(root+path.sep))throw Error('TEMP must be isolated inside repository')
 const dir=fs.mkdtempSync(path.join(temp,'bl16-case-')),file=path.join(dir,'test.db'),clock={now:fixedNow},native=new DatabaseSync(file)
 native.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=10000');native.function('unixepoch',()=>BigInt(clock.now))
 native.exec("CREATE TABLE users(telegram_id TEXT PRIMARY KEY,language TEXT DEFAULT 'en',age_verified INTEGER DEFAULT 1,bot_blocked INTEGER DEFAULT 0,proactive_count INTEGER DEFAULT 0,last_proactive_at TEXT,last_active TEXT,updated_at TEXT,gems INTEGER DEFAULT 10);CREATE TABLE user_characters(id INTEGER PRIMARY KEY,telegram_id TEXT,gender TEXT,archetype TEXT,is_active INTEGER DEFAULT 1);INSERT INTO users(telegram_id,last_active)VALUES('123',datetime(unixepoch()-259200,'unixepoch')),('456',datetime(unixepoch()-259200,'unixepoch'));INSERT INTO user_characters VALUES(1,'123','female','model',1),(2,'456','male','actor',1);")
 native.exec(`CREATE TABLE conversation_history(id INTEGER PRIMARY KEY,telegram_id TEXT,character_id INTEGER,role TEXT,content TEXT,created_at TEXT DEFAULT(datetime('now')));
 INSERT INTO conversation_history(telegram_id,character_id,role,content,created_at) VALUES
 ('123',1,'user','Hello',datetime(unixepoch()-345600,'unixepoch')),('123',1,'assistant','Hi',datetime(unixepoch()-345600,'unixepoch')),
 ('456',2,'user','Hello',datetime(unixepoch()-345600,'unixepoch')),('456',2,'assistant','Hi',datetime(unixepoch()-345600,'unixepoch'));`)
 const reference=fs.readFileSync(path.join(root,'tests/fixtures/commercial-reference-schema.sql'),'utf8')
 for(const name of ['user_tag_scores','learned_triggers','photo_offers','subscriptions'])native.exec(reference.match(new RegExp('CREATE TABLE '+name+' \\([\\s\\S]*?\\n\\);'))[0])
 native.exec(fs.readFileSync(path.join(root,'tests/fixtures/outfit-legacy-schema.sql'),'utf8').match(/CREATE TABLE generated_images \([\s\S]*?\n\);/)[0])
 if(migrate)native.exec(migration+proactiveMigration)
 const options={},db=adapter(file,clock,options),m=modules(db)
 t.after(()=>{native.close();if(!path.resolve(dir).startsWith(root+path.sep))throw Error('unsafe cleanup');fs.rmSync(dir,{recursive:true,force:true})})
 return {file,native,clock,options,db,...m,consent:async(owner='123',zone='UTC')=>m.preferences.saveNotificationPreference(db,owner,{enabled:true,timezone:zone,version:0}),config:{token:'SYNTHETIC',appUrl:'https://app.invalid',deadline:Date.now()+30000}}
}
module.exports={setup,adapter,modules,migration,proactiveMigration,fixedNow,root}
