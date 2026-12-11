'use strict'

const {createHash}=require('node:crypto')
const {readFileSync}=require('node:fs')
const {resolve}=require('node:path')

const productionHost='taboo-realm-luis3119.aws-us-east-1.turso.io'
const files={
 preflight:['039_chat_styles.preflight.sql','e7af3be5106ea3332f164609cee0ef09a6e2b75912a58be4d52486d21b67dbc5'],
 install:['039_chat_styles.sql','2b7892d3b54c943da6064eeca4b81679954d9422f22845aa4a5a05b26cfd8aa6'],
 verify:['039_chat_styles.verify.sql','ebe8c0bc46658b91fb99e8bf57fd898a78157d3c11f264b35e23a3534ab2d952'],
}

function readPlan(){
 return Object.fromEntries(Object.entries(files).map(([mode,[name,hash]])=>{
  const sql=readFileSync(resolve(__dirname,'../migrations',name),'utf8').replace(/\r\n/g,'\n')
  if(createHash('sha256').update(sql).digest('hex')!==hash)throw Error('039_plan_hash_mismatch')
  return [mode,sql]
 }))
}

async function requireOne(connection,sql,name){
 const result=await connection.execute(sql)
 if(result.rows.length!==1||Number(result.rows[0][name])!==1)throw Error('039_verification_rejected')
}

async function run039(client,mode,plan=readPlan()){
 if(mode==='preflight'){
  await requireOne(client,plan.preflight,'listo_para_039')
  return {ready:true}
 }
 if(mode==='verify'){
  await requireOne(client,plan.verify,'verified_039')
  return {verified:true}
 }
 if(mode!=='install')throw Error('039_invalid_mode')
 let stage='begin',tx
 try{
  tx=await client.transaction('write')
  stage='preflight'
  await requireOne(tx,plan.preflight,'listo_para_039')
  await requireOne(tx,'PRAGMA foreign_keys','foreign_keys')
  stage='install'
  await tx.executeMultiple(plan.install)
  stage='verify_before_commit'
  await requireOne(tx,plan.verify,'verified_039')
  stage='commit'
  await tx.commit()
  stage='verify_after_commit'
  await requireOne(client,plan.verify,'verified_039')
  return {installed:true,verified:true}
 }catch(cause){
  let rollback='not_started'
  if(tx){
   if(stage==='verify_after_commit')rollback='already_committed'
   else if(tx.closed)rollback=stage==='commit'?'unconfirmed':'transaction_closed'
   else{
    try{await tx.rollback();rollback='confirmed'}catch{rollback='unconfirmed'}
   }
  }
  throw Object.assign(Error('039_transaction_failed'),{stage,rollback,cause})
 }finally{tx?.close()}
}

async function main(){
 const [mode,confirmation,...extra]=process.argv.slice(2)
 if(extra.length||!Object.hasOwn(files,mode)||(mode==='install'?confirmation!=='INSTALL-039':confirmation!==undefined))
  throw Error('039_invalid_mode_or_confirmation')
 const authToken=process.env.TURSO_039_TOKEN
 if(!authToken)throw Error('039_token_required')
 const plan=readPlan()
 const {createClient}=require('@libsql/client')
 const client=createClient({url:'https://'+productionHost,authToken})
 try{console.log(JSON.stringify({host:productionHost,...await run039(client,mode,plan)}))}
 finally{client.close()}
}

if(require.main===module)main().catch(error=>{
 const cause=error.cause??error
 const code=typeof cause.code==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(cause.code)?cause.code:undefined
 const reason=/^039_[a-z0-9_]+$/.test(error.message)?error.message:'039_sdk_failure'
 console.error(JSON.stringify({ok:false,reason,stage:error.stage??process.argv[2],rollback:error.rollback,code}))
 process.exitCode=1
})

module.exports={run039,readPlan}
