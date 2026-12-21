import {audioRequestError,photoRequestError} from '@/lib/image-request-client'

export function MultimediaFeedback({kind,language,outcome,onShop}:{
  kind:'image'|'audio'
  language:string
  outcome:{error?:unknown;refunded?:unknown}
  onShop?:()=>void
}){
  const message=kind==='image'?photoRequestError(outcome,language):audioRequestError(outcome,language)
  return <div role="status" aria-live="polite">
    {message}
    {outcome.error==='insufficient_gems'&&onShop&&<button type="button" onClick={onShop}>{language==='es'?'Tienda':'Shop'}</button>}
  </div>
}
