'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { isConversationStyle, type ConversationStyle } from '@/lib/conversation-style'
import { tgFetch } from '@/lib/telegram-fetch'
import { useUser } from '@/lib/UserContext'

export function ConversationStyleField({lang, value, onChange, disabled, showDescriptions=false}:{
  lang:'es'|'en';value:ConversationStyle;onChange:(value:ConversationStyle)=>void;disabled?:boolean;showDescriptions?:boolean
}){
  const descriptionsId=useId()
  const es=lang==='es'
  const natural=es?'Chat natural':'Natural chat'
  const immersive=es?'Modo inmersivo':'Immersive mode'
  return <div className="mt-4">
    <label className="block">
      {es?'Estilo de conversación':'Conversation style'}
      <select className="mt-2 block w-full rounded-xl border border-purple-700 bg-[#171225] p-3 text-white"
        aria-describedby={showDescriptions?descriptionsId:undefined} value={value} disabled={disabled}
        onChange={event=>{const next=event.target.value;if(isConversationStyle(next))onChange(next)}}>
        <option value="natural">{natural}</option>
        <option value="immersive">{immersive}</option>
      </select>
    </label>
    {showDescriptions&&<dl id={descriptionsId} className="mt-2 space-y-2 text-xs leading-relaxed text-purple-200">
      <div>
        <dt className="font-semibold">{natural} <span className="font-normal">({es?'predeterminado':'default'})</span></dt>
        <dd>{es?'Mensajes directos, como en una conversación de Telegram.':'Direct messages, like a conversation on Telegram.'}</dd>
      </div>
      <div>
        <dt className="font-semibold">{immersive}</dt>
        <dd>{es?'Diálogo con acciones, pensamientos del personaje y narración de la escena.':'Dialogue with actions, the character’s thoughts, and scene narration.'}</dd>
      </div>
    </dl>}
  </div>
}

function StyleEditor({lang}:{lang:'es'|'en'}){
  const [saved,setSaved]=useState<ConversationStyle|null>(null)
  const [value,setValue]=useState<ConversationStyle>('natural')
  const [busy,setBusy]=useState(true)
  const [error,setError]=useState(false)
  const scope=useRef<AbortController|null>(null)
  const loading=useRef(false)
  async function request(next?:ConversationStyle){
    const controller=scope.current
    if(!controller||controller.signal.aborted||loading.current)return
    loading.current=true;setBusy(true);setError(false)
    try{
      const response=await tgFetch('/api/onboarding',{signal:controller.signal,...(next?{
        method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({style:next})
      }:{})})
      const data=await response.json()
      if(!response.ok||data.ok!==true||!isConversationStyle(data.style)||(next&&next!==data.style))throw Error('style_unconfirmed')
      if(!controller.signal.aborted){setSaved(data.style);setValue(data.style)}
    }catch{if(!controller.signal.aborted)setError(true)}
    finally{if(!controller.signal.aborted){loading.current=false;setBusy(false)}}
  }
  useEffect(()=>{
    const controller=new AbortController()
    scope.current=controller;loading.current=false;void request()
    return ()=>{controller.abort();scope.current=null}
  },[])
  return <section className="px-4">
    <ConversationStyleField lang={lang} value={value} onChange={setValue} disabled={busy||saved===null||error} showDescriptions/>
    <button type="button" className="btn-primary mt-3" disabled={busy||(!error&&(saved===null||saved===value))}
      onClick={()=>void request(error?undefined:value)}>
      {error?(lang==='es'?'Consultar preferencia guardada':'Check saved preference'):(lang==='es'?'Guardar estilo':'Save style')}
    </button>
    {error&&<p role="alert">{lang==='es'?'No se pudo confirmar el estilo.':'The saved style could not be confirmed.'}</p>}
  </section>
}

export default function ConversationStylePreference(){
  const {user,sessionVersion,lang}=useUser()
  return user?<StyleEditor key={JSON.stringify([user.telegram_id,sessionVersion])} lang={lang}/>:null
}
