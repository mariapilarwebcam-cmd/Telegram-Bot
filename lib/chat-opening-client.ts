// Client-only coordination. The server's existing opening transaction remains economic authority.
export type OpeningMode='opening'|'first_reply'|'messages_required'
export function openingMode(user:{bonus_gems?:unknown;hook_messages_remaining?:unknown;hook_used?:unknown},vip:boolean,pass:unknown,cost:number):OpeningMode{
 if(vip||pass||Number(user.bonus_gems??0)>=cost||Number(user.hook_messages_remaining??0)>0)return 'opening'
 const unused=user.hook_used===false||user.hook_used===0||user.hook_used==='0'
 return unused?'first_reply':'messages_required'
}
export type OpeningMessage={id?:number;role:'user'|'assistant';content:string;request_id?:string;created_at?:string;reaction?:string|null}
export type OpeningSnapshot=Record<string,any>&{character:{id:number};messages:OpeningMessage[]}
export type OpeningResult={kind:'history';snapshot:OpeningSnapshot}|{kind:'opened';data:Record<string,any>}|
 {kind:'blocked';message?:string;vipExpired?:true}|{kind:'onboarding_required'}|{kind:'unavailable';retryAfter:number}
type Send=(url:string,init?:RequestInit)=>Promise<Response>
function waitFor(response:Response):number{
 const raw=response.headers.get('Retry-After');if(!raw)return 0
 const seconds=/^\d+$/.test(raw)?Number(raw):Math.ceil((Date.parse(raw)-Date.now())/1000)
 return Number.isSafeInteger(seconds)&&seconds>0?seconds:0
}
function validSnapshot(data:any,characterId:number):data is OpeningSnapshot{
 return !!data&&data.character?.id===characterId&&Array.isArray(data.messages)&&data.messages.every((m:any)=>
  !!m&&Number.isSafeInteger(m.id)&&m.id>0&&['user','assistant'].includes(m.role)&&typeof m.content==='string')
}
export function mergeOpeningMessages<T extends OpeningMessage>(current:T[],persisted:T[]):T[]{
 const byId=new Map<number,T>()
 for(const message of [...current,...persisted])if(Number.isSafeInteger(message.id)&&Number(message.id)>0)byId.set(Number(message.id),message)
 return [...byId.values()].sort((a,b)=>Number(a.id)-Number(b.id)).concat(current.filter(m=>!m.id))
}
export async function requestChatOpening(input:{characterId:number;send:Send;recoverFirst?:boolean;signal?:AbortSignal}):Promise<OpeningResult>{
 if(!Number.isSafeInteger(input.characterId)||input.characterId<=0)throw Error('invalid_opening_character')
 const signal=AbortSignal.any([AbortSignal.timeout(30000),...(input.signal?[input.signal]:[])])
 const recover=async():Promise<{snapshot?:OpeningSnapshot;retryAfter:number}>=>{
  if(signal.aborted)return {retryAfter:0}
  try{const response=await input.send('/api/character/'+input.characterId,{method:'GET',redirect:'error',signal});
   if(!response.ok)return {retryAfter:waitFor(response)}
   const data=await response.json();return validSnapshot(data,input.characterId)?{snapshot:data,retryAfter:0}:{retryAfter:0}
  }catch{return {retryAfter:0}}
 }
 if(input.recoverFirst){const recovered=await recover();if(!recovered.snapshot)return {kind:'unavailable',retryAfter:recovered.retryAfter};if(recovered.snapshot.messages.length)return {kind:'history',snapshot:recovered.snapshot}}
 let retryAfter=0
 if(signal.aborted)return {kind:'unavailable',retryAfter:0}
 try{
  const response=await input.send('/api/start-chat',{method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({character_id:input.characterId})})
  retryAfter=waitFor(response)
  const data=await response.json().catch(()=>null)
  if(response.status===409&&data?.error==='onboarding_required')return {kind:'onboarding_required'}
  if(response.ok&&data?.already_started===true){const recovered=await recover();return recovered.snapshot?.messages.length?{kind:'history',snapshot:recovered.snapshot}:{kind:'unavailable',retryAfter:Math.max(retryAfter,recovered.retryAfter)}}
  if(data?.blocked===true)return {kind:'blocked',message:typeof data.response==='string'?data.response:undefined,
    ...(data.vip_expired===true?{vipExpired:true}:{})}
  if(response.ok&&typeof data?.response==='string'&&data.response.trim().length>0&&Number.isSafeInteger(data.assistant_message_id)&&data.assistant_message_id>0)return {kind:'opened',data}
 }catch{/* Response loss is not proof that the transaction failed. Read; never repeat the POST here. */}
 const recovered=await recover()
 return recovered.snapshot?.messages.length?{kind:'history',snapshot:recovered.snapshot}:{kind:'unavailable',retryAfter:Math.max(retryAfter,recovered.retryAfter)}
}
