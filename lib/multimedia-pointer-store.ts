type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
type Archived={requestId:string;characterId:number;opportunity?:string;archivedAt?:number;nextPollAt?:number;pollFailures?:number}
const pending=/^(?:s32:pending-image:|a33:pending-audio:)/
const validTime=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0
const positiveId=(value:unknown):number|undefined=>{
 if(typeof value==='number'&&Number.isSafeInteger(value)&&value>0)return value
 if(typeof value==='string'&&/^[1-9][0-9]*$/.test(value)){const n=Number(value);if(Number.isSafeInteger(n)&&n>0)return n}
 return undefined
}
const textValue=(value:unknown):string|undefined=>typeof value==='string'&&value.trim()?value:undefined
const record=(value:unknown):Record<string,any>|undefined=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:undefined
const scopeCharacter=(key:string):number|undefined=>{
 const scope=key.replace(pending,'').replace(/:previous$/,'')
 try{const parsed=JSON.parse(scope);if(Array.isArray(parsed)&&parsed.length>=2){const id=positiveId(parsed[1]);if(id)return id}}catch{}
 const legacy=/(?:^|:)([1-9][0-9]*)$/.exec(scope)
 return positiveId(legacy?.[1])
}
const unique = <T,>(values:T[]):T|undefined=>{
 if(!values.length)return undefined
 if(new Set(values).size!==1)return null as any
 return values[0]
}

// Strict shapes accepted from new code. Historical aliases are deliberately not
// accepted here: only read normalization may interpret an old record.
function strictArchive(value:unknown):Archived[]{
 if(!Array.isArray(value))throw Error('invalid_media_archive')
 const entries:Archived[]=[];const seen=new Set<string>()
 for(const raw of value){
  const entry=record(raw)
  if(!entry||'request_id' in entry||'character_id' in entry||'archived_at' in entry||'commercial_opportunity_id' in entry)throw Error('invalid_media_archive')
  const requestId=textValue(entry.requestId)
  const characterId=typeof entry.characterId==='number'&&Number.isSafeInteger(entry.characterId)&&entry.characterId>0?entry.characterId:undefined
  const archivedAt=entry.archivedAt===undefined?undefined:validTime(entry.archivedAt)?entry.archivedAt:undefined
  const nextPollAt=entry.nextPollAt===undefined?undefined:validTime(entry.nextPollAt)?entry.nextPollAt:undefined
  const pollFailures=entry.pollFailures===undefined?undefined:Number.isSafeInteger(entry.pollFailures)&&entry.pollFailures>=0&&entry.pollFailures<=8?entry.pollFailures:undefined
  if(!requestId||!characterId||entry.archivedAt!==undefined&&archivedAt===undefined||
     entry.nextPollAt!==undefined&&nextPollAt===undefined||entry.pollFailures!==undefined&&pollFailures===undefined||
     entry.opportunity!==undefined&&!textValue(entry.opportunity)||seen.has(requestId))throw Error('invalid_media_archive')
  seen.add(requestId)
  entries.push({requestId,characterId,...(entry.opportunity?{opportunity:entry.opportunity}:{}),...(archivedAt?{archivedAt}:{}),...(nextPollAt?{nextPollAt}:{}),...(pollFailures!==undefined?{pollFailures}:{})})
 }
 return entries
}
function strictPending(value:unknown){
 const p=record(value)
 if(!p||p.version!==1||'request_id' in p||'character_id' in p||'characterId' in p||'started_at' in p)return
 const body=record(p.body)
 if(!body||'characterId' in body||'started_at' in body)return
 const requestId=textValue(p.requestId)
 const characterId=typeof body.character_id==='number'&&Number.isSafeInteger(body.character_id)&&body.character_id>0?body.character_id:undefined
 const startedAt=p.startedAt===undefined?undefined:validTime(p.startedAt)?p.startedAt:undefined
 const opportunity=body.commercial_opportunity_id===undefined?undefined:textValue(body.commercial_opportunity_id)
 if(!requestId||!characterId||p.startedAt!==undefined&&startedAt===undefined||
    body.commercial_opportunity_id!==undefined&&!opportunity)return
 return {version:1,requestId,...(startedAt?{startedAt}:{}),body:{character_id:characterId,...(opportunity?{commercial_opportunity_id:opportunity}:{})}}
}

// Tolerant readers for old/local/session records. They validate versions,
// identifiers, dates and conflicting aliases before producing a clean shape.
function tolerantArchiveEntry(value:unknown,scopeId?:number):Archived|undefined{
 const entry=record(value);if(!entry)return
 if(entry.version!==undefined&&entry.version!==1)return
 const requestIds=[entry.requestId,entry.request_id].filter(value=>value!==undefined)
 if(requestIds.some(value=>!textValue(value)))return
 const requestId=unique<string>(requestIds as string[]);if(requestId===null)return
 if(!requestId)return
 const characters=[entry.characterId,entry.character_id,record(entry.body)?.character_id].filter(value=>value!==undefined)
 if(!characters.length||characters.some(value=>positiveId(value)===undefined))return
 const characterId=unique(characters.map(value=>positiveId(value)!));if(characterId===null||!characterId||scopeId!==undefined&&characterId!==scopeId)return
 const dates=[entry.archivedAt,entry.archived_at].filter(value=>value!==undefined)
 if(dates.some(value=>!validTime(value)))return
 const archivedAt=unique<number>(dates as number[]);if(archivedAt===null)return
 const opportunities=[entry.opportunity,entry.commercial_opportunity_id,record(entry.body)?.commercial_opportunity_id].filter(value=>value!==undefined)
 if(opportunities.some(value=>!textValue(value)))return
 const opportunity=unique<string>(opportunities as string[]);if(opportunity===null)return
 const nextPollAt=validTime(entry.nextPollAt)?entry.nextPollAt:undefined
 const pollFailures=Number.isSafeInteger(entry.pollFailures)&&entry.pollFailures>=0&&entry.pollFailures<=8?entry.pollFailures:undefined
 return {requestId,characterId,...(opportunity?{opportunity}:{}),archivedAt:archivedAt??Date.now(),...(nextPollAt?{nextPollAt}:{}),...(pollFailures!==undefined?{pollFailures}:{})}
}
function tolerantArchive(value:unknown,scopeId?:number):Archived[]{
 const inputs=Array.isArray(value)?value:record(value)?[value]:[]
 const entries:Archived[]=[];const seen=new Set<string>()
 for(const input of inputs){const entry=tolerantArchiveEntry(input,scopeId);if(!entry||seen.has(entry.requestId))continue;seen.add(entry.requestId);entries.push(entry)}
 return entries
}
function tolerantPending(value:unknown,scopeId?:number){
 const p=record(value);if(!p||p.version!==undefined&&p.version!==1)return
 const body=record(p.body)??{}
 const requestIds=[p.requestId,p.request_id].filter(value=>value!==undefined)
 if(requestIds.some(value=>!textValue(value)))return
 const requestId=unique<string>(requestIds as string[]);if(requestId===null||!requestId)return
 const characters=[p.characterId,p.character_id,body.character_id].filter(value=>value!==undefined)
 if(characters.some(value=>positiveId(value)===undefined))return
 const characterId=unique(characters.map(value=>positiveId(value)!));if(characterId===null||characterId!==undefined&&scopeId!==undefined&&characterId!==scopeId)return
 const dates=[p.startedAt,p.started_at].filter(value=>value!==undefined)
 if(dates.some(value=>!validTime(value)))return
 const startedAt=unique<number>(dates as number[]);if(startedAt===null)return
 const opportunities=[p.opportunity,p.commercial_opportunity_id,body.commercial_opportunity_id].filter(value=>value!==undefined)
 if(opportunities.some(value=>!textValue(value)))return
 const opportunity=unique<string>(opportunities as string[]);if(opportunity===null)return
 return {version:1,requestId,...(startedAt?{startedAt}:{}),body:{...(characterId?{character_id:characterId}:{}),...(opportunity?{commercial_opportunity_id:opportunity}:{})}}
}

export function multimediaPointerStore(local:Store,session:Store):Store {
 const minimal=(key:string,text:string)=>{
  const p=JSON.parse(text)
  if(pending.test(key)){
   const scopeId=scopeCharacter(key)
   if(key.endsWith(':previous')){
    const entries=strictArchive(p)
    if(scopeId!==undefined&&entries.some(entry=>entry.characterId!==scopeId))throw Error('invalid_media_archive')
    return JSON.stringify(entries)
   }
   const clean=strictPending(p)
   if(!clean||scopeId!==undefined&&clean.body.character_id!==scopeId)throw Error('invalid_media_pointer')
   return JSON.stringify(clean)
  }
  if(key.startsWith('a33:last-audio:')){
   if(typeof p?.legacy_request_id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(p.legacy_request_id))return JSON.stringify({legacy_request_id:p.legacy_request_id})
   if(!Number.isSafeInteger(p.message_id)||typeof p.audio_url!=='string'||!/^\/api\/audio-operations\/content\?(?:operation_id|message_id)=[1-9][0-9]*$/.test(p.audio_url))throw Error('legacy_audio_session_only')
   return JSON.stringify({message_id:p.message_id,audio_url:p.audio_url})
  }
  throw Error('unexpected_media_storage_key')
 }
 const read=(key:string,text:string):string|null=>{
  if(pending.test(key)){
   try{
    const p=JSON.parse(text)
    const scopeId=scopeCharacter(key)
    if(key.endsWith(':previous'))return JSON.stringify(tolerantArchive(p,scopeId))
    const clean=tolerantPending(p,scopeId)
    return clean?JSON.stringify(clean):null
   }catch{return key.endsWith(':previous')?'[]':null}
  }
  return minimal(key,text)
 }
 return {
  getItem(key){
   const durable=local.getItem(key)
   if(durable!==null){
    let clean=read(key,durable)
    if(clean===null)local.removeItem(key)
    else{
     if(key.endsWith(':previous')){
      // Archives are additive: preserve recoverable session history alongside
      // durable history instead of closing the session shadow.
      const previous=session.getItem(key)
      if(previous!==null){
       const entries=new Map<string,Archived>()
       for(const entry of JSON.parse(read(key,previous)??'[]'))entries.set(entry.requestId,entry)
       for(const entry of JSON.parse(clean))entries.set(entry.requestId,entry)
       clean=JSON.stringify([...entries.values()]);session.removeItem(key)
      }
     }else if(pending.test(key)){
      // A durable active record closes an older session shadow; session must not
      // resurrect a stale identity after the durable one is consumed.
      session.removeItem(key)
     }
     if(clean!==durable)local.setItem(key,clean)
     return clean
    }
   }
   const old=session.getItem(key)
   if(old===null)return null
   try{const clean=read(key,old);if(clean===null){session.removeItem(key);return null}local.setItem(key,clean);session.removeItem(key);return clean}
   catch(error){if(key.startsWith('a33:last-audio:'))return old;throw error}
  },
  setItem(key,text){local.setItem(key,minimal(key,text));session.removeItem(key)},
  removeItem(key){local.removeItem(key);session.removeItem(key)}
 }
}
