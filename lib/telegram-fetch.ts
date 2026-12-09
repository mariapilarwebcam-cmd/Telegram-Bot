// Client transport only; never retry an economic request automatically.
"use client"
let cachedInitData: string | null = null
export function setInitDataRaw(data: string|null) { cachedInitData = data }
export function getInitDataRaw(): string|null { return cachedInitData }
function requestSignal(parent?: AbortSignal | null): AbortSignal {
 if(typeof AbortSignal.timeout==='function'&&(!parent||typeof AbortSignal.any==='function')){
  const deadline=AbortSignal.timeout(45000)
  return parent?AbortSignal.any([parent,deadline]):deadline
 }
 // Some Telegram WebViews support AbortController but not AbortSignal.any/timeout.
 const controller=new AbortController()
 if(parent?.aborted){controller.abort(parent.reason);return controller.signal}
 const abort=()=>controller.abort(parent?.reason)
 const timer=setTimeout(()=>controller.abort(),45000)
 parent?.addEventListener('abort',abort,{once:true})
 controller.signal.addEventListener('abort',()=>{
  clearTimeout(timer)
  parent?.removeEventListener('abort',abort)
 },{once:true})
 return controller.signal
}
export function tgFetch(url:string,options:RequestInit={}):Promise<Response>{
 const headers=new Headers(options.headers||{})
 if(cachedInitData)headers.set('Authorization','tma '+cachedInitData)
 return fetch(url,{...options,headers,signal:requestSignal(options.signal)})
}
