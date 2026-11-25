'use strict'
// BL22-B: physical processes, synthetic shared SQLite and parent-owned external effects.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{fork}=require('node:child_process'),{once}=require('node:events')
const {fixture,uuid}=require('./bl22-scenario-fixture.cjs')
const PREVIOUS='3465921029c6b23426bdbd5ae0ba7200c5c36288'
const TIMEOUT=90000 // Failure guard only, never used to trigger an interruption.
const elapsed=start=>Number(process.hrtime.bigint()-start)/1e6
function sample(bucket,name,ms,busy=false){const row=bucket[name]??(bucket[name]={count:0,totalMs:0,maxMs:0,busyErrors:0});row.count++;row.totalMs+=ms;row.maxMs=Math.max(row.maxMs,ms);if(busy)row.busyErrors++}
function envelope(child,message){return new Promise((resolve,reject)=>child.send(message,error=>error?reject(error):resolve()))}
async function runWorker(spec){
 const pending=new Map();let serial=0;const cleanups=[],metrics={}
 const timing=(name,ms,busy)=>sample(metrics,name,ms,busy)
 const snapshot=()=>{const cpu=process.cpuUsage();return {phases:metrics,uptimeMs:process.uptime()*1000,cpuUserMs:cpu.user/1000,cpuSystemMs:cpu.system/1000}}
 process.on('message',m=>{if(m.type==='reply'){const p=pending.get(m.id);if(!p)return;pending.delete(m.id);sample(metrics,'ipc_'+p.type,elapsed(p.started));m.error?p.reject(Error(m.error)):p.resolve(m.value)}})
 const rpc=(type,data)=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject,type,started:process.hrtime.bigint()});process.send({type,id,...data,metrics:snapshot()},error=>{if(error){pending.delete(id);reject(error)}})})
 let used=false
 const checkpoint=async(phase,sqls)=>{if(!used&&spec.checkpoint?.phase===phase&&sqls.some(sql=>new RegExp(spec.checkpoint.match,'i').test(sql))){used=true;await rpc('checkpoint',{phase,operationId:spec.id??spec.payment?.telegram_charge_id??null,release:spec.revision??'working'})}}
 const hooks={execute:async(phase,input)=>checkpoint('sql_'+phase,[input.sql]),commit:async(phase,{statements})=>{
  await checkpoint('commit_'+phase,statements)
  if(!used&&spec.commitFault&&spec.commitFault.phase===phase&&statements.some(sql=>new RegExp(spec.commitFault.match,'i').test(sql))){used=true;throw Error('synthetic_commit_ack_uncertain')}
 }}
 let h
 try{
  if(spec.revision&&spec.revision!==PREVIOUS)throw Error('unsupported_test_release')
  const setup=process.hrtime.bigint()
  h=await fixture({after:fn=>cleanups.push(fn)},{attachFile:spec.file,sourceRevision:spec.revision,clockOffsetSeconds:spec.clockOffsetSeconds,nowOffsetMilliseconds:spec.nowOffsetMilliseconds,env:spec.env,hooks,timing,effect:(name,payload)=>rpc('effect',{name,payload}),observe:name=>process.send({type:'observe',name})})
  sample(metrics,'fixture_total',elapsed(setup))
  await rpc('ready',{pid:process.pid,file:h.file,release:spec.revision??'working'})
  let result
  switch(spec.action){
   case 'payment':result=await h.post('app/api/bot/gem-payments/route.ts',spec.payment);break
   case 'spin':result=await h.spin(spec.id);break
   case 'image':result=await h.image(h.imageInput(spec.id));break
   case 'audio':result=await h.audio(h.audioInput(spec.id));break
   case 'chat':result=await h.chat(spec.id);break
   case 'recoverChat':{const core=h.load('lib/chat-operations.ts'),old=await core.getChatOperation(h.db,h.owner,spec.id),recovered=await core.recoverChatPresentation(h.db,old);result={operation:recovered,body:core.chatOperationBody(recovered)};break}
   case 'assign':result=await h.assign(spec.id);break
   case 'gift':result=await h.gift(spec.eventId);break
   case 'exchange':result=await h.load('lib/gem-exchange-operations.ts').convertGems(h.db,h.owner,spec.id,2);break
   case 'fencedStart':{
    const m=h.load('lib/multimedia-operations.ts'),i=h.load('lib/inventory-operations.ts')
    result=await m.withMultimediaLease(h.db,spec.lease,async(tx,permit)=>permit('operation',()=>i.markProviderStarted(tx,spec.lease.operationId)));break
   }
   case 'clientImage':{
    const values=new Map(spec.storage??[]),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},scope=h.owner+':1'
    if(spec.recoverOnly)assert.ok(values.has('s32:pending-image:'+scope),'Rollback recovery requires the original pointer')
    let uuidCalls=0
    const response=await h.load('lib/image-request-client.ts').requestImage({scope,body:{character_id:1,is_direct_request:true},storage,uuid:()=>{uuidCalls++;if(spec.recoverOnly)throw Error('new_identity_forbidden');return spec.id},send:(url,init)=>rpc('http',{url,body:JSON.parse(init.body)}).then(r=>Response.json(r.body,{status:r.status}))})
    result={status:response.status,body:await response.json(),storage:[...values],uuidCalls};break
   }
   case 'clientSpin':{
    const values=new Map(spec.storage??[]),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}
    const client=h.load('lib/gacha-request-client.ts')
    const response=await client.requestGacha({owner:h.owner,intent:{protocol:1,kind:'standard',interested_in:'female'},storage,uuid:()=>spec.id,recoverOnly:!!spec.recoverOnly,send:(url,init)=>rpc('http',{url,body:JSON.parse(init.body) }).then(r=>Response.json(r.body,{status:r.status}))})
    result={status:response.status,body:await response.json(),storage:[...values]};break
   }
   default:throw Error('unsupported_worker_action')
  }
  h.integrity();await rpc('result',{result,sourceTrace:h.sourceTrace})
 }catch(e){await rpc('failure',{code:/^[a-zA-Z0-9_ :.-]{1,160}$/.test(e.message)?e.message:'worker_operation_failed',sourceTrace:h?.sourceTrace??[]})}
 finally{for(const cleanup of cleanups)await cleanup();process.disconnect()}
}
async function scenario(t){
 const workers=[],events=[],objects=new Map(),counts={},diagnostics={parent:{},workers:[]};let server
 const effect=async(name,payload)=>{counts[name]=(counts[name]??0)+1;events.push({kind:'effect',name});if(name==='put'){objects.set(payload.key,Buffer.from(payload.bytes));return null}if(name==='get')return objects.get(payload.key)??null;return null}
 // Emit only bounded technical metrics; never message bodies, URLs, SQL, errors or credentials.
 const emitDiagnostics=reason=>{try{process.stderr.write('BL22_TIMING '+JSON.stringify({reason,...diagnostics})+'\n')}catch{}}
 const setup=process.hrtime.bigint()
 const h=await fixture(t,{effect,timing:(name,ms,busy)=>sample(diagnostics.parent,name,ms,busy),afterClose:()=>emitDiagnostics('fixture_teardown_finally'),observe:name=>{counts[name]=(counts[name]??0)+1},clockOffsetSeconds:0,beforeClose:async()=>{const cleanup=process.hrtime.bigint();emitDiagnostics('teardown_start');try{for(const w of workers)await w.stop();assert.ok(workers.every(w=>w.exited),'Every owned child must exit before fixture cleanup')}finally{sample(diagnostics.parent,'stop_workers',elapsed(cleanup));emitDiagnostics('workers_teardown_finally')}}})
 sample(diagnostics.parent,'fixture_total',elapsed(setup))
 async function launch(spec){
  assert.ok(['payment','spin','image','audio','chat','recoverChat','assign','gift','exchange','fencedStart','clientSpin','clientImage'].includes(spec.action))
  const launched=process.hrtime.bigint()
  const lifecycle={action:spec.action,release:spec.revision??'working',lastMetrics:null,heldEffects:[],waits:{},exit:null};diagnostics.workers.push(lifecycle)
  const child=fork(__filename,[],{cwd:path.resolve(__dirname,'../..'),env:process.env,serialization:'advanced',stdio:['ignore','pipe','pipe','ipc'],windowsHide:true}),queue=[],waiters=[];let stderr='',stopped=false,closed=false,resultAt,killAt
  child.stdout.on('data',()=>{});child.stderr.on('data',b=>{stderr+=b.toString();assert.ok(stderr.length<65536,'Bounded synthetic worker diagnostics')})
  const inFlight=new Map()
  const startWait=(m,name)=>inFlight.set(m.id,{name,started:process.hrtime.bigint()})
  const finishWait=(id,suffix='')=>{const wait=inFlight.get(id);if(wait){sample(lifecycle.waits,wait.name+suffix,elapsed(wait.started));inFlight.delete(id)}}
  // Parent reception -> reply-send completion; child ipc_http measures the full round trip.
  const reply=async(m,value,error)=>{try{return await envelope(child,{type:'reply',id:m.id,value,error})}finally{finishWait(m.id)}}
  child.once('error',()=>{lifecycle.processError=true;emitDiagnostics('worker_error')})
  const push=m=>{events.push({kind:m.type,phase:m.phase,pid:child.pid});const i=waiters.findIndex(x=>x.type===m.type||m.type==='exit'||m.type==='failure');if(i>=0){const w=waiters.splice(i,1)[0];clearTimeout(w.timer);w.resolve(m)}else queue.push(m)}
  child.on('message',m=>{
   if(m.metrics)lifecycle.lastMetrics=m.metrics
   if(m.type==='checkpoint')startWait(m,'checkpoint_ack')
   if(m.type==='ready')lifecycle.spawnToReadyMs=elapsed(launched)
   if(m.type==='result'||m.type==='failure'){resultAt=process.hrtime.bigint();lifecycle.spawnToResultMs=elapsed(launched)}
   if(m.type==='observe'){counts[m.name]=(counts[m.name]??0)+1;return}
   if(m.type==='ready'){push(m);reply(m,null).catch(()=>{});return}
   if(m.type==='effect'){
    effect(m.name,m.payload).then(async value=>{if(spec.holdEffect===m.name){lifecycle.heldEffects.push({name:m.name,heldAtMs:elapsed(launched)});push({...m,type:'effectHeld'});return}await reply(m,value)}).catch(()=>reply(m,null,'simulated_external_failure').catch(()=>{}));return
   }
   if(m.type==='http'){
    startWait(m,'http_simulated')
    Promise.resolve().then(()=>{if(!server)throw Error('server_not_configured');return server(m.url,m.body)})
     .then(value=>reply(m,value)).catch(()=>reply(m,null,'simulated_http_failure').catch(()=>{}));return
   }
   push(m);if(m.type==='result'||m.type==='failure')reply(m,null).catch(()=>{})
  })
  const exited=once(child,'exit').then(([code,signal])=>{closed=true;lifecycle.exit={code,signal,totalMs:elapsed(launched),resultToExitMs:resultAt?elapsed(resultAt):null,killToExitMs:killAt?elapsed(killAt):null};for(const id of [...inFlight.keys()])finishWait(id,'_interrupted');if(!killAt&&(!resultAt||code!==0))emitDiagnostics('unexpected_worker_exit');push({type:'exit',code,signal});return {code,signal}})
  const waitRaw=type=>{
   const i=queue.findIndex(x=>x.type===type||x.type==='failure'||x.type==='exit');if(i>=0)return Promise.resolve(queue.splice(i,1)[0])
   return new Promise((resolve,reject)=>{const w={type,resolve,timer:setTimeout(()=>{const i=waiters.indexOf(w);if(i>=0)waiters.splice(i,1);reject(Error('BL22_INCOMPLETE_worker_checkpoint_timeout_'+type))},TIMEOUT)};waiters.push(w)})
  }
  // Parent waiting for checkpoint arrival is separate from the child's wait for resume.
  const wait=async type=>{const started=process.hrtime.bigint();try{return await waitRaw(type)}finally{if(type==='checkpoint')sample(lifecycle.waits,'checkpoint_arrival',elapsed(started))}}
  const w={child,wait,get exited(){return closed},async stop(){if(stopped)return;stopped=true;if(!closed){killAt=process.hrtime.bigint();lifecycle.killAtMs=elapsed(launched);child.kill('SIGKILL')}await exited;for(const x of waiters){clearTimeout(x.timer);x.resolve({type:'exit'})}waiters.length=0},async finish(){const m=await wait('result');assert.equal(m.type,'result',JSON.stringify(m));await exited;return m},async failure(){const m=await wait('failure');assert.equal(m.type,'failure',JSON.stringify(m));await exited;return m},resume:m=>reply(m,null),stderr:()=>stderr}
  workers.push(w);await envelope(child,{type:'start',spec:{...spec,file:h.file}});const ready=await wait('ready');assert.equal(ready.type,'ready',JSON.stringify(ready));assert.notEqual(ready.pid,process.pid);assert.equal(ready.file,h.file);return w
 }
 return {h,launch,counts,objects,events,setServer:fn=>{server=fn},async checkpoint(w){const m=await w.wait('checkpoint');assert.equal(m.type,'checkpoint',JSON.stringify(m));return m},async run(spec){return (await (await launch(spec)).finish()).result}}
}
module.exports={scenario,PREVIOUS,uuid}
if(require.main===module){process.once('message',message=>{if(message.type!=='start')process.exitCode=1;else runWorker(message.spec).catch(()=>{process.exitCode=1;process.disconnect?.()})})}
