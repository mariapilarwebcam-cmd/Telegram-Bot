'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { parseEnv } = require('node:util')

const reportPath = process.argv[2]
const authorization = process.argv[3]
const limitsConfirmed = authorization === '--provider-limits-confirmed'
const imageOnly = process.argv[4] === '--image-only'
if (!reportPath || (!limitsConfirmed && authorization !== '--authorize-residual-cost') ||
    (process.argv[4] !== undefined && !imageOnly)) {
  process.stderr.write('Falta la ruta del informe o la autorización de gasto.\n')
  process.exit(2)
}
const record = {
 startedUtc:new Date().toISOString(), budgetUsd:0.02, limitsAreOperatorConfirmed:limitsConfirmed,
 residualCostAccepted:!limitsConfirmed, publishedRateEstimateUsd:imageOnly?0.0023:0.0063413,
 scope:imageOnly?'image':'full',
 paidCalls:[], checks:{}, economy:{}, result:'started',
}
try { fs.closeSync(fs.openSync(reportPath, 'wx')) }
catch { process.stderr.write('El informe ya existe o no se puede crear. No se inició ninguna llamada.\n'); process.exit(2) }
const save = () => fs.writeFileSync(reportPath, JSON.stringify(record,null,2)+'\n')
const cleanup = []
const t = { after: callback => cleanup.push(callback) }
const root = path.resolve(__dirname,'..')
let stage = 'setup'
const stopThresholds = { image:0.008, phrase:0.008, audio:0.004 }
const targets = new Map([
  ['https://api.runware.ai/v1','image'],
  ['https://openrouter.ai/api/v1/chat/completions','phrase'],
  ['https://api.deepinfra.com/v1/inference/ResembleAI/chatterbox-multilingual','audio'],
])
const amount = v => typeof v==='number' && Number.isFinite(v) && v>=0 ? v : null
const hash = b => crypto.createHash('sha256').update(b).digest('hex')

async function paidFetch(url,init){
 const part=targets.get(url)
 if(!part||part!==stage||(imageOnly&&part!=='image')||init.method!=='POST'||record.paidCalls.some(call=>call.kind===part))throw Error('paid_request_denied')
 const body=JSON.parse(init.body)
 if(part==='image'){
  assert(Array.isArray(body)&&body.length===1&&body[0].taskType==='imageInference'&&body[0].model==='runware:z-image@turbo'&&body[0].numberResults===1&&body[0].deliveryMethod==='sync'&&body[0].width===768&&body[0].height===1024&&body[0].steps===8&&body[0].lora?.length===1)
  body[0].includeCost=true
 }else if(part==='phrase'){
  assert(body.model==='deepseek/deepseek-v4-flash-0731'&&body.max_tokens===650&&Buffer.byteLength(JSON.stringify(body.messages))<=8000)
  assert.equal(body.provider?.allow_fallbacks,false)
  body.provider.max_price={prompt:0.374,completion:1.122,request:0}
 }else{
  assert(typeof body.text==='string'&&body.text.length>=1&&body.text.length<=320)
 }
 const call={kind:part,stopThresholdUsd:stopThresholds[part],status:'submitted',reportedUsd:null}
 record.paidCalls.push(call)
 save()
 const response=await fetch(url,{...init,body:JSON.stringify(body),redirect:'error'})
 call.httpStatus=response.status
 if(response.ok){
  const evidence=await response.clone().json().catch(()=>null)
  call.reportedUsd=amount(part==='image'?evidence?.data?.[0]?.cost:
    part==='phrase'?evidence?.usage?.cost:evidence?.inference_status?.cost)
  if(call.reportedUsd!==null&&(call.reportedUsd>call.stopThresholdUsd||
   record.paidCalls.reduce((sum,entry)=>sum+(entry.reportedUsd??0),0)>record.budgetUsd)){
   call.status='above_stop_threshold';save();throw Error('cost_threshold_exceeded')
  }
 }
 call.status=response.ok?'response_received':'http_error'
 save()
 return response
}

function readProviderCredentials(){
 let local={}
 try{
  local=parseEnv(fs.readFileSync(path.join(root,'.env.local'),'utf8'))
 }catch(error){
  if(error.code!=='ENOENT')throw error
 }
 const requiredKeys=imageOnly?['RUNWARE_API_KEY']:['OPENROUTER_API_KEY','DEEPINFRA_TOKEN','RUNWARE_API_KEY']
 const env={}
 // Pass only these keys to the isolated provider modules. Never import the file into process.env.
 for(const key of requiredKeys){
  const value=Object.hasOwn(local,key)?local[key]:process.env[key]
  if(typeof value!=='string'||!value||/\s/.test(value))throw Error('missing_credentials')
  env[key]=value
 }
 return env
}

function trackEconomy(fixture,kind){
 const balance=()=>fixture.native.prepare("SELECT gems,purchased_gems FROM users WHERE telegram_id='u'").get()
 const before=balance()
 const read=()=>{
  const row=fixture.native.prepare('SELECT o.id,o.status,o.refunded,d.funding_kind,d.units,d.debit_ledger_id FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id WHERE o.operation_kind=?').get(kind)
  const ledger=fixture.native.prepare("SELECT id,amount,charge_id FROM gem_transactions WHERE telegram_id='u'").all()
  const after=balance()
  const exactSingleDebit=row?.status==='succeeded'&&row.funding_kind==='gems'&&row.units>0&&row.refunded===0&&
   ledger.length===1&&ledger[0].id===row.debit_ledger_id&&ledger[0].amount===-row.units&&
   ledger[0].charge_id==='multimedia:v1:'+row.id+':debit'&&
   before.gems-after.gems===row.units&&before.purchased_gems-after.purchased_gems===row.units
  return {status:row?.status??null,funding:row?.funding_kind??null,units:row?.units??0,
   ledgerEntries:ledger.length,netGems:after.purchased_gems-before.purchased_gems,exactSingleDebit:Boolean(exactSingleDebit)}
 }
 // Capture the local economic state even when a provider or an assertion fails.
 cleanup.push(()=>{record.economy[kind]=read()})
 return read
}

async function main(){
 const publicConsole=console
 // Test fixtures and providers may throw raw bodies or URLs. Only the report
 // and the fixed terminal messages below are exposed.
 global.console={log(){},info(){},warn(){},error(){},debug(){}}
 const env=readProviderCredentials()
 const temp=path.join(root,'.local-test-tmp')
 fs.mkdirSync(temp,{recursive:true})
 assert.equal(fs.realpathSync(temp).toLowerCase(),temp.toLowerCase())
 process.env.TEMP=temp
 process.env.TMP=temp
 const dir=fs.mkdtempSync(path.join(temp,'p0-paid-'))
 cleanup.push(()=>{for(const name of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,name));fs.rmdirSync(dir)})
 const keyPath=key=>path.join(dir,hash(key))
 const write=(key,data)=>fs.writeFileSync(keyPath(key),data,{flag:'wx'})
 const read=key=>fs.readFileSync(keyPath(key))
 const loader=require('./helpers/narrative-memory-harness.cjs').loader
 const sharp=require('sharp')
 const load=loader({env,fetch:paidFetch,sharp:{default:sharp}})
 const image=require('./helpers/image-operation-fixture.cjs').fixture(t)
 image.native.exec("UPDATE user_characters SET character_name='Maya de prueba',archetype='nurse' WHERE id=1; INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level) VALUES('u',1,'p0-historic','fixture',1)")
 const imageEconomy=trackEconomy(image,'image')
 const profile=load('lib/character-image-profiles.ts').CHARACTER_IMAGE_PROFILES.female_nurse
 const turbo=load('lib/runware-turbo-image-provider.ts').createRunwareTurboImageProvider
 const download=load('lib/image-download.ts').downloadRunwareImage
 const prompt='Fictional adult Maya, fully dressed in a navy jacket, daytime portrait in a public park, gentle smile, one person.'
 const reference='https://assets.example.invalid/synthetic-avatar.webp'
 const intent={owner:'u',characterId:1,requestId:crypto.randomUUID(),fingerprint:'p0-audited-fiction',body:{isDirectRequest:true}}
 image.deps.prepare=async(_tx,s)=>({prompt,tagKey:'p0-fiction',level:s.level,providerId:'runware',modelId:'runware:z-image@turbo'})
 image.deps.generate=async(plan,attempt,signal)=>{
  stage='image'
  return turbo({mode:'identity_lora',providerId:'runware',characterKey:'female_nurse',profile},{signal},env)
   .generate({prompt:plan.prompt,level:plan.level,referenceImageUrl:reference,identity:{mode:'identity_lora',characterKey:'female_nurse',version:profile.version,profile,referenceImageUrl:reference},attempt})
 }
 image.deps.store=async(url,_plan,before,signal)=>{
  stage='image_storage'
  const id=crypto.randomUUID(),previewId=crypto.randomUUID()
  const key='private-photos/v1/original/'+id+'.webp',previewKey='private-photos/v1/preview/'+previewId+'.webp'
  const {buffer}=await download(url,signal)
  const bytes=await sharp(buffer).webp({quality:90}).toBuffer()
  const preview=await sharp(bytes).resize(24,35,{fit:'cover'}).blur(1.2).webp({quality:60}).toBuffer()
  const manifest={key,previewKey,sha256:hash(bytes),bytes:bytes.length,previewSha256:hash(preview),previewBytes:preview.length,catalog:{id}}
  await before(manifest)
  write(key,bytes);write(previewKey,preview)
  return {r2Key:key,blurR2Key:previewKey,imageUrl:'/api/photos/content?photo_id='+id+'&variant=original',manifest}
 }
 image.deps.publish=async(tx,{operation,stored},before)=>{
  const {rows:[photo]}=await tx.execute({sql:"INSERT INTO generated_images(r2_key,blur_r2_key,tag_key,gender,archetype,character_key,level_bucket,status,prompt_used) VALUES(?,?,'p0','female','nurse','female_nurse','sfw','active','p0-fictitious') RETURNING id",args:[stored.r2Key,stored.blurR2Key]})
  const {rows:[message]}=await tx.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant',?) RETURNING id",args:[stored.imageUrl]})
  await before({message_id:message.id,image_url:stored.imageUrl,is_locked:false,offer_id:null,source:'generated'})
  await image.inventory.publishOperation(tx,{operationId:operation.id,image:{imageId:photo.id,messageId:message.id,offerId:null,locked:false}})
 }

 stage='image_admission'
 const photo=await image.coordinator.handleImageOperation(intent,image.deps)
 assert.equal(photo.status,200)
 stage='image_replay'
 const photoReplay=await image.coordinator.reconcileImageOperation(intent,image.deps)
 assert.equal(photoReplay.status,200)
 assert.equal(photoReplay.body.message_id,photo.body.message_id)
 const verifyReopen=(fixture,kind,messageId)=>{
  const reopened=new DatabaseSync(fixture.file,{readOnly:true})
  try{
   const result=reopened.prepare("SELECT o.status,d.artifact_manifest_json FROM inventory_operation_results o JOIN multimedia_operation_details d ON d.operation_id=o.id WHERE o.operation_kind=? AND (o.message_id=? OR o.audio_message_id=?)").get(kind,messageId,messageId)
   assert.equal(result.status,'succeeded')
   assert.equal(reopened.prepare("SELECT count(*) AS n FROM conversation_history WHERE id=? AND telegram_id='u' AND role='assistant'").get(messageId).n,1)
   const m=JSON.parse(result.artifact_manifest_json),bytes=read(m.key)
   assert.equal(bytes.length,m.bytes);assert.equal(hash(bytes),m.sha256)
   if(kind==='image'){
    const preview=read(m.previewKey);assert.equal(preview.length,m.previewBytes);assert.equal(hash(preview),m.previewSha256)
   }else{
    assert.equal(bytes.subarray(0,4).toString(),'RIFF');assert.equal(bytes.subarray(8,12).toString(),'WAVE')
   }
   return {bytes:m.bytes,reopened:true,sha256Verified:true,replayed:true}
  }finally{reopened.close()}
 }
 record.checks.image=verifyReopen(image,'image',photo.body.message_id)
 assert.equal(imageEconomy().exactSingleDebit,true)
 if(imageOnly){
  assert.deepEqual(record.paidCalls.map(call=>call.kind),['image'])
  record.result='partial'
  publicConsole.log('Imagen verificada. Consulta el informe depurado.')
  return
 }
 stage='audio_admission'
 const ai=load('lib/ai.ts')
 ai.assertDurableAudioProvidersReady()
 const audio=require('./helpers/audio-operation-adapter-fixture.cjs').fixture(t,{launch:true})
 const audioBody=audio.body({character_id:1,audio_request:'En esta escena ficticia, cuéntame en español cómo estuvo tu paseo por el parque.'})
 audio.native.exec("UPDATE user_characters SET character_name='Maya de prueba',archetype='nurse' WHERE id=1")
 const audioEconomy=trackEconomy(audio,'audio')
 audio.ai.generateShortAudioLine=(...args)=>{stage='phrase';return ai.generateShortAudioLine(...args)}
 audio.ai.generateAudio=(...args)=>{stage='audio';return ai.generateAudio(...args)}
 audio.objects.set=(key,bytes)=>write(key,bytes)
 audio.objects.get=key=>fs.existsSync(keyPath(key))?read(key):undefined
 const generated=await audio.generate(audioBody)
 assert.equal(generated.status,200)
 const note=await generated.json()
 stage='audio_replay'
 const response=await audio.reconcile(audioBody)
 assert.equal(response.status,200)
 assert.equal((await response.json()).message_id,note.message_id)
 record.checks.audio=verifyReopen(audio,'audio',note.message_id)
 assert.equal(audioEconomy().exactSingleDebit,true)
 assert.deepEqual(record.paidCalls.map(call=>call.kind),['image','phrase','audio'])
 record.result='passed'
 publicConsole.log('Prueba completada. Consulta el informe depurado.')
}

;(async()=>{
 try{save();await main()}
 catch{record.failedAt=stage;record.result='stopped';process.exitCode=1;process.stderr.write('Prueba detenida. Consulta el informe depurado y no repitas una llamada ambigua.\n')}
 finally{
  for(const callback of cleanup.reverse()){
   try{await callback()}catch{record.cleanupFailed=true;process.exitCode=1}
  }
  record.reportedSpendUsd=record.paidCalls.every(call=>call.reportedUsd!==null)?record.paidCalls.reduce((sum,call)=>sum+call.reportedUsd,0):null
  record.finishedUtc=new Date().toISOString()
  save()
 }
})()
