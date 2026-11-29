'use client'
import {useState} from 'react'
import {tgFetch} from '@/lib/telegram-fetch'
export default function CommercialPreferences({characterId,language}:{characterId:number;language:'es'|'en'}){
 const [state,setState]=useState<any>(null),[open,setOpen]=useState(false),[error,setError]=useState(false),[busy,setBusy]=useState(false)
 const es=language==='es'
 const label=(tag:string)=>({photo:es?'Fotografias':'Photos',audio:es?'Audios':'Audio',garden:es?'Jardin':'Garden',bedroom:es?'Habitacion':'Bedroom',bathroom:es?'Bano':'Bathroom',sunset_beach:es?'Playa':'Beach',kitchen_intimacy:es?'Cocina':'Kitchen',post_workout:es?'Despues de entrenar':'After workout'}[tag.split(':').at(-1) as 'photo']??'')
 async function load(){setOpen(!open);if(open)return;try{const r=await tgFetch('/api/commercial/preferences?character_id='+characterId,{method:'GET'});if(!r.ok)throw Error();setState(await r.json());setError(false)}catch{setError(true)}}
 async function change(value:any){if(busy||!state||state.revision===undefined)return;setBusy(true);try{const r=await tgFetch('/api/commercial/preferences',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({character_id:characterId,revision:state.revision,change:value})});if(!r.ok)throw Error();setState(await r.json());setError(false)}catch{setError(true)}finally{setBusy(false)}}
 return <div><button type="button" onClick={load}>{es?'Preferencias multimedia':'Multimedia preferences'}</button>{open&&<div>
 {error&&<span role="alert">{es?'No se pudo actualizar. Abre de nuevo para consultar el estado.':'Update unavailable. Reopen to refresh.'}</span>}
 {state?.revision!==undefined&&<><button disabled={busy} onClick={()=>change({type:'enabled',value:!state.enabled})}>{state.enabled?(es?'Desactivar aprendizaje y ofertas':'Disable learning and offers'):(es?'Activar aprendizaje y ofertas':'Enable learning and offers')}</button>
 {(['photo','audio'] as const).map(media=><div key={media}><span>{label(media)}</span><button disabled={busy} onClick={()=>change({type:state.state.blocked.includes(media)?'resume':'block',media})}>{state.state.blocked.includes(media)?(es?'Permitir propuestas':'Allow offers'):(es?'No ofrecer':'Do not offer')}</button>
 <button disabled={busy} onClick={()=>change({type:'prefer',tag:'medium:'+media})}>{es?'Prefiero':'Prefer'}</button></div>)}
 {state.state.preferences.map((p:any)=><div key={p.tag}>{label(p.tag)}: {p.choice==='prefer'?(es?'Preferido':'Preferred'):(es?'Evitar':'Avoid')}<button disabled={busy} onClick={()=>change({type:p.choice==='prefer'?'avoid':'prefer',tag:p.tag})}>{es?'Corregir':'Correct'}</button><button disabled={busy} onClick={()=>change({type:'forget',tag:p.tag})}>{es?'Olvidar':'Forget'}</button></div>)}
 <button disabled={busy} onClick={()=>change({type:'clear'})}>{es?'Borrar preferencias comerciales':'Clear commercial preferences'}</button></>}
 </div>}</div>
}
