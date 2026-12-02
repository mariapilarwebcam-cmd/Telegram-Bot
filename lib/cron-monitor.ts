import {timingSafeEqual} from 'node:crypto'

// One terminal heartbeat per authenticated scheduled invocation; no business retries.
const paths:Readonly<Record<string,string>>=Object.freeze({
 'payment-reconciliation':'/api/cron/payment-reconciliation',
 'gift-delivery':'/api/cron/gift-delivery',
 'vip-payments':'/api/cron/vip-payments',
 'referral-notifications':'/api/bot/cron_referral_notifications',
 'support-recover':'/api/support/webhook/recover',
 proactive:'/api/cron/proactive',
 maintenance:'/api/cron/maintenance',
 'recovery-health':'/api/cron/recovery-health',
})
export type CronReporter=((ok:boolean)=>void)&{readonly enabled:boolean}

function pingTarget(slug:string,request:Request):string|null{
 try{
  if(!Object.hasOwn(paths,slug)||process.env.CRON_MONITORING_ENABLED!=='true'||process.env.VERCEL_ENV!=='production'||
   request.method!=='GET'||new URL(request.url).pathname!==paths[slug]||new URL(request.url).search!==''||request.headers.get('user-agent')!=='vercel-cron/1.0')return null
  const key=process.env.HEALTHCHECKS_PING_KEY,secret=process.env.CRON_SECRET,header=request.headers.get('authorization')
  if(!key||!/^[A-Za-z0-9_-]{16,128}$/.test(key)||!secret||!header)return null
  const wanted=Buffer.from('Bearer '+secret),received=Buffer.from(header)
  if(wanted.length!==received.length||!timingSafeEqual(wanted,received))return null
  return 'https://hc-ping.com/'+key+'/'+slug
 }catch{return null}
}

async function terminalPing(target:string,ok:boolean):Promise<void>{
 const controller=new AbortController()
 let timer:ReturnType<typeof setTimeout>|undefined
 try{
  const deadline=new Promise<void>(resolve=>{timer=setTimeout(()=>{controller.abort();resolve()},1000)})
  const send=async()=>{
   const response=await fetch(target+(ok?'':'/fail'),{method:'POST',redirect:'error',cache:'no-store',credentials:'omit',signal:controller.signal})
   const reader=response.body?.getReader()
   if(!reader)return
   try{
    if(response.status!==200||controller.signal.aborted)return
    let size=0,text=''
    const decoder=new TextDecoder()
    for(;;){
     const chunk=await reader.read()
     if(chunk.done)break
     size+=chunk.value.byteLength
     if(size>32)return
     text+=decoder.decode(chunk.value,{stream:true})
    }
    text+=decoder.decode()
    // A 200 response with "OK (not found)" or "OK (rate limited)" is not an ACK.
    if(text!=='OK')return
   }finally{void reader.cancel().catch(()=>{})}
  }
  // No logging/captureException: transport errors can contain the secret URL.
  await Promise.race([send().catch(()=>{}),deadline])
 }catch{/* Observation is deliberately independent of the business result. */}
 finally{if(timer!==undefined)clearTimeout(timer);controller.abort()}
}

export function withCronMonitoring(slug:string,run:(request:Request,report:CronReporter)=>Promise<Response>){
 return async function(request:Request):Promise<Response>{
  const target=pingTarget(slug,request)
  let observed:boolean|undefined,response:Response|undefined
  const report:CronReporter=Object.assign((ok:boolean)=>{observed=observed===false?false:ok===true},{enabled:target!==null})
  try{
   response=await run(request,report)
   return response
  }catch(error){observed=false;throw error}
  finally{
   if(target)await terminalPing(target,observed===true&&!!response&&response.status>=200&&response.status<300)
  }
 }
}
