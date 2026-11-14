'use client'
import { useEffect, useRef, useState } from 'react'
import { tgFetch } from '@/lib/telegram-fetch'
import { loadAuthorizedAudio } from '@/lib/audio-playback'

// A media element cannot add Telegram Authorization; download first, then play a local Blob.
export default function PrivateAudio({ source, scope, language }: {
  source:string; scope:string; language:'es'|'en'
}) {
  const [url,setUrl]=useState<string|null>(null)
  const [loading,setLoading]=useState(false)
  const [error,setError]=useState(false)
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
      setUrl(value)
    } catch { if(!request.signal.aborted)setError(true) }
    finally { if(controller.current===request)controller.current=null; if(!request.signal.aborted)setLoading(false) }
  }
  if(url)return <audio ref={player} controls autoPlay preload="none" src={url} />
  return <div>
    <button type="button" disabled={loading} onClick={load}>
      {language==='es' ? (loading?'Cargando audio...':'Reproducir audio') : (loading?'Loading audio...':'Play audio')}
    </button>
    {error && <span role="alert">{language==='es'?'No se pudo recuperar el audio. Reintenta la reproduccion.':'Audio unavailable. Retry playback.'}</span>}
  </div>
}
