const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const {DatabaseSync}=require('node:sqlite')
const {webcrypto,createHmac}=require('node:crypto')
const ts=require('typescript')
const root=path.resolve(__dirname,'../..')
function compile(file,deps,extra={}) {
 const exports={}
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{
  compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS}}).outputText,{
  exports,Error,require(name){if(name==='@/lib/character-personalities')return require('./character-personalities.cjs');if(name==='@/lib/private-route')return require('./private-route-fixture.cjs');if(name==='@/lib/request-limits')return {limitPrivateRequest:async()=>({ok:true})};if(name==='@/lib/character-catalog')return require('./character-catalog.cjs');if(!(name in deps)&&['./chat-resource-policy','./chat-text-usage','./chat-auxiliary-protocol','./natural-chat','./dialogue-format','./immersive-progression','./audio-render-policy','./audio-preparation-protocol','./audio-wave-metrics','./audio-voice-contract-v3','./content-policy'].includes(name))return require('./content-policy.cjs').loadPresentationModule('lib/'+name.slice(2)+'.ts');if(!(name in deps)&&['@/lib/audio-preparation-protocol','@/lib/multimedia-context','@/lib/multimedia-personality'].includes(name))return require('./narrative-memory-harness.cjs').loader()(name.slice(2)+'.ts');if(!(name in deps))throw Error('Unexpected dependency '+name);return deps[name]},
  process:{env:{NEXT_PUBLIC_R2_PUBLIC_URL:'https://media.invalid',TELEGRAM_BOT_TOKEN:'synthetic-audio-token'}},
  console:{log(){},warn(){},error(){}},Buffer,URL,URLSearchParams,Response,Request,TextEncoder,Uint8Array,
  crypto:webcrypto,AbortSignal,AbortController,setTimeout,clearTimeout,fetch(){throw Error('Network forbidden')},
  ...extra
 },{filename:file})
 return exports
}
async function room(t,options={}) {
 // Current durable adapter on the existing full isolated multimedia fixture.
 const common=require('./multimedia-existing-fixture.cjs').fixture(t,{seed:false,legacyNullableInventory:true})
 const file=common.file,database=common.native
 database.exec("DELETE FROM user_characters;DELETE FROM users;INSERT INTO users(telegram_id,gems,purchased_gems,audio_tokens,audio_last_refill_at,language,first_name)VALUES('123456',100,100,2,datetime('now'),'en','Synthetic'),('999',0,0,0,datetime('now'),'en','Other');INSERT INTO user_characters(id,telegram_id,character_name,gender,archetype)VALUES(7,'123456','Synthetic','female','model'),(8,'999','Other','male','actor');INSERT INTO inventory_limits_activation VALUES(1,'test',1,0)")
 for(const migration of ['018_chat_operations.sql','029_narrative_memory.sql'])database.exec(fs.readFileSync(path.join(root,'migrations',migration),'utf8'))
 if(options.vip)database.exec("INSERT INTO subscriptions(id,telegram_id,status,expires_at)VALUES(1,'123456','active','2099-01-01 00:00:00')")
 const calls=[],faults=[],clock={seconds:0};database.function('unixepoch',()=>Math.floor(Date.now()/1000)+clock.seconds);let tail=Promise.resolve()
 const db={async execute(input){await tail;const {sql,args=[]}=typeof input==='string'?{sql:input}:input;const fault=faults.find(f=>f.remaining>0&&f.match.test(sql));if(fault){fault.remaining--;throw Error('synthetic SQL fault')}const statement=database.prepare(sql);if(statement.columns().length)return {rows:statement.all(...args),rowsAffected:database.prepare('SELECT changes() c').get().c};const result=statement.run(...args);return {rows:[],rowsAffected:result.changes,lastInsertRowid:result.lastInsertRowid}},async transaction(mode) {
   const previous=tail;let unlock;tail=new Promise(r=>unlock=r);await previous
   const connection=new DatabaseSync(file);connection.exec('PRAGMA foreign_keys=ON');connection.function('unixepoch',()=>Math.floor(Date.now()/1000)+clock.seconds);connection.exec(mode==='read'?'BEGIN':'BEGIN IMMEDIATE')
   let closed=false,mutated=false
   const close=()=>{if(!closed){closed=true;connection.close();unlock()}}
   return {
    async execute({sql,args=[]}) {
     const fault=faults.find(f=>f.remaining>0&&f.match.test(sql))
     if(fault){fault.remaining--;throw Error('synthetic SQL fault')}
     if(/^\s*(INSERT|UPDATE|DELETE)/i.test(sql))mutated=true
     const rows=connection.prepare(sql).all(...args)
     return {rows,rowsAffected:connection.prepare('SELECT changes() AS c').get().c}
    },
    async commit() {
     connection.exec('COMMIT');close()
     if(options.commitLost&&mutated){options.commitLost=false;throw Error('commit response lost')}
    },
    async rollback(){if(!closed){connection.exec('ROLLBACK');close()}}
   }
 }}
 const capacity=compile('lib/inventory-capacity.ts',{})
 const operations=compile('lib/inventory-operations.ts',{'node:crypto':require('node:crypto')})
 const http=compile('lib/inventory-operations-http.ts',{'@/lib/inventory-capacity':capacity,'@/lib/inventory-operations':operations,'@/lib/turso':{db}})
 const wav=Buffer.alloc(44);wav.write('RIFF');wav.writeUInt32LE(36,4);wav.write('WAVE',8)
 const audioObjects=new Map(),downloads=[]
 const privateR2={
   privateAudioNamespace:()=> 'synthetic-account/private-audio',
   privateAudioStorageReady:()=>options.storageReady!==false,
   async putPrivateAudio(key,buffer,signal) {
     calls.push('storage');if(options.storageFailure)throw Error('synthetic upload outcome unknown')
     if(options.pauseStorage)await options.pauseStorage()
     audioObjects.set(key,new Uint8Array(buffer))
   },
   async getPrivateAudio(key,signal) {
     downloads.push(key)
     if(options.downloadFailure)throw Error('synthetic secret must not escape')
     return options.missingObject?null:(audioObjects.get(key)??null)
   }
 }
 privateR2.streamPrivateAudio=async(key,signal)=>{const data=await privateR2.getPrivateAudio(key,signal);return data?{body:new Response(data).body,bytes:data.byteLength}:null}
 const storage=compile('lib/audio-storage.ts',{'@/lib/audio-r2':privateR2,'node:crypto':require('node:crypto')})
 const access=compile('lib/audio-access.ts',{'@/lib/turso':{db},'@/lib/audio-storage':storage,'@/lib/audio-r2':privateR2})
 const ai={
  assertDurableAudioProvidersReady(){},
  async generateShortAudioLine(...args) {
   calls.push('line');if(options.pauseLine)await options.pauseLine()
   if(options.lineFailure)throw Error('synthetic line timeout')
   return {text:'Synthetic voice',emotion:'neutral',exaggeration:0.5}
  },
  async generateAudio() {
   calls.push('tts')
   const d=database.prepare('SELECT * FROM inventory_audio_details ORDER BY operation_id DESC').get()
   if(d && (d.phrase_text!=='Synthetic voice'||d.phrase_state!=='finished'||d.tts_state!=='started'))throw Error('phrase not persisted')
   if(options.ttsFailure)throw Error('synthetic TTS unknown')
   return wav.toString('base64')
  }
 }
 const audio=compile('lib/audio-operations.ts',{'@/lib/turso':{db},'@/lib/inventory-operations':operations,
  '@/lib/inventory-operations-http':http,'@/lib/ai':ai,'@/lib/audio-storage':storage})
 const query=async(sql,args=[])=>database.prepare(sql).get(...args)||null
 const env={MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true',AUDIO_LEGACY_OPERATIONS_ENABLED:'true',TELEGRAM_BOT_TOKEN:'synthetic-audio-token'}
 const catalog=require('./content-policy.cjs').loadPresentationModule('lib/audio-voice-catalog.ts')
 env.AUDIO_VOICE_BINDINGS_JSON=JSON.stringify({version:1,voices:Object.fromEntries(Object.keys(catalog.AUDIO_VOICE_PROFILES).map(profile=>[profile,{voice_id:'fixture_'+profile,validated:false,rights:'synthetic',evidence_sha256:'a'.repeat(64)}]))})
 const adapter=require('./narrative-memory-harness.cjs').loader({env,'@/lib/turso':{db},'@/lib/ai':ai,'./ai':ai,'@/lib/audio-r2':privateR2,'./audio-r2':privateR2,'@/lib/audio-storage':storage,'@/lib/audio-operations':audio,'@/lib/inventory-operations':operations,'@/lib/inventory-operations-http':http})('lib/audio-operation-adapter.ts')
 const route=compile('app/api/generate-audio/route.ts',{
  'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}},
  '@/lib/audio-operation-adapter':adapter,'@/lib/audio-operations':audio,'@/lib/turso':{db,queryOne:query,execute:query},
  '@/lib/db-queries':{
   ensureUser:async()=>({...database.prepare('SELECT * FROM users').get(),language:'en'}),
   getCharacter:async(id,tid)=>query('SELECT * FROM user_characters WHERE id=? AND telegram_id=?',[id,tid]),
   countUserMessages:async()=>options.level||1,getActiveSubscription:async()=>options.vip?{}:null,
   ensureAudioTokensRefilled:async()=>2,
   insertGemTransaction:async()=>{calls.push('gem-ledger')}
  },
  '@/lib/ai':ai,'@/lib/levels':{getLevelFromMessages:()=>({level:options.level||1}),getAudioCost:()=>10},
  '@/lib/constants':{getLevelPersonality:()=> 'Synthetic personality'}
 },{process:{env}})
 const validator=compile('lib/validate-telegram.ts',{})
 const auth=compile('lib/telegram-auth.ts',{'./validate-telegram':validator})
 const generation=compile('app/api/audio-operations/generate/route.ts',{'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}},
  '@/lib/telegram-auth':auth,'@/app/api/generate-audio/route':route},{Headers})
 const content=compile('app/api/audio-operations/content/route.ts',{'@/lib/telegram-auth':auth,
  '@/lib/audio-access':access,'@/lib/audio-r2':privateR2})
 const status=compile('app/api/audio-operations/reconcile/route.ts',{'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}},
  '@/lib/telegram-auth':auth,'@/lib/audio-operations':audio,'@/lib/audio-operation-adapter':adapter})
 function signed(user=123456) {
  const values=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:user,first_name:'Synthetic'})})
  const check=[...values.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n')
  const secret=createHmac('sha256','WebAppData').update('synthetic-audio-token').digest()
  values.set('hash',createHmac('sha256',secret).update(check).digest('hex'));return values.toString()
 }
 const ID='a1234567-1234-4234-8234-123456789abc'
 const input={telegramId:'123456',characterId:7,requestId:ID,fingerprint:audio.audioFingerprint(7,{})}
 const snapshot={messages:[{role:'user',content:'...'}],prompt:'Synthetic',lang:'en',level:1,gender:'female'}
 return {database,db,clock,advance:seconds=>{if(!Number.isSafeInteger(seconds)||seconds<0)throw Error('invalid fixture clock');clock.seconds+=seconds},async generateHistoricalAudio(){const p=await audio.prepareAudio({...input,snapshot});if(p.kind!=='prepared')throw Error('historical fixture must reserve through real core');const result=await audio.executeAudio(p.id);return Response.json(result.body,{status:result.status})},audio,operations,http,storage,ai,calls,options,faults,input,snapshot,ID,audioObjects,downloads,
  token(key='free'){return database.prepare("INSERT INTO user_inventory(user_id,item_type,item_key)VALUES('123456','audio_token',?)").run(key)},
  async post(body={}){return route.POST(new Request('https://local.invalid/api/generate-audio',{method:'POST',
    headers:{'x-telegram-id-validated':'123456','content-type':'application/json'},body:JSON.stringify({character_id:7,request_id:ID,...body})}))},
  async signedPost(body={},user=123456,noAuth=false){return generation.POST(new Request('https://local.invalid/api/audio-operations/generate',{method:'POST',
    headers:{'content-type':'application/json',...(noAuth?{'x-telegram-id-validated':'123456'}:{authorization:'tma '+signed(user)}),
      'x-telegram-id-validated':'123456'},body:JSON.stringify({character_id:7,request_id:ID,...body})}))},
  async getContent(query='operation_id=1',user=123456,noAuth=false){return content.GET(new Request('https://local.invalid/api/audio-operations/content?'+query,{
    headers:{...(noAuth?{'x-telegram-id-validated':'123456'}:{authorization:'tma '+signed(user)})}
  }))},
  async reconcile(body={},user=123456,noAuth=false){return status.POST(new Request('https://local.invalid/api/audio-operations/reconcile',{method:'POST',
    headers:{'content-type':'application/json',...(noAuth?{'x-telegram-id-validated':'123456'}:{authorization:'tma '+signed(user)})},
    body:JSON.stringify({character_id:7,request_id:ID,...body})}))}
 }
}
module.exports={room,compile}
