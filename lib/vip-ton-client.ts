type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
export const vipTonKey=(owner:string)=>'taboo:vip-ton:v2:'+owner
export async function requestVipTon(i:{owner:string;plan:string;storage:Store;send:(url:string,init?:RequestInit)=>Promise<Response>;current:()=>boolean;wallet:{connect:()=>Promise<string>;send:(data:any)=>Promise<unknown>};uuid?:()=>string}){
 const key=vipTonKey(i.owner),saved=i.storage.getItem(key)
 const p=saved?JSON.parse(saved):{version:2,request_id:(i.uuid??(()=>crypto.randomUUID()))(),plan:i.plan,attempted:false}
 if(p.version!==2||!['weekly','monthly','quarterly','annual'].includes(p.plan)||typeof p.attempted!=='boolean'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(p.request_id))throw Error('vip_pointer_invalid')
 if(saved&&p.plan!==i.plan)throw Error('vip_other_intent_pending')
 if(!saved)i.storage.setItem(key,JSON.stringify(p))
 const post=async(action:string,body:any={})=>{const r=await i.send('/api/vip-ton/v2/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:p.request_id,...body})}),d=await r.json();if(!r.ok||d.protocol!=='vip_ton_v2'||d.request_id!==p.request_id)throw Error('vip_operation_unconfirmed');return d}
 const invoice=await post('invoice',{plan:p.plan})
 if(!i.current())return {...p,pending:true}
 if(invoice.status==='paid'){const latest=i.storage.getItem(key);if(latest&&JSON.parse(latest).request_id===p.request_id)i.storage.removeItem(key);return {...p,paid:true}}
 if(p.attempted||(invoice.wallet_dispatched===true||invoice.wallet_dispatched===1))return {...p,pending:true}
 const currentPointer=()=>{const text=i.storage.getItem(key),latest=text?JSON.parse(text):null;if(latest?.request_id!==p.request_id||latest?.plan!==p.plan)throw Error('vip_pending_changed');return latest}
 if(currentPointer().attempted)return {...p,pending:true}
 const sender=await i.wallet.connect()
 if(!i.current())return {...p,pending:true}
 if(currentPointer().attempted)return {...p,pending:true}
 // The local marker and server dispatch each precede the wallet. Any uncertainty remains pending.
 p.attempted=true;i.storage.setItem(key,JSON.stringify(p))
 try{
  const transfer=await post('transfer',{sender_address:sender})
  if(i.current())await i.wallet.send(transfer)
 }catch{/* Never automatically dispatch this intent again. */}
 return {...p,pending:true}
}
