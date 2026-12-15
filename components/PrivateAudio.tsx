'use client'
import {sendMediaObservation} from '@/lib/commercial-client'
import { useEffect, useRef, useState } from 'react'
import { tgFetch } from '@/lib/telegram-fetch'
import { loadAuthorizedAudio } from '@/lib/audio-playback'

// A media element cannot add Telegram Authorization; download first, then play a local Blob.
export default function PrivateAudio({ source, scope, language, characterId, active, onPlay }: {
  source:string; scope:string; language:'es'|'en';characterId:number;active:boolean;onPlay:()=>void
}) {
  const [loading,setLoading]=useState(false)
  const [error,setError]=useState(false)
  const [playing,setPlaying]=useState(false)
  const [time,setTime]=useState(0)
  const [duration,setDuration]=useState(0)
  const observations=useRef(Promise.resolve())
  const player=useRef<HTMLAudioElement|null>(null)
  const resource=useRef<string|null>(null)
  const controller=useRef<AbortController|null>(null)
  useEffect(()=>{
    setLoading(false);setError(false);setPlaying(false);setTime(0);setDuration(0)
    const audio=player.current
    return ()=>{
      controller.current?.abort()
      audio?.pause()
      audio?.removeAttribute('src')
      if(resource.current) URL.revokeObjectURL(resource.current)
      resource.current=null
    }
  },[source,scope])
  useEffect(()=>{if(!active)player.current?.pause()},[active])
  function observe(kind:string){
    const m=/[?&](operation_id|message_id)=([1-9][0-9]*)/.exec(source)
    if(m){const event={character_id:characterId,media:'audio' as const,reference:(m[1]==='operation_id'?'audio:':'audio-message:')+m[2],kind};observations.current=observations.current.then(async()=>{await sendMediaObservation(tgFetch,event)}).catch(()=>{})}
  }
  async function toggle() {
    const audio=player.current
    if(!audio)return
    if(!audio.paused){audio.pause();return}
    if(controller.current && !controller.current.signal.aborted) return
    setError(false)
    if(!resource.current){
      const request=new AbortController()
      controller.current=request
      setLoading(true)
      try {
        const blob=await loadAuthorizedAudio({audio_url:source},tgFetch,request.signal)
        if(request.signal.aborted)return
        resource.current=URL.createObjectURL(blob)
        audio.src=resource.current
        observe('delivered')
      } catch {
        if(!request.signal.aborted)setError(true)
        return
      } finally {
        if(controller.current===request)controller.current=null
        if(!request.signal.aborted)setLoading(false)
      }
    }
    try {
      if(audio.ended)audio.currentTime=0
      await audio.play()
    } catch { /* WebView may require a second tap after the authorized download. */ }
  }
  const es=language==='es'
  const action=playing?(es?'Pausar audio':'Pause audio'):(es?'Reproducir audio':'Play audio')
  const clock=(seconds:number)=>Math.floor(seconds/60)+':'+String(Math.floor(seconds)%60).padStart(2,'0')
  return <div className="chat-audio-player" onPointerDown={event=>event.stopPropagation()} role="group" aria-label={es?'Nota de voz':'Voice note'}>
    <audio ref={player} preload="metadata"
      onLoadedMetadata={event=>{const value=event.currentTarget.duration;setDuration(Number.isFinite(value)?value:0)}}
      onTimeUpdate={event=>setTime(event.currentTarget.currentTime)}
      onPlaying={()=>{onPlay();setPlaying(true);observe('play_started')}}
      onPause={()=>setPlaying(false)}
      onEnded={()=>{setPlaying(false);observe('play_ended')}}
      onError={()=>{if(resource.current){URL.revokeObjectURL(resource.current);resource.current=null;setError(true);setPlaying(false);setTime(0);setDuration(0)}}} />
    <button type="button" className="chat-audio-toggle" disabled={loading} aria-label={action} title={action} onClick={()=>void toggle()}>
      {loading?<span className="chat-audio-spinner" aria-hidden="true" />:
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={playing?'M7 5h4v14H7zm6 0h4v14h-4z':'M8 5v14l11-7z'}/>
        </svg>}
    </button>
    <div className="chat-audio-progress">
      <input type="range" min={0} max={duration||1} step={0.1} value={Math.min(time,duration)} disabled={!duration}
        aria-label={es?'Progreso del audio':'Audio progress'} onChange={event=>{
          const value=Number(event.target.value)
          if(player.current&&duration){player.current.currentTime=value;setTime(value)}
        }}/>
      <div className="chat-audio-clock"><span>{clock(time)}</span><span>{duration?clock(duration):'–:––'}</span></div>
    </div>
    {error&&<span className="chat-audio-error" role="alert">{es?'Audio no disponible. Pulsa para reintentar.':'Audio unavailable. Tap to retry.'}</span>}
  </div>
}
