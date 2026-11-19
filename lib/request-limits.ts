import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis/cloudflare'
export type RequestClass='chat'|'image'|'audio'|'gift'|'spin'|'purchase'|'write'|'auth'|'unlock'|'read'|'recovery'
// Technical throughput budgets; never entitlement, balance, prize or provider retry policy.
export const REQUEST_BUDGETS:Record<RequestClass,number>={chat:60,image:5,audio:10,gift:5,spin:150,purchase:20,write:150,auth:20,unlock:150,read:150,recovery:150}
export type RequestLimitResult={ok:true;degraded?:boolean}|{ok:false;status:429|503;code:string;retryAfter:number}
let configured:string|undefined
let limits:Partial<Record<RequestClass,Ratelimit>>={}
function limiter(kind:RequestClass):Ratelimit|null{
 const url=process.env.UPSTASH_REDIS_REST_URL?.trim(),token=process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
 if(!url||!token)return null
 // Credentials remain solely in SDK configuration, never keys, results or logs.
 if(configured!==url+'\n'+token){configured=url+'\n'+token;limits={}}
 if(!limits[kind]){const redis=new Redis({url,token,retry:{retries:0}});limits[kind]=new Ratelimit({redis,
  limiter:Ratelimit.slidingWindow(REQUEST_BUDGETS[kind],'1 m'),prefix:'rl:user:v1:'+kind,
  analytics:false,ephemeralCache:false,timeout:1500})}
 return limits[kind]!
}
export async function limitPrivateRequest(identity:string,kind:RequestClass):Promise<RequestLimitResult>{
 const optional=kind==='read'||kind==='recovery'
 try{
  const service=limiter(kind)
  if(!service)throw Error('limiter_unavailable')
  const result=await service.limit(identity)
  // Upstash's own timeout may return success=true. It is NOT a confirmed admission.
  if(result.reason==='timeout')throw Error('limiter_timeout')
  if(!result.success)return {ok:false,status:429,code:'request_rate_limited',retryAfter:Math.max(1,Math.min(60,Math.ceil((result.reset-Date.now())/1000)))}
  return {ok:true}
 }catch{return optional?{ok:true,degraded:true}:{ok:false,status:503,code:'request_control_unavailable',retryAfter:5}}
}
