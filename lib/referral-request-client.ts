type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
const pendingKey=(owner:string)=>'taboo_ref_pending:'+owner
export const pendingReferralCode=(storage:Store,owner:string)=>storage.getItem(pendingKey(owner))
/** Only a committed server acknowledgement marks this intent processed. */
export async function submitReferral(input:{owner:string;code:string;storage:Store;send:(url:string,init:RequestInit)=>Promise<Response>}){
 const key='taboo_ref_'+input.owner+'_'+input.code
 // Older clients wrote "1" before sending. It is not durable evidence.
 if(input.storage.getItem(key)==='confirmed:v2')return true
 input.storage.setItem(pendingKey(input.owner),input.code)
 const response=await input.send('/api/referral',{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
  headers:{'Content-Type':'application/json'},body:JSON.stringify({referral_code:input.code})})
 const data=await response.json()
 if(!response.ok||data.ok!==true||data.durable!==true)throw Error('referral_not_confirmed')
 input.storage.setItem(key,'confirmed:v2')
 if(input.storage.getItem(pendingKey(input.owner))===input.code)input.storage.removeItem(pendingKey(input.owner))
 return true
}
