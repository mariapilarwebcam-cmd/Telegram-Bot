// Client-only orchestration. No assumption of server idempotency outside photo_token.
// One unresolved image intent per account/character, persisted across page reloads.
type Pending = { version: 1; requestId: string; body: Record<string, unknown>; startedAt?:number }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Send = (url: string, init: RequestInit) => Promise<Response>
const active = new Set<string>()
const unresolved = () => Response.json({
  error: 'image_request_unresolved',
  message: 'La foto sigue pendiente de confirmacion. No se iniciara otra solicitud.',
}, { status: 409 })
const unavailable = () => Response.json({
  error: 'image_reconciliation_unavailable',
  message: 'No se puede comprobar la foto en esta version. La solicitud sigue pendiente; no se generara otra foto.',
}, { status: 409 })
type OperationError = { error?: unknown; refunded?: unknown }
const terminalFailure = (status: number, data: OperationError | null) =>
  status === 409 && data?.error === 'operation_failed' && typeof data.refunded === 'boolean'
const review = () => Response.json({ error: 'operation_under_review' }, { status: 409 })
const scopeCharacter=(scope:string):number|undefined=>{
 try{const parsed=JSON.parse(scope);if(Array.isArray(parsed)&&parsed.length>=2){const id=Number(parsed[1]);if(Number.isSafeInteger(id)&&id>0)return id}}catch{}
 const legacy=/(?:^|:)([1-9][0-9]*)$/.exec(scope),id=Number(legacy?.[1])
 return Number.isSafeInteger(id)&&id>0?id:undefined
}

const isResult = (data: any, accepts: (reference: string) => boolean) => Number.isSafeInteger(data?.message_id) && data.message_id > 0 &&
  (data.is_locked === true
    ? Number.isSafeInteger(data.offer_id) && data.offer_id > 0 && typeof data.blur_url === 'string' && accepts(data.blur_url)
    : typeof data.image_url === 'string' && accepts(data.image_url))

export function photoRequestError(data: OperationError | null, lang: string): string {
  return multimediaFailureMessage('image',data,lang)
}

export function audioRequestError(data: OperationError | null, lang: string): string {
  return multimediaFailureMessage('audio',data,lang)
}

function multimediaFailureMessage(kind:'image'|'audio',data:OperationError|null,lang:string):string {
  const es=lang==='es', image=kind==='image'
  if(data?.error==='insufficient_gems')return es?'No tienes suficientes gemas compradas.':'You do not have enough purchased gems.'
  if(data?.error==='premium_required'||data?.error==='audio_token_unavailable')return es?'Este contenido no está disponible con tus recursos actuales.':'This content is unavailable with your current resources.'
  if(data?.error==='media_generation_active')return es?'Ya hay una solicitud en curso.':'A request is already in progress.'
  const failure=es?(image?'No se pudo generar la imagen.':'No se pudo generar el audio.'):
    (image?'The photo could not be generated.':'The audio could not be generated.')
  if(data?.error==='operation_failed'&&data.refunded===true)return failure+(es?' Se ha devuelto el recurso utilizado.':' The resource used was returned.')
  const pending=['operation_under_review','operation_in_progress','image_request_unresolved','image_reconciliation_unavailable',
    'audio_request_unresolved','audio_reconciliation_unavailable','image_operation_uncertain'].includes(String(data?.error))
  return pending?failure+(es?' Estamos comprobando el recurso utilizado.':' We’re checking the resource used.'):failure
}

const pendingKey=(scope:string,audio:boolean)=>(audio?'a33:pending-audio:':'s32:pending-image:')+scope
const archiveKey=(scope:string,audio:boolean)=>pendingKey(scope,audio)+':previous'
type Archived = { requestId:string; characterId:number; opportunity?:string; archivedAt?:number; nextPollAt?:number; pollFailures?:number }
const ARCHIVED_BACKOFF_MS=[30_000,60_000,120_000,300_000] as const
const ARCHIVED_CONFLICT_STOP=8_640_000_000_000_000
const readArchive=(store:Store,key:string):Archived[]=>JSON.parse(store.getItem(key)??'[]')
function archiveRequest(store:Store,scope:string,audio:boolean,item:Pending){
  const key=archiveKey(scope,audio)
  const entries=readArchive(store,key)
  if(!entries.some(entry=>entry.requestId===item.requestId)){
    const characterId=Number(item.body.character_id)
    if(!Number.isSafeInteger(characterId)||characterId<1)throw Error('media_character_invalid')
    const opportunity=typeof item.body.commercial_opportunity_id==='string'?item.body.commercial_opportunity_id:undefined
    store.setItem(key,JSON.stringify([...entries,{requestId:item.requestId,characterId,opportunity,archivedAt:Date.now(),pollFailures:0}]))
  }
  const current=store.getItem(pendingKey(scope,audio))
  if(current&&JSON.parse(current).requestId===item.requestId)store.removeItem(pendingKey(scope,audio))
}

export async function reconcileArchivedMedia(input:{scope:string;audio:boolean;send:Send;storage:Store;onOutcome:(data:any,ok:boolean)=>void;signal?:AbortSignal;acceptsImageReference?:(reference:string)=>boolean;force?:boolean}){
  const key=archiveKey(input.scope,input.audio), lock=key+':reconcile'
  if(active.has(lock))return
  active.add(lock)
  try{
    const now=Date.now()
    const due=readArchive(input.storage,key).filter(item=>input.force===true||!(typeof item.nextPollAt==='number'&&item.nextPollAt>now))
    for(const item of due.slice(0,2)){
      if(input.signal?.aborted)break
      let response:Response|undefined,data:any
      try{
        response=await input.send(input.audio?'/api/audio-operations/v2/reconcile':item.opportunity?'/api/photos/opportunities/reconcile':'/api/image-operations/reconcile',{
          method:'POST',redirect:'error',signal:input.signal,headers:{'Content-Type':'application/json'},
          body:JSON.stringify({request_id:item.requestId,character_id:item.characterId,...(item.opportunity?{commercial_opportunity_id:item.opportunity}:{})})
        })
        data=await response.json()
      }catch{ /* Retry only the reconciliation read. */ }
      if(input.signal?.aborted)break
      const validReference=input.audio?typeof data?.audio_url==='string'&&/^\/api\/audio-operations\/content\?(?:operation_id|message_id)=[1-9][0-9]*$/.test(data.audio_url):
        isResult(data,input.acceptsImageReference??(value=>value.length>0))
      const published=response?.status===200&&Number.isSafeInteger(data?.message_id)&&data.message_id>0&&validReference
      const finished=published||(response!==undefined&&terminalFailure(response.status,data))
      const archivedAt=typeof item.archivedAt==='number'&&Number.isSafeInteger(item.archivedAt)&&item.archivedAt>0?item.archivedAt:now
      const absent=response?.status===409&&data?.error==='operation_unknown'&&now-archivedAt>120_000
      const conflict=response?.status===409&&['operation_conflict','idempotency_conflict','media_character_invalid'].includes(data?.error)
      const failures=Math.min(8,Math.max(0,Number.isSafeInteger(item.pollFailures)?Number(item.pollFailures):0)+1)
      const retryAt=conflict?ARCHIVED_CONFLICT_STOP:now+ARCHIVED_BACKOFF_MS[Math.min(failures-1,ARCHIVED_BACKOFF_MS.length-1)]
      const remaining=readArchive(input.storage,key).filter(entry=>entry.requestId!==item.requestId)
      input.storage.setItem(key,JSON.stringify(finished||absent?remaining:[...remaining,{...item,archivedAt,nextPollAt:retryAt,pollFailures:failures}]))
      if(finished)input.onOutcome(data,published)
    }
  }finally{active.delete(lock)}
}

export const mediaUserWaitMs={image:55_000,audio:50_000}
const withinMediaWindow=(item:Pending,audio:boolean,now=Date.now())=>
  typeof item.startedAt==='number'&&item.startedAt<=now&&now-item.startedAt<mediaUserWaitMs[audio?'audio':'image']

export function hasActiveMediaPointer(scope:string,audio:boolean,storage:Store,now=Date.now()):boolean{
  const saved=storage.getItem(pendingKey(scope,audio))
  if(!saved)return false
  const item:Pending=JSON.parse(saved)
  return item.version===1&&typeof item.requestId==='string'&&Number.isSafeInteger(item.body?.character_id)&&withinMediaWindow(item,audio,now)
}

export function archiveStaleMedia(scope:string,audio:boolean,storage:Store){
  const key=pendingKey(scope,audio)
  if(active.has(key))return
  const saved=storage.getItem(key)
  if(!saved)return
  const item:Pending=JSON.parse(saved)
  if(item.version!==1||typeof item.requestId!=='string'||!Number.isSafeInteger(item.body?.character_id))return
  if(withinMediaWindow(item,audio))return
  archiveRequest(storage,scope,audio,item)
}

export async function requestImage(input: {
  scope: string; body: Record<string, unknown>; send: Send; storage: Store;
  uuid?: () => string; media?: 'audio'; onResult?: (data: any, requestId: string) => void
  reconcileOnly?: boolean; independent?:boolean; acceptsImageReference?: (reference: string) => boolean
}): Promise<Response> {
  const audio=input.media==='audio'
  const key = pendingKey(input.scope,audio)
  const detach=(item:Pending)=>archiveRequest(input.storage,input.scope,audio,item)
  let submitted:Pending|undefined
  const clearPending=(requestId:string)=>{const current=input.storage.getItem(key);if(current&&JSON.parse(current).requestId===requestId)input.storage.removeItem(key)}
  const validResult = audio ? (data: any) =>
    (Number.isSafeInteger(data?.message_id) && data.message_id>0 &&
      typeof data.audio_url==='string' && /^\/api\/audio-operations\/content\?(?:operation_id|message_id)=[1-9][0-9]*$/.test(data.audio_url)) ||
    (typeof data?.audio==='string' && data.audio.length>0)
    : (data: any) => isResult(data, input.acceptsImageReference ?? (value => value.length > 0))
  const pendingResponse=()=>audio?Response.json({error:'audio_request_unresolved',message:'Audio pendiente de confirmacion; no se iniciara otro.'},{status:409}):unresolved()
  const unavailableResponse=()=>audio?Response.json({error:'audio_reconciliation_unavailable',message:'No se puede comprobar el audio; la solicitud sigue pendiente.'},{status:409}):unavailable()
  const expectedCharacter=scopeCharacter(input.scope),bodyCharacter=Number(input.body.character_id)
  if(expectedCharacter!==undefined&&Number.isSafeInteger(bodyCharacter)&&bodyCharacter>0&&bodyCharacter!==expectedCharacter)return pendingResponse()
  // Independent status reads cannot hold the generation lock past the intent window.
  const lock=input.independent&&input.reconcileOnly?key+':live-reconcile':key
  if (active.has(lock)) return pendingResponse()
  active.add(lock)
  try {
    let saved = input.storage.getItem(key)
    let repaired=false
    if(saved){
      const parsed:Pending=JSON.parse(saved)
      if(parsed.version===1&&typeof parsed.requestId==='string'&&!Number.isSafeInteger(parsed.body?.character_id)){
        const characterId=expectedCharacter
        if(characterId!==undefined){
          const repairedPointer={...parsed,startedAt:typeof parsed.startedAt==='number'?parsed.startedAt:Date.now(),body:{...(parsed.body??{}),character_id:characterId}}
          input.storage.setItem(key,JSON.stringify(repairedPointer))
          saved=JSON.stringify(repairedPointer);repaired=true
        }
      }
    }
    if(saved&&input.independent&&!input.reconcileOnly){
      const previous:Pending=JSON.parse(saved)
      if(previous.version!==1||!previous.requestId)return pendingResponse()
      if(!repaired&&withinMediaWindow(previous,audio))return pendingResponse()
      if(!repaired){detach(previous);saved=null}
    }
    if (saved) {
      const pending: Pending = JSON.parse(saved)
      if (pending.version !== 1 || typeof pending.requestId !== 'string' ||
          !Number.isSafeInteger(pending.body?.character_id) ||
          expectedCharacter!==undefined&&pending.body.character_id!==expectedCharacter) return pendingResponse()
      const response = await input.send(audio ? '/api/audio-operations/v2/reconcile' : pending.body.commercial_opportunity_id ? '/api/photos/opportunities/reconcile' : '/api/image-operations/reconcile', {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request_id: pending.requestId, character_id: pending.body.character_id, ...(pending.body.commercial_opportunity_id?{commercial_opportunity_id:pending.body.commercial_opportunity_id}:{}),
        }),
      })
      if (response.status === 404) return unavailableResponse()
      const data = await response.clone().json()
      if ((response.ok && validResult(data)) ||
          terminalFailure(response.status, data)) {
        if(response.ok) input.onResult?.(data,pending.requestId)
        clearPending(pending.requestId)
        return response
      }
      if (response.status === 409 && data?.error === 'operation_under_review') {
        if(input.independent)detach(pending)
        return review()
      }
      // Includes unknown/untracked legacy requests, pending and conflicts.
      // Never send an economic POST or invent a new ID to escape uncertainty.
      return pendingResponse()
    }
    if (input.reconcileOnly) return Response.json({error:'operation_unknown'}, {status:409})
    // This helper never sends actions to the economic endpoint, even from a future caller.
    if (input.body.action !== undefined) return pendingResponse()
    const pending: Pending = {
      version: 1, requestId: (input.uuid ?? (() => crypto.randomUUID()))(),
      body: { ...input.body }, ...(input.independent?{startedAt:Date.now()}:{}),
    }
    // Durable write must succeed BEFORE sending any economic request.
    input.storage.setItem(key, JSON.stringify(pending))
    submitted=pending
    const response = await input.send(audio ? '/api/audio-operations/v2/generate' : pending.body.commercial_opportunity_id ? '/api/photos/opportunities/accept' : '/api/generate-image', {
      method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...pending.body, ...(!audio ? {photo_protocol:1}:{}), request_id: pending.requestId }),
    })
    const data = await response.clone().json()
    if (response.ok && validResult(data)) {
      input.onResult?.(data,pending.requestId)
      clearPending(pending.requestId)
      return response
    }
    if (response.status === 409 && data?.error === 'operation_under_review') {
      if(input.independent)detach(pending)
      return review()
    }
    // Explicit pre-consumption rejections are safe to close. Everything else reconciles.
    const noConsumption = new Set([
      'media_generation_active', 'invalid_request_id', 'invalid_operation_input', 'gift_photo_temporarily_unavailable',
      'turbo_delivery_disabled', 'invalid_inventory_item_key', 'insufficient_gems',
      'premium_required', 'rest_mode', 'audio_token_unavailable', 'audio_request_invalid',
    ])
    if ((response.status >= 400 && response.status < 500 && noConsumption.has(data?.error)) ||
        (audio && response.status===503 && ['audio_storage_unavailable','audio_services_unavailable','audio_operations_disabled','audio_legacy_operations_disabled','audio_voice_not_configured','audio_voice_configuration_invalid'].includes(data?.error)) ||
        terminalFailure(response.status, data) ||
        (!audio && ((response.status===503 && ['photo_storage_unavailable','photo_schema_unavailable','commercial_photos_disabled','image_services_unavailable',
            'commercial_photo_services_unavailable','commercial_photo_pool_disabled','photo_private_configuration_required'].includes(data?.error)) ||
          (response.status===409 && data?.error==='photo_client_update_required')))) {
      clearPending(pending.requestId)
      return response
    }
    if(input.independent)detach(pending)
    return pendingResponse()
  } catch {
    if(input.independent&&submitted){try{detach(submitted)}catch{/* The original pointer remains durable. */}}
    return pendingResponse()
  } finally { active.delete(lock) }
}

export function appendUniqueMessage<T extends { id?: number }>(messages: T[], incoming: T): T[] {
  if (!Number.isSafeInteger(incoming.id) || Number(incoming.id) <= 0) return messages
  const index = messages.findIndex(message => message.id === incoming.id)
  if (index < 0) return [...messages, incoming]
  return messages
    .filter((message, i) => message.id !== incoming.id || i === index)
    .map(message => message.id === incoming.id ? incoming : message)
}
/** Audio uses the same pending/reconciliation discipline, scoped independently. */
export async function requestAudio(input: {
  scope: string; body: Record<string, unknown>; send: Send; storage: Store;
  uuid?: () => string; newIntent?: boolean; reconcileOnly?: boolean; independent?:boolean
}): Promise<Response> {
  try {
    const key='a33:last-audio:'+input.scope
    const pending=input.storage.getItem('a33:pending-audio:'+input.scope)
    if(input.reconcileOnly&&!pending) return Response.json({error:'operation_unknown'},{status:409})
    if(!pending && !input.newIntent && !input.body.commercial_opportunity_id) {
      const saved=input.storage.getItem(key)
      if(saved) {
        const data=JSON.parse(saved)
        if(typeof data.legacy_request_id==='string'){
          return input.send('/api/audio-operations/v2/reconcile',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:data.legacy_request_id,character_id:input.body.character_id})})
        }
        if(data.audio_url!==undefined &&
          (typeof data.audio_url!=='string'||!/^\/api\/audio-operations\/content\?(?:operation_id|message_id)=[1-9][0-9]*$/.test(data.audio_url))) {
          return Response.json({error:'private_audio_reference_required'},{status:409})
        }
        return Response.json({...data, replay:true})
      }
    }
    const response=await requestImage({...input,media:'audio',onResult(data,requestId) {
      // Persist a small durable pointer before clearing pending. Legacy results remain session-only.
      const saved=data.audio_url?{message_id:data.message_id,audio_url:data.audio_url}:{legacy_request_id:requestId}
      input.storage.setItem(key,JSON.stringify(saved))
    }})
    return response
  } catch { return Response.json({error:'audio_request_unresolved'}, {status:409}) }
}
