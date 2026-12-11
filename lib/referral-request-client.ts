type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
const pendingKey=(owner:string)=>'taboo_ref_pending:'+owner
export const pendingReferralCode=(storage:Store,owner:string)=>storage.getItem(pendingKey(owner))
/** Only a committed server acknowledgement marks this intent processed. */
export async function submitReferral(input:{owner:string;code:string;storage:Store;send:(url:string,init:RequestInit)=>Promise<Response>;signal?:AbortSignal}){
 const key='taboo_ref_'+input.owner+'_'+input.code
 // Older clients wrote "1" before sending. It is not durable evidence.
 input.storage.setItem(pendingKey(input.owner),input.code)
 const response=await input.send('/api/referral',{method:'POST',redirect:'error',signal:input.signal?AbortSignal.any([input.signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000),
  headers:{'Content-Type':'application/json'},body:JSON.stringify({referral_code:input.code})})
 const data=await response.json().catch(()=>null)
 if(!response.ok||data?.ok!==true||data?.durable!==true){
  const raw=response.headers.get('Retry-After')||'',seconds=/^[0-9]+$/.test(raw)?Number(raw):0
  const invalid=response.status===404&&data?.code==='referral_code_invalid'||response.status===400&&data?.code==='referral_self'
  if(invalid&&input.storage.getItem(pendingKey(input.owner))===input.code)input.storage.removeItem(pendingKey(input.owner))
  throw Object.assign(Error('referral_not_confirmed'),{invalid,status:response.status,retryAfter:Number.isSafeInteger(seconds)&&seconds>0?seconds:0})
 }
 input.storage.setItem(key,'confirmed:v2')
 if(input.storage.getItem(pendingKey(input.owner))===input.code)input.storage.removeItem(pendingKey(input.owner))
 return true
}
