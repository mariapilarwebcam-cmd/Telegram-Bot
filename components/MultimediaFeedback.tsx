import {audioRequestError,photoRequestError} from '@/lib/image-request-client'

export function MultimediaFeedback({kind,language,outcome,onShop}:{
  kind:'image'|'audio'
  language:string
  outcome:{error?:unknown;refunded?:unknown}
  onShop?:()=>void
}){
  const message=kind==='image'?photoRequestError(outcome,language):audioRequestError(outcome,language)
  return <div className="chat-media-notice" role="status" aria-live="polite">
    {message}
    {outcome.error==='insufficient_gems'&&onShop&&<button type="button" onClick={onShop}>{language==='es'?'Tienda':'Shop'}</button>}
  </div>
}

export function MultimediaProgress({kind,language,name,avatar}:{
  kind:'image'|'audio';language:string;name:string;avatar:string
}){
  const message=language==='es'
    ? kind==='image'?name+' te está preparando una imagen…':name+' está grabando un audio para ti…'
    : kind==='image'?name+' is creating an image for you…':name+' is recording a voice note for you…'
  return <div className="chat-media-progress" role="status" aria-live="polite" data-media={kind}>
    <span className="chat-media-progress-avatar" aria-hidden="true">
      {avatar?<img src={avatar} alt="" />:name.slice(0,1).toUpperCase()}
    </span>
    <span>{message}</span>
    <span className="chat-media-progress-dots" aria-hidden="true"><i/><i/><i/></span>
  </div>
}
