'use strict'
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),crypto=require('node:crypto')
const base=require('./photo-rights-harness.cjs'),ROOT=path.resolve(__dirname,'../..'),OWNER='123'
const TOKEN='synthetic-bl14-token'
function signed(owner=OWNER,age=0){const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)-age),user:JSON.stringify({id:Number(owner),first_name:'Synthetic'})});const text=[...p.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');const secret=crypto.createHmac('sha256','WebAppData').update(TOKEN).digest();p.set('hash',crypto.createHmac('sha256',secret).update(text).digest('hex'));return 'tma '+p.toString()}
function routes(db,options={}){
 const counts={ensure:0,tx:0,network:0},cache=new Map(),logs=[]
 const wrapped={execute:input=>db.execute(input),async transaction(mode){counts.tx++;const tx=await db.transaction(mode);return options.transaction?options.transaction(tx):tx}}
 const deps={
  '@/lib/turso':{db:wrapped,execute:async(sql,args)=>wrapped.execute({sql,args}),queryOne:async(sql,args)=>(await wrapped.execute({sql,args})).rows[0]??null},
  '@/lib/db-queries':{ensureUser:async owner=>{counts.ensure++;return (await db.execute({sql:'SELECT telegram_id FROM users WHERE telegram_id=?',args:[owner]})).rows[0]??null}},
  './request-limits':{limitPrivateRequest:async(_owner,kind)=>typeof options.admission==='function'?options.admission(kind):options.admission??{ok:true}},
  './request-recovery':{recoveryRequest:async()=>false},
  'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}}
 }
 function load(file){if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(ROOT,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports,structuredClone,Buffer,URL,URLSearchParams,Request,Response,Headers,Blob,TextDecoder,TextEncoder,Uint8Array,AbortSignal,AbortController,Date,crypto:crypto.webcrypto,setTimeout,clearTimeout,process:{env:{TELEGRAM_BOT_TOKEN:TOKEN}},console:{log:(...args)=>logs.push(args),error:(...args)=>logs.push(args)},fetch(){counts.network++;throw Error('Network forbidden')},require(id){if(id==='node:crypto')return crypto;if(id in deps)return deps[id];if(id.startsWith('@/'))return load(id.slice(2)+'.ts');if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(file),id+'.ts')));throw Error('Unexpected import '+id)}},{filename:file});return exports}
 const report=load('app/api/report/route.ts').POST,react=load('app/api/react/route.ts').POST
 function request(kind,body,settings={}){if(kind==='report'&&body&&typeof body==='object'&&!Array.isArray(body)&&!('request_id' in body))body={...body,request_id:crypto.randomUUID()};return new Request('https://local.invalid/api/'+kind,{method:'POST',headers:{...(settings.auth===null?{}:{Authorization:settings.auth??signed()}),...settings.headers},body:JSON.stringify(body)})}
 return {counts,logs,load,report,react,request,post:(body,settings)=>report(request('report',body,settings)),reaction:(body,settings)=>react(request('react',body,settings))}
}
function setup(t,options={}){const h=base.room(t);h.native.exec("UPDATE users SET telegram_id='123' WHERE telegram_id='u';UPDATE user_characters SET telegram_id='123' WHERE telegram_id='u';UPDATE user_characters SET archetype='demon_girl' WHERE id=1;INSERT INTO conversation_history(id,telegram_id,character_id,role,content)VALUES(10,'123',1,'assistant','server evidence'),(11,'123',1,'user','own text'),(12,'123',3,'assistant','other own conversation'),(20,'other',2,'assistant','private other evidence');");
 // DDL from the user-provided production schema export, 2026-11-16.
 h.native.exec("CREATE TABLE reports(id INTEGER PRIMARY KEY AUTOINCREMENT,reporter_id TEXT NOT NULL,character_id INTEGER,message_id INTEGER,message_content TEXT,reason TEXT NOT NULL,details TEXT,status TEXT DEFAULT 'pending',created_at TEXT DEFAULT(datetime('now')));CREATE INDEX idx_reports_created ON reports(created_at DESC);CREATE INDEX idx_reports_reporter ON reports(reporter_id);CREATE INDEX idx_reports_status ON reports(status);CREATE TABLE learned_triggers(word TEXT NOT NULL,type TEXT NOT NULL DEFAULT 'heat',weight INTEGER DEFAULT 1,PRIMARY KEY(word,type));")
 if(options.migrate!==false)h.native.exec(fs.readFileSync(path.join(ROOT,'migrations/025_content_feedback_idempotency.sql'),'utf8'))
 return {...h,...routes(h.db),routes:options=>routes(h.db,options)}
}
module.exports={setup,routes,signed,OWNER,ROOT}
