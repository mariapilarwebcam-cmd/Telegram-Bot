// Client transport only; never retry an economic request automatically.
"use client"
let cachedInitData: string | null = null
export function setInitDataRaw(data: string|null) { cachedInitData = data }
export function getInitDataRaw(): string|null { return cachedInitData }
export function tgFetch(url:string,options:RequestInit={}):Promise<Response>{
 const headers=new Headers(options.headers||{})
 if(cachedInitData)headers.set('Authorization','tma '+cachedInitData)
 const deadline=AbortSignal.timeout(45000)
 const signal=options.signal?AbortSignal.any([options.signal,deadline]):deadline
 return fetch(url,{...options,headers,signal})
}
