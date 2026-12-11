'use strict'

const {createHash}=require('node:crypto')
const {readFileSync}=require('node:fs')
const {resolve}=require('node:path')

const productionHost='taboo-realm-luis3119.aws-us-east-1.turso.io'
const files={
 preflight:['040_proactive_conversation.preflight.sql','81270bbaf1508fccae468a31fd341a4040daeae881785a71e1d2db10e3e016ba'],
 install:['040_proactive_conversation.sql','ef96abef1829a2c0ad0776eb01d6e593ffc47f97e078b70e1ed9256345843fba'],
 verify:['040_proactive_conversation.verify.sql','4789be28be62bb27c7a0b0fb6544eaf4cf5df941128ca9803480d20af507dfd6'],
}
const signatures={
 old:{
  proactive_one_open:'96ddb8a9c1ab725db9fbe14f3d20cf70abbb72521a31af3ffacf6dcf21231c7b',
  proactive_initial:'92eb9cdf5f8c8e5c5931604e8617ea9f9cdaf1e84631ba8c5cdb2b7b9a98a4b9',
 },
 new:{
  proactive_one_open:'8ede0e965b80b57240312e101c25a3dec42c436238e60ddd6cdcd041ea7d2711',
  proactive_initial:'c0367edfaf252bf740e2cb25d73ceef0f3485f834a7a7d6a6e31368210d3cb25',
 },
}
const hash=text=>createHash('sha256').update(text).digest('hex')

function readPlan(){
 return Object.fromEntries(Object.entries(files).map(([mode,[name,expected]])=>{
  const sql=readFileSync(resolve(__dirname,'../migrations',name),'utf8').replace(/\r\n/g,'\n')
  if(hash(sql)!==expected)throw Error('040_plan_hash_mismatch')
  return [mode,sql]
 }))
}

async function requireOne(connection,sql,field){
 const {rows}=await connection.execute(sql)
 if(rows.length!==1||Number(rows[0][field])!==1)throw Error('040_'+field+'_rejected')
 return rows[0]
}

async function requireSignatures(connection,version){
 const {rows}=await connection.execute("SELECT name,sql FROM sqlite_schema WHERE tbl_name='proactive_deliveries' AND ((name='proactive_one_open' AND type='index') OR (name='proactive_initial' AND type='trigger'))")
 const actual=Object.fromEntries(rows.map(({name,sql})=>[name,hash(String(sql).replace(/\s+/g,' ').trim())]))
 if(rows.length!==2||!Object.entries(signatures[version]).every(([name,expected])=>actual[name]===expected))throw Error('040_schema_signature_mismatch')
}

async function preflight(connection,plan){
 const row=await requireOne(connection,plan.preflight,'listo_para_040')
 await requireSignatures(connection,'old')
 return {ready:true,claimed:Number(row.claimed),pending:Number(row.pending),uncertain:Number(row.uncertain)}
}

async function verify(connection,plan){
 await requireOne(connection,plan.verify,'verified_040')
 await requireSignatures(connection,'new')
 return {verified:true,objects:2}
}

async function run040(client,mode,plan=readPlan()){
 if(mode==='preflight')return preflight(client,plan)
 if(mode==='verify')return verify(client,plan)
 if(mode!=='install')throw Error('040_invalid_mode')

 let stage='begin',tx
 try{
  tx=await client.transaction('write')
  stage='preflight_in_transaction'
  await preflight(tx,plan)
  await requireOne(tx,'PRAGMA foreign_keys','foreign_keys')
  stage='install'
  await tx.executeMultiple(plan.install)
  stage='verify_before_commit'
  await verify(tx,plan)
  stage='commit'
  await tx.commit()
  stage='verify_after_commit'
  return {installed:true,...await verify(client,plan)}
 }catch(cause){
  let rollback='not_started'
  if(tx){
   if(stage==='verify_after_commit')rollback='already_committed'
   else if(tx.closed)rollback=stage==='commit'?'unconfirmed':'transaction_closed'
   else{
    try{await tx.rollback();rollback='confirmed'}catch{rollback='unconfirmed'}
   }
  }
  throw Object.assign(Error('040_transaction_failed'),{stage,rollback,cause})
 }finally{tx?.close()}
}

function safeCode(code){
 return typeof code==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(code)?code:undefined
}
function safeReason(message){
 return /^040_[a-z0-9_]+$/.test(message)?message:undefined
}

async function main(){
 const [mode,confirmation,...extra]=process.argv.slice(2)
 if(extra.length||!Object.hasOwn(files,mode)||(mode==='install'?confirmation!=='INSTALL-040':confirmation!==undefined))
  throw Error('040_invalid_mode_or_confirmation')
 const authToken=process.env.TURSO_040_TOKEN
 if(!authToken)throw Error('040_token_required')
 const plan=readPlan()
 const {createClient}=require('@libsql/client')
 const client=createClient({url:'https://'+productionHost,authToken})
 try{console.log(JSON.stringify({host:productionHost,...await run040(client,mode,plan)}))}
 finally{client.close()}
}

if(require.main===module)main().catch(error=>{
 const cause=error.cause??error
 const mode=Object.hasOwn(files,process.argv[2])?process.argv[2]:undefined
 console.error(JSON.stringify({
  ok:false,reason:safeReason(error.message)??'040_sdk_failure',
  stage:error.stage??mode,rollback:error.rollback,detail:safeReason(cause.message),
  code:safeCode(cause.code),
 }))
 process.exitCode=1
})

module.exports={run040,readPlan}
