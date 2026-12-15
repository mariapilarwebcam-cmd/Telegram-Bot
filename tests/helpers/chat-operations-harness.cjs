'use strict'
const fs=require('node:fs'),path=require('node:path')
const {setup:baseSetup,loader,OWNER}=require('./crypto-invoice-harness.cjs')
const {economicFixture}=require('../ton-gem-integration.test.cjs')
const root=path.resolve(__dirname,'../..')
const catalog=require('./character-catalog.cjs')
const launchStyle=require('./narrative-memory-harness.cjs').loader()('lib/conversation-style.ts')
const bothStyles={...launchStyle,NATURAL_CONVERSATION_ENABLED:true,effectiveConversationStyle:value=>value==='immersive'?'immersive':'natural'}
function core(launch=false){return loader({'node:crypto':require('node:crypto'),'./constants':catalog.constants,'./conversation-style':launch?launchStyle:bothStyles})('lib/chat-operations.ts')}
function route(db,options={}){
 const real=economicFixture().loadDbQueries(db).lib,counts={provider:0,personalityLevels:[]}
 const presentation=options.realPrompts?require('./content-policy.cjs').loadPresentationModule('lib/ai.ts'):null
 const sql=async(text,args=[])=>db.execute({sql:text,args})
 const chat=core(options.launch)
 const naturalLoader=require('./narrative-memory-harness.cjs')
 const realNatural=naturalLoader.loader({fetch:options.realTransport??(async(_url,init)=>{
  const payload=JSON.parse(init.body)
  counts.provider++;counts.prompt=payload.messages[0].content;counts.messages=payload.messages.slice(1)
  const content=options.provider?await options.provider(counts.prompt):'Synthetic response'
  return Response.json({choices:[{message:{content},finish_reason:'stop'}]})
 })})('lib/ai.ts')
 const queries={...real,updateLastActive:async()=>{},getReferralByReferred:async()=>null,
   getSpendState:async()=>options.rest?{level:'rest'}:null,
   getActiveSubscription:async()=>options.vip?{id:1}:null,
   getRecentMessages:async(...args)=>{if(options.historyError)throw Error('synthetic history failure');return real.getRecentMessages(...args)}}
 const post=loader({
  '@/lib/conversation-style':options.launch?launchStyle:bothStyles,
  '@/lib/narrative-learning':{...require('./narrative-memory-harness.cjs').loader()('lib/narrative-learning.ts'),...options.narrativeLearning},
  'node:crypto':require('node:crypto'),
  '@/lib/commercial-media':{...require('./narrative-memory-harness.cjs').loader()('lib/commercial-media.ts'),...options.media},
  '@/lib/commercial-audio':{audioCommercialReady:async()=>!!options.audioReady,synchronizeAudioCommerce:async()=>{}},
  '@/lib/commercial-followups':require('./narrative-memory-harness.cjs').loader()('lib/commercial-followups.ts'),
  '@/lib/commercial-media-learning':require('./narrative-memory-harness.cjs').loader()('lib/commercial-media-learning.ts'),
  '@/lib/chat-resource-policy':{...require('./narrative-memory-harness.cjs').loader()('lib/chat-resource-policy.ts'),...(options.profile?{economicProfile:async()=>({profile:options.profile,evidence:'test_fixture'})}:{})},
  '@/lib/commercial-context':{...require('./narrative-memory-harness.cjs').loader()('lib/commercial-context.ts'),...options.fContext},
  '@/lib/chat-operations':options.beforeReserve?{...chat,reserveChat:async(...args)=>{await options.beforeReserve();return chat.reserveChat(...args)}}:chat,
  '@/lib/narrative-memory-policy':{...require('./narrative-memory-harness.cjs').loader()('lib/narrative-memory-policy.ts'),...options.narrativePolicy},
  '@/lib/narrative-memory':{...require('./narrative-memory-harness.cjs').loader()('lib/narrative-memory.ts'),...(options.historyError?{readMemory:async()=>null,readMemoryPrivacy:async()=>null}:{}),...options.narrativeMemory},
  ...(options.relationship?{'@/lib/relationship-context':options.relationship}:{}),
  '@/lib/content-policy':require('./content-policy.cjs'),
  '@/lib/character-personalities':{...require('./character-personalities.cjs'),composeCharacterPersonality:input=>{counts.personalityLevels.push(input.level);return require('./character-personalities.cjs').composeCharacterPersonality(input)}},
  '@/lib/character-catalog':catalog,
  '@/lib/db-queries':queries,
  '@/lib/turso':{db,queryOne:async(s,a)=>(await sql(s,a)).rows[0]??null,query:async(s,a)=>(await sql(s,a)).rows,execute:sql},
  '@/lib/constants':{...catalog.constants,getLevelPersonality:(archetype,level,lang)=>{counts.personalityLevels.push(level);return catalog.constants.getLevelPersonality(archetype,level,lang)}},
  '@/lib/gender':require('./narrative-memory-harness.cjs').loader()('lib/gender.ts'),
  '@/lib/natural-chat':require('./narrative-memory-harness.cjs').loader()('lib/natural-chat.ts'),
  '@/lib/ai':{buildNaturalSystemPrompt:realNatural.buildNaturalSystemPrompt,generateNaturalChatResponse:realNatural.generateNaturalChatResponse,generateCommercialChatResponse:async(messages,prompt,intensity,dNonce,fNonce,vNonce,resources)=>{counts.resources=resources;counts.messages=messages;counts.prompt=prompt;counts.intensity=intensity;counts.provider++;if(options.failure)throw Object.assign(Error('synthetic provider failure'),{definiteNoResult:options.failure==='definite'});const raw=options.provider?await options.provider(prompt):'Synthetic response';return require('./narrative-memory-harness.cjs').loader()('lib/chat-auxiliary-protocol.ts').splitChatAuxiliary(raw,messages,dNonce,fNonce,vNonce)},generateNarrativeChatResponse:async(messages,prompt,intensity,nonce,resources)=>{counts.resources=resources;counts.messages=messages;counts.prompt=prompt;counts.intensity=intensity;counts.provider++;if(options.failure)throw Object.assign(Error('synthetic provider failure'),{definiteNoResult:options.failure==='definite'});const raw=options.provider?await options.provider(prompt):'Synthetic response';return require('./narrative-memory-harness.cjs').loader()('lib/narrative-memory-protocol.ts').splitNarrative(raw,nonce)},...(presentation?{getIntensity:presentation.getIntensity,buildSystemPrompt:presentation.buildSystemPrompt}:{getIntensity:()=> 'NORMAL',buildSystemPrompt:()=> 'synthetic prompt'}),generateChatResponse:async(_messages,prompt,intensity,resources)=>{
    counts.resources=resources
    counts.prompt=prompt;counts.intensity=intensity
    counts.provider++
    if(options.provider)return options.provider()
    if(options.failure)throw Object.assign(Error('synthetic provider failure'),{definiteNoResult:options.failure==='definite'})
    return 'Synthetic response'
  }},
  ...(options.realTransport?{'@/lib/ai':realNatural}:{}),
  '@/lib/commercial-events':{commercialEpoch:async()=>null,commercialVipRecommendationSpend:async()=>0,commercialPhotoStorageReady:async()=>false,...options.commercialEvents},
  '@/lib/commercial-opportunities':options.opportunities??{prepareCommercialOpportunity:async()=>({enabled:false})},
  'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}},
 }).call(null,'app/api/chat/route.ts').POST
 return {chat,counts,queries,post:async body=>{if(options.vip)await db.execute("INSERT OR IGNORE INTO subscriptions(id,telegram_id,status,expires_at) VALUES(999,'123456789','active','2099-01-01 00:00:00')");return post(new Request('https://local.invalid/api/chat',{method:'POST',
  headers:{'x-telegram-id-validated':OWNER},body:JSON.stringify({character_id:1,message:'hola',request_id:require('crypto').randomUUID(),...body})}))}}
}
async function setup(t,options={}){
 const h=await baseSetup(t,{migration:false,stars:false})
 await h.db.executeMultiple(`
 CREATE TABLE message_passes(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT,expires_at INTEGER,messages_limit INTEGER,messages_used INTEGER DEFAULT0,created_at TEXT DEFAULT(datetime('now')));
 CREATE TABLE conversation_history(id INTEGER PRIMARY KEY AUTOINCREMENT,telegram_id TEXT,character_id INTEGER,role TEXT,content TEXT,created_at TEXT DEFAULT(datetime('now')),reaction TEXT);
 CREATE TABLE user_characters(id INTEGER PRIMARY KEY,telegram_id TEXT,gender TEXT,archetype TEXT,character_name TEXT);
 INSERT INTO user_characters VALUES(1,'123456789','female','best_friends_gf','Synthetic'),(2,'123456789','male','nerd','Synthetic2');
 `.replace('DEFAULT0','DEFAULT 0'))
 if(!options.incompleteProfile)await h.db.execute("UPDATE users SET age_verified=1,gender='female',interested_in='both',onboarding_complete=1")
 if(options.migration!==false){
  await h.db.executeMultiple(fs.readFileSync(path.join(root,'migrations/018_chat_operations.sql'),'utf8'))
  const ddl=fs.readFileSync(path.join(root,'migrations/039_chat_styles.sql'),'utf8').split('ALTER TABLE users')[1].split('SELECT CASE WHEN')[0]
  await h.db.executeMultiple('ALTER TABLE users'+ddl)
  if(options.style!==null)await h.db.execute({sql:'UPDATE users SET conversation_style=? WHERE telegram_id=?',args:[options.style??'immersive',OWNER]})
 }
 await h.db.execute({sql:'UPDATE users SET bonus_gems=?,hook_messages_remaining=?,hook_used=? WHERE telegram_id=?',
  args:[options.bonus??10,options.hook??0,options.hookUsed===false?0:1,OWNER]})
 const chat=core(options.launch)
 return {...h,chat,route:opts=>route(h.db,{launch:options.launch,...opts}),reserve:input=>chat.reserveChat(h.db,{
  owner:OWNER,requestId:require('crypto').randomUUID(),characterId:1,message:'hola',penalty:0,isVip:false,vipLimit:200,hookGrant:5,...input
 })}
}
module.exports={setup,core,route,OWNER,root}
