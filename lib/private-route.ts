import {authenticateTelegramRequest} from './telegram-auth'
import {readBoundedBody,HttpBodyError} from './request-body'
import {limitPrivateRequest,type RequestClass} from './request-limits'
import {recoveryRequest} from './request-recovery'
import {onboardingState,type OnboardingProfile} from './onboarding-state'
type Handler=(request:Request,...args:any[])=>Promise<any>
type OnboardingAccess='complete'|'registration'|'operator'
type Context={identity:string;kind:RequestClass;onboarding:OnboardingAccess}
const contexts=new WeakMap<Request,Context>()
const privateHeaders={'Cache-Control':'private, no-store, max-age=0',Vary:'Authorization','X-Content-Type-Options':'nosniff'}
function reject(error:string,status:number,retry?:number){return Response.json({error},{status,headers:{...privateHeaders,...(retry?{'Retry-After':String(retry)}:{})}})}
export function forwardPrivateRequest(request:Request,init:RequestInit={}):Request{
 const next=new Request(request,init),context=contexts.get(request)
 if(context)contexts.set(next,context)
 return next
}
export function withPrivateRoute<T extends Handler>(kind:RequestClass,handler:T,onboarding:OnboardingAccess='complete'):T{
 return (async(request:Request,...args:any[])=>{
  const context=contexts.get(request)
  if(context?.kind===kind&&context.onboarding===onboarding)return handler(request,...args)
  try{
   const auth=await authenticateTelegramRequest(request)
   if(auth.ok===false)return reject(auth.error,auth.status)
   const supplied=request.headers.get('x-telegram-id-validated')
   if(supplied!==null&&supplied!==auth.telegramId)return reject('identity_mismatch',401)
   const headers=new Headers(request.headers);headers.set('x-telegram-id-validated',auth.telegramId)
   headers.delete('x-middleware-subrequest')
   let bytes:Uint8Array|undefined,body:any
   if(!['GET','HEAD'].includes(request.method)){
    const max=kind==='recovery'?4096:['chat','image','audio'].includes(kind)?65536:16384
    bytes=await readBoundedBody(request,max)
    if(bytes.length){try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{return reject('invalid_json',400)}}
   }
   headers.delete('content-length')
   let budget=kind
   const path=new URL(request.url).pathname.replace(/\/$/,'')
   if(onboarding==='complete'){
    const {db}=await import('./turso')
    const existing=await db.execute({sql:'SELECT age_verified,gender,interested_in,onboarding_complete FROM users WHERE telegram_id=?',args:[auth.telegramId]})
    const state=onboardingState(existing.rows[0] as OnboardingProfile|undefined)
    if(!state.complete)return Response.json({error:'onboarding_required',onboarding:state},{status:403,headers:privateHeaders})
   }else if(path==='/api/me'){
    // Degraded reads can load an existing account but must not create one.
    const {db}=await import('./turso')
    const existing=await db.execute({sql:'SELECT telegram_id FROM users WHERE telegram_id=?',args:[auth.telegramId]})
    if(!existing.rows.length)budget='auth'
   }
   if(budget===kind&&(!['read','recovery','unlock'].includes(kind)&&await recoveryRequest(auth.telegramId,kind,body,path)))budget='recovery'
   // Unlock admission happens AFTER canonical rights/replay inside unlockOffer.
   const admitted=await limitPrivateRequest(auth.telegramId,kind==='unlock'?'recovery':budget)
   if(admitted.ok===false)return reject(admitted.code,admitted.status,admitted.retryAfter)
   const bounded=new Request(request.url,{method:request.method,headers,signal:request.signal,
    ...(bytes?.length?{body:new Blob([new Uint8Array(bytes)])}:{})})
   contexts.set(bounded,{identity:auth.telegramId,kind,onboarding})
   const response=await handler(bounded,...args)
   if(response?.headers?.set){for(const [k,v]of Object.entries(privateHeaders))response.headers.set(k,v);if(admitted.degraded)response.headers.set('X-Request-Control','degraded')}
   return response
  }catch(error){if(error instanceof HttpBodyError)return reject(error.code,error.status);return reject('private_request_unavailable',503)}
 }) as T
}
