type Send=(url:string,init:RequestInit)=>Promise<Response>
/** Observation transport has NO economic endpoint or fallback, including old-server 404. */
export async function sendCommercialObservation(send:Send,input:{kind:string;offer_id?:number;message_id?:number;opportunity_id?:string}){
 try{const r=await send('/api/photos/events',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});if(!r.ok)return false;const body=await r.json();return body?.ok===true}catch{return false}
}
export function observeCommercialPhotos(root:HTMLElement,send:Send,seen:Set<string>){
 if(typeof IntersectionObserver==='undefined')return ()=>{}
 let stopped=false
 const visible=new Set<Element>(),pending=new Set<string>()
 const submit=async(key:string,input:{kind:string;offer_id?:number;message_id?:number})=>{
  if(stopped||seen.has(key)||pending.has(key))return
  pending.add(key);try{if(await sendCommercialObservation(send,input))seen.add(key)}finally{pending.delete(key)}
 }
 const observer=new IntersectionObserver(entries=>{for(const entry of entries){const node=entry.target as HTMLElement
  if(!entry.isIntersecting||entry.intersectionRatio<0.6){visible.delete(node);continue}visible.add(node)
  const audioReference=node.getAttribute('data-commercial-audio-reference')
  if(audioReference){
   const character=Number(node.getAttribute('data-commercial-character-id')),key='audio-presented:'+audioReference
   if(!seen.has(key)&&!pending.has(key)){pending.add(key);void sendMediaObservation(send,{character_id:character,media:'audio',reference:audioReference,kind:'presented'}).then(ok=>{if(ok)seen.add(key)}).finally(()=>pending.delete(key))}
   continue
  }
  const messageId=Number(node.closest('[data-commercial-message-id]')?.getAttribute('data-commercial-message-id'))
  const reminder=Number(node.getAttribute('data-commercial-reminder-offer-id'))
  if(reminder>0&&messageId>0){void submit('reminder:'+reminder,{kind:'reminder_shown',offer_id:reminder,message_id:messageId});continue}
  const opportunity=Number(node.getAttribute('data-commercial-opportunity-message-id'))
  if(opportunity>0){void submit('opportunity:'+opportunity,{kind:'opportunity_shown',message_id:opportunity});continue}
  if(!Number.isSafeInteger(messageId)||messageId<=0)continue
  const offer=Number(node.getAttribute('data-locked-id'))
  if(offer>0)void submit('offer:'+offer,{kind:'offer_shown',offer_id:offer,message_id:messageId})
  const original=node.getAttribute('data-image-url'),style=node.style.backgroundImage.match(/^url\(["']?(.+?)["']?\)$/)?.[1],source=original||style
  if(!source||(!source.startsWith('blob:')&&!/^https:\/\//.test(source)))continue
  const image=new Image();image.src=source
  void image.decode().then(()=>{if(stopped||!visible.has(node))return
   if(offer>0)void submit('preview:'+offer,{kind:'preview_shown',offer_id:offer,message_id:messageId})
   else void submit('delivery:'+messageId,{kind:'delivery_confirmed',message_id:messageId})
  }).catch(()=>{})
 }},{threshold:[0.6]})
 for(const node of root.querySelectorAll('[data-commercial-audio-reference],[data-locked-id],[data-image-url],[data-commercial-opportunity-message-id],[data-commercial-reminder-offer-id]'))observer.observe(node)
 return ()=>{stopped=true;observer.disconnect()}
}
/** A decline click must never bubble into the enclosing acceptance banner. */
export async function declineCommercialOpportunity(event:{stopPropagation:()=>void},send:Send,id:string,onConfirmed:()=>void){
 event.stopPropagation()
 if(await sendCommercialObservation(send,{kind:'explicit_rejection',opportunity_id:id}))onConfirmed()
}

export async function sendMediaObservation(send:Send,input:{character_id:number;media:'photo'|'audio';reference:string;kind:string}){
 try{const r=await send('/api/commercial/events',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});return r.ok}catch{return false}
}
