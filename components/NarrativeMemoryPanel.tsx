'use client'
import {useState,useEffect,useRef} from 'react'
import {tgFetch} from '@/lib/telegram-fetch'
export default function NarrativeMemoryPanel({characterId,onGeneration}:{characterId:number;onGeneration:(generation:string|null)=>void}){
 const live=useRef(true);useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
 const [state,setState]=useState<any>(null),[available,setAvailable]=useState(false),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(false)
 const load=async()=>{if(!live.current)return;setBusy(true);try{const r=await tgFetch('/api/narrative-memory?character_id='+characterId,{cache:'no-store'});if(!r.ok)throw Error();const b=await r.json();if(!live.current)return;onGeneration(b.generation??null);setAvailable(b.available===true);setState(b.state);setOpen(true);setError(false)}catch{if(live.current)setError(true)}finally{if(live.current)setBusy(false)}}
 const act=async(type:string,extra:any={})=>{setBusy(true);try{const r=await tgFetch('/api/narrative-memory',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({character_id:characterId,epoch:state?.epoch,revision:state?.revision??null,type,...extra})});if(!r.ok)throw Error();await load()}catch{setError(true)}finally{setBusy(false)}}
 return <div><button disabled={busy} onClick={()=>void load()}>Memoria / Memory</button>{open&&<section aria-label="Narrative memory">{!available?<p>Memoria desactivada por el sistema / Memory disabled by system.</p>:<>
 <p>La memoria no borra el historial. Desactivar conserva recuerdos. / Memory deletion does not delete chat history. Disabling retains memories.</p>
 <button disabled={busy} onClick={()=>void act('enabled',{value:!state?.enabled})}>{state?.enabled?'Desactivar / Disable':'Activar / Enable'}</button>
 <button disabled={busy||!state} onClick={()=>{const text=window.prompt('Recordar / Remember');if(text)void act('add',{text})}}>Recordar / Remember</button>
 <button disabled={busy||!state} onClick={()=>void act('clear')}>Borrar toda la memoria / Clear all memory</button>
 {state?.paused&&<p>Aprendizaje pausado por cuota de privacidad / Learning paused by privacy quota.</p>}
 {(state?.items??[]).map((f:any)=><div key={f.id}><span>{f.text} {!f.confirmed&&'(pendiente / pending)'}</span>{!f.confirmed&&<button disabled={busy} onClick={()=>void act('confirm',{id:f.id})}>Confirmar / Confirm</button>}<button disabled={busy} onClick={()=>{const text=window.prompt('Corregir / Correct',f.text);if(text)void act('correct',{id:f.id,text})}}>Corregir / Correct</button><button disabled={busy} onClick={()=>void act('forget',{id:f.id})}>Olvidar / Forget</button></div>)}</>}
 {error&&<p role="alert">Cambio no confirmado. Recarga el estado. / Change unconfirmed. Reload state.</p>}</section>}</div>
}
