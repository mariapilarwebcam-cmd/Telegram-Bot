'use client'
import {sendMediaObservation} from '@/lib/commercial-client'
import { useEffect, useRef, useState } from 'react'
import { tgFetch } from '@/lib/telegram-fetch'
import { loadAuthorizedAudio } from '@/lib/audio-playback'

// A media element cannot add Telegram Authorization; download first, then play a local Blob.
export default function PrivateAudio({ source, scope, language, characterId }: {
  source:string; scope:string; language:'es'|'en';characterId:number
}) {
  const [url,setUrl]=useState<string|null>(null)
  const [loading,setLoading]=useState(false)
  const [error,setError]=useState(false)
  const observations=useRef(Promise.resolve())
  const player=useRef<HTMLAudioElement|null>(null)
  const resource=useRef<string|null>(null)
  const controller=useRef<AbortController|null>(null)
  useEffect(()=>{
    setUrl(null);setLoading(false);setError(false)
    return ()=>{
      controller.current?.abort()
      player.current?.pause()
      if(resource.current) URL.revokeObjectURL(resource.current)
      resource.current=null
    }
  },[source,scope])
  function observe(kind:string){
    const m=/[?&](operation_id|message_id)=([1-9][0-9]*)/.exec(source)
    if(m){const event={character_id:characterId,media:'audio' as const,reference:(m[1]==='operation_id'?'audio:':'audio-message:')+m[2],kind};observations.current=observations.current.then(async()=>{await sendMediaObservation(tgFetch,event)})}
  }
  async function load() {
    if(controller.current && !controller.current.signal.aborted) return
    const request=new AbortController()
    controller.current=request
    setLoading(true);setError(false)
    try {
      const blob=await loadAuthorizedAudio({audio_url:source},tgFetch,request.signal)
      request.signal.throwIfAborted()
      const value=URL.createObjectURL(blob)
      resource.current=value
      setUrl(value);observe('delivered')
    } catch { if(!request.signal.aborted)setError(true) }
    finally { if(controller.current===request)controller.current=null; if(!request.signal.aborted)setLoading(false) }
  }
  if(url)return <audio onPlaying={()=>observe('play_started')} onEnded={()=>observe('play_ended')} ref={player} controls autoPlay preload="none" src={url} />
  return <div>
    <button type="button" disabled={loading} onClick={load}>
      {language==='es' ? (loading?'Cargando audio...':'Reproducir audio') : (loading?'Loading audio...':'Play audio')}
    </button>
    {error && <span role="alert">{language==='es'?'No se pudo recuperar el audio. Reintenta la reproduccion.':'Audio unavailable. Retry playback.'}</span>}
  </div>
}
