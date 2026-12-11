"use client"
import {createContext,useContext,useEffect,useState,useRef,ReactNode} from 'react'
import {getLanguage,Language} from '@/lib/i18n'
import {setInitDataRaw,tgFetch} from '@/lib/telegram-fetch'
import {submitReferral,pendingReferralCode} from '@/lib/referral-request-client'
import {onboardingState} from '@/lib/onboarding-state'
export interface UserData {
 telegram_id:string;first_name:string;username:string|null;gems:number;purchased_gems?:number;bonus_gems?:number;language:string
 hook_messages_remaining:number;hook_used?:boolean;referral_code:string;total_referrals:number;paying_referrals_count?:number
 streak_count:number;longest_streak:number;last_daily_claim:string|null;age_verified?:boolean;gender?:string|null
 interested_in?:string|null;onboarding_complete?:boolean;is_vip?:boolean
}
export type BootstrapStatus='loading'|'ready'|'sdk_unavailable'|'outside_telegram'|'auth_error'|'temporary_error'|'error'
interface UserContextType {
 sessionVersion:number;user:UserData|null;loading:boolean;lang:Language;isTelegram:boolean;status:BootstrapStatus;error:string|null;retryAfter:number
 setGems:(n:number)=>void;setHookRemaining:(n:number)=>void;setUser:(u:UserData)=>void;refresh:()=>Promise<void>;retry:()=>Promise<void>
}
const UserContext=createContext<UserContextType>({sessionVersion:0,user:null,loading:true,lang:'es',isTelegram:false,status:'loading',error:null,retryAfter:0,setGems:()=>{},setHookRemaining:()=>{},setUser:()=>{},refresh:async()=>{},retry:async()=>{}})
export function validUserSnapshot(value:any,owner:string):value is UserData{
 return !!value&&typeof value==='object'&&value.telegram_id===owner&&typeof value.first_name==='string'&&
  ['es','en'].includes(value.language)&&typeof value.gems==='number'&&Number.isFinite(value.gems)&&
  typeof value.hook_messages_remaining==='number'&&Number.isFinite(value.hook_messages_remaining)
}
export function validatedOnboardingUser(data:any,owner:string,allowConflict=false):UserData{
 if(!data||!(data.ok===true||(allowConflict&&data.error==='onboarding_out_of_order'))||!validUserSnapshot(data.user,owner))throw Error('invalid_onboarding_snapshot')
 const actual=onboardingState(data.user)
 if(data.onboarding?.complete!==actual.complete||data.onboarding?.next!==actual.next||data.next!==actual.next)throw Error('invalid_onboarding_snapshot')
 return data.user
}
export function responseRetryAfter(response:Response):number{
 const raw=response.headers.get('Retry-After');if(!raw)return 0
 const seconds=/^[0-9]+$/.test(raw)?Number(raw):Math.ceil((Date.parse(raw)-Date.now())/1000)
 return Number.isSafeInteger(seconds)&&seconds>0?seconds:0
}
function wait(ms:number,signal:AbortSignal):Promise<void>{return new Promise((resolve,reject)=>{
 if(signal.aborted){reject(Error('cancelled'));return}
 const abort=()=>{clearTimeout(timer);reject(Error('cancelled'))}
 const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},ms)
 signal.addEventListener('abort',abort,{once:true})
})}
export function UserProvider({children}:{children:ReactNode}){
 const [sessionVersion,setSessionVersion]=useState(0)
 const [user,setUserState]=useState<UserData|null>(null),[loading,setLoading]=useState(true),[lang,setLang]=useState<Language>('es')
 const [isTelegram,setIsTelegram]=useState(false),[status,setStatus]=useState<BootstrapStatus>('loading'),[error,setError]=useState<string|null>(null),[retryAfter,setRetryAfter]=useState(0)
 const live=useRef(false),lifecycle=useRef<AbortController|null>(null)
 const session=useRef<{owner:string;raw:string;start:string|null}|null>(null),userRef=useRef<UserData|null>(null)
 const flight=useRef<{raw:string;signal:AbortSignal;promise:Promise<void>}|null>(null),retryAt=useRef(0)
 const referralRetryAt=useRef(0)
 const referralBusy=useRef(false),referralConfirmed=useRef<string|null>(null),referralAttempts=useRef(0),referralTimer=useRef<ReturnType<typeof setTimeout>|null>(null)
 function current(signal:AbortSignal){return live.current&&!signal.aborted}
 function applyUser(value:UserData){userRef.current=value;setUserState(value);setLang(getLanguage(value.language))}
 function setFailure(next:BootstrapStatus,code:string,seconds=0){setStatus(next);setError(code);setLoading(false);retryAt.current=Date.now()+seconds*1000;setRetryAfter(seconds)}
 async function recoverReferral(){
  const s=session.current,signal=lifecycle.current?.signal
  if(!s||!signal||!current(signal)||referralBusy.current||Date.now()<referralRetryAt.current)return
  let code:string|null=null;try{code=pendingReferralCode(sessionStorage,s.owner)||s.start}catch{return}
  if(!code||referralConfirmed.current===s.owner+':'+code)return
  referralBusy.current=true
  try{
   try{await submitReferral({owner:s.owner,code,storage:sessionStorage,send:tgFetch,signal})}
   catch(error:any){
    if(error?.invalid!==true||!s.start||s.start===code||!current(signal)||session.current!==s)throw error
    code=s.start
    await submitReferral({owner:s.owner,code,storage:sessionStorage,send:tgFetch,signal})
   }
   if(current(signal)&&session.current===s){s.start=code;referralConfirmed.current=s.owner+':'+code;referralAttempts.current=0}
  }
  catch(e:any){
   // Durable server evidence remains authoritative. Timer retries retain the same code.
   if(e?.invalid===true&&current(signal)&&session.current===s)referralConfirmed.current=s.owner+':'+code
   if(current(signal)&&session.current===s&&referralAttempts.current<2){const seconds=Number(e?.retryAfter);if(Number.isSafeInteger(seconds)&&seconds>0&&seconds<=2147483){referralAttempts.current++;referralRetryAt.current=Date.now()+seconds*1000;referralTimer.current=setTimeout(()=>{referralTimer.current=null;void recoverReferral()},seconds*1000)}}
  }finally{referralBusy.current=false;if(!current(signal)&&live.current)void recoverReferral()}
 }
 async function loadSession(signal:AbortSignal){
  const s=session.current;if(!s||!current(signal))return
  if(Date.now()<retryAt.current)return
  if(flight.current?.raw===s.raw&&!flight.current.signal.aborted)return flight.current.promise
  const task=(async()=>{
   try{
    const response=await tgFetch('/api/me',{
     signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
     ...(document.visibilityState==='visible'?{headers:{'x-mini-app-visible':'1'}}:{}),
    })
    if(!current(signal)||session.current!==s)return
    if(!response.ok){setFailure(response.status===401?'auth_error':[429,503].includes(response.status)?'temporary_error':'error',response.status===401?'telegram_authentication_required':'account_temporarily_unavailable',responseRetryAfter(response));return}
    const data=await response.json()
    if(!current(signal)||session.current!==s)return
    if(!validUserSnapshot(data?.user,s.owner))throw Error('invalid_user_snapshot')
    applyUser(data.user);setStatus('ready');setError(null);setLoading(false);setIsTelegram(true);retryAt.current=0;setRetryAfter(0)
    void recoverReferral()
   }catch{if(current(signal)&&session.current===s)setFailure('temporary_error','account_temporarily_unavailable')}
  })()
  const pending={raw:s.raw,signal,promise:task};flight.current=pending
  try{await task}finally{if(flight.current===pending)flight.current=null}
 }
 async function bootstrap(signal:AbortSignal){
  if(!current(signal)||Date.now()<retryAt.current)return
  if(!userRef.current){setLoading(true);setStatus('loading');setError(null)}
  let tg:any=null
  try{
   for(let i=0;i<40&&current(signal);i++){
    const candidate=(window as any).Telegram?.WebApp
    if(candidate?.initData&&candidate?.initDataUnsafe?.user?.id){tg=candidate;break}
    await wait(250,signal)
   }
   if(!current(signal))return
   if(!tg){setIsTelegram(false);setFailure((window as any).Telegram?.WebApp?'outside_telegram':'sdk_unavailable','telegram_context_unavailable');return}
   const owner=String(tg.initDataUnsafe.user.id),raw=String(tg.initData)
   if(session.current?.owner!==owner||session.current?.raw!==raw){
    if(session.current?.owner!==owner){userRef.current=null;setUserState(null)}
    setSessionVersion(v=>v+1)
    const invitation=new URLSearchParams(window.location?.search??'').get('invite')
    session.current={owner,raw,start:typeof tg.initDataUnsafe.start_param==='string'?tg.initDataUnsafe.start_param:
     invitation&&/^[a-z0-9_-]{1,64}$/i.test(invitation)?invitation:null}
    referralConfirmed.current=null;referralAttempts.current=0;referralRetryAt.current=0;if(referralTimer.current)clearTimeout(referralTimer.current)
   }
   setInitDataRaw(raw);setIsTelegram(true);if(!userRef.current)setLang(getLanguage(tg.initDataUnsafe.user.language_code))
   try{tg.ready?.();tg.expand?.()}catch{}
   await loadSession(signal)
  }catch{if(current(signal))setFailure('temporary_error','account_temporarily_unavailable')}
 }
 const refresh=async()=>{const signal=lifecycle.current?.signal;if(signal)await bootstrap(signal)}
 useEffect(()=>{
  live.current=true;const controller=new AbortController();lifecycle.current=controller
  void bootstrap(controller.signal)
  const onFocus=()=>{if(document.visibilityState==='visible')void bootstrap(controller.signal)}
  document.addEventListener('visibilitychange',onFocus);window.addEventListener('focus',onFocus);window.addEventListener('online',onFocus)
  return()=>{live.current=false;controller.abort();if(referralTimer.current)clearTimeout(referralTimer.current);referralTimer.current=null;if(lifecycle.current===controller){lifecycle.current=null;setInitDataRaw(null)}}
 },[])
 useEffect(()=>{if(retryAfter<=0)return;const timer=setTimeout(()=>setRetryAfter(n=>Math.max(0,n-1)),1000);return()=>clearTimeout(timer)},[retryAfter])
 const setUser=(value:UserData)=>{if(value.telegram_id===session.current?.owner){const before=onboardingState(userRef.current);applyUser(value);if(!before.complete&&onboardingState(value).complete)void recoverReferral()}}
 const renderSession=session.current
 const setGems=(n:number)=>{if(renderSession===session.current&&user?.telegram_id===userRef.current?.telegram_id&&userRef.current&&Number.isFinite(n))setUser({...userRef.current,gems:n})}
 const setHookRemaining=(n:number)=>{if(renderSession===session.current&&user?.telegram_id===userRef.current?.telegram_id&&userRef.current&&Number.isFinite(n))setUser({...userRef.current,hook_messages_remaining:n})}
 return <UserContext.Provider value={{sessionVersion,user,loading,lang,isTelegram,status,error,retryAfter,setGems,setHookRemaining,setUser,refresh,retry:refresh}}>{children}</UserContext.Provider>
}
export function useUser(){return useContext(UserContext)}
export function BootstrapNotice(){
 const {loading,status,lang,retry,retryAfter}=useUser()
 if(loading)return <div className="spinner-full"><div className="spinner" /></div>
 const telegram=status==='outside_telegram'||status==='sdk_unavailable'||status==='auth_error'
 return <div className="spinner-full" style={{padding:24,textAlign:'center'}}><div role="alert"><p>{lang==='es'?(telegram?'Abre Taboo Realm desde Telegram o vuelve a intentarlo.':'No se pudo cargar tu cuenta. Puedes volver a intentarlo sin perder tu progreso.'):(telegram?'Open Taboo Realm from Telegram or try again.':'Your account could not be loaded. You can retry without losing progress.')}</p>{retryAfter>0&&<p>{retryAfter}s</p>}<button disabled={retryAfter>0} onClick={()=>void retry()}>{lang==='es'?'Reintentar':'Retry'}</button>{telegram&&<p><a href="https://t.me/TabooRealmBot">{lang==='es'?'Abrir en Telegram':'Open in Telegram'}</a></p>}</div></div>
}
