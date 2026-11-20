// Optional UI polling: sequential, bounded, cancellable; never initiates a payment.
export function startPaymentPoll(input:{check:()=>Promise<Response>;confirmed:(data:any)=>Promise<void>|void;current:()=>boolean;pending?:()=>void;max?:number;delay?:number}){
 let stopped=false,timer:ReturnType<typeof setTimeout>|undefined,attempts=0
 const current=()=>!stopped&&input.current()
 const tick=async()=>{
  if(!current())return
  let delay=input.delay??4000
  try{
   const r=await input.check()
   if(!current())return
   const raw=r.headers.get('Retry-After')
   if(raw){const n=/^[0-9]+$/.test(raw)?Number(raw)*1000:Date.parse(raw)-Date.now();if(Number.isFinite(n)&&n>0)delay=Math.max(delay,Math.min(n,2147483647))}
   const data=await r.json().catch(()=>null)
   if(!current())return
   if(r.ok&&data?.status==='paid'){await input.confirmed(data);stopped=true;return}
   if(r.status===401||data?.review_required||data?.status==='review_required'){input.pending?.();stopped=true;return}
  }catch{/* Keep the original pointer. A transport error never proves payment failure. */}
  if(current()&&++attempts<(input.max??20))timer=setTimeout(()=>void tick(),delay)
  else if(current())input.pending?.()
 }
 void tick()
 return ()=>{stopped=true;if(timer!==undefined)clearTimeout(timer)}
}
