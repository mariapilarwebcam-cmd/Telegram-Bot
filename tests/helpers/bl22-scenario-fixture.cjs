'use strict'
// BL22-A synthetic shared SQLite; never a production schema certification.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),crypto=require('node:crypto'),assert=require('node:assert/strict'),ts=require('typescript'),{DatabaseSync}=require('node:sqlite')
const root=path.resolve(__dirname,'../..'),OWNER='123456789',OTHER='987654321',chain=require('./ton-usdt-fixture.cjs')
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),uuid=()=>crypto.randomUUID()
const compiled=new Map()
function schema(native,revision){
 native.exec('PRAGMA foreign_keys=ON;'+fs.readFileSync(path.join(root,'tests/fixtures/outfit-legacy-schema.sql'),'utf8'))
 // Reuse only the data-free economic DDL, not a test module (no accidental test registration).
 const econ=fs.readFileSync(path.join(root,'tests/gem-purchase-atomic-sqlite.test.cjs'),'utf8')
 for(const name of ['referral_commissions','gem_transactions','star_purchases']){const m=econ.match(new RegExp('CREATE TABLE '+name+' \\([\\s\\S]*?\\);'));if(!m)throw Error('fixture_schema_source_changed');native.exec(m[0])}
 const support=fs.readFileSync(path.join(root,'tests/fixtures/bl17-reference-schema.sql'),'utf8'),m=support.match(/CREATE TABLE support_conversations \([\s\S]*?\);/);if(!m)throw Error('fixture_support_schema_changed');native.exec(m[0])
 // Reviewed local definitions match the actual consumers, not BL20's unrelated message-pass projection.
 native.exec("CREATE TABLE subscriptions(id INTEGER PRIMARY KEY AUTOINCREMENT,telegram_id TEXT,plan TEXT,stars_paid INTEGER,telegram_charge_id TEXT,expires_at TEXT,status TEXT,cancelled_at TEXT);CREATE TABLE image_generations(id INTEGER PRIMARY KEY AUTOINCREMENT,telegram_id TEXT,character_id INTEGER,tag_key TEXT,model TEXT,level INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);CREATE TABLE photo_offers(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT,image_id INTEGER,character_id INTEGER,price_gems INTEGER,source TEXT,state TEXT DEFAULT 'locked',paid_with TEXT,created_at INTEGER DEFAULT(unixepoch()),unlocked_at INTEGER,UNIQUE(user_id,image_id));CREATE TABLE gacha_history(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT,cost_gems INTEGER,reward_tier TEXT,reward_details TEXT,created_at INTEGER DEFAULT(unixepoch()));CREATE TABLE reports(id INTEGER PRIMARY KEY AUTOINCREMENT,reporter_id TEXT NOT NULL,character_id INTEGER,message_id INTEGER,message_content TEXT,reason TEXT NOT NULL,details TEXT,status TEXT DEFAULT 'pending',created_at TEXT DEFAULT(datetime('now')));CREATE TABLE user_tag_scores(user_id TEXT,tag TEXT,score REAL,updated_at INTEGER,PRIMARY KEY(user_id,tag));CREATE TABLE learned_triggers(word TEXT NOT NULL,type TEXT NOT NULL DEFAULT 'heat',weight INTEGER DEFAULT 1,PRIMARY KEY(word,type));CREATE TABLE message_passes(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT,expires_at INTEGER,messages_limit INTEGER,messages_used INTEGER DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP);CREATE TABLE referrals(id INTEGER PRIMARY KEY AUTOINCREMENT,referrer_id TEXT,referred_id TEXT UNIQUE,reward_paid INTEGER DEFAULT 0);CREATE TABLE telegram_ids_seen(telegram_id TEXT PRIMARY KEY,first_seen_at TEXT DEFAULT CURRENT_TIMESTAMP);CREATE TABLE gem_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT,delta INTEGER,kind TEXT,ref TEXT);CREATE TABLE content_tags(photo_id INTEGER,tag TEXT,PRIMARY KEY(photo_id,tag));CREATE TABLE spend_state(user_id TEXT PRIMARY KEY,gems_spent_24h INTEGER DEFAULT 0,level TEXT,last_updated INTEGER,rest_until INTEGER)")
 const applied=fs.readdirSync(path.join(root,'migrations')).filter(p=>/^0(?:0[1-9]|1[0-9]|2[0-8])_.*\.sql$/.test(p)).sort()
 for(const p of applied)native.exec(fs.readFileSync(path.join(root,'migrations',p),'utf8'))
 for(const [owner,id]of [[OWNER,1],[OTHER,2]]){
 native.prepare("INSERT INTO users(telegram_id,first_name,gems,purchased_gems,bonus_gems,hook_used,hook_messages_remaining,age_verified,gender,interested_in,onboarding_complete,photo_tokens,photo_tokens_at,audio_tokens,audio_last_refill_at)VALUES(?,'Synthetic',0,0,0,1,0,1,'female','female',1,0,CAST(unixepoch() AS TEXT),NULL,NULL)").run(owner)
 native.prepare("INSERT INTO user_characters(id,telegram_id,character_name,gender,archetype)VALUES(?,?,'Synthetic','female','model')").run(id,owner)
 }
 native.exec("INSERT INTO gacha_outfits(id,name,prompt_tag,rarity)VALUES('outfit_maid_sexy','Synthetic maid','maid outfit','rare');INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level)VALUES('123456789',1,'prior_fixture','synthetic-historical-first-photo',1)")
 if(!revision)for(const migration of ['029_narrative_memory.sql','030_commercial_context.sql','031_visual_context.sql',
  ...fs.readdirSync(path.join(root,'migrations')).filter(p=>/^0(?:3[2-9]|4[0-5])_.*\.sql$/.test(p)&&!p.endsWith('.preflight.sql')&&!p.endsWith('.verify.sql')).sort()
 ]){try{const sql=fs.readFileSync(path.join(root,'migrations',migration),'utf8');native.exec(/^04[2-5]_/.test(migration)?sql.replace(/\r\n/g,'\n'):sql);applied.push(migration)}catch(error){throw Error(migration+': '+error.message)}}
 return applied
}
async function fixture(t,options={}){
 const dependencies=require('./bl22-revision-dependencies.cjs').forRevision(options.sourceRevision),compiler=dependencies.require('typescript')
 t.after(()=>dependencies.verify())
 const timed=(name,work)=>{if(!options.timing)return work();const start=process.hrtime.bigint();let busy=false;try{return work()}catch(e){busy=[5,6].includes(Number(e.errcode)&255)||/BUSY|LOCKED/.test(String(e.code));throw e}finally{options.timing(name,Number(process.hrtime.bigint()-start)/1e6,busy)}}
 const temp=path.resolve(os.tmpdir());assert.ok(temp.startsWith(root+path.sep),'Use existing isolated test runner TEMP')
 const dir=options.attachFile?path.dirname(path.resolve(options.attachFile)):fs.mkdtempSync(path.join(temp,'bl22-a-')),file=options.attachFile?path.resolve(options.attachFile):path.join(dir,'scenario.sqlite')
 assert.ok(file.startsWith(temp+path.sep),'Attached database must remain in disposable test root')
 if(options.attachFile)assert.ok(fs.statSync(file).isFile(),'Attach never creates or seeds a database')
 const native=timed('sqlite_open',()=>new DatabaseSync(file));let applied,clockOffset=options.clockOffsetSeconds??0
 const configure=c=>{c.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=10000');if(options.clockOffsetSeconds!==undefined)c.function('unixepoch',{varargs:true},(...args)=>{assert.equal(args.length,0,'Scoped lease clock supports unixepoch() only');return Math.floor(Date.now()/1000)+clockOffset})}
 configure(native)
 try{applied=options.attachFile?[]:timed('schema',()=>schema(native,options.sourceRevision))}catch(error){native.close();throw Object.assign(Error('BL22_SCHEMA_BLOCKED: '+error.message),{cause:error})}
 const calls={image:0,download:0,phrase:0,tts:0,put:0,get:0,rng:0,network:0},objects=new Map(),faults={},logs=[];let tail=Promise.resolve(),active=0
 const open=()=>timed('sqlite_open',()=>{const c=new DatabaseSync(file);configure(c);return c})
 const sqlHook=(phase,input,transaction)=>options.hooks?.execute?.(phase,typeof input==='string'?{sql:input,args:[]}:input,{transaction})
 const run=(c,input)=>timed('sqlite_statement',()=>{const x=typeof input==='string'?{sql:input,args:[]}:input,s=c.prepare(x.sql),args=x.args??[];if(s.columns().length){const rows=s.all(...args);return {rows,rowsAffected:Number(c.prepare('SELECT changes() n').get().n)}}const r=s.run(...args);return {rows:[],rowsAffected:Number(r.changes),lastInsertRowid:Number(r.lastInsertRowid)}})
 const db={async execute(input){const prior=tail;let release;tail=new Promise(r=>release=r);const queuedAt=process.hrtime.bigint();await prior;options.timing?.('fifo_wait',Number(process.hrtime.bigint()-queuedAt)/1e6,false);const c=open();try{await sqlHook('before',input,false);const result=run(c,input);await sqlHook('after',input,false);return result}finally{c.close();release()}},async executeMultiple(sql){const c=open();try{c.exec(sql)}finally{c.close()}},async transaction(mode='write'){
 let release;const prior=tail;tail=new Promise(r=>release=r);const queuedAt=process.hrtime.bigint();await prior;options.timing?.('fifo_wait',Number(process.hrtime.bigint()-queuedAt)/1e6,false);const c=open();timed('sqlite_begin',()=>c.exec(mode==='read'?'BEGIN':'BEGIN IMMEDIATE'));active++;let closed=false,payment=false;const statements=[]
 const close=()=>{if(!closed){closed=true;c.close();active--;release()}}
 return {get closed(){return closed},execute:async x=>{if(/INSERT\s+INTO\s+star_purchases/i.test(x.sql))payment=true;statements.push(typeof x==='string'?x:x.sql);await sqlHook('before',x,true);const result=run(c,x);await sqlHook('after',x,true);return result},async commit(){await options.hooks?.commit?.('before',{statements});timed('sqlite_commit',()=>c.exec('COMMIT'));close();await options.hooks?.commit?.('after',{statements});if(payment&&faults.loseCreditAck){faults.loseCreditAck=false;throw Error('synthetic_lost_credit_ack')}},async rollback(){if(!closed){try{timed('sqlite_rollback',()=>c.exec('ROLLBACK'))}finally{close()}}},close}
 }}
 t.after(async()=>{try{await options.beforeClose?.();assert.equal(active,0,'No live SQL transaction at cleanup');timed('fixture_cleanup',()=>{native.close();if(!options.attachFile){assert.equal(path.dirname(dir),temp);fs.rmSync(dir,{recursive:true,force:true})}})}finally{options.afterClose?.()}})
 const env={GEM_PROCESSOR_SECRET:'synthetic-bl22',TELEGRAM_BOT_TOKEN:'999:synthetic',TON_RECIPIENT_WALLET:chain.owner.toRawString(),NEXT_PUBLIC_ASSETS_BASE_URL:'https://assets.invalid',PHOTO_PRIVATE_DELIVERY_ENABLED:'true',MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true',IMAGE_LEGACY_OPERATIONS_ENABLED:'true',AUDIO_LEGACY_OPERATIONS_ENABLED:'true',COMMERCIAL_PHOTOS_ENABLED:'true',COMMERCIAL_PHOTO_POOL_ENABLED:'false',GIFT_EVENTS_ENABLED:'true',GIFT_PHOTO_OPERATIONS_ENABLED:'true',IMAGE_PROVIDER:'runware',PHOTO_R2_ACCOUNT_ID:'synthetic',PHOTO_R2_BUCKET_NAME:'private',PHOTO_R2_PRIVATE_CONFIRMED:'true'}
 Object.assign(env,options.env??{});if(!options.sourceRevision){env.CHARACTER_IMAGE_PROFILES_ENABLED='true';env.CHARACTER_IMAGE_PROFILE_ALLOWLIST='female_model';env.AUDIO_VOICE_BINDINGS_JSON=JSON.stringify({version:1,voices:Object.fromEntries(Object.keys(require('./narrative-memory-harness.cjs').loader()('lib/audio-voice-catalog.ts').AUDIO_VOICE_PROFILES).map(p=>[p,{voice_id:'fixture_'+p,validated:false,rights:'synthetic',evidence_sha256:'a'.repeat(64)}]))})}
 const effects=(name,payload)=>options.effect?options.effect(name,payload):Promise.resolve(undefined)
 const cache=new Map(),overrides=new Map(),sourceTrace=[],configuration={version:1,line:{provider:'openrouter',model:'synthetic'},tts:{provider:'deepinfra',model:'ResembleAI/chatterbox-multilingual',voice:'provider_default'}},rng=[]
 let tonFetch=()=>{throw Error('Unconfigured simulated TON response')}
 const network=()=>{calls.network++;throw Error('External network forbidden')}
 const math=Object.create(Math);math.random=()=>{calls.rng++;options.observe?.('rng');return rng.length?rng.shift():0.9}
 function load(file){
 if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports)
 const release=options.sourceRevision??'working',source=timed('source_read',()=>options.sourceRevision?require('node:child_process').execFileSync('git',['show',options.sourceRevision+':'+file],{cwd:root,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'},encoding:'utf8',maxBuffer:8*1024*1024}):fs.readFileSync(path.join(root,file),'utf8'))
 const key=release+':'+file+':'+sha(source);sourceTrace.push({file,release,sha256:sha(source)})
 if(!compiled.has(key))compiled.set(key,timed('transpile',()=>compiler.transpileModule(source,{compilerOptions:{module:compiler.ModuleKind.CommonJS,target:compiler.ScriptTarget.ES2022,esModuleInterop:true}})).outputText)
 vm.runInNewContext(compiled.get(key),{exports,Buffer,Uint8Array,TextEncoder,TextDecoder,URL,Request,Response,Headers,Error,Date:options.nowOffsetMilliseconds===undefined?Date:class extends Date{static now(){return Date.now()+options.nowOffsetMilliseconds}},JSON,Math:math,AbortSignal,AbortController,setTimeout,clearTimeout,crypto:crypto.webcrypto,process:{env},console:{log(){},warn(){},error(...args){logs.push(args.map(x=>typeof x==='string'?x:'[redacted]'))}},fetch:(...args)=>tonFetch(...args),require(id){
 if(id==='crypto'||id==='node:crypto')return crypto;if(id==='@ton/core')return dependencies.require(id);if(id==='sharp')return dependencies.require('sharp');if(id==='next/server')return {NextResponse:{json:(b,i)=>Response.json(b,i)}}
 const target=id.startsWith('@/')?id.slice(2)+'.ts':id.startsWith('.')?path.posix.normalize(path.posix.join(path.posix.dirname(file),id+'.ts')):null
 if(target&&overrides.has(target))return overrides.get(target);if(target)return load(target);throw Error('Forbidden dependency '+id)
 }},{filename:file});return exports
 }
 const turso={db,query:async(sql,args=[])=>(await db.execute({sql,args})).rows,queryOne:async(sql,args=[])=>(await db.execute({sql,args})).rows[0]??null,execute:(sql,args=[])=>db.execute({sql,args}),transaction:async()=>{throw Error('Unexpected batch API')}}
 overrides.set('lib/turso.ts',turso)
 overrides.set('lib/request-limits.ts',{limitPrivateRequest:async()=>({ok:true})})
 // Simulate historical invoice issuance to build TON receipts for reconciliation.
 overrides.set('lib/digital-purchase-policy.ts',{TON_DIGITAL_PURCHASES_ENABLED:true})
 overrides.set('lib/private-route.ts',require('./private-route-fixture.cjs'))
 overrides.set('lib/telegram-auth.ts',{authenticateTelegramRequest:async request=>({ok:true,telegramId:request.headers.get('x-synthetic-owner')||OWNER})})
 const put=async(key,b,signal)=>{signal?.throwIfAborted();calls.put++;if(options.effect)await effects('put',{key,bytes:Buffer.from(b)});else objects.set(key,Buffer.from(b))},get=async(key,signal)=>{signal?.throwIfAborted();calls.get++;return options.effect?await effects('get',{key}):objects.get(key)??null}
 overrides.set('lib/photo-r2.ts',{privatePhotoStorageReady:()=>true,privatePhotoNamespace:()=> 'synthetic/private',putPrivatePhoto:put,getPrivatePhoto:get,validPhotoBytes:b=>b.length>=12&&Buffer.from(b).toString('ascii',8,12)==='WEBP',checkPrivatePhotoAvailable:async key=>(options.effect?await effects('get',{key}):objects.get(key))?'available':'missing'})
 overrides.set('lib/audio-r2.ts',{privateAudioStorageReady:()=>true,privateAudioNamespace:()=> 'synthetic/audio',putPrivateAudio:put,getPrivateAudio:get})
 overrides.set('lib/r2-upload.ts',{buildTagKey:(a,g,m,l)=>[a,g,m,l].join('_'),downloadImage:network,uploadToR2:network})
 const pixels=await require('sharp')({create:{width:32,height:48,channels:3,background:'#407080'}}).webp().toBuffer()
 overrides.set('lib/image-download.ts',{downloadRunwareImage:async(url,signal)=>{signal?.throwIfAborted();calls.download++;await effects('download',{});assert.equal(new URL(url).hostname,'im.runware.ai');return {buffer:pixels,contentType:'image/webp',width:32,height:48}}})
 overrides.set('lib/image-provider-factory.ts',{createImageProvider:async()=>{assert.equal(active,0,'Provider factory outside transactions');return {providerId:'runware',modelId:options.sourceRevision?'synthetic':'runware:z-image@turbo',...(options.sourceRevision?{}:{identityProfile:load('lib/image-generation-profile.ts').resolveImageGenerationProfile({gender:'female',archetype:'model'})}),capabilities:options.sourceRevision?{referenceImages:true,characterLora:false,architecture:'sdxl'}:{referenceImages:false,characterLora:true,architecture:'z_image_turbo'},provider:{generate:async input=>{assert.equal(active,0);calls.image++;await effects('image',{});await input.attempt?.onReference('synthetic-task-'+calls.image);return {imageUrl:'https://im.runware.ai/synthetic.webp'}}}}}})
 overrides.set('lib/ai.ts',{assertDurableAudioProvidersReady(){},getDurableAudioProviderSnapshot:()=>configuration,generateShortAudioLine:async()=>{calls.phrase++;await effects('phrase',{});return {text:'Synthetic audio',emotion:'warm',exaggeration:options.sourceRevision?0.4:0.5}},generateAudio:async()=>{calls.tts++;await effects('tts',{});return Buffer.from('RIFF0000WAVEsynthetic-audio').toString('base64')}})
 const one=(sql,args=[])=>native.prepare(sql).get(...args),count=(table,where='',args=[])=>Number(one('SELECT COUNT(*) n FROM '+table+(where?' WHERE '+where:''),args).n)
 const balance=(owner=OWNER)=>one('SELECT gems,purchased_gems,bonus_gems,photo_tokens,audio_tokens,audio_last_refill_at FROM users WHERE telegram_id=?',[owner])
 const request=(body,owner=OWNER)=>new Request('https://local.invalid/synthetic',{method:'POST',headers:{'Content-Type':'application/json','x-synthetic-owner':owner,Authorization:'Bearer synthetic-bl22'},body:JSON.stringify(body)})
 async function post(file,body,owner=OWNER){const r=await load(file).POST(request(body,owner));return {status:r.status,body:await r.json()}}
 const lib=load('lib/db-queries.ts'),constants=load('lib/constants.ts')

 async function stars(type='gems',index=1){
 const catalog=type==='hybrid'?constants.HYBRID_PACKAGES:type==='messages'?constants.MESSAGE_PACKAGES:constants.STAR_PACKAGES,pkg=catalog[index];assert.ok(pkg,'Real catalog package')
 const plan=load('lib/gem-payments.ts').resolveStarPurchase({invoice_payload:(type==='hybrid'?'hybrid_purchase_':type==='messages'?'message_purchase_':'gem_purchase_')+index,currency:'XTR',total_amount:Number(pkg.stars)});assert.equal(plan.ok,true)
 const payload='stars_v1_'+crypto.randomBytes(16).toString('hex'),charge='synthetic-'+uuid()
 await lib.createStarsInvoice({invoice_payload:payload,bot_id:'999',telegram_id:OWNER,package_index:index,plan:plan.plan})
 // Captured Telegram facts only: no applied marker, balance or subscription is inserted here.
 await db.execute({sql:"INSERT INTO stars_payment_inbox(bot_id,telegram_charge_id,telegram_id,invoice_payload,currency,total_amount)VALUES('999',?,?,?,'XTR',?)",args:[charge,OWNER,payload,Number(pkg.stars)]})
 const body={provider:'stars',telegram_id:OWNER,telegram_charge_id:charge,invoice_payload:payload,currency:'XTR',total_amount:Number(pkg.stars)}
 return {plan:plan.plan,body,apply:()=>post('app/api/bot/gem-payments/route.ts',body)}
 }
 async function cryptoPayment(){
 const issued=await post('app/api/create-crypto-invoice/route.ts',{package_type:'gems',package_id:1,request_id:uuid()});assert.equal(issued.status,200,JSON.stringify(issued))
 const reference=issued.body.payment_data.reference,inv=await lib.getCryptoInvoice(reference,OWNER)
 const f=chain.fixture([chain.transfer(reference,BigInt(inv.expected_amount_units))],{reference});tonFetch=f.dependencies.fetch
 // Contract verifier, invoice and economic service are real; only TON transport is simulated.
 const service=load('lib/crypto-purchase-service.ts')
 return {invoice:inv,apply:()=>service.checkCryptoPurchase(OWNER,reference),plan:JSON.parse(inv.plan_json)}
 }
 async function vip(method){
 const plan=constants.VIP_PLANS.find(p=>p.id==='weekly');assert.ok(plan)
 if(method==='stars'){
 const reference='vip_sub_weekly_'+OWNER+'_'+uuid()
 await db.execute({sql:"INSERT INTO vip_invoices(reference,telegram_id,payment_method,plan,days,expected_amount_units,currency)VALUES(?,?,'stars',?,?,?,'XTR')",args:[reference,OWNER,plan.id,plan.days,plan.stars]})
 const r=await db.execute({sql:"INSERT INTO vip_payment_inbox(bot_id,telegram_charge_id,invoice_reference,telegram_id,currency,paid_amount_units)VALUES('999',?,?,?,'XTR',?)",args:['synthetic-vip-'+uuid(),reference,OWNER,plan.stars]})
 return {reference,apply:()=>load('lib/vip-payments.ts').applyVipPayment(db,{method:'stars',inboxId:Number(r.lastInsertRowid)})}
 }
 const core=load('lib/vip-ton-intents.ts'),id=uuid(),row=await core.createVipTonIntent(db,OWNER,id,{id:plan.id,days:plan.days,amountUnits:constants.usdtToUnits(plan.crypto_price)},chain.owner.toRawString())
 const f=chain.fixture([chain.transfer(row.reference,BigInt(row.expected_amount_units))],{reference:row.reference});tonFetch=f.dependencies.fetch
 return {reference:row.reference,requestId:id,apply:()=>core.confirmVipTonIntent(db,OWNER,id,{trace_id:f.root.transaction.hash})}
 }
 async function chat(id=uuid(),owner=OWNER){
 const core=load('lib/chat-operations.ts'),input={owner,characterId:1,requestId:id,message:'Synthetic message',penalty:0,isVip:!!one("SELECT id FROM subscriptions WHERE telegram_id=? AND status='active' AND expires_at>datetime('now')",[owner]),vipLimit:200,hookGrant:5},r=await core.reserveChat(db,input)
 let op=r.operation
 if(op.status==='reserved'&&await core.beginChatProvider(db,op)){calls.chat=(calls.chat??0)+1;await effects('chat',{});await core.storeChatResponse(db,op,'Synthetic response',{is_vip:input.isVip});op=await core.publishChat(db,op,5);await core.chatPresentation(db,op,JSON.parse(op.result_json));op=await core.getChatOperation(db,owner,id)}
 return {operation:op,body:core.chatOperationBody(op)}
 }
 const imageInput=(id=uuid(),extra={})=>({owner:OWNER,characterId:1,requestId:id,fingerprint:'bl22-image:'+id,body:{photo_protocol:1,is_direct_request:true},recent:[],userHint:'',signal:new AbortController().signal,deadlineAt:Date.now()+60000,...extra})
 const image=input=>load('lib/image-operation-adapter.ts').dispatchProtectedImage(input)
 const audioInput=(id=uuid(),extra={})=>({owner:OWNER,characterId:1,requestId:id,body:{request_id:id,character_id:1,recent_messages:[]},signal:new AbortController().signal,deadlineAt:Date.now()+60000,...extra})
 const audio=input=>load('lib/audio-operation-adapter.ts').dispatchProtectedAudio(input)
 const spin=(id=uuid(),owner=OWNER,intent={protocol:1,kind:'standard',interested_in:'female'})=>load('lib/gacha-operations.ts').spinOnce(db,owner,{request_id:id,intent})
 const giftAdapter=()=>load('lib/gift-photo-adapter.ts')
 const giftService=()=>load('lib/gift-events.ts').createGiftEventService(db,{env,assertAssignmentReady:sql=>giftAdapter().assertGiftAssignmentReady(sql),generate:network})
 const assign=(key=uuid(),owner=OWNER)=>giftService().public.create({userId:owner,characterId:1,outfitKey:'outfit_maid_sexy',idempotencyKey:key})
 const gift=eventId=>giftAdapter().createDurableGiftPhotoWorker(db).process({userId:OWNER,characterId:1,eventId})
 function integrity(){dependencies.verify();assert.equal(one('PRAGMA integrity_check').integrity_check,'ok');assert.deepEqual(native.prepare('PRAGMA foreign_key_check').all(),[]);assert.equal(calls.network,0)}
 return {sourceTrace,advanceClock:seconds=>{assert.ok(Number.isSafeInteger(seconds)&&seconds>=0);assert.notEqual(options.clockOffsetSeconds,undefined);clockOffset+=seconds},db,native,file,dir,applied,env,load,one,count,balance,stars,cryptoPayment,vip,chat,imageInput,image,audioInput,audio,spin,assign,gift,calls,objects,faults,rng,request,post,integrity,owner:OWNER,other:OTHER}
}
module.exports={fixture,OWNER,OTHER,uuid,sha}
